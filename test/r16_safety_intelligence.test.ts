import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile } from '../src/types';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { createEmptyLongitudinalRecord, createProvenanceObservation } from '../src/engine/r10/longitudinalFoundation';
import {
  computeFoodDatabaseMissingCounts,
  computeR16CanonicalContextFingerprint,
  evaluateClinicalUncertainty,
  evaluateNutrientExposureUncertainty,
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
    assert.ok(counts.potassium_mg_null >= 1, `Expected dynamic missing potassium count >= 1, got ${counts.potassium_mg_null}`);
    assert.ok(counts.phosphorus_mg_null >= 1, `Expected dynamic missing phosphorus count >= 1, got ${counts.phosphorus_mg_null}`);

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
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, phosphorus_mg_max: 800, carbohydrate_consistency_required: false } } as any,
      longitudinalRecord: longRec,
      referenceDate: '2026-12-01',
    });

    assert.equal(unc.has_blocking_uncertainty, true);
    assert.ok(unc.records.some(r => r.verification_status === 'conflicting'));
    assert.ok(unc.records.some(r => r.verification_status === 'outdated'));
    const kDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    assert.ok(
      kDay &&
        (kDay.compliance_status === 'indeterminate_due_to_unknown_exposure' ||
          kDay.compliance_status === 'possible_violation_requires_review' ||
          kDay.compliance_status === 'non_compliant_exceeded')
    );

    // Reconciling requires rationale & clinician ID, and invalidates on context drift
    const confRec = unc.records.find(r => r.verification_status === 'conflicting')!;
    const badReconcile = reconcileUncertaintyRecord({ record: confRec, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: '  ' });
    assert.equal(badReconcile.ok, false);
    const deferReconcile = reconcileUncertaintyRecord({ record: confRec, clinicianId: 'Dr. Rahman', decision: 'deferred', rationale: 'Need repeat K+' });
    assert.equal(deferReconcile.ok, true);
    const okReconcile = reconcileUncertaintyRecord({
      record: confRec,
      clinicianId: 'Dr. Rahman',
      decision: 'clinician_confirmed',
      rationale: 'Repeated lab verified eGFR 24',
      verifiedClinicalEvidenceAttached: true,
    });
    assert.equal(okReconcile.ok, true);

    const driftedUnc = evaluateClinicalUncertainty({
      patient: { ...ckdPt, labs: { lab_flags: [], reported_egfr: 19, potassium: 5.9 } },
      visitId: 'vis_r16_1',
      weeklyDietPlan: plan,
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, phosphorus_mg_max: 800, carbohydrate_consistency_required: false } } as any,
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

  it('E01–E08 Closure: individualized ceilings, meal carb limit, invalid portion rejection, fingerprint drift, sandbox ops, archival & R18 null safety', () => {
    const pt = makePatient({ selected_conditions: ['ckd_stage_1_3b', 't2d_ir'] });
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const basePlan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);

    // E01: Individualized ceiling supersedes generic 2000mg assumption
    const sumsCustom = evaluateNutrientExposureUncertainty({
      patient: pt,
      weeklyDietPlan: basePlan,
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2750, carbohydrate_consistency_required: true } } as any,
    });
    const kDayCustom = sumsCustom.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    assert.equal(kDayCustom?.authorized_target_or_ceiling, 2750);
    assert.equal(kDayCustom?.constraint_source, 'clinician_authorized_contract');

    // E02.3 & E02.4: Meal-level CHO cap + negative portion rejection + recipe expansion
    const mealPlan = JSON.parse(JSON.stringify(basePlan));
    mealPlan.days = [mealPlan.days[0]];
    const bfast = mealPlan.days[0].meals[0];
    bfast.meal_type = 'breakfast';
    bfast.items = [
      {
        ...bfast.items[0],
        raw_weight_g: -25, // invalid negative weight
      },
      {
        id: 'recipe_test_1',
        food_id: 'rec_khichuri',
        food_name_en: 'Recipe Test',
        food_name_bn: 'রেসিপি',
        category: 'grain_cereal',
        raw_weight_g: 150,
        cooked_weight_g: 150,
        cooked_display_en: '150g',
        cooked_display_bn: '১৫০ গ্রাম',
        kcal: 200,
        protein_g: 6,
        carbs_g: 38,
        fat_g: 4,
        fiber_g: 2,
        prep_note_bn: '',
        prep_note_en: '',
        alternatives: [],
        is_recipe_item: true,
        recipe_reference: {
          recipe_id: 'rec_1',
          version: '1.0',
          recipe_servings_base: 1,
          prescribed_servings: 2,
          ingredients_snapshot: [{ food_id: ALL_FOODS[0].id, raw_weight_g: 60 }],
        },
      },
    ];
    const mealUnc = evaluateClinicalUncertainty({
      patient: pt,
      visitId: 'vis_e02',
      weeklyDietPlan: mealPlan,
      r5Contract: {
        nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: true },
        meal_carbohydrate_targets: { breakfast: { meal_slot: 'breakfast', target_carbs_g: 30, max_carbs_g: 35, required_meal_occasion: true, provenance: 'clinician_approved', rationale_en: 'Bolus control' } },
      } as any,
    });
    assert.ok(mealUnc.records.some(r => r.uncertainty_id.includes('unc_portion_invalid')));
    const bfastCarb = mealUnc.nutrient_exposure_summaries.find(s => s.scope === 'meal' && s.nutrient_id === 'available_carbohydrate');
    assert.ok(bfastCarb && (bfastCarb.recipe_expanded_items_count || 0) >= 1);
    assert.equal(bfastCarb?.authorized_target_or_ceiling, 35);

    // E03: Portion change without plan ID change + Evidence version change + Food DB change alter fingerprint
    const modPlan = JSON.parse(JSON.stringify(basePlan));
    modPlan.days[0].meals[0].items[0].raw_weight_g = (modPlan.days[0].meals[0].items[0].raw_weight_g || 50) + 15;
    const fpA = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v_fp', weeklyDietPlan: basePlan });
    const fpB = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v_fp', weeklyDietPlan: modPlan });
    const fpEv = computeR16CanonicalContextFingerprint({
      patient: pt,
      visitId: 'v_fp',
      weeklyDietPlan: basePlan,
      evidenceLifecycleOverrides: { ev_r16_dm_insulin_01: [{ revision_id: 'r1', version: '2026.1', status: 'approved', changed_by: 'Dr. R', changed_at: '2026-12-06T00:00:00Z', rationale: 'Updated ADA' }] },
    });
    const fpDb = computeR16CanonicalContextFingerprint({
      patient: pt,
      visitId: 'v_fp',
      weeklyDietPlan: basePlan,
      foodPool: ALL_FOODS.slice(0, ALL_FOODS.length - 1),
    });
    assert.notEqual(fpA, fpB);
    assert.notEqual(fpA, fpEv);
    assert.notEqual(fpA, fpDb);

    // E05: Cooking oil substitution, meal redistribution & simulated external medication non-mutation
    const oilFood = ALL_FOODS.find(f => /oil/i.test(f.name_en)) || ALL_FOODS[0];
    const m0 = basePlan.days[0].meals.find(m => m.items.length >= 1)!;
    const m1 = basePlan.days[0].meals.find(m => m.id !== m0.id)!;
    const sbxOps = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_e05',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: basePlan,
      operations: [
        { operation_id: 'o1', operation_type: 'cooking_oil_substitution', description_en: 'Oil swap', day_number: 1, meal_id: m0.id, target_item_id: m0.items[0].id, replacement_food_id: oilFood.id, new_raw_weight_g: 10 },
        { operation_id: 'o2', operation_type: 'meal_redistribution', description_en: 'Move replaced item', day_number: 1, source_meal_id: m0.id, target_meal_id: m1.id, target_item_id: oilFood.id },
      ],
    });
    assert.equal(sbxOps.applied_operations_count, 2);

    const sbxExtMed = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_e05',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: basePlan,
      operations: [{ operation_id: 'o_med', operation_type: 'simulated_external_medication_change', description_en: 'Sim Warfarin', proposed_medications: [{ id: 'w1', generic_name: 'Warfarin', is_active: true } as any] }],
    });
    assert.equal(pt.medication_records?.length ?? 0, 0);
    const trExtMed = prepareSandboxTransferToDraft({ session: sbxExtMed, expectedPatientId: pt.id, expectedVisitId: 'vis_e05', expectedWorkspaceId: 'ws_auto', currentBaselineFingerprint: sbxExtMed.baseline_fingerprint, clinicianId: 'Dr. Rahman' });
    assert.equal(trExtMed.ok, false);

    // E06: Archival policy preserves >10 scenario audit history without silent truncation + rejects nested wrong-patient scenarios
    const st = makeMemStorage();
    let r16st = createEmptyR16State(pt.id, 'vis_arch');
    for (let i = 0; i < 13; i++) {
      r16st.sandbox_scenarios.push({ ...sbxOps, sandbox_id: `sbx_${i}`, patient_id: pt.id, visit_id: 'vis_arch' });
    }
    const savedArch = saveR16PersistedState(r16st, st);
    assert.equal(savedArch.ok, true);
    assert.equal(savedArch.state.sandbox_scenarios.length, 10);
    assert.equal(savedArch.state.archived_scenario_summaries?.length, 3);

    st.setItem('shuddho_r16_safety_pt_x_v_x', { ...createEmptyR16State('pt_x', 'v_x'), sandbox_scenarios: [{ ...sbxOps, sandbox_id: 'bad_nested', patient_id: 'other_pt', visit_id: 'v_x' }] });
    const badNested = loadR16PersistedState('pt_x', 'v_x', st);
    assert.equal(badNested.corrupted, true);
    assert.equal(badNested.state.corrupted_recovery_required, true);
  });
});
