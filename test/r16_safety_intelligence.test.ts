import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile } from '../src/types';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { createEmptyLongitudinalRecord, createProvenanceObservation } from '../src/engine/r10/longitudinalFoundation';
import {
  computeFoodDatabaseMissingCounts,
  evaluateClinicalUncertainty,
  reconcileUncertaintyRecord,
} from '../src/engine/r16/uncertaintyEngine';
import {
  auditFoodsProvenance,
  inspectFoodCompositionProvenance,
  loadLivingEvidenceRegistry,
  mapClinicalRulesToEvidence,
  transitionEvidenceLifecycle,
} from '../src/engine/r16/livingEvidenceEngine';
import {
  checkSandboxStaleness,
  prepareSandboxTransferToDraft,
  runClinicalSafetySandbox,
} from '../src/engine/r16/clinicalSafetySandbox';
import {
  buildR17ReadinessContract,
  buildR18OptimizationSafetyContract,
  createEmptyR16State,
  loadR16PersistedState,
  saveR16PersistedState,
} from '../src/engine/r16/r16IntegrationEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makeMemStorage() {
  const m = new Map<string, string>();
  return {
    getItem: <T = any>(k: string): T | null => (m.has(k) ? (JSON.parse(m.get(k)!) as T) : null),
    setItem: (k: string, v: any): boolean => {
      m.set(k, JSON.stringify(v));
      return true;
    },
    removeItem: (k: string): void => {
      m.delete(k);
    },
  };
}

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r16_unit',
    name: 'R16 Unit Patient',
    age: 44,
    gender: 'female',
    visit_date: '2026-12-01',
    current_visit_id: 'vis_r16_1',
    current_phase: 1,
    height_cm: 158,
    weight_kg: 68,
    activity_level: 'sedentary',
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    allergy_reconciliation_status: 'none_confirmed',
    clinician_disallowed_foods: [],
    selected_conditions: ['t2d_ir'],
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
    labs: { lab_flags: [], reported_egfr: 82, fasting_glucose: 128, hba1c: 7.2 },
    calculated: {
      bmr: 1350,
      tdee: 1620,
      target_calories: 1620,
      target_protein_g: 72,
      target_carbs_g: 180,
      target_fat_g: 54,
      bmi: 27.2,
      bmi_category: 'Overweight',
      ideal_body_weight_kg: 54,
    },
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R16 — Clinical Safety, Living Evidence & Uncertainty Intelligence', () => {
  it('U33: Dynamic food missing counts, nutrient compliance indeterminacy, longitudinal conflict & drift invalidation', () => {
    const counts = computeFoodDatabaseMissingCounts(ALL_FOODS);
    assert.equal(counts.total_foods, ALL_FOODS.length);
    assert.ok(counts.total_foods >= 397);
    assert.equal(counts.potassium_mg_null, 6);
    assert.equal(counts.phosphorus_mg_null, 6);

    // CKD with unknown potassium food cannot be declared compliant even if known subtotal < ceiling
    const ckdPt = makePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], reported_egfr: 24, potassium: 5.5 } });
    const tl = resolveConflicts(ALL_FOODS, ckdPt.selected_conditions, [], [], [], [], 1, undefined, ckdPt.labs);
    const plan = generateWeeklyDietPlan(ckdPt, ALL_FOODS, tl);
    const nullKFood = ALL_FOODS.find(f => f.micronutrients?.potassium_mg === null)!;
    plan.days[0].meals[0].items.push({
      id: 'k_null_item',
      food_id: nullKFood.id,
      food_name_bn: nullKFood.name_bn,
      food_name_en: nullKFood.name_en,
      category: nullKFood.category,
      raw_weight_g: 40,
      cooked_weight_g: 40,
      cooked_display_bn: '40g',
      cooked_display_en: '40g',
      kcal: 15,
      protein_g: 1,
      carbs_g: 2,
      fat_g: 0,
      fiber_g: 1,
      prep_note_bn: '',
      prep_note_en: '',
      alternatives: [],
      traffic_status: 'YELLOW',
    });

    const longRec = createEmptyLongitudinalRecord(ckdPt.id);
    longRec.observations.push(
      createProvenanceObservation({
        observation_id: 'obs_old_egfr',
        patient_id: ckdPt.id,
        visit_id: 'vis_prev',
        domain: 'metabolic_glycemic',
        metric_key: 'egfr',
        label_en: 'eGFR',
        label_bn: 'eGFR',
        value: 76,
        unit: 'mL/min/1.73m2',
        observation_date: '2026-05-01',
        source: 'laboratory_reported',
        author_identity: 'Lab',
      })
    );

    const unc = evaluateClinicalUncertainty({
      patient: ckdPt,
      visitId: 'vis_r16_1',
      weeklyDietPlan: plan,
      longitudinalRecord: longRec,
      referenceDate: '2026-12-01',
    });

    assert.equal(unc.has_blocking_uncertainty, true);
    assert.ok(unc.records.some(r => r.verification_status === 'conflicting'));
    assert.ok(unc.records.some(r => r.verification_status === 'outdated'));
    const kDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    assert.ok(kDay && (kDay.compliance_status === 'indeterminate_due_to_unknown_exposure' || kDay.compliance_status === 'non_compliant_exceeded'));

    // Reconciling requires rationale & clinician ID, and invalidates on context drift
    const confRec = unc.records.find(r => r.verification_status === 'conflicting')!;
    const badReconcile = reconcileUncertaintyRecord({ record: confRec, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: '  ' });
    assert.equal(badReconcile.ok, false);
    const okReconcile = reconcileUncertaintyRecord({ record: confRec, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: 'Repeated lab verified eGFR 24' });
    assert.equal(okReconcile.ok, true);

    const driftedUnc = evaluateClinicalUncertainty({
      patient: { ...ckdPt, labs: { lab_flags: [], reported_egfr: 19, potassium: 5.9 } },
      visitId: 'vis_r16_1',
      weeklyDietPlan: plan,
      longitudinalRecord: longRec,
      savedReconciliations: { [confRec.uncertainty_id]: okReconcile.record.reconciliation_history },
      referenceDate: '2026-12-01',
    });
    const afterDrift = driftedUnc.records.find(r => r.uncertainty_id === confRec.uncertainty_id)!;
    assert.equal(afterDrift.resolution_status, 'unresolved');
  });

  it('U32 & C04: Living Evidence Registry lifecycle (append-only), rule mapping & generic provenance flagging', () => {
    const reg = loadLivingEvidenceRegistry();
    assert.ok(reg.length >= 10);
    const mapRes = mapClinicalRulesToEvidence(['INSULIN_FASTING_STOP', 'FASTING_PREGNANCY_STOP', 'UNMAPPED_RULE']);
    assert.ok(mapRes.unmapped_rules.includes('UNMAPPED_RULE'));
    assert.ok(mapRes.rules_requiring_review.includes('FASTING_PREGNANCY_STOP'));

    const targetEv = reg.find(e => e.evidence_id === 'ev_r16_preg_fasting_01')!;
    const trBad = transitionEvidenceLifecycle({ record: targetEv, newStatus: 'approved', clinicianId: 'Dr. Rahman', rationale: '' });
    assert.equal(trBad.ok, false);
    const trOk = transitionEvidenceLifecycle({ record: targetEv, newStatus: 'reviewed', clinicianId: 'Dr. Rahman', rationale: 'Checked WHO ANC guidelines' });
    assert.equal(trOk.ok, true);
    assert.equal(trOk.record.revision_history.length, 1);

    // C04: Flag generic "Fatty acid profile" source if ever used on Vitamin K/B12
    const syntheticGenericFood: FoodItem = {
      ...ALL_FOODS[0],
      id: 'f_test_generic',
      micronutrients: { ...ALL_FOODS[0].micronutrients, vitamin_k_mcg: 5, vitamin_b12_mcg: 0 },
      nutrient_provenance: {
        baseline_source: 'FCTB V6',
        supplemented_source: 'USDA FDC SR Legacy (Fatty acid profile)',
        supplemented_fields: ['vitamin_k_mcg', 'vitamin_b12_mcg'],
      },
    };
    const provDetail = inspectFoodCompositionProvenance(syntheticGenericFood);
    assert.equal(provDetail.has_insufficient_generic_provenance, true);
    assert.equal(provDetail.nutrient_specific_sources.vitamin_k.status, 'insufficient_generic_source');
    const audit = auditFoodsProvenance(ALL_FOODS);
    assert.equal(audit.total_foods, ALL_FOODS.length);
  });

  it('U31 & Stage G/H: Non-destructive Sandbox, hard-stop block, stale/scope rejection, safe draft transfer, R17/R18 contracts & persistence', () => {
    const storage = makeMemStorage();
    const pt = makePatient({ confirmed_allergies: ['egg'] });
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const approved = approveWeeklyDietPlan(generateWeeklyDietPlan(pt, ALL_FOODS, tl), 'Dr. Rahman');

    // Hard stop: allergen substitution in sandbox
    const eggFood = ALL_FOODS.find(f => /egg/i.test(f.name_en))!;
    const firstMeal = approved.days[0].meals.find(m => m.items.length > 0)!;
    const sbxBlocked = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_r16_1',
      sourceWorkspaceId: 'ws_automatic_pt_r16_unit_vis_r16_1',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: approved,
      operations: [{
        operation_id: 'op_egg',
        operation_type: 'food_substitution',
        description_en: 'Attempt allergen swap',
        day_number: 1,
        meal_id: firstMeal.id,
        target_item_id: firstMeal.items[0].id,
        replacement_food_id: eggFood.id,
        new_raw_weight_g: 50,
      }],
    });
    assert.equal(sbxBlocked.classification, 'blocked_by_hard_constraint');
    assert.equal(approved.is_approved, true, 'Approved baseline must never be mutated');
    const failTransfer = prepareSandboxTransferToDraft({
      session: sbxBlocked,
      expectedPatientId: pt.id,
      expectedVisitId: 'vis_r16_1',
      expectedWorkspaceId: sbxBlocked.source_workspace_id,
      currentBaselineFingerprint: sbxBlocked.baseline_fingerprint,
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(failTransfer.ok, false);

    // Safe green substitution -> eligible for unapproved draft transfer
    const safeVeg = ALL_FOODS.find(f => f.id === 'f_03_0008') || ALL_FOODS[0];
    const sbxSafe = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_r16_1',
      sourceWorkspaceId: 'ws_automatic_pt_r16_unit_vis_r16_1',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: approved,
      operations: [{
        operation_id: 'op_safe',
        operation_type: 'food_substitution',
        description_en: 'Safe green swap',
        day_number: 1,
        meal_id: firstMeal.id,
        target_item_id: firstMeal.items[0].id,
        replacement_food_id: safeVeg.id,
        new_raw_weight_g: 100,
      }],
    });
    const okTransfer = prepareSandboxTransferToDraft({
      session: sbxSafe,
      expectedPatientId: pt.id,
      expectedVisitId: 'vis_r16_1',
      expectedWorkspaceId: sbxSafe.source_workspace_id,
      currentBaselineFingerprint: sbxSafe.baseline_fingerprint,
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(okTransfer.ok, true);
    assert.equal(okTransfer.draftPlan?.is_approved, false);
    assert.equal(okTransfer.draftPlan?.status, 'draft');

    // Stale detection
    const stale = checkSandboxStaleness(sbxSafe, 'r91fp_drifted');
    assert.equal(stale.is_stale, true);

    // Persistence + R17/R18 contracts
    const initState = createEmptyR16State(pt.id, 'vis_r16_1');
    initState.sandbox_scenarios.push(sbxSafe);
    const saved = saveR16PersistedState(initState, storage);
    assert.equal(saved.ok, true);
    const loaded = loadR16PersistedState(pt.id, 'vis_r16_1', storage);
    assert.equal(loaded.corrupted, false);
    assert.equal(loaded.state.sandbox_scenarios.length, 1);

    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_r16_1', weeklyDietPlan: approved });
    const r17 = buildR17ReadinessContract({
      patient: pt,
      visitId: 'vis_r16_1',
      uncertaintyAssessment: unc,
      longitudinalRecord: createEmptyLongitudinalRecord(pt.id),
      r16State: loaded.state,
    });
    const r18 = buildR18OptimizationSafetyContract({
      patient: pt,
      visitId: 'vis_r16_1',
      uncertaintyAssessment: unc,
      r16State: loaded.state,
      candidateFeasibility: sbxSafe.classification,
    });
    assert.ok(r17.evidence_references.length >= 10);
    assert.ok(r18.hard_constraints.includes('EXCLUDE_ALLERGEN:egg'));
  });
});
