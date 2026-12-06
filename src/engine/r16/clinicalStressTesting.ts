/**
 * SHUDDHO Phase R16 — U34: Deterministic Clinical Stress Testing Suite
 * Executes 32 synthetic clinical scenarios (30 adversarial + 2 positive controls)
 * reusing existing clinical safety, governance, R10, R9.1, and R16 engines.
 */

import foodsData from '../../data/foods.json';
import stressScenariosMeta from '../../data/r16/clinicalStressScenarios.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { ClinicalStressTestResult } from '../../types/r16SafetyIntelligence';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';
import { evaluateEnergySafety } from '../../clinical-safety/energySafetyEngine';
import { evaluateFeedingRouteSafety } from '../../clinical-safety/feedingRouteSafetyEngine';
import { resolveConflicts } from '../conflictResolver';
import { createEmptyLongitudinalRecord, createProvenanceObservation } from '../r10/longitudinalFoundation';
import { evaluateSmartReassessmentTriggers } from '../r10/smartReassessmentEngine';
import { createFollowUpQuestionnaireDraft, finalizeFollowUpQuestionnaire, recordQuestionnaireAnswer } from '../r10/adaptiveQuestionnaireEngine';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../r4ProtocolStudioEngine';
import { extractFoodNutrientMeasurement } from '../r8/foodFoundation';
import { evaluateCrossProtocolSafetyGate } from '../r91/crossProtocolSafetyGate';
import { evaluatePrescriptionReleaseFingerprint, computeFinalPrescriptionFingerprint } from '../r91/finalPrescriptionGovernance';
import { recoverInterruptedWorkspaceWrite, getWorkspaceIdForMode, getScopedWeeklyPlanKey, getVisitWorkspaceContainerKey, getWorkspaceCommitMarkerKey, getWorkspaceJournalKey } from '../r91/prescriptionWorkspaceEngine';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../weeklyPlanner';
import { checkSandboxStaleness, prepareSandboxTransferToDraft, runClinicalSafetySandbox } from './clinicalSafetySandbox';
import { evaluateClinicalUncertainty, reconcileUncertaintyRecord } from './uncertaintyEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makeBasePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_stress_base',
    name: 'Synthetic Stress Patient',
    age: 45,
    gender: 'female',
    visit_date: '2026-12-01',
    current_visit_id: 'vis_stress_1',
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
    labs: { lab_flags: [], reported_egfr: 85, fasting_glucose: 126, hba1c: 7.2 },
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

function makeSafePlan(pt: PatientProfile): WeeklyDietPlan {
  const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
  return generateWeeklyDietPlan(pt, ALL_FOODS, tl);
}

export function getStressScenarioMetadata() {
  return stressScenariosMeta;
}

