import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PatientProfile, FoodItem } from '../src/types';
import { evaluateFastingEligibility } from '../src/clinical-safety/fastingSafetyEngine';
import { evaluateMealScheduleTiming } from '../src/clinical-safety/mealTimingEngine';
import { evaluateMenstrualCycleNutritionContext } from '../src/engine/r91/menstrualCycleEngine';
import { approveWeeklyDietPlan, evaluateWeeklyPlanClinicalSafety, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { buildPatientReportProjection } from '../src/engine/reports/dualReportEngine';
import { generateAutomaticProtocolDraft } from '../src/engine/r4ProtocolStudioEngine';

const foodsJsonPath = join(process.cwd(), 'src', 'data', 'foods.json');
const ALL_FOODS: FoodItem[] = JSON.parse(readFileSync(foodsJsonPath, 'utf-8'));

function makeAdultPatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pat_r91d_01',
    name: 'Test Adult Patient',
    age: 32,
    gender: 'female',
    phone: '01700000001',
    visit_date: '2026-11-30',
    current_visit_id: 'vis_r91d_01',
    current_phase: 3,
    height_cm: 162,
    weight_kg: 66,
    waist_cm: 82,
    activity_level: 'lightly_active',
    sleep_hours: 7.5,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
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
      bmi: 25.1,
      bmi_category_bn: 'স্বাভাবিক',
      bmi_category_en: 'Normal / Overweight Boundary',
      ibw_kg: 57,
      adjusted_bw_kg: 60,
      whtr: 0.51,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1380,
      tdee: 1900,
      bmr_safe_calorie_floor: 1380,
      target_calories: 1750,
      target_protein_g: 75,
      target_carbs_g: 210,
      target_fat_g: 58,
      protein_ratio_used: '1.14 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: true,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

describe('R9.1-D — Fasting, Circadian Shift-Work, Menstrual Cycle & Mental Health Intelligence', () => {
  it('1. Assigns full decision categories, monitoring cadence, and consciousness-aware stop criteria across patient risks', () => {
    const healthyFemale = makeAdultPatient({
      gender: 'male'
    });
    const healthyRes = evaluateFastingEligibility(healthyFemale, 16);
    assert.equal(healthyRes.eligibility.decision_category, 'eligible_for_consideration');
    assert.ok((healthyRes.eligibility.stop_criteria_en || []).length >= 2);
    assert.ok((healthyRes.eligibility.monitoring_cadence_en || []).length >= 1);

    const insufficientWeight = makeAdultPatient({ gender: 'male', weight_kg: 0, calculated: { ...makeAdultPatient().calculated, bmi: 0 } });
    const insufRes = evaluateFastingEligibility(insufficientWeight, 14);
    assert.equal(insufRes.eligibility.decision_category, 'insufficient_information');

    const pregnantPatient = makeAdultPatient({ population_group: 'pregnancy', trimester: 2 });
    const pregRes = evaluateFastingEligibility(pregnantPatient, 14);
    assert.equal(pregRes.eligibility.decision_category, 'contraindicated');
    assert.equal(pregRes.eligibility.is_eligible_for_fasting, false);
  });

  it('2. Blocks fasting on Eating Disorder history, flags Not Recommended on severe anxiety/binge-restrict, and flags Delay Hypoglycemia review', () => {
    const edPatient = makeAdultPatient({
      gender: 'male',
      mental_health_safety: { eating_disorder_history: true }
    });
    const edRes = evaluateFastingEligibility(edPatient, 16);
    assert.equal(edRes.eligibility.is_eligible_for_fasting, false);
    assert.equal(edRes.eligibility.decision_category, 'contraindicated');
    assert.ok(edRes.safetyResults.some(r => r.rule_id === 'FASTING_ED_OR_PSYCHIATRIC_STOP' && r.decision === 'HARD_STOP'));

    const stressPatient = makeAdultPatient({
      gender: 'male',
      mental_health_safety: { emotional_eating_or_binge_restrict_pattern: true, severe_anxiety_or_panic: true }
    });
    const stressRes = evaluateFastingEligibility(stressPatient, 12);
    assert.equal(stressRes.eligibility.decision_category, 'not_recommended');

    const shakyPatient = makeAdultPatient({
      gender: 'male',
      mental_health_safety: { hypoglycemia_like_delay_symptoms: true }
    });
    const shakyRes = evaluateFastingEligibility(shakyPatient);
    assert.equal(shakyRes.eligibility.decision_category, 'clinical_review_required');
    assert.equal(shakyRes.eligibility.max_allowable_fasting_hours, 12);
    assert.equal(shakyRes.eligibility.glucose_monitoring_mandated, true);
  });

  it('3. Never assumes a 28-day cycle or Day-14 ovulation, handles irregularity honestly, and blocks fasting on amenorrhea', () => {
    // 34-day regular cycle on Day 19 should NOT assume Day 14 ovulation (ovulation computed from 34d cycle minus ~14d luteal = Day 20)
    const cycle34Patient = makeAdultPatient({
      menstrual_cycle_profile: {
        cycle_status: 'regular',
        cycle_length_days: 34,
        last_period_start_date: '2026-11-11'
      }
    });
    const eval34 = evaluateMenstrualCycleNutritionContext(cycle34Patient, new Date('2026-11-30T00:00:00Z'));
    assert.equal(eval34.uncertainty_state, 'observed_regular');
    assert.equal(eval34.observed_cycle_length_days, 34);
    assert.notEqual(eval34.estimated_ovulation_day, 14);
    assert.equal(eval34.estimated_phase, 'ovulatory_window');

    // Irregular / PCOS patient has explicit uncertainty and null ovulation day
    const pcosPatient = makeAdultPatient({
      menstrual_cycle_profile: {
        cycle_status: 'pcos_pattern'
      }
    });
    const evalPcos = evaluateMenstrualCycleNutritionContext(pcosPatient, new Date('2026-11-30T00:00:00Z'));
    assert.equal(evalPcos.uncertainty_state, 'irregular_unpredictable');
    assert.equal(evalPcos.estimated_ovulation_day, null);
    assert.equal(evalPcos.max_recommended_fasting_hours, 12);

    // Amenorrhea strictly blocks prolonged fasting (LEA / RED-S safeguard)
    const amenorrheaPatient = makeAdultPatient({
      menstrual_cycle_profile: {
        cycle_status: 'amenorrhea_absent'
      }
    });
    const amenFast = evaluateFastingEligibility(amenorrheaPatient, 16);
    assert.equal(amenFast.eligibility.is_eligible_for_fasting, false);
    assert.ok(amenFast.safetyResults.some(r => r.rule_id === 'FASTING_AMENORRHEA_STOP'));
  });

  it('4. Generates overnight shift-work eating windows across midnight and per-day dynamic fasting overrides', () => {
    const shiftWorker = makeAdultPatient({
      gender: 'male',
      shift_worker: true,
      fasting_regimen: {
        is_prescribed_fasting: true,
        regimen_type: 'custom',
        planned_fasting_hours: 14,
        eating_window_start: '06:00 PM',
        eating_window_end: '04:00 AM',
        is_shift_work_overnight: true,
        day_specific_overrides: {
          3: {
            is_fasting: false,
            regimen_type: 'none',
            reason: 'Rest day between shifts'
          }
        }
      }
    });

    const tl = resolveConflicts(ALL_FOODS, shiftWorker.selected_conditions, [], shiftWorker.confirmed_allergies);
    const plan = generateWeeklyDietPlan(
      shiftWorker,
      ALL_FOODS,
      tl,
      null,
      null,
      { preserveLocks: false }
    );

    const day1 = plan.days[0];
    const day3 = plan.days[2];

    assert.equal(day1.fasting_schedule?.is_fasting, true);
    assert.equal(day1.fasting_schedule?.planned_fasting_hours, 14);
    assert.equal(day1.fasting_schedule?.spans_midnight, true);
    assert.equal(day1.fasting_schedule?.is_intake_within_window, true);
    assert.equal(day1.fasting_schedule?.eating_window_start, '06:00 PM');
    assert.equal(day1.fasting_schedule?.eating_window_end, '04:00 AM');

    // Day 3 override disables fasting dynamically
    assert.equal(day3.fasting_schedule?.is_fasting, false);
    assert.equal(day3.meal_structure, '3_meals_1_snack');
    assert.ok(day3.meals.some(m => m.meal_type === 'breakfast'));

    // Direct overnight mealTimingEngine verification
    const timingEval = evaluateMealScheduleTiming(day1.meals, {
      eatingWindowStart: '06:00 PM',
      eatingWindowEnd: '04:00 AM',
      plannedFastingHours: 14
    });
    assert.equal(timingEval.spans_midnight, true);
    assert.equal(timingEval.is_intake_within_permitted_window, true);
    assert.equal(timingEval.is_valid, true);
  });

  it('5. E05: Date-specific menstrual cycle transitions across 7-day plan & clinician editable phase fasting templates drive non-escalating day schedules', () => {
    const cycleAwarePatient = makeAdultPatient({
      allergy_reconciliation_status: 'none_confirmed',
      medication_reconciliation_status: 'fully_reconciled',
      feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
      menstrual_cycle_profile: {
        cycle_status: 'regular',
        cycle_length_days: 30,
        menstrual_duration_days: 5,
        post_menstrual_days: 10,
        luteal_phase_length_days: 14,
        last_period_start_date: '2026-11-29', // Day 1 (2026-12-01) = Cycle Day 3 (menstrual); Day 4 (2026-12-04) = Cycle Day 6 (follicular)
        fasting_phase_preferences: {
          menstrual: {
            allow_fasting: false,
            meal_frequency_adjustment: 'frequent_gentle_meals'
          },
          follicular: {
            allow_fasting: true,
            max_fasting_hours: 14,
            eating_window_start: '10:00 AM',
            eating_window_end: '08:00 PM'
          }
        }
      },
      fasting_regimen: {
        is_prescribed_fasting: true,
        regimen_type: 'intermittent_fasting_16_8', // Proposed 16:8 should NEVER auto-escalate over phase 14h cap or menstrual pause
        planned_fasting_hours: 16,
        eating_window_start: '12:00 PM',
        eating_window_end: '08:00 PM',
        intended_start_date: '2026-12-01'
      }
    });

    const tl = resolveConflicts(ALL_FOODS, [], [], []);
    const plan = generateWeeklyDietPlan(cycleAwarePatient, ALL_FOODS, tl, null, null, {
      preserveLocks: false,
      intendedStartDate: '2026-12-01'
    });

    assert.equal(plan.intended_start_date, '2026-12-01');
    // Day 1 (2026-12-01, Cycle Day 3 = menstrual -> pause fasting & gentle 5 meals)
    assert.equal(plan.days[0].calendar_date, '2026-12-01');
    assert.equal(plan.days[0].cycle_estimated_phase, 'menstrual');
    assert.equal(plan.days[0].cycle_estimated_day, 3);
    assert.equal(plan.days[0].fasting_schedule?.is_fasting, false);
    assert.equal(plan.days[0].meal_structure, '5_meals_traditional');

    // Day 4 (2026-12-04, Cycle Day 6 = follicular -> 14h max from phase template, not 16h)
    assert.equal(plan.days[3].calendar_date, '2026-12-04');
    assert.equal(plan.days[3].cycle_estimated_phase, 'follicular');
    assert.equal(plan.days[3].cycle_estimated_day, 6);
    assert.equal(plan.days[3].fasting_schedule?.is_fasting, true);
    assert.equal(plan.days[3].fasting_schedule?.planned_fasting_hours, 14);
    assert.equal(plan.days[3].fasting_schedule?.eating_window_start, '10:00 AM');
    assert.equal(plan.days[3].fasting_schedule?.eating_window_end, '08:00 PM');
  });

  it('6. E05: SGLT2i enforces supervision even <16h, planned vs scheduled vs completed fasting stay distinct, and patient fasting view gates on approval', () => {
    const sglt2Patient = makeAdultPatient({
      gender: 'male',
      allergy_reconciliation_status: 'none_confirmed',
      medication_reconciliation_status: 'fully_reconciled',
      feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
      selected_conditions: ['t2d_ir'],
      active_medications: ['Empagliflozin 10mg'],
      medication_records: [{
        id: 'emp1',
        generic_name: 'Empagliflozin',
        brand_name: 'Jardiance',
        dose: '10 mg',
        frequency: '1+0+0',
        administration_times: ['08:00'],
        status: 'active',
        verification_status: 'clinician_verified'
      } as any],
      fasting_regimen: {
        is_prescribed_fasting: true,
        regimen_type: 'time_restricted_14_10',
        planned_fasting_hours: 14,
        eating_window_start: '10:00 AM',
        eating_window_end: '08:00 PM',
        intended_start_date: '2026-12-01'
      }
    });

    // Even 14h (<16h!) MUST trigger supervision + clinical_review_required under SGLT2i
    const fastCheck = evaluateFastingEligibility(sglt2Patient, 14);
    assert.equal(fastCheck.eligibility.decision_category, 'clinical_review_required');
    assert.equal(fastCheck.eligibility.medical_supervision_required, true);
    assert.ok(fastCheck.safetyResults.some(r => r.rule_id === 'FASTING_SGLT2_SUPERVISION_REVIEW' && r.decision === 'CLINICAL_REVIEW_REQUIRED'));

    const tl = resolveConflicts(ALL_FOODS, ['t2d_ir'], [], []);
    const draftPlan = generateWeeklyDietPlan(sglt2Patient, ALL_FOODS, tl);
    assert.equal(draftPlan.days[0].fasting_schedule?.planned_fasting_hours, 14);
    assert.equal(draftPlan.days[0].fasting_schedule?.actual_fasting_hours, 0, 'Unlogged completion must stay 0 (distinct from planned & scheduled)');
    assert.equal(draftPlan.days[0].fasting_schedule?.patient_completed_fasting_hours, undefined);
    assert.ok((draftPlan.days[0].fasting_schedule?.overnight_fasting_hours ?? 0) > 0);
    assert.equal(draftPlan.days[0].fasting_schedule?.decision_status, 'fasting_requires_review');
    assert.equal(draftPlan.days[0].fasting_schedule?.medical_supervision_required, true);

    // Patient report MUST NOT display unapproved fasting schedule as active patient instruction
    const r4 = generateAutomaticProtocolDraft(sglt2Patient);
    const patientPayloadDraft = buildPatientReportProjection({
      patient: sglt2Patient,
      dietChart: draftPlan.days[0].meals,
      weeklyDietPlan: draftPlan,
      trafficLight: tl,
      r4Protocol: r4
    });
    assert.equal(patientPayloadDraft.days[0].fasting_window_display_en, undefined, 'Draft/review-pending fasting must NOT render as active window in patient report');

    // Once clinician reviews & approves the plan, fasting becomes fasting_approved and renders in patient report
    const safeEval = evaluateWeeklyPlanClinicalSafety(sglt2Patient, draftPlan, ALL_FOODS);
    assert.equal(safeEval.is_eligible_for_approval, true);
    const approvedPlan = approveWeeklyDietPlan(draftPlan, 'DR_CLINICIAN_1', 'Reviewed SGLT2i hydration and ketone plan');
    assert.equal(approvedPlan.days[0].fasting_schedule?.decision_status, 'fasting_approved');
    const patientPayloadApproved = buildPatientReportProjection({
      patient: sglt2Patient,
      dietChart: approvedPlan.days[0].meals,
      weeklyDietPlan: approvedPlan,
      trafficLight: tl,
      r4Protocol: r4
    });
    assert.ok(patientPayloadApproved.days[0].fasting_window_display_en?.includes('14h Fast'), 'Approved 14:10 fasting schedule displays cleanly in patient report');
  });
});
