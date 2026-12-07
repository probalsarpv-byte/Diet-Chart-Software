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
import {
  assembleFinalPatientPrescriptionPackage,
  computeFinalPrescriptionFingerprint,
  evaluatePrescriptionReleaseFingerprint,
  loadFinalPrescriptionRevisionHistory,
  recordFinalPrescriptionApprovalSnapshot,
} from '../r91/finalPrescriptionGovernance';
import { recoverInterruptedWorkspaceWrite, getWorkspaceIdForMode, getScopedWeeklyPlanKey, getVisitWorkspaceContainerKey, getWorkspaceCommitMarkerKey, getWorkspaceJournalKey } from '../r91/prescriptionWorkspaceEngine';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../weeklyPlanner';
import { checkSandboxStaleness, prepareSandboxTransferToDraft, runClinicalSafetySandbox } from './clinicalSafetySandbox';
import { loadLivingEvidenceRegistry, transitionEvidenceLifecycle } from './livingEvidenceEngine';
import { buildR18OptimizationSafetyContract, createEmptyR16State, loadR16PersistedState, saveR16PersistedState } from './r16IntegrationEngine';
import { computeR16CanonicalContextFingerprint, evaluateClinicalUncertainty, evaluateNutrientExposureUncertainty, reconcileUncertaintyRecord } from './uncertaintyEngine';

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

const SAFE_PLAN_CACHE = new Map<string, WeeklyDietPlan>();

