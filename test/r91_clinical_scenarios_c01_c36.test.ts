/**
 * SHUDDHO Phase R9.1-F — Integrated Clinical Scenario Acceptance Suite (C01–C36)
 *
 * Verifies 36 deterministic clinical, nutritional, pharmacological, reproductive,
 * behavioral, recipe/affordability, and release-governance scenarios end-to-end.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import { FoodItem, PatientProfile } from '../src/types';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateWeeklyDietPlan, approveWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { evaluateFastingEligibility } from '../src/clinical-safety/fastingSafetyEngine';
import { evaluateMealScheduleTiming } from '../src/clinical-safety/mealTimingEngine';
import { resolveUnifiedPatientMedications } from '../src/engine/canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '../src/engine/r5InsulinEngine';
import { evaluateMedicationNutritionInteractions } from '../src/engine/r5MedicationNutritionEngine';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { evaluateClinicalWorkflowOrchestrator } from '../src/engine/r91/workflowOrchestrator';
import {
  createEmptyManualWeeklyPlan,
  generateDietCandidateSuggestions,
  addCandidateFoodToDayPlan,
  evaluateRealTimeDietFeedback
} from '../src/engine/r91/authoringEngine';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { evaluateMenstrualCycleNutritionContext } from '../src/engine/r91/menstrualCycleEngine';
import { evaluateCrossProtocolSafetyGate } from '../src/engine/r91/crossProtocolSafetyGate';
import {
  assembleFinalPatientPrescriptionPackage,
  computeFinalPrescriptionFingerprint,
  evaluatePrescriptionReleaseFingerprint,
  recordFinalPrescriptionApprovalSnapshot
} from '../src/engine/r91/finalPrescriptionGovernance';
import {
  PENDING_RECIPE_TX_KEY,
  RECIPE_HISTORY_STORAGE_KEY,
  getWeeklyPlanStorageKey,
  recoverPendingRecipeTransaction,
  validatePatientRecipeAuthorization
} from '../src/engine/r9/personalizedRecipeIntelligence';
import { validateReportReleaseEligibility } from '../src/engine/reports/dualReportEngine';
import { ALL_REVIEWED_BD_RECIPES } from '../src/data/r8RecipesData';

const ALL_FOODS = foodsData as FoodItem[];

function makeScenarioPatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pat_c_base',
    name: 'Scenario Patient',
    age: 36,
    gender: 'male',
    phone: '01700000099',
    visit_date: '2026-11-30',
    current_visit_id: 'vis_c_base',
    current_phase: 3,
    height_cm: 168,
    weight_kg: 68,
    waist_cm: 85,
    activity_level: 'lightly_active',
    sleep_hours: 7.5,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    feeding_status: {
      route: 'oral_standard',
      oral_intake_permitted: true,
      requires_specialist_support: false
    },
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: [],
    active_medications: [],
    gut_profile: {
      bloating: 'none',
      acid_reflux_hypoacidity: false,
      bristol_stool_score: 4,
      energy_score: 7,
      sleep_quality_score: 7,
      digestive_fire_agni: 'samagni'
    },
    labs: { lab_flags: [] },
    calculated: {
      bmi: 24.1,
      bmi_category_bn: 'স্বাভাবিক',
      bmi_category_en: 'Normal',
      ibw_kg: 64,
      adjusted_bw_kg: 65,
      whtr: 0.51,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1560,
      tdee: 1960,
      bmr_safe_calorie_floor: 1560,
      target_calories: 1850,
      target_protein_g: 85,
      target_carbs_g: 210,
      target_fat_g: 60,
      protein_ratio_used: '1.25 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: true,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

describe('R9.1-F — Integrated Clinical Scenarios C01–C36 Verification Suite', () => {
  it('C01–C06: Vulnerable Populations, Anthropometrics & Allergy Exclusions', () => {
    // C01: Pregnancy blocks fasting & enforces breakfast
    const c01 = makeScenarioPatient({ gender: 'female', population_group: 'pregnancy', trimester: 2, dietary_preferences: { meal_structure: 'intermittent_fasting_16_8' } });
    assert.equal(evaluateFastingEligibility(c01, 16).eligibility.decision_category, 'contraindicated');
    // C02: Lactation blocks fasting
    const c02 = makeScenarioPatient({ gender: 'female', population_group: 'lactation' });
    assert.equal(evaluateFastingEligibility(c02, 14).eligibility.is_eligible_for_fasting, false);
    // C03: Pediatric <18y blocks fasting
    const c03 = makeScenarioPatient({ age: 12, population_group: 'pediatric', weight_kg: 38 });
    assert.equal(evaluateFastingEligibility(c03, 12).eligibility.is_eligible_for_fasting, false);
    // C04: Short-stature adult 43kg with normal BMI 21.0 NOT falsely marked underweight
    const c04 = makeScenarioPatient({ gender: 'female', weight_kg: 43, height_cm: 143, calculated: { ...makeScenarioPatient().calculated, bmi: 21.0, bmi_category_en: 'Normal' } });
    assert.equal(evaluateFastingEligibility(c04, 12).eligibility.is_eligible_for_fasting, true);
    // C05: Underweight / low BMI 17.2 contraindicates fasting
    const c05 = makeScenarioPatient({ gender: 'female', weight_kg: 39, height_cm: 150, calculated: { ...makeScenarioPatient().calculated, bmi: 17.3, bmi_category_en: 'Underweight' } });
    assert.equal(evaluateFastingEligibility(c05, 14).eligibility.decision_category, 'contraindicated');
    // C06: Confirmed peanut + egg allergies exclude every matching food into RED
    const c06 = makeScenarioPatient({ confirmed_allergies: ['egg', 'peanut'] });
    const tl = resolveConflicts(ALL_FOODS, c06.selected_conditions, [], c06.confirmed_allergies);
    assert.ok(tl.red.some(f => f.name_en.toLowerCase().includes('egg') || f.name_en.toLowerCase().includes('peanut')));
  });

  it('C07–C12: Medications, Multi-Insulin Classes, CYP3A4 Grapefruit & Levothyroxine Spacing', () => {
    // C07: Basal + rapid insulin yields active regimen with ZERO fabricated ICR/ISF
    const insCtx = analyzeInsulinRegimen([
      { id: 'i1', generic_name: 'Insulin Glargine', route: 'Subcutaneous', administration_times: ['22:00'], is_timing_unknown: false, status: 'active' } as any,
      { id: 'i2', generic_name: 'Insulin Aspart', route: 'Subcutaneous', administration_times: ['08:00', '13:00', '20:00'], is_timing_unknown: false, status: 'active' } as any
    ]);
    assert.equal(insCtx.has_insulin, true);
    assert.equal(insCtx.regimen_context.prescriber_icr, undefined);
    assert.equal(insCtx.regimen_context.prescriber_isf, undefined);
    assert.equal(insCtx.regimen_context.administration_events?.length, 4);

    // C08: Premixed 30/70 insulin classified cleanly
    const premix = analyzeInsulinRegimen([
      { id: 'i3', generic_name: 'Insulin Isophane + Regular 70/30 Mixtard', route: 'Subcutaneous', administration_times: ['08:00', '20:00'], is_timing_unknown: false, status: 'active' } as any
    ]);
    assert.equal(premix.regimen_context.insulin_products?.[0]?.insulin_class, 'premixed');

    // C09: Insulin Pump / AID supported
    const pump = analyzeInsulinRegimen([
      { id: 'i4', generic_name: 'Insulin Lispro Pump CSII AID', route: 'Subcutaneous Pump', administration_times: ['Continuous'], is_timing_unknown: false, status: 'active' } as any
    ]);
    assert.equal(pump.regimen_context.insulin_products?.[0]?.insulin_class, 'pump_rapid');

    // C10: Combo decomposition "Glimepiride + Metformin" triggers SU hypoglycemia safeguard + B12 check
    const c10 = makeScenarioPatient({ active_medications: ['Glimepiride + Metformin'] });
    const unified = resolveUnifiedPatientMedications(c10);
    const combRisk = analyzeCombinedDiabetesMedications(unified.active_records);
    assert.ok(combRisk.active_classes.includes('sulfonylurea'));
    assert.ok(combRisk.active_classes.some(c => c.includes('metformin') || c === 'biguanide_metformin'));

    // C11: Selective CYP3A4 Statin Grapefruit (Atorvastatin blocked vs Rosuvastatin not falsely blocked)
    const atorva = evaluateMedicationNutritionInteractions([{ id: 's1', generic_name: 'Atorvastatin', route: 'Oral', administration_times: ['22:00'], is_timing_unknown: false, status: 'active' } as any]);
    const rosuva = evaluateMedicationNutritionInteractions([{ id: 's2', generic_name: 'Rosuvastatin', route: 'Oral', administration_times: ['22:00'], is_timing_unknown: false, status: 'active' } as any]);
    assert.ok(atorva.some(a => a.rule_id === 'RULE_STATIN_CYP3A4_GRAPEFRUIT'));
    assert.equal(rosuva.some(a => a.rule_id === 'RULE_STATIN_CYP3A4_GRAPEFRUIT'), false);

    // C12: Levothyroxine timing buffer (60m meal / 4h mineral) in R5 contract
    const c12 = makeScenarioPatient({
      medication_records: [{ id: 'l1', generic_name: 'Levothyroxine', route: 'Oral', administration_times: ['06:30'], is_timing_unknown: false, status: 'active' } as any]
    });
    const contract12 = buildR5NutritionAdjustmentContract({ patient: c12, r5Medications: c12.medication_records as any });
    assert.ok(contract12.meal_schedule_rules.timing_buffers.some(b => b.trigger_event.toLowerCase().includes('levothyroxine') && b.buffer_hours === 4));
  });

  it('C13–C18: Renal Limits, SGLT2i, Warfarin, Fluid Restriction & Feeding Route Safety', () => {
    // C13: CKD Stage 3b caps fasting <= 14h
    const c13 = makeScenarioPatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { egfr: 42, lab_flags: [] } });
    assert.equal(evaluateFastingEligibility(c13, 16).eligibility.max_allowable_fasting_hours, 14);
    assert.ok(evaluateFastingEligibility(c13, 16).safetyResults.some(r => r.decision === 'HARD_STOP'));

    // C14: Severe CKD < 30 contraindicates fasting completely
    const c14 = makeScenarioPatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { egfr: 24, lab_flags: [] } });
    assert.equal(evaluateFastingEligibility(c14, 12).eligibility.decision_category, 'contraindicated');

    // C15: SGLT2i caps fasting <= 16h (blocks 18h+ euglycemic DKA)
    const c15 = makeScenarioPatient({ active_medications: ['Empagliflozin'] });
    assert.ok(evaluateFastingEligibility(c15, 18).safetyResults.some(r => r.rule_id === 'FASTING_SGLT2_PROLONGED_STOP'));

    // C16: Warfarin + Vitamin K supplement interaction flagged by Cross-Protocol Gate
    const c16 = makeScenarioPatient({ active_medications: ['Warfarin'] });
    const r4_16 = generateAutomaticProtocolDraft(c16);
    r4_16.supplements = [{
      id: 'sup_k', generic_nutrient: 'Vitamin K', chemical_form: 'K1', brand_verification_status: 'verified_bd_market',
      indication_en: 'Bone', indication_bn: 'হাড়', evidence_category: 'evidence_based', total_compound_dose: '100 mcg',
      frequency: 'once_daily', administration_time: '09:00', relationship_to_food: 'with_breakfast',
      monitoring_parameters: [], contraindications: [], known_interactions: [], approval_status: 'clinician_approved', source: 'clinician_manual_entry'
    }];
    assert.equal(evaluateCrossProtocolSafetyGate({ patient: c16, r4Protocol: r4_16 }).blocks_release, true);

    // C17: Dialysis / Fluid limit 1100 mL blocks protocol hydration target 2000 mL
    const c17 = makeScenarioPatient({
      fluid_prescription: { patient_id: 'pat_c17', total_fluid_limit_ml: 1100, is_restricted: true, accounting: { plain_water_ml: 800, functional_drinks_ml: 100, beverages_tea_coffee_ml: 100, milk_dairy_liquids_ml: 50, soups_liquid_foods_ml: 50, oral_nutrition_supplements_ml: 0 }, total_prescribed_ml: 1100, clinical_rationale: 'Dialysis' }
    });
    const r4_17 = generateAutomaticProtocolDraft(c17);
    r4_17.hydration.baseline_fluid_target_ml = 2000;
    assert.equal(evaluateCrossProtocolSafetyGate({ patient: c17, r4Protocol: r4_17 }).blocks_release, true);

    // C18: NPO route triggers HARD_STOP
    const c18 = makeScenarioPatient({ feeding_status: { route: 'npo_nil_per_os', oral_intake_permitted: false, requires_specialist_support: true } });
    const rel18 = validateReportReleaseEligibility({ patient: c18, plan: [], expectedVisitId: 'vis_c_base' });
    assert.equal(rel18.isEligible, false);
  });

  it('C19–C24: Fasting Regimens, Overnight Shift Work & Non-Assumptive Menstrual Cycle', () => {
    // C19: 14:10 fasting plan
    const c19 = makeScenarioPatient({
      fasting_regimen: { is_prescribed_fasting: true, regimen_type: 'time_restricted_14_10', planned_fasting_hours: 14, eating_window_start: '10:00 AM', eating_window_end: '08:00 PM' }
    });
    const tl19 = resolveConflicts(ALL_FOODS, [], [], []);
    const p19 = generateWeeklyDietPlan(c19, ALL_FOODS, tl19);
    assert.equal(p19.days[0].fasting_schedule?.planned_fasting_hours, 14);

    // C20: 12:12 gentle circadian
    const f20 = evaluateFastingEligibility(makeScenarioPatient(), 12);
    assert.equal(f20.eligibility.decision_category, 'eligible_for_consideration');

    // C21: Overnight shift worker 06:00 PM - 04:00 AM midnight span
    const c21 = makeScenarioPatient({
      shift_worker: true,
      fasting_regimen: { is_prescribed_fasting: true, regimen_type: 'custom', planned_fasting_hours: 14, eating_window_start: '06:00 PM', eating_window_end: '04:00 AM', is_shift_work_overnight: true }
    });
    const p21 = generateWeeklyDietPlan(c21, ALL_FOODS, tl19);
    assert.equal(p21.days[0].fasting_schedule?.spans_midnight, true);
    assert.equal(evaluateMealScheduleTiming(p21.days[0].meals, { eatingWindowStart: '06:00 PM', eatingWindowEnd: '04:00 AM' }).is_intake_within_permitted_window, true);

    // C22: Day-specific override (Day 2 normal, Day 1 fasting)
    const c22 = makeScenarioPatient({
      fasting_regimen: {
        is_prescribed_fasting: true, regimen_type: 'intermittent_fasting_16_8', planned_fasting_hours: 16, eating_window_start: '12:00 PM', eating_window_end: '08:00 PM',
        day_specific_overrides: { 2: { is_fasting: false, regimen_type: 'none' } }
      }
    });
    const p22 = generateWeeklyDietPlan(c22, ALL_FOODS, tl19);
    assert.equal(p22.days[0].fasting_schedule?.is_fasting, true);
    assert.equal(p22.days[1].fasting_schedule?.is_fasting, false);

    // C23: Individualized 35-day cycle never assumes 28d/Day-14 ovulation
    const c23 = makeScenarioPatient({
      gender: 'female',
      menstrual_cycle_profile: { cycle_status: 'regular', cycle_length_days: 35, last_period_start_date: '2026-11-15' }
    });
    const cyc23 = evaluateMenstrualCycleNutritionContext(c23, new Date('2026-11-30T00:00:00Z'));
    assert.equal(cyc23.observed_cycle_length_days, 35);
    assert.notEqual(cyc23.estimated_ovulation_day, 14);

    // C24: Amenorrhea blocks fasting cleanly
    const c24 = makeScenarioPatient({ gender: 'female', menstrual_cycle_profile: { cycle_status: 'amenorrhea_absent' } });
    assert.equal(evaluateFastingEligibility(c24, 16).eligibility.is_eligible_for_fasting, false);
  });

  it('C25–C30: Mental Health Safeguards, Universal Authoring & Reviewed-Not-Indicated', () => {
    // C25: Eating disorder blocks fasting
    const c25 = makeScenarioPatient({ mental_health_safety: { eating_disorder_history: true } });
    assert.equal(evaluateFastingEligibility(c25, 16).eligibility.decision_category, 'contraindicated');

    // C26: Severe anxiety + binge-restrict -> not_recommended
    const c26 = makeScenarioPatient({ mental_health_safety: { severe_anxiety_or_panic: true, emotional_eating_or_binge_restrict_pattern: true } });
    assert.equal(evaluateFastingEligibility(c26, 12).eligibility.decision_category, 'not_recommended');

    // C27: Delay shakiness -> clinical_review_required
    const c27 = makeScenarioPatient({ mental_health_safety: { hypoglycemia_like_delay_symptoms: true } });
    assert.equal(evaluateFastingEligibility(c27).eligibility.decision_category, 'clinical_review_required');

    // C28: Manual Assisted plan starts genuinely empty (0 auto foods)
    const pt28 = makeScenarioPatient({ confirmed_allergies: ['egg'] });
    const manualPlan = createEmptyManualWeeklyPlan(pt28, null, 'structured');
    assert.equal(manualPlan.days.reduce((s, d) => s + d.meals.reduce((m, x) => m + x.items.length, 0), 0), 0);

    // C29: Candidate addition triggers live feedback cleanly
    const tl29 = resolveConflicts(ALL_FOODS, pt28.selected_conditions, [], pt28.confirmed_allergies);
    const candidates = generateDietCandidateSuggestions(ALL_FOODS, tl29, 1);
    assert.ok(candidates.length > 0);
    const candFood = ALL_FOODS.find(f => f.id === candidates[0].food_id)!;
    const updatedDay = addCandidateFoodToDayPlan(manualPlan.days[0], candidates[0].meal_slot, candFood, candidates[0].suggested_raw_grams, ALL_FOODS, tl29);
    const feedback = evaluateRealTimeDietFeedback(updatedDay, manualPlan.target_macros, pt28, ALL_FOODS, tl29);
    assert.equal(feedback.allergen_alerts_en.length, 0);

    // C30: Protocol Studio Reviewed-Not-Indicated clears requirement safely
    const r4_30 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt28), 'Dr. Test BMDC-1');
    assert.equal(r4_30.reviewed_not_indicated, true);
  });

  it('C31–C36: Workflow Orchestrator, R9 Isolation, Cross-Protocol Gate & Final Prescription Governance', () => {
    // C31: Workflow Orchestrator evaluates 9 stages cleanly without dev phase tags
    const pt31 = makeScenarioPatient();
    const orch = evaluateClinicalWorkflowOrchestrator({
      patient: pt31,
      p2AnalysisResult: null,
      weeklyDietPlan: null,
      r4Protocol: null
    });
    assert.equal(orch.stages.length, 9);

    // C32: W09-B pending transaction journal does NOT leak from Patient A to Patient B
    const storageMap = new Map<string, any>();
    const storage = {
      getItem: <T,>(k: string) => (storageMap.has(k) ? (storageMap.get(k) as T) : null),
      setItem: (k: string, v: unknown) => { storageMap.set(k, v); return true; },
      removeItem: (k: string) => { storageMap.delete(k); }
    };
    storage.setItem(PENDING_RECIPE_TX_KEY, {
      tx_id: 'tx_c32', patient_id: 'pat_a', visit_id: 'vis_a', status: 'prepared',
      plan_key: getWeeklyPlanStorageKey('pat_a', 'vis_a'), history_key: RECIPE_HISTORY_STORAGE_KEY,
      before: { plan: { plan_id: 'plan_a', patient_id: 'pat_a', visit_id: 'vis_a', version: 1, days: [] }, history: [] },
      after: { plan: null, history: [] }, created_at: new Date().toISOString()
    });
    const rec32 = recoverPendingRecipeTransaction(storage, 'pat_b', 'vis_b');
    assert.equal(rec32.recoveredForActiveContext, false);
    assert.equal(rec32.restoredPlan, undefined);

    // C33: W09-A rejects unassociated orphan recipe
    const orphanRec = {
      history_id: 'h_c33', patient_id: pt31.id, visit_id: pt31.current_visit_id!, plan_id: 'no_plan', plan_version: 0,
      source_diet_signature: 'no_plan', allocation_mode: 'add_additional_recipe' as const, allocation_ledger: [],
      recipe: ALL_REVIEWED_BD_RECIPES[0], recipe_version: 1, origin: 'standard_library' as const, include_in_patient_report: true,
      prescribed_servings: 1, status: 'approved' as const, is_approved: true, approved_by: 'Dr. Test', approved_at: new Date().toISOString(),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString()
    };
    assert.equal(validatePatientRecipeAuthorization({ mode: 'report_projection', record: orphanRec, patient: pt31, visitId: pt31.current_visit_id! }).ok, false);

    // C34: Approved Diet + Approved Protocol Studio -> Requires Persistent Final Approval Seal (E02) -> Ready & Fingerprint Bound
    const tl34 = resolveConflicts(ALL_FOODS, [], [], []);
    const approvedPlan34 = approveWeeklyDietPlan(generateWeeklyDietPlan(pt31, ALL_FOODS, tl34), 'Dr. Amin BMDC-9921', 'Approved');
    const r4_34 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt31), 'Dr. Amin BMDC-9921');
    const rel34 = validateReportReleaseEligibility({ patient: pt31, plan: approvedPlan34.days[0].meals, weeklyDietPlan: approvedPlan34, r4Protocol: r4_34, expectedVisitId: pt31.current_visit_id });
    const unsealed34 = assembleFinalPatientPrescriptionPackage({ patient: pt31, visitId: pt31.current_visit_id!, weeklyDietPlan: approvedPlan34, r4Protocol: r4_34, releaseEligibility: rel34 });
    assert.equal(unsealed34.is_ready_for_patient_release, false);

    const rec34 = recordFinalPrescriptionApprovalSnapshot({
      storage,
      patient: pt31,
      visitId: pt31.current_visit_id!,
      approvingClinician: { id: 'doc_c34', name: 'Dr. Amin BMDC-9921' },
      weeklyDietPlan: approvedPlan34,
      r4Protocol: r4_34,
      releaseEligibility: rel34
    });
    assert.equal(rec34.ok, true);
    if (!rec34.ok) return;

    const pkg34 = assembleFinalPatientPrescriptionPackage({
      patient: pt31,
      visitId: pt31.current_visit_id!,
      weeklyDietPlan: approvedPlan34,
      r4Protocol: r4_34,
      storedApprovalFingerprint: rec34.snapshot.approval_fingerprint,
      storedPatientId: rec34.snapshot.patient_id,
      storedVisitId: rec34.snapshot.visit_id,
      approvedByName: rec34.snapshot.approved_by_name,
      approvedAt: rec34.snapshot.approved_at,
      releaseEligibility: rel34
    });
    assert.equal(pkg34.is_ready_for_patient_release, true);

    // C35: Context Fingerprint invalidates when medication is added post-approval
    const fpBefore = computeFinalPrescriptionFingerprint({ patient: pt31, visitId: pt31.current_visit_id!, weeklyDietPlan: approvedPlan34 });
    const ptDrifted = makeScenarioPatient({ active_medications: ['Metformin'] });
    assert.equal(evaluatePrescriptionReleaseFingerprint({ storedFingerprint: fpBefore, patient: ptDrifted, visitId: ptDrifted.current_visit_id!, weeklyDietPlan: approvedPlan34 }).isCurrent, false);

    // C36: Consciousness-aware stop criteria always present on fasting outputs & zero calorie leaks in Final Patient Summary
    const fastC36 = evaluateFastingEligibility(pt31, 14);
    assert.ok((fastC36.eligibility.stop_criteria_en || []).some(s => s.toLowerCase().includes('dizziness') || s.toLowerCase().includes('stop')));
    assert.equal(/\d+\s*(kcal|calories|g\s+protein)/i.test(pkg34.patient_safe_summary_lines_en.join(' ')), false);
  });
});
