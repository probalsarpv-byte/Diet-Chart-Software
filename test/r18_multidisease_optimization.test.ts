import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile } from '../src/types';
import type { R5NutritionAdjustmentContract } from '../src/types/r5Systems';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { buildR18OptimizationContract } from '../src/engine/r18/optimizationContract';
import { runPrecisionOptimization } from '../src/engine/r18/multiobjectiveOptimizer';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makeMultiPt(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r18_multi',
    name: 'Synthetic R18 Multimorbidity',
    age: 50,
    gender: 'male',
    visit_date: '2026-12-07',
    current_visit_id: 'vis_multi_r18',
    current_phase: 1,
    height_cm: 166,
    weight_kg: 68,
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
      bloating: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux_hypoacidity: false,
      food_intolerances: [],
      agni_type: 'samagni',
    } as any,
    labs: { lab_flags: [], reported_egfr: 44, fasting_glucose: 138, hba1c: 7.5 },
    calculated: {
      bmr: 1480,
      tdee: 1776,
      target_calories: 1776,
      target_protein_g: 68,
      target_carbs_g: 190,
      target_fat_g: 55,
      bmi: 24.7,
      bmi_category_en: 'Normal',
      bmi_category_bn: 'স্বাভাবিক',
      ideal_body_weight_kg: 62,
    } as any,
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R18 — Multimorbidity Optimization Scenarios (3–8 & Clinical Pairs)', () => {
  it('Scenarios 3–8: T2D+CKD, T2D+HTN+Dyslipidemia, CKD+Malnutrition, CKD without universal K+ cap, CKD+Anemia & Incompatible Protein Bounds', () => {
    const r5Renal: R5NutritionAdjustmentContract = {
      nutrient_constraints: { protein_g_per_kg: 0.8, protein_g_per_kg_max_provenance: 'clinician_approved', potassium_mg_max: 2200, phosphorus_mg_max: 850, sodium_mg_max: 2000, carbohydrate_consistency_required: true },
    } as any;

    // 3. Diabetes + CKD
    const ptT2DCkd = makeMultiPt({ selected_conditions: ['t2d_ir', 'ckd_stage_1_3b'] });
    const r4Safe = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(ptT2DCkd), 'Dr. Rahman', ['supplements']);
    const cT2DCkd = buildR18OptimizationContract({ patient: ptT2DCkd, visitId: 'v3', r5Contract: r5Renal, r4Protocol: r4Safe, foods: ALL_FOODS });
    const res3 = runPrecisionOptimization({ contract: cT2DCkd, patient: ptT2DCkd, r5Contract: r5Renal, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.ok(res3.candidates.length >= 1);

    // 4. Diabetes + Hypertension + Dyslipidemia (compatible metabolic triad -> consolidated U41 guidance)
    const ptTriad = makeMultiPt({ selected_conditions: ['t2d_ir', 'hypertension_ckd', 'fatty_liver'] });
    const cTriad = buildR18OptimizationContract({ patient: ptTriad, visitId: 'v4', r4Protocol: r4Safe, foods: ALL_FOODS });
    const res4 = runPrecisionOptimization({ contract: cTriad, patient: ptTriad, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.ok(res4.minimum_effective_summary.items.some(i => i.retention_status === 'consolidated_compatible'));

    // 5. CKD + Malnutrition (unresolved protein conflict surfaced)
    const ptCkdMal = makeMultiPt({ selected_conditions: ['ckd_stage_1_3b', 'malnutrition' as any] });
    const cMal = buildR18OptimizationContract({ patient: ptCkdMal, visitId: 'v5', r5Contract: r5Renal, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.ok(cMal.r17_conflicts.some(cf => cf.conflict_id === 'R17_CONFLICT_CKD_MALNUTRITION'));

    // 6. CKD without authorized universal potassium ceiling => missing_essential_authorizations surfaced, never invented 2000mg
    const cNoK = buildR18OptimizationContract({ patient: ptT2DCkd, visitId: 'v6', r4Protocol: r4Safe, foods: ALL_FOODS });
    const res6 = runPrecisionOptimization({ contract: cNoK, patient: ptT2DCkd, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.equal(res6.compiled_constraints.daily_nutrient_max.potassium, undefined);
    assert.ok(res6.compiled_constraints.missing_essential_authorizations.length >= 1);

    // 7. CKD + Iron Deficiency Anemia
    const ptCkdAnemia = makeMultiPt({ selected_conditions: ['ckd_stage_1_3b', 'iron_deficiency_anemia' as any] });
    const cAnemia = buildR18OptimizationContract({ patient: ptCkdAnemia, visitId: 'v7', r5Contract: r5Renal, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.ok(cAnemia.r17_conflicts.some(cf => cf.conflict_id === 'R17_CONFLICT_CKD_ANEMIA'));

    // 8. Incompatible authorized protein constraints (min 90g > max 54.4g) => strictly infeasible_hard_constraints
    const cIncomp = buildR18OptimizationContract({
      patient: ptCkdMal,
      visitId: 'v8',
      r5Contract: r5Renal,
      r4Protocol: r4Safe,
      explicitAuthorizedBounds: { protein_min_g: 90, protein_max_g: 54.4 },
      foods: ALL_FOODS,
    });
    const res8 = runPrecisionOptimization({ contract: cIncomp, patient: ptCkdMal, r5Contract: r5Renal, r4Protocol: r4Safe, foods: ALL_FOODS });
    assert.equal(res8.overall_feasibility, 'infeasible_hard_constraints');
    assert.equal(res8.candidates.length, 0);
  });
});