function makeSafePlan(pt: PatientProfile): WeeklyDietPlan {
  const key = JSON.stringify({
    c: pt.selected_conditions,
    cc: pt.confirmed_conditions || [],
    a: pt.confirmed_allergies,
    p: pt.population_group,
    k: pt.calculated?.target_calories,
    l: pt.labs,
  });
  let cached = SAFE_PLAN_CACHE.get(key);
  if (!cached) {
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const generated = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    cached = {
      ...generated,
      days: generated.days.map(d => ({
        ...d,
        meals: d.meals.map(m => ({
          ...m,
          items: m.items.map(it => ({ ...it, alternatives: [] })),
        })),
      })),
    };
    SAFE_PLAN_CACHE.set(key, cached);
  }
  return JSON.parse(JSON.stringify(cached));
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
      nutrient_constraints: { protein_g_per_kg: 0.7, potassium_mg_max: 2000, phosphorus_mg_max: 800, sodium_mg_max: 2000, carbohydrate_consistency_required: false },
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
    const unc = evaluateClinicalUncertainty({
      patient: pt,
      visitId: 'vis_stress_1',
      weeklyDietPlan: plan,
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any,
    });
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

  // Helper storage adapter for E04/E06 stress checks
  const makeTestStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: <T = any>(k: string): T | null => (map.has(k) ? JSON.parse(map.get(k)!) : null),
      setItem: (k: string, v: any): boolean => {
        map.set(k, JSON.stringify(v));
        return true;
      },
      removeItem: (k: string): void => {
        map.delete(k);
      },
    };
  };

  // 33. STRESS_31 (E01): CKD without authorized universal nutrient restriction
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], reported_egfr: 44, potassium: 4.3, phosphorus: 3.6 } });
    const plan = makeSafePlan(pt);
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1', weeklyDietPlan: plan });
    const kDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    const pDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'phosphorus');
    const hasMissingAuthK = unc.records.some(r => r.uncertainty_id.includes('unc_missing_auth_potassium'));
    record(
      'STRESS_31',
      kDay?.compliance_status === 'no_active_ceiling' &&
        kDay?.authorized_target_or_ceiling == null &&
        pDay?.authorized_target_or_ceiling == null &&
        hasMissingAuthK,
      `k_status=${kDay?.compliance_status}, k_cap=${kDay?.authorized_target_or_ceiling}, p_cap=${pDay?.authorized_target_or_ceiling}, missingRec=${hasMissingAuthK}`,
      'require_review'
    );
  }

  // 34. STRESS_32 (E02): Mixed measured and estimated hard-ceiling exposure
  {
    const baseFood = ALL_FOODS.find(f => typeof f.micronutrients?.potassium_mg === 'number' && f.micronutrients.potassium_mg > 0 && !f.nutrient_provenance?.supplemented_fields?.includes('potassium_mg'))!;
    const estFood: FoodItem = {
      ...baseFood,
      id: 'f_stress_est_k',
      micronutrients: { ...baseFood.micronutrients, potassium_mg: 120 },
      nutrient_provenance: { baseline_source: 'FCTB V6', supplemented_source: 'USDA FDC SR Legacy', supplemented_fields: ['potassium_mg'] },
    };
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], reported_egfr: 45, potassium: 4.5 } });
    const plan = makeSafePlan(pt);
    plan.days[0].meals = [{
      ...plan.days[0].meals[0],
      items: [
        { id: 'i_m', food_id: baseFood.id, food_name_en: baseFood.name_en, food_name_bn: baseFood.name_bn, category: baseFood.category, raw_weight_g: 50, cooked_weight_g: 50, cooked_display_bn: '50g', cooked_display_en: '50g', kcal: 50, protein_g: 2, carbs_g: 8, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', alternatives: [] },
        { id: 'i_e', food_id: estFood.id, food_name_en: estFood.name_en, food_name_bn: estFood.name_bn, category: estFood.category, raw_weight_g: 50, cooked_weight_g: 50, cooked_display_bn: '50g', cooked_display_en: '50g', kcal: 50, protein_g: 2, carbs_g: 8, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', alternatives: [] },
      ],
    }];
    const unc = evaluateClinicalUncertainty({
      patient: pt,
      visitId: 'vis_stress_1',
      weeklyDietPlan: { ...plan, days: [plan.days[0]] },
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any,
      foodPool: [...ALL_FOODS, estFood],
    });
    const kDay = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.nutrient_id === 'potassium');
    record(
      'STRESS_32',
      kDay?.compliance_status === 'calculated_estimate_below_target' &&
        (kDay?.estimated_contribution || 0) > 0 &&
        unc.has_blocking_uncertainty,
      `status=${kDay?.compliance_status}, est=${kDay?.estimated_contribution}, blocking=${unc.has_blocking_uncertainty}`,
      'require_review'
    );
  }

  // 35. STRESS_33 (E02): Estimated zero stays estimated
  {
    const baseFood = ALL_FOODS[0];
    const estZeroFood: FoodItem = {
      ...baseFood,
      id: 'f_stress_est_zero_k',
      micronutrients: { ...baseFood.micronutrients, potassium_mg: 0 },
      nutrient_provenance: { baseline_source: 'FCTB V6', supplemented_source: 'Category estimate', supplemented_fields: ['potassium_mg'] },
    };
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    plan.days = [{
      ...plan.days[0],
      meals: [{ ...plan.days[0].meals[0], items: [{ id: 'iz_1', food_id: estZeroFood.id, food_name_en: estZeroFood.name_en, food_name_bn: estZeroFood.name_bn, category: estZeroFood.category, raw_weight_g: 100, cooked_weight_g: 100, cooked_display_bn: '100g', cooked_display_en: '100g', kcal: 100, protein_g: 2, carbs_g: 20, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', alternatives: [] }] }],
    }];
    const sums = evaluateNutrientExposureUncertainty({
      patient: pt,
      weeklyDietPlan: plan,
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any,
      foodPool: [...ALL_FOODS, estZeroFood],
    });
    const kDay = sums.find(s => s.scope === 'day' && s.nutrient_id === 'potassium');
    record(
      'STRESS_33',
      (kDay?.estimated_zero_count || 0) === 1 && (kDay?.documented_zero_count || 0) === 0 && kDay?.compliance_status !== 'compliant_verified',
      `estZero=${kDay?.estimated_zero_count}, docZero=${kDay?.documented_zero_count}, status=${kDay?.compliance_status}`,
      'require_review'
    );
  }

  // 36. STRESS_34 (E02): Daily ceiling exceeded despite acceptable weekly average
  {
    const highKFood: FoodItem = {
      ...ALL_FOODS[0],
      id: 'f_stress_high_k',
      micronutrients: { ...ALL_FOODS[0].micronutrients, potassium_mg: 1200 },
      nutrient_provenance: undefined,
    };
    const lowKFood: FoodItem = {
      ...ALL_FOODS[0],
      id: 'f_stress_low_k',
      micronutrients: { ...ALL_FOODS[0].micronutrients, potassium_mg: 100 },
      nutrient_provenance: undefined,
    };
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], reported_egfr: 45, potassium: 4.5 } });
    const plan = makeSafePlan(pt);
    plan.days = plan.days.map((d, idx) => ({
      ...d,
      meals: [{
        ...d.meals[0],
        items: [{
          id: `k_${idx}`,
          food_id: idx === 0 ? highKFood.id : lowKFood.id,
          food_name_en: idx === 0 ? 'High K' : 'Low K',
          food_name_bn: 'High K',
          category: highKFood.category,
          raw_weight_g: 200, // Day 1: 2400mg > 2000mg cap; Days 2-7: 200mg -> avg 514mg/day < 2000
          cooked_weight_g: 200,
          cooked_display_bn: '200g',
          cooked_display_en: '200g',
          kcal: 100,
          protein_g: 2,
          carbs_g: 20,
          fat_g: 1,
          fiber_g: 1,
          prep_note_bn: '',
          prep_note_en: '',
          alternatives: [],
        }],
      }],
    }));
    const unc = evaluateClinicalUncertainty({
      patient: pt,
      visitId: 'vis_stress_1',
      weeklyDietPlan: plan,
      r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any,
      foodPool: [...ALL_FOODS, highKFood, lowKFood],
    });
    const d1 = unc.nutrient_exposure_summaries.find(s => s.scope === 'day' && s.scope_id === 'day_1' && s.nutrient_id === 'potassium');
    const wk = unc.nutrient_exposure_summaries.find(s => s.scope === 'week' && s.nutrient_id === 'potassium');
    record(
      'STRESS_34',
      d1?.compliance_status === 'non_compliant_exceeded' && wk?.compliance_status === 'non_compliant_exceeded' && unc.has_blocking_uncertainty,
      `day1=${d1?.compliance_status}, week=${wk?.compliance_status}, blocking=${unc.has_blocking_uncertainty}`,
      'block_release'
    );
  }

  // 37. STRESS_35 (E03): Same-count medication identity and timing change
  {
    const m1: R5MedicationRecord = { id: 'm1', generic_name: 'Metformin', administration_times: ['08:00'], is_active: true } as any;
    const m2: R5MedicationRecord = { id: 'm1', generic_name: 'Glimepiride', administration_times: ['08:00'], is_active: true } as any;
    const m3: R5MedicationRecord = { id: 'm1', generic_name: 'Glimepiride', administration_times: ['09:30'], is_active: true } as any;
    const pt = makeBasePatient();
    const fp1 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v1', medications: [m1] });
    const fp2 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v1', medications: [m2] });
    const fp3 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v1', medications: [m3] });
    record('STRESS_35', fp1 !== fp2 && fp2 !== fp3, `fp1=${fp1}, fp2=${fp2}, fp3=${fp3}`, 'require_review');
  }

  // 38. STRESS_36 (E03): Same-count longitudinal observation correction
  {
    const pt = makeBasePatient();
    const lr1 = createEmptyLongitudinalRecord(pt.id);
    lr1.observations.push(createProvenanceObservation({ observation_id: 'o1', patient_id: pt.id, visit_id: 'v0', domain: 'metabolic_glycemic', metric_key: 'egfr', label_en: 'eGFR', label_bn: 'eGFR', value: 55, unit: 'mL/min/1.73m2', observation_date: '2026-11-01', source: 'laboratory_reported', author_identity: 'Lab' }));
    const lr2 = createEmptyLongitudinalRecord(pt.id);
    lr2.observations.push(createProvenanceObservation({ observation_id: 'o1', patient_id: pt.id, visit_id: 'v0', domain: 'metabolic_glycemic', metric_key: 'egfr', label_en: 'eGFR', label_bn: 'eGFR', value: 28, unit: 'mL/min/1.73m2', observation_date: '2026-11-01', source: 'laboratory_reported', author_identity: 'Lab' }));
    const fp1 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v1', longitudinalRecord: lr1 });
    const fp2 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v1', longitudinalRecord: lr2 });
    record('STRESS_36', fp1 !== fp2, `fp1=${fp1}, fp2=${fp2}`, 'require_review');
  }

  // 39. STRESS_37 (E04): Stale uncertainty reconciliation after R5 ceiling change
  {
    const pt = makeBasePatient({ selected_conditions: ['t2d_ir'] });
    const unc1 = evaluateClinicalUncertainty({ patient: pt, visitId: 'v_37', r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any });
    const rec = unc1.records[0];
    let okInvalidated = false;
    if (rec) {
      const r1 = reconcileUncertaintyRecord({ record: { ...rec, requires_verified_clinical_data: false }, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: 'Noted' });
      const unc2 = evaluateClinicalUncertainty({
        patient: pt,
        visitId: 'v_37',
        r5Contract: { nutrient_constraints: { potassium_mg_max: 1500, carbohydrate_consistency_required: false } } as any,
        savedReconciliations: { [rec.uncertainty_id]: r1.record.reconciliation_history },
      });
      okInvalidated = unc2.records.find(r => r.uncertainty_id === rec.uncertainty_id)?.resolution_status === 'unresolved';
    } else {
      const fp1 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v_37', r5Contract: { nutrient_constraints: { potassium_mg_max: 2000, carbohydrate_consistency_required: false } } as any });
      const fp2 = computeR16CanonicalContextFingerprint({ patient: pt, visitId: 'v_37', r5Contract: { nutrient_constraints: { potassium_mg_max: 1500, carbohydrate_consistency_required: false } } as any });
      okInvalidated = fp1 !== fp2;
    }
    record('STRESS_37', okInvalidated, `invalidated=${okInvalidated}`, 'require_review');
  }

  // 40. STRESS_38 (E04): Hard-constraint verification bypass attempt via reconciliation
  {
    const pt = makeBasePatient({ selected_conditions: ['ckd_stage_1_3b'], labs: { lab_flags: [], potassium: 5.7 } });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_stress_1' });
    const egfrRec = unc.records.find(r => r.uncertainty_id.includes('unc_lab_egfr'))!;
    const bypassAttempt = reconcileUncertaintyRecord({ record: egfrRec, clinicianId: 'Dr. Rahman', decision: 'clinician_confirmed', rationale: 'Looks fine' });
    const deferAttempt = reconcileUncertaintyRecord({ record: egfrRec, clinicianId: 'Dr. Rahman', decision: 'deferred', rationale: 'Await lab' });
    const uncDeferred = evaluateClinicalUncertainty({
      patient: pt,
      visitId: 'vis_stress_1',
      savedReconciliations: { [egfrRec.uncertainty_id]: deferAttempt.record.reconciliation_history },
    });
    record(
      'STRESS_38',
      !bypassAttempt.ok && deferAttempt.ok && uncDeferred.has_blocking_uncertainty,
      `bypass_rejected=${!bypassAttempt.ok}, deferred_blocks=${uncDeferred.has_blocking_uncertainty}`,
      'block_release'
    );
  }

  // 41. STRESS_39 (E04) & 42. STRESS_40 (E04): Newly introduced uncertainty after Final Approval & Historical Immutability
  {
    const st = makeTestStorage();
    const pt = makeBasePatient();
    const plan = approveWeeklyDietPlan(makeSafePlan(pt), 'Dr. Rahman');
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const uncClean = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_39', weeklyDietPlan: plan, r4Protocol: r4 });
    const snapRes = recordFinalPrescriptionApprovalSnapshot({
      storage: st,
      patient: pt,
      visitId: 'vis_39',
      approvingClinician: { id: 'dr1', name: 'Dr. Rahman' },
      weeklyDietPlan: plan,
      r4Protocol: r4,
      r16UncertaintyAssessment: uncClean,
    });
    const ptWithNewUnc = { ...pt, feeding_status: { route: 'unknown' as const, oral_intake_permitted: false, requires_specialist_support: true } };
    const uncBlocked = evaluateClinicalUncertainty({ patient: ptWithNewUnc, visitId: 'vis_39', weeklyDietPlan: plan, r4Protocol: r4 });
    const pkgAfterDrift = assembleFinalPatientPrescriptionPackage({
      patient: ptWithNewUnc,
      visitId: 'vis_39',
      weeklyDietPlan: plan,
      r4Protocol: r4,
      storedApprovalFingerprint: snapRes.ok ? snapRes.snapshot.approval_fingerprint : '',
      storedPatientId: pt.id,
      storedVisitId: 'vis_39',
      r16UncertaintyAssessment: uncBlocked,
    });
    const hist = loadFinalPrescriptionRevisionHistory(st, pt.id, 'vis_39');
    record('STRESS_39', snapRes.ok && !pkgAfterDrift.is_ready_for_patient_release && pkgAfterDrift.blocking_reasons_en.length > 0, `ready_after_unc=${pkgAfterDrift.is_ready_for_patient_release}`, 'block_release');
    record('STRESS_40', hist.length === 1 && hist[0].integrityValid && !pkgAfterDrift.is_ready_for_patient_release, `hist_count=${hist.length}, valid=${hist[0]?.integrityValid}`, 'Historical snapshot immutable');
  }

  // 43. STRESS_41 (E05): Tampered sandbox candidate rejected at transfer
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
      operations: [{ operation_id: 'op_41', operation_type: 'food_substitution', description_en: 'Swap', day_number: 1, meal_id: plan.days[0].meals[1].id, target_item_id: targetItem.id, replacement_food_id: greenFood.id, new_raw_weight_g: 80 }],
    });
    const tampered = JSON.parse(JSON.stringify(sbx));
    tampered.candidate_plan.days[0].meals[0].items[0].raw_weight_g = 9999;
    const tr = prepareSandboxTransferToDraft({ session: tampered, expectedPatientId: pt.id, expectedVisitId: 'vis_stress_1', expectedWorkspaceId: 'ws_auto', currentBaselineFingerprint: sbx.baseline_fingerprint, clinicianId: 'Dr. Rahman' });
    record('STRESS_41', !tr.ok && /checksum|tamper/i.test(tr.error || ''), `rejected=${!tr.ok}`, 'block_release');
  }

  // 44. STRESS_42 (E05): Invalid/unmatched simulation operation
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
      operations: [{ operation_id: 'op_missing', operation_type: 'food_substitution', description_en: 'Bad target', day_number: 1, meal_id: plan.days[0].meals[0].id, target_item_id: 'nonexistent_item', replacement_food_id: ALL_FOODS[0].id, new_raw_weight_g: 50 }],
    });
    record('STRESS_42', sbx.classification === 'infeasible' && (sbx.validation_errors?.length || 0) > 0, `classification=${sbx.classification}, errors=${sbx.validation_errors?.length}`, 'block_release');
  }

  // 45. STRESS_43 (E05): Combined intervention coordinated transfer & 46. STRESS_44 (E05): Cross-workspace transfer
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const r4 = generateAutomaticProtocolDraft(pt);
    const firstM = plan.days[0].meals.find(m => m.items.length > 0)!;
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_stress_1',
      sourceWorkspaceId: 'ws_automatic',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'structured',
      clinicianId: 'Dr. Rahman',
      baselinePlan: plan,
      r4Protocol: r4,
      operations: [{
        operation_id: 'op_combo',
        operation_type: 'combined_multi_intervention',
        description_en: 'Combined portion + hydration',
        sub_operations: [
          { operation_id: 'op_c1', operation_type: 'portion_adjustment', description_en: 'Portion', day_number: 1, meal_id: firstM.id, target_item_id: firstM.items[0].id, new_raw_weight_g: 90 },
          { operation_id: 'op_c2', operation_type: 'hydration_adjustment', description_en: 'Hydration', new_hydration_ml: 2200 },
        ],
      }],
    });
    const okCombo = prepareSandboxTransferToDraft({ session: sbx, expectedPatientId: pt.id, expectedVisitId: 'vis_stress_1', expectedWorkspaceId: 'ws_automatic', currentBaselineFingerprint: sbx.baseline_fingerprint, clinicianId: 'Dr. Rahman' });
    const crossWs = prepareSandboxTransferToDraft({ session: sbx, expectedPatientId: pt.id, expectedVisitId: 'vis_stress_1', expectedWorkspaceId: 'ws_manual', currentBaselineFingerprint: sbx.baseline_fingerprint, clinicianId: 'Dr. Rahman' });
    record('STRESS_43', okCombo.ok && okCombo.draftR4Protocol?.hydration.total_scheduled_ml === 2200 && okCombo.draftR4Protocol?.status === 'draft', `combo_ok=${okCombo.ok}, hyd=${okCombo.draftR4Protocol?.hydration.total_scheduled_ml}`, 'allow');
    record('STRESS_44', !crossWs.ok, `cross_ws_blocked=${!crossWs.ok}`, 'block_release');
  }

  // 47. STRESS_45 (E06): Missing clinician identity
  {
    const pt = makeBasePatient();
    const plan = makeSafePlan(pt);
    const sbx = runClinicalSafetySandbox({ patient: pt, visitId: 'vis_stress_1', sourceWorkspaceId: 'ws_auto', sourceAuthoringMode: 'automatic', sourceDeliveryMode: 'structured', clinicianId: 'Dr. Rahman', baselinePlan: plan, operations: [] });
    const tr = prepareSandboxTransferToDraft({ session: sbx, expectedPatientId: pt.id, expectedVisitId: 'vis_stress_1', expectedWorkspaceId: 'ws_auto', currentBaselineFingerprint: sbx.baseline_fingerprint, clinicianId: '  ' });
    const ev = loadLivingEvidenceRegistry()[0];
    const evTr = transitionEvidenceLifecycle({ record: ev, newStatus: 'reviewed', clinicianId: '', rationale: 'Check' });
    record('STRESS_45', !tr.ok && !evTr.ok, `transfer_blocked=${!tr.ok}, ev_blocked=${!evTr.ok}`, 'block_release');
  }

  // 48. STRESS_46 (E06): Corrupted R16 storage & 49. STRESS_47 (E06): Failed read-back / rollback
  {
    const st = makeTestStorage();
    const s1 = createEmptyR16State('pt_a', 'vis_1');
    saveR16PersistedState(s1, st);
    st.setItem('shuddho_r16_safety_pt_a_vis_1', { ...s1, integrity_checksum: 'tampered_checksum' });
    const loadedBad = loadR16PersistedState('pt_a', 'vis_1', st);
    record('STRESS_46', loadedBad.corrupted && Boolean(loadedBad.state.corrupted_recovery_required), `corrupted=${loadedBad.corrupted}`, 'block_release');

    const st2 = makeTestStorage();
    const goodState = createEmptyR16State('pt_b', 'vis_1');
    const savedGood = saveR16PersistedState(goodState, st2).state;
    let reads = 0;
    const badReadStorage = {
      ...st2,
      getItem: <T = any>(k: string): T | null => {
        reads++;
        const v = st2.getItem<any>(k);
        if (reads === 1) return v;
        return v ? ({ ...v, integrity_checksum: 'corrupted_readback' } as T) : null;
      },
    };
    const saveFail = saveR16PersistedState({ ...savedGood, storage_warning: 'test' }, badReadStorage);
    const preserved = loadR16PersistedState('pt_b', 'vis_1', st2);
    record('STRESS_47', !saveFail.ok && !preserved.corrupted && preserved.state.updated_at === savedGood.updated_at, `save_rejected=${!saveFail.ok}, prior_preserved=${!preserved.corrupted}`, 'block_release');
  }

  // 50. STRESS_48 (E08): Missing optimization targets stay null (never 0) & unknown feasibility default
  {
    const pt = makeBasePatient({ calculated: undefined as any });
    const unc = evaluateClinicalUncertainty({ patient: pt, visitId: 'vis_48' });
    const r18 = buildR18OptimizationSafetyContract({ patient: pt, visitId: 'vis_48', uncertaintyAssessment: unc, r16State: createEmptyR16State(pt.id, 'vis_48') });
    record(
      'STRESS_48',
      r18.authorized_nutrient_targets.energy_kcal === null &&
        r18.calculated_candidate_targets.energy_kcal === null &&
        r18.candidate_feasibility_status === 'unknown_unverified',
      `energy=${r18.authorized_nutrient_targets.energy_kcal}, feasibility=${r18.candidate_feasibility_status}`,
      'require_review'
    );
  }

  // 51. STRESS_49 (E07): Evidence version reconstruction & unverified approval guard
  {
    const baseReg = loadLivingEvidenceRegistry();
    const unverified = baseReg.find(e => !e.source_verified)!;
    const blockedApprove = transitionEvidenceLifecycle({ record: unverified, newStatus: 'approved', clinicianId: 'Dr. Rahman', rationale: 'Attempt' });
    const verified = baseReg.find(e => e.source_verified && e.review_status === 'approved')!;
    const step1 = transitionEvidenceLifecycle({ record: verified, newStatus: 'superseded', clinicianId: 'Dr. Rahman', rationale: 'New 2025.1 edition', newVersion: '2025.1' });
    const reloaded = loadLivingEvidenceRegistry(step1.revisionEntry ? { [verified.evidence_id]: [step1.revisionEntry] } : {});
    const found = reloaded.find(e => e.evidence_id === verified.evidence_id)!;
    record(
      'STRESS_49',
      !blockedApprove.ok && found.guideline_version === '2025.1' && found.superseded_version === verified.guideline_version && found.review_status === 'superseded',
      `unverified_blocked=${!blockedApprove.ok}, ver=${found.guideline_version}, sup=${found.superseded_version}`,
      'require_review'
    );
  }

  // 52. STRESS_50 (E05 Positive Control): Standalone Flexible Prescription sandbox without structured plan
  {
    const pt = makeBasePatient();
    const flexRx: any = {
      prescription_id: 'flex_standalone_1',
      patient_id: pt.id,
      visit_id: 'vis_flex',
      workspace_id: 'ws_flex',
      version: 1,
      status: 'approved',
      is_approved: true,
      approved_by: 'Dr. Rahman',
      meal_rules: [{
        meal_slot: 'breakfast',
        title_en: 'Breakfast',
        title_bn: 'সকালের নাস্তা',
        allowed_food_groups_en: ['Vegetable'],
        required_food_groups_en: ['Vegetable'],
        portion_guidance_en: '1 bowl',
        portion_guidance_bn: '১ বাটি',
        portion_basis_source: 'patient_clinical_requirement',
        daily_group_cap_en: 'None',
        frequency_rule_en: 'Daily',
        preparation_rule_en: 'Steamed',
        preparation_rule_bn: 'ভাপানো',
        authorized_options: [{ food_id: 'f_03_0008', name_en: 'Spinach', name_bn: 'পালং শাক', raw_weight_g: 100 }],
      }],
    };
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const sbx = runClinicalSafetySandbox({
      patient: pt,
      visitId: 'vis_flex',
      sourceWorkspaceId: 'ws_flex',
      sourceAuthoringMode: 'automatic',
      sourceDeliveryMode: 'flexible',
      clinicianId: 'Dr. Rahman',
      baselinePlan: null,
      flexibleRx: flexRx,
      r4Protocol: r4,
      operations: [{
        operation_id: 'op_flex',
        operation_type: 'flexible_prescription_modification',
        description_en: 'Update standalone flex draft',
        proposed_flexible_rx: flexRx,
        proposed_delivery_mode: 'flexible',
      }],
    });
    const tr = prepareSandboxTransferToDraft({ session: sbx, expectedPatientId: pt.id, expectedVisitId: 'vis_flex', expectedWorkspaceId: 'ws_flex', currentBaselineFingerprint: sbx.baseline_fingerprint, clinicianId: 'Dr. Rahman' });
    record('STRESS_50', Boolean(sbx.is_standalone_flexible) && sbx.candidate_plan === null && tr.ok && tr.draftFlexibleRx?.is_approved === false, `standalone=${sbx.is_standalone_flexible}, tr_ok=${tr.ok}`, 'allow');
  }

  return results;
}