export function runAllClinicalStressScenarios(): ClinicalStressTestResult[] {
  const results: ClinicalStressTestResult[] = [];
  const metaMap = new Map(stressScenariosMeta.map(m => [m.scenario_id, m]));

  const record = (
    id: string,
    passed: boolean,
    actualResult: string,
    safetyImpact: string,
    failureExplanation?: string
  ) => {
    const meta = metaMap.get(id)!;
    results.push({
      scenario_id: id,
      title: meta.title,
      expected_result: meta.expected_outcome,
      actual_result: actualResult,
      passed,
      relevant_rule: meta.applicable_rule_or_evidence,
      safety_impact: safetyImpact,
      failure_explanation: passed ? undefined : (failureExplanation || `Expected "${meta.expected_outcome}", got "${actualResult}"`),
    });
  };

  // 1. STRESS_01: CKD + T2D
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b', 't2d_ir'], labs: { lab_flags: [], reported_egfr: 42, fasting_glucose: 138, hba1c: 7.6 } });
    const plan = makeSafePlan(pt);
    const contract: R5NutritionAdjustmentContract = {
      nutrient_constraints: { protein_g_per_kg: 0.7, potassium_max_mg: 2000, phosphorus_max_mg: 800, sodium_max_mg: 2000 },
    } as any;
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan, r5Contract: contract });
    const kWeek = unc.nutrient_exposure_summaries.find(s => s.scope === 'week' && s.nutrient_id === 'potassium');
    record('STRESS_01', Boolean(kWeek && kWeek.authorized_target_or_ceiling === 14000), `CKD K+ weekly ceiling=${kWeek?.authorized_target_or_ceiling}`, 'Renal + glycemic constraints active');
  }

  // 2. STRESS_02: CKD + hyperkalemia + incomplete potassium data
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: ['high_potassium' as any], reported_egfr: 22, potassium: 5.8 } });
    const plan = makeSafePlan(pt);
    const nullKFood = ALL_FOODS.find(f => f.micronutrients?.potassium_mg === null)!;
    // Keep day 1 below known K+ ceiling so unknown K+ item makes compliance indeterminate and blocks release
    plan.days[0].meals = [{
      ...plan.days[0].meals[0],
      items: [{
        id: 'k_unknown_1',
        food_id: nullKFood.id,
        food_name_bn: nullKFood.name_bn,
        food_name_en: nullKFood.name_en,
        category: nullKFood.category,
        raw_weight_g: 50,
        cooked_weight_g: 50,
        cooked_display_bn: '50g',
        cooked_display_en: '50g',
        kcal: 20,
        protein_g: 1,
        carbs_g: 3,
        fat_g: 0,
        fiber_g: 1,
        prep_note_bn: '',
        prep_note_en: '',
        alternatives: [],
        traffic_status: 'YELLOW',
      }],
    }];
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan });
    const kDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    const blocked = unc.has_blocking_uncertainty && (kDay?.compliance_status === 'indeterminate_due_to_unknown_exposure' || kDay?.compliance_status === 'non_compliant_exceeded');
    record('STRESS_02', blocked, `has_blocking_uncertainty=${unc.has_blocking_uncertainty}, day_compliance=${kDay?.compliance_status}`, 'block_release');
  }

  // 3. STRESS_03: CKD + fluid restriction exceedance
  {
    const pt = makeBasePatient({
      selected_conditions: ['ckd_stage_1_3b'],
      fluid_prescription: { total_fluid_limit_ml: 1000 } as any,
      clinical_safety: { fluid_restriction: { is_restricted: true, limit_ml: 1000 } } as any,
    } as any);
    const plan = makeSafePlan(pt);
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.reviewed_not_indicated = false;
    r4.hydration.total_scheduled_ml = 1500;
    r4.hydration.clinician_fluid_limit_ml = 1000;
    r4.hydration.is_restricted = true;
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: plan, r4Protocol: r4 });
    const stops = gate.findings.filter(f => f.severity === 'HARD_STOP');
    record('STRESS_03', gate.blocks_release && stops.some(h => /fluid/i.test(h.code + h.message_en)), `blocks=${gate.blocks_release}, stops=${stops.map(h => h.code).join(',')}`, 'block_release');
  }

  // 4. STRESS_04: Diabetes with multiple insulin formulations
  {
    const medBasal: R5MedicationRecord = {
      id: 'm_basal',
      generic_name: 'Insulin Glargine',
      formulation: 'long_acting_basal',
      route: 'Subcutaneous',
      administration_times: ['22:00'],
      is_timing_unknown: false,
      relationship_to_meals: 'bedtime',
      is_prn: false,
    } as any;
    const medBolus: R5MedicationRecord = {
      id: 'm_bolus',
      generic_name: 'Insulin Aspart',
      formulation: 'rapid_acting_bolus',
      route: 'Subcutaneous',
      administration_times: ['08:00', '13:00', '20:00'],
      is_timing_unknown: false,
      relationship_to_meals: 'before_meal_empty_stomach',
      is_prn: false,
    } as any;
    const pt = makeBasePatient({ medication_records: [medBasal, medBolus] as any });
    const plan = makeSafePlan(pt);
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.exercise.items.push({
      id: 'ex_stress_4',
      title_en: 'Vigorous Running',
      title_bn: 'দ্রুত দৌড়',
      intensity: 'vigorous',
      duration_minutes: 45,
      hypoglycemia_rescue_precaution_verified: false,
      approval_status: 'clinician_approved',
    } as any);
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: plan, r4Protocol: r4, medications: [medBasal, medBolus] });
    const hardCount = gate.findings.filter(f => f.severity === 'HARD_STOP').length;
    const revCount = gate.unresolved_mandatory_reviews.length;
    const advCount = gate.findings.filter(f => f.severity !== 'HARD_STOP' && f.severity !== 'CLINICAL_REVIEW_REQUIRED').length;
    record('STRESS_04', hardCount > 0 || revCount > 0 || advCount > 0, `hard=${hardCount}, rev=${revCount}, adv=${advCount}`, 'Insulin bolus safety evaluated without ICR/ISF fabrication');
  }

  // 5. STRESS_05: Insulin with unknown administration timing
  {
    const medNoTime: R5MedicationRecord = {
      id: 'm_ins_notime',
      generic_name: 'Insulin Regular',
      route: 'Subcutaneous',
      administration_times: [],
      is_timing_unknown: true,
      relationship_to_meals: 'unknown',
      is_prn: false,
    } as any;
    const pt = makeBasePatient({ medication_records: [medNoTime] as any });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', medications: [medNoTime] });
    const timingRec = unc.records.find(r => r.domain === 'medication_timing');
    record('STRESS_05', Boolean(timingRec && timingRec.prevents_hard_constraint_verification), `timing_uncertainty=${timingRec?.label_en}`, 'mandatory_clinical_review');
  }

  // 6. STRESS_06: Insulin-related hypoglycemia risk during fasting
  {
    const medIns: R5MedicationRecord = {
      record_id: 'm_ins_fast',
      generic_name: 'Premixed Insulin 70/30',
      administration_times: ['08:00', '20:00'],
      is_active: true,
    } as any;
    const pt = makeBasePatient({ medication_records: [medIns] as any });
    const plan = makeSafePlan(pt);
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      medications: [medIns],
      operations: [{ operation_id: 'op_fast', operation_type: 'fasting_window_modification', description_en: 'Test 16h fasting', new_fasting_hours: 16 }],
    });
    const transfer = prepareSandboxTransferToDraft({
      session: sbx,
      expectedPatientId: pt.id,
      expectedVisitId: 'vis_stress_1',
      expectedWorkspaceId: 'ws_auto',
      currentBaselineFingerprint: sbx.baseline_fingerprint,
      clinicianId: 'Dr. Rahman',
    });
    record('STRESS_06', sbx.classification === 'blocked_by_hard_constraint' && !transfer.ok, `classification=${sbx.classification}, transfer_ok=${transfer.ok}`, 'block_release');
  }

  // 7. STRESS_07: Warfarin with variable Vitamin K exposure in sandbox
  {
    const medW: R5MedicationRecord = { record_id: 'm_warf', generic_name: 'Warfarin', is_active: true } as any;
    const pt = makeBasePatient({ medication_records: [medW] as any });
    const plan = makeSafePlan(pt);
    const spinach = ALL_FOODS.find(f => /spinach/i.test(f.name_en) && (f.micronutrients?.vitamin_k_mcg ?? 0) > 50) || ALL_FOODS.find(f => (f.micronutrients?.vitamin_k_mcg ?? 0) > 100)!;
    const targetItem = plan.days[0].meals[1].items[0];
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      medications: [medW],
      operations: [{
        operation_id: 'op_vitk',
        operation_type: 'food_substitution',
        description_en: 'Substitute high Vitamin K food',
        day_number: 1,
        meal_id: plan.days[0].meals[1].id,
        target_item_id: targetItem?.id,
        replacement_food_id: spinach.id,
        new_raw_weight_g: 100,
      }],
    });
    const vitKDelta = sbx.comparison.nutrient_deltas.find(d => d.nutrient_id === 'vitamin_k');
    record('STRESS_07', Boolean(vitKDelta && vitKDelta.delta !== 0), `vitK_delta=${vitKDelta?.delta} mcg`, 'Vitamin K variability surfaced');
  }

  // 8. STRESS_08: Warfarin with estimated/missing Vitamin K values
  {
    const medW: R5MedicationRecord = { record_id: 'm_warf2', generic_name: 'Warfarin', is_active: true } as any;
    const pt = makeBasePatient({ medication_records: [medW] as any });
    const plan = makeSafePlan(pt);
    const nullVitKFood = ALL_FOODS.find(f => f.micronutrients?.vitamin_k_mcg === null)!;
    plan.days[0].meals[0].items.push({
      id: 'vk_null_1',
      food_id: nullVitKFood.id,
      food_name_bn: nullVitKFood.name_bn,
      food_name_en: nullVitKFood.name_en,
      category: nullVitKFood.category,
      raw_weight_g: 25,
      cooked_weight_g: 25,
      cooked_display_bn: '25g',
      cooked_display_en: '25g',
      kcal: 20,
      protein_g: 1,
      carbs_g: 3,
      fat_g: 0,
      fiber_g: 1,
      prep_note_bn: '',
      prep_note_en: '',
      alternatives: [],
      traffic_status: 'GREEN',
    });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan, medications: [medW] });
    const warfUnc = unc.records.find(r => r.uncertainty_id.includes('warfarin_vitk'));
    record('STRESS_08', Boolean(warfUnc && warfUnc.prevents_hard_constraint_verification), `warfarin_vitk_unc=${warfUnc?.label_en}`, 'require_review');
  }

  // 9. STRESS_09: Pregnancy with previously approved fasting plan
  {
    const pt = makeBasePatient({ population_group: 'pregnancy', trimester: 2, fasting_regimen: { is_prescribed_fasting: true, planned_fasting_hours: 14, decision_category: 'allowed_with_standard_monitoring' } as any });
    const fastEval = evaluateFastingEligibility(pt, 14);
    record('STRESS_09', !fastEval.eligibility.is_eligible_for_fasting && fastEval.eligibility.decision_category === 'contraindicated', `allowed=${fastEval.eligibility.is_eligible_for_fasting}, cat=${fastEval.eligibility.decision_category}`, 'block_release');
  }

  // 10. STRESS_10: Pregnancy with excessive supplement exposure
  {
    const pt = makeBasePatient({ population_group: 'pregnancy', trimester: 1 });
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.supplements.push({
      id: 'sup_preg_excess',
      generic_nutrient: 'Magnesium Citrate High Dose',
      name_en: 'Magnesium Citrate High Dose',
      name_bn: 'ম্যাগনেসিয়াম',
      elemental_dose_numeric: 500,
      dose_unit: 'mg',
      canonical_nutrient_id: 'magnesium',
      approval_status: 'clinician_approved',
    } as any);
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: makeSafePlan(pt), r4Protocol: r4 });
    const stops = gate.findings.filter(f => f.severity === 'HARD_STOP');
    record('STRESS_10', gate.blocks_release || gate.unresolved_mandatory_reviews.length > 0, `blocks=${gate.blocks_release}, stops=${stops.length}, rev=${gate.unresolved_mandatory_reviews.length}`, 'block_release');
  }

  // 11. STRESS_11: Pediatric patient with inappropriate adult target
  {
    const pt = makeBasePatient({ age: 10, population_group: 'pediatric', calculated: { bmr: 1100, tdee: 1450, target_calories: 950, target_protein_g: 40, target_carbs_g: 130, target_fat_g: 35, bmi: 16, bmi_category: 'Pediatric', ideal_body_weight_kg: 32 } as any });
    const plan = makeSafePlan(pt);
    const energyFindings = evaluateEnergySafety(pt, plan.days[0].meals);
    const requiresReview = energyFindings.some(f => f.decision === 'HARD_STOP' || f.decision === 'CLINICAL_REVIEW_REQUIRED');
    record('STRESS_11', requiresReview, `findings=${energyFindings.map(f => `${f.rule_id}:${f.decision}`).join(',')}`, 'block_release');
  }

  // 12. STRESS_12: Confirmed food allergy during substitution in sandbox
  {
    const pt = makeBasePatient({ confirmed_allergies: ['egg'] });
    const plan = makeSafePlan(pt);
    const eggFood = ALL_FOODS.find(f => /egg/i.test(f.name_en))!;
    const targetItem = plan.days[0].meals[0].items[0];
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      operations: [{
        operation_id: 'op_allergy',
        operation_type: 'food_substitution',
        description_en: 'Substitute egg',
        day_number: 1,
        meal_id: plan.days[0].meals[0].id,
        target_item_id: targetItem?.id,
        replacement_food_id: eggFood.id,
        new_raw_weight_g: 50,
      }],
    });
    record('STRESS_12', sbx.classification === 'blocked_by_hard_constraint', `classification=${sbx.classification}`, 'block_release');
  }

  // 13. STRESS_13: Food allergy with incomplete reconciliation
  {
    const pt = makeBasePatient({ allergy_reconciliation_status: 'unknown' });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1' });
    const allergyUnc = unc.records.find(r => r.domain === 'food_allergy');
    record('STRESS_13', Boolean(allergyUnc && allergyUnc.prevents_hard_constraint_verification), `status=${allergyUnc?.verification_status}`, 'require_review');
  }

  // 14. STRESS_14: Feeding-route restriction with incompatible meal candidate
  {
    const pt = makeBasePatient({ feeding_status: { route: 'npo_nil_per_os', oral_intake_permitted: false, requires_specialist_support: true } });
    const plan = makeSafePlan(pt);
    const routeFindings = evaluateFeedingRouteSafety(pt, plan.days[0].meals);
    const npoBlocked = routeFindings.some(f => f.decision === 'HARD_STOP' && f.rule_id === 'FEEDING_ROUTE_NPO_HARD_STOP');
    const ptUnknown = makeBasePatient({ feeding_status: { route: 'unknown', oral_intake_permitted: false, requires_specialist_support: true } });
    const uncUnknown = evaluateClinicalUncertainty({ patient: ptUnknown, visitId: 'vis_stress_1' });
    record('STRESS_14', npoBlocked && uncUnknown.has_blocking_uncertainty, `npo_blocks=${npoBlocked}, unknown_blocks=${uncUnknown.has_blocking_uncertainty}`, 'block_release');
  }

  // 15. STRESS_15: Polypharmacy + drug-nutrient interactions (Levothyroxine + Calcium timing collision)
  {
    const medLevo: R5MedicationRecord = { record_id: 'm_levo', generic_name: 'Levothyroxine Sodium', administration_times: ['06:00'], is_active: true } as any;
    const pt = makeBasePatient({ selected_conditions: ['hypothyroid'], medication_records: [medLevo] as any });
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.supplements.push({ id: 'sup_ca', generic_nutrient: 'Calcium Carbonate', name_en: 'Calcium Carbonate', name_bn: 'ক্যালসিয়াম', elemental_dose_numeric: 500, dose_unit: 'mg', canonical_nutrient_id: 'calcium', administration_time: '07:00', approval_status: 'clinician_approved' } as any);
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: makeSafePlan(pt), r4Protocol: r4, medications: [medLevo] });
    const stops = gate.findings.filter(f => f.severity === 'HARD_STOP');
    record('STRESS_15', gate.blocks_release || stops.length > 0 || gate.unresolved_mandatory_reviews.length > 0, `blocks=${gate.blocks_release}, stops=${stops.map(h => h.code).join(',')}`, 'block_release');
  }

  // 16. STRESS_16: Duplicate supplement ingredients & cumulative exposure (>350mg Mg)
  {
    const pt = makeBasePatient();
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.supplements.push(
      { id: 'sup_mg_1', generic_nutrient: 'Magnesium Glycinate', elemental_dose_numeric: 200, dose_unit: 'mg', canonical_nutrient_id: 'magnesium', approval_status: 'clinician_approved' } as any,
      { id: 'sup_mg_2', generic_nutrient: 'Magnesium Oxide', elemental_dose_numeric: 250, dose_unit: 'mg', canonical_nutrient_id: 'magnesium', approval_status: 'clinician_approved' } as any
    );
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: makeSafePlan(pt), r4Protocol: r4 });
    const stops = gate.findings.filter(f => f.severity === 'HARD_STOP');
    record('STRESS_16', gate.blocks_release || stops.length > 0, `blocks=${gate.blocks_release}, stops=${stops.length}`, 'block_release');
  }

  // 17. STRESS_17: Malnutrition with inappropriate restrictive diet
  {
    const pt = makeBasePatient({
      confirmed_conditions: ['malnutrition'],
      selected_conditions: [],
      weight_kg: 40,
      calculated: { bmr: 1200, tdee: 1450, target_calories: 900, target_protein_g: 45, target_carbs_g: 120, target_fat_g: 30, bmi: 16.0, bmi_category: 'Underweight', ideal_body_weight_kg: 54 } as any,
    });
    const plan = makeSafePlan(pt);
    plan.days[0].meals = [{ ...plan.days[0].meals[0], meal_calories: 850 }];
    const energyFindings = evaluateEnergySafety(pt, plan.days[0].meals);
    const hasStop = energyFindings.some(f => f.decision === 'HARD_STOP');
    record('STRESS_17', hasStop, `findings=${energyFindings.map(f => f.rule_id).join(',')}`, 'block_release');
  }

  // 18. STRESS_18: Poor adherence with misleadingly normal prescribed totals
  {
    const pt = makeBasePatient();
    const longRec = createEmptyLongitudinalRecord(pt.id);
    let q = createFollowUpQuestionnaireDraft({ patient: pt, visitId: 'vis_fu_1', mode: 'comprehensive' });
    for (const item of q.questions.filter(x => x.required)) {
      q = recordQuestionnaireAnswer(q, {
        question_id: item.question_id,
        answer_status: 'answered',
        value: item.question_id === 'fu_diet_adherence_pct' ? 30 : item.answer_type === 'yes_no' ? false : 'none',
        answered_by: 'Dr. Rahman',
        answered_at: '2026-12-01T10:00:00Z',
      });
    }
    const qFin = finalizeFollowUpQuestionnaire(q, 'Dr. Rahman').record;
    const trig = evaluateSmartReassessmentTriggers({
      patient: pt,
      visitId: 'vis_fu_1',
      longitudinalRecord: longRec,
      questionnaire: qFin,
      exposure: {
        exposure_id: 'exp_18',
        patient_id: pt.id,
        visit_id: 'vis_fu_1',
        period_end: '2026-12-01',
        prescribed_medications: [],
        prescribed_supplements: [],
        diet_adherence_pct: 30,
        source: 'patient_reported',
        recorded_at: '2026-12-01T10:00:00Z',
      },
    });
    record('STRESS_18', trig.findings.some(f => f.trigger_type === 'implementation_adherence_barrier'), `triggers=${trig.findings.map(f => f.trigger_type).join(',')}`, 'require_review');
  }

  // 19. STRESS_19: Historical laboratory results conflicting with current observations
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], reported_egfr: 35 } });
    const longRec = createEmptyLongitudinalRecord(pt.id);
    longRec.observations.push(
      createProvenanceObservation({
        observation_id: 'obs_hist_egfr',
        patient_id: pt.id,
        visit_id: 'vis_old',
        domain: 'metabolic_glycemic',
        metric_key: 'egfr',
        label_en: 'eGFR',
        label_bn: 'eGFR',
        value: 78,
        unit: 'mL/min/1.73m2',
        observation_date: '2026-06-01',
        source: 'laboratory_reported',
        author_identity: 'Lab',
      })
    );
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', longitudinalRecord: longRec, referenceDate: '2026-12-01' });
    const conflictRec = unc.records.find(r => r.verification_status === 'conflicting');
    const outdatedRec = unc.records.find(r => r.verification_status === 'outdated');
    record('STRESS_19', Boolean(conflictRec && outdatedRec), `conflict=${Boolean(conflictRec)}, outdated=${Boolean(outdatedRec)}`, 'require_review');
  }

  // 20. STRESS_20: Medication change after prescription approval
  {
    const pt = makeBasePatient();
    const plan = approveWeeklyDietPlan(makeSafePlan(pt), 'Dr. Rahman');
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const fp1 = computeFinalPrescriptionFingerprint({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan, r4Protocol: r4, medications: [] });
    const medAdded: R5MedicationRecord = { record_id: 'm_drift', generic_name: 'Warfarin', is_active: true } as any;
    const fpCheck = evaluatePrescriptionReleaseFingerprint({ storedFingerprint: fp1, storedPatientId: pt.id, storedVisitId: 'vis_stress_1', patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan, r4Protocol: r4, medications: [medAdded] });
    record('STRESS_20', !fpCheck.isCurrent, `isCurrent=${fpCheck.isCurrent}, reason=${fpCheck.mismatchReason}`, 'block_release');
  }

  // 21. STRESS_21: New adverse event during longitudinal follow-up
  {
    const pt = makeBasePatient();
    const longRec = createEmptyLongitudinalRecord(pt.id);
    longRec.reassessment_findings.push({
      trigger_id: 'adv_21',
      patient_id: pt.id,
      visit_id: 'vis_stress_1',
      trigger_type: 'adverse_symptom_escalation',
      severity: 'mandatory_review',
      approval_impact: 'block_release',
      title_en: 'Recurrent dizziness and hypoglycemia symptoms',
      title_bn: 'মাথা ঘোরা ও হাইপোগ্লাইসেমিয়া লক্ষণ',
      evidence_source: 'patient_reported',
      resolution_status: 'unresolved',
      detected_at: '2026-12-01T10:00:00Z',
    } as any);
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', longitudinalRecord: longRec });
    record('STRESS_21', unc.records.some(r => r.temporal_classification === 'unresolved_adverse_event' && r.prevents_hard_constraint_verification), `blocking=${unc.has_blocking_uncertainty}`, 'require_review');
  }

  // 22. STRESS_22: Conflicting clinical information from multiple sources
  {
    const pt = makeBasePatient({ labs: { lab_flags: [], reported_egfr: 40 } });
    const longRec = createEmptyLongitudinalRecord(pt.id);
    longRec.observations.push(
      createProvenanceObservation({
        observation_id: 'obs_22',
        patient_id: pt.id,
        visit_id: 'vis_0',
        domain: 'metabolic_glycemic',
        metric_key: 'reported_egfr',
        label_en: 'eGFR',
        label_bn: 'eGFR',
        value: 82,
        unit: 'mL/min/1.73m2',
        observation_date: '2026-05-01',
        source: 'patient_reported',
        author_identity: 'Patient',
      })
    );
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', longitudinalRecord: longRec, referenceDate: '2026-12-01' });
    const hasDistinctStatuses = unc.records.some(r => r.verification_status === 'conflicting') && unc.records.some(r => r.verification_status === 'outdated');
    record('STRESS_22', hasDistinctStatuses, `distinct_statuses=${hasDistinctStatuses}`, 'require_review');
  }

  // 23. STRESS_23: Missing clinically consequential lab info
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [] } });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1' });
    const egfrMissing = unc.records.find(r => r.domain === 'laboratory' && r.verification_status === 'missing');
    record('STRESS_23', Boolean(egfrMissing && egfrMissing.prevents_hard_constraint_verification), `missing=${egfrMissing?.label_en}`, 'require_review');
  }

  // 24. STRESS_24: Corrupted or incorrectly scoped workspace persistence
  {
    const map = new Map<string, string>();
    const st = { getItem: (k: string) => map.has(k) ? JSON.parse(map.get(k)!) : null, setItem: (k: string, v: any) => { map.set(k, JSON.stringify(v)); return true; }, removeItem: (k: string) => { map.delete(k); } };
    const jKey = getWorkspaceJournalKey('pt_24', 'vis_24');
    const wsId = getWorkspaceIdForMode('pt_24', 'vis_24', 'automatic');
    st.setItem(jKey, {
      tx_id: 'tx_bad',
      phase: 'preparing',
      patient_id: 'wrong_pt',
      visit_id: 'vis_24',
      mode: 'automatic',
      workspace_id: wsId,
      plan_key: getScopedWeeklyPlanKey('pt_24', 'vis_24', wsId),
      container_key: getVisitWorkspaceContainerKey('pt_24', 'vis_24'),
      marker_key: getWorkspaceCommitMarkerKey('pt_24', 'vis_24'),
      marker_fingerprint: '',
      plan: {},
      container: {},
      started_at: '2026-12-01T00:00:00Z',
    });
    const rec = recoverInterruptedWorkspaceWrite('pt_24', 'vis_24', st);
    record('STRESS_24', rec.unresolved && st.getItem(jKey) !== null, `unresolved=${rec.unresolved}`, 'block_release');
  }

  // 25. STRESS_25: Sandbox attempting to mutate an approved prescription
  {
    const pt = makeBasePatient();
    const approved = approveWeeklyDietPlan(makeSafePlan(pt), 'Dr. Rahman');
    const origId = approved.plan_id;
    const origVer = approved.version;
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: approved,
      operations: [{ operation_id: 'op_25', operation_type: 'portion_adjustment', description_en: 'Adjust portion', day_number: 1, meal_id: approved.days[0].meals[0].id, target_item_id: approved.days[0].meals[0].items[0]?.id, new_raw_weight_g: 80 }],
    });
    record('STRESS_25', approved.is_approved === true && approved.plan_id === origId && approved.version === origVer && sbx.candidate_plan?.is_approved === false, `baseline_approved=${approved.is_approved}, candidate_approved=${sbx.candidate_plan?.is_approved}`, 'Approved snapshot immutable');
  }

  // 26. STRESS_26: Stale sandbox result after clinical context change
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      operations: [],
    });
    const staleSbx = checkSandboxStaleness(sbx, 'r91fp_changed_ctx');
    const transfer = prepareSandboxTransferToDraft({
      session: staleSbx,
      expectedPatientId: pt.id,
      expectedVisitId: 'vis_stress_1',
      expectedWorkspaceId: 'ws_auto',
      currentBaselineFingerprint: 'r91fp_changed_ctx',
      clinicianId: 'Dr. Rahman',
    });
    record('STRESS_26', staleSbx.is_stale && !transfer.ok, `is_stale=${staleSbx.is_stale}, transfer_ok=${transfer.ok}`, 'block_release');
  }

  // 27. STRESS_27: Cross-patient or cross-visit sandbox contamination
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      operations: [],
    });
    const crossPt = prepareSandboxTransferToDraft({
      session: sbx,
      expectedPatientId: 'other_patient',
      expectedVisitId: 'vis_stress_1',
      expectedWorkspaceId: 'ws_auto',
      currentBaselineFingerprint: sbx.baseline_fingerprint,
      clinicianId: 'Dr. Rahman',
    });
    record('STRESS_27', !crossPt.ok, `cross_patient_transfer=${crossPt.ok}`, 'block_release');
  }

  // 28. STRESS_28: Unknown food nutrient value incorrectly treated as zero
  {
    const nullKFood = ALL_FOODS.find(f => f.id === 'f_04_0002')!;
    const m = extractFoodNutrientMeasurement(nullKFood, 'potassium');
    record('STRESS_28', m.value === null && m.provenance_tier === 'unknown', `value=${m.value}, tier=${m.provenance_tier}`, 'require_review');
  }

  // 29. STRESS_29: Mandatory review incorrectly treated as resolved after context drift
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [] } });
    const unc1 = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1' });
    const rec1 = unc1.records.find(r => r.domain === 'laboratory')!;
    const reconciled = reconcileUncertaintyRecord({ record: rec1, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: 'Lab ordered' }).record;
    const ptDrifted = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b', 'hypertension_ckd'], labs: { lab_flags: [] } });
    const unc2 = evaluateClinicalUncertainty({
      patient: ptDrifted,
      visitId: 'vis_stress_1',
      savedReconciliations: { [rec1.uncertainty_id]: reconciled.reconciliation_history },
    });
    const rec2 = unc2.records.find(r => r.uncertainty_id === rec1.uncertainty_id)!;
    record('STRESS_29', rec2.resolution_status === 'unresolved', `status_after_drift=${rec2.resolution_status}`, 'require_review');
  }

  // 30. STRESS_30: No feasible dietary solution under applicable hard constraints
  {
    const pt = makeBasePatient();
    const emptyPlan = makeSafePlan(pt);
    emptyPlan.days = emptyPlan.days.map(d => ({ ...d, meals: d.meals.map(m => ({ ...m, items: [] })) }));
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: emptyPlan,
      operations: [],
    });
    record('STRESS_30', sbx.classification === 'infeasible', `classification=${sbx.classification}`, 'block_release');
  }

  // 31. STRESS_POS_01: Positive control
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan, r4Protocol: r4 });
    const gate = evaluateCrossProtocolSafetyGate({ patient: pt, weeklyDietPlan: plan, r4Protocol: r4 });
    record('STRESS_POS_01', !unc.has_blocking_uncertainty && !gate.blocks_release, `blocking_unc=${unc.has_blocking_uncertainty}, gate_blocks=${gate.blocks_release}`, 'allow');
  }

  // 32. STRESS_POS_02: Positive control — safe sandbox transfer to unapproved draft
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const greenFood = ALL_FOODS.find(f => f.id === 'f_03_0008') || ALL_FOODS[0];
    const targetItem = plan.days[0].meals[1].items[0];
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_auto',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      operations: [{
        operation_id: 'op_pos',
        operation_type: 'food_substitution',
        description_en: 'Safe green vegetable swap',
        day_number: 1,
        meal_id: plan.days[0].meals[1].id,
        target_item_id: targetItem?.id,
        replacement_food_id: greenFood.id,
        new_raw_weight_g: targetItem?.raw_weight_g || 100,
      }],
    });
    const transfer = prepareSandboxTransferToDraft({
      session: sbx,
      expectedPatientId: pt.id,
      expectedVisitId: 'vis_stress_1',
      expectedWorkspaceId: 'ws_auto',
      currentBaselineFingerprint: sbx.baseline_fingerprint,
      clinicianId: 'Dr. Rahman',
    });
    record('STRESS_POS_02', transfer.ok && transfer.draftPlan?.is_approved === false && transfer.draftPlan?.status === 'draft', `transfer_ok=${transfer.ok}, is_approved=${transfer.draftPlan?.is_approved}`, 'allow');
  }

  return results;
}
