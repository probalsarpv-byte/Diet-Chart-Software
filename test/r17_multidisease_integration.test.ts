import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile } from '../src/types';
import type { R5NutritionAdjustmentContract } from '../src/types/r5Systems';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { buildClinicalConflictMap } from '../src/engine/r17/clinicalConflictMap';
import { buildR17IntegratedNutritionContract } from '../src/engine/r17/r17IntegrationEngine';
import { recordFinalPrescriptionApprovalSnapshot } from '../src/engine/r91/finalPrescriptionGovernance';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makePt(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r17_multi',
    name: 'Synthetic Multimorbidity Patient',
    age: 52,
    gender: 'male',
    visit_date: '2026-12-07',
    current_visit_id: 'vis_multi_1',
    current_phase: 1,
    height_cm: 168,
    weight_kg: 70,
    activity_level: 'sedentary',
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    allergy_reconciliation_status: 'none_confirmed',
    clinician_disallowed_foods: [],
    selected_conditions: [],
    active_medications: [],
    medication_records: [],
    medication_reconciliation_status: 'fully_reconciled',
    feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
    gut_profile: {
      bloating_severity: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux: false,
      food_intolerances: [],
      digestive_fire_agni: 'samagni',
    },
    labs: { lab_flags: [], reported_egfr: 40, fasting_glucose: 145, hba1c: 7.9 },
    calculated: {
      bmr: 1520,
      tdee: 1824,
      target_calories: 1824,
      target_protein_g: 70,
      target_carbs_g: 200,
      target_fat_g: 55,
      bmi: 24.8,
      bmi_category: 'Normal',
      ideal_body_weight_kg: 64,
    },
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R17 — U35 Multimorbidity Conflict Map & Safety Boundaries', () => {
  it('Checks 1–5 & 21: Diabetes+CKD individualized vs missing ceiling, CKD+Malnutrition, Compatible pair, Irreconcilable constraints', () => {
    // 1. Diabetes + CKD with individualized R5 constraints
    const t2dCkdPt = makePt({ selected_conditions: ['t2d_ir', 'ckd_stage_1_3b'] });
    const r5Individualized: R5NutritionAdjustmentContract = {
      nutrient_constraints: {
        protein_g_per_kg: 0.8,
        potassium_mg_max: 2200,
        potassium_mg_max_provenance: 'clinician_approved',
        phosphorus_mg_max: 850,
        phosphorus_mg_max_provenance: 'clinician_approved',
        sodium_mg_max: 2000,
        sodium_mg_max_provenance: 'clinician_approved',
        carbohydrate_consistency_required: true,
      },
    } as any;
    const map1 = buildClinicalConflictMap({ patient: t2dCkdPt, visitId: 'v1', r5Contract: r5Individualized });
    const t2dCkdConflict = map1.conflicts.find(c => c.conflict_id === 'R17_CONFLICT_T2D_CKD')!;
    assert.equal(t2dCkdConflict.classification, 'adjustable_tradeoff');

    // 2. CKD without authorized universal potassium ceiling => missing_information (never invented 2000mg!)
    const map2 = buildClinicalConflictMap({ patient: t2dCkdPt, visitId: 'v2', r5Contract: undefined });
    const missingKConflict = map2.conflicts.find(c => c.conflict_id === 'R17_CONFLICT_T2D_CKD')!;
    assert.equal(missingKConflict.classification, 'missing_information');
    assert.equal(map2.has_unresolved_conflict, true);

    // 3. CKD + Malnutrition competing protein requirements
    const ckdMalPt = makePt({ selected_conditions: ['ckd_stage_1_3b', 'malnutrition' as any] });
    const map3 = buildClinicalConflictMap({ patient: ckdMalPt, visitId: 'v3', r5Contract: r5Individualized });
    assert.ok(map3.conflicts.some(c => c.conflict_id === 'R17_CONFLICT_CKD_MALNUTRITION' && c.classification === 'conflicting_authorized_constraints'));

    // 4. Compatible multi-disease pair (hypertension + dyslipidemia without CKD/HF)
    const compatPt = makePt({ selected_conditions: ['hypertension' as any, 'dyslipidemia' as any] });
    const map4 = buildClinicalConflictMap({ patient: compatPt, visitId: 'v4' });
    assert.ok(map4.conflicts.some(c => c.classification === 'compatible'));
    assert.equal(map4.has_infeasible_conflict, false);

    // 5 & 21. Irreconcilable authorized constraints (protein_min > protein_max) block verified feasibility
    const irreconcilableContract = buildR17IntegratedNutritionContract({
      patient: ckdMalPt,
      visitId: 'v5',
      r5Contract: r5Individualized,
      explicitAuthorizedBounds: { protein_min_g: 90, protein_max_g: 56 },
      foods: ALL_FOODS,
    });
    assert.equal(irreconcilableContract.clinical_conflicts.has_infeasible_conflict, true);
    assert.equal(irreconcilableContract.feasibility_status, 'infeasible_hard_conflict');
  });

  it('Check 22: Historical approved prescription snapshot remains immutable across R17 reasoning updates', () => {
    const pt = makePt({ selected_conditions: ['t2d_ir'] });
    const plan = generateWeeklyDietPlan(pt, ALL_FOODS, resolveConflicts(ALL_FOODS, pt.selected_conditions, [], [], [], [], 1));
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const store = new Map<string, string>();
    const storage = {
      getItem: <T = any>(k: string): T | null => (store.has(k) ? JSON.parse(store.get(k)!) : null),
      setItem: (k: string, v: any): boolean => {
        store.set(k, JSON.stringify(v));
        return true;
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    const snap = recordFinalPrescriptionApprovalSnapshot({
      patient: pt,
      visitId: 'vis_multi_1',
      workspaceId: 'ws_auto',
      weeklyDietPlan: plan,
      r4Protocol: r4,
      approvedBy: 'Dr. Rahman',
      contextFingerprint: 'fp_hist_1',
      storage: storage as any,
    } as any);
    const snapJsonBefore = JSON.stringify(snap);

    // Running R17 contract evaluation with extra conditions must NOT mutate the saved snapshot
    const ptLater = makePt({ selected_conditions: ['t2d_ir', 'ckd_stage_1_3b'] });
    buildR17IntegratedNutritionContract({ patient: ptLater, visitId: 'vis_multi_1', r4Protocol: r4, weeklyDietPlan: plan, foods: ALL_FOODS });
    assert.equal(JSON.stringify(snap), snapJsonBefore);
  });
});
