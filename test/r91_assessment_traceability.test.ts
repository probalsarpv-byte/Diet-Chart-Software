import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import traceabilityRegistry from '../src/data/r91/assessmentQuestionTraceability.json';
import { ASSESSMENT_DOMAINS, coreQuestions } from '../src/questionnaire/registry';
import {
  analyzeDietaryFrequency,
  createDefaultSevenDayRecallDays,
  summarizeSevenDayDietaryRecall
} from '../src/engine/assessment/ffqEngine';
import { buildP2ClinicalObservations } from '../src/engine/assessment/p2HandoffAdapter';
import {
  adaptAssessmentEvidenceToMatrixInput,
  evaluateFunctionalMatrix,
  isAffirmativeAbnormalResponse
} from '../src/engine/r5SystemsNetworkEngine';
import { evaluateFeedingRouteSafety } from '../src/clinical-safety/feedingRouteSafetyEngine';
import { PatientProfile } from '../src/types';
import { ClinicalAssessment, DietaryHabitsSurvey } from '../src/types/assessment';

function makeBasePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pat_e08_trace_1',
    name: 'E08 Traceability Patient',
    age: 35,
    gender: 'female',
    phone: '01700000088',
    visit_date: '2026-12-01',
    current_visit_id: 'vis_e08_1',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 62,
    waist_cm: 80,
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
      bmi: 24.2,
      bmi_category_bn: 'স্বাভাবিক',
      bmi_category_en: 'Normal',
      ibw_kg: 55,
      adjusted_bw_kg: 57,
      whtr: 0.5,
      whtr_risk_en: 'Normal',
      whtr_risk_bn: 'স্বাভাবিক',
      bmr: 1350,
      tdee: 1650,
      bmr_safe_calorie_floor: 1350,
      target_calories: 1650,
      target_protein_g: 70,
      target_carbs_g: 180,
      target_fat_g: 55,
      protein_ratio_used: '1.1 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: false,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

const defaultHabits: DietaryHabitsSurvey = {
  meal_frequency_per_day: '3_meals',
  typical_breakfast: 'heavy_rice_or_ruti',
  skips_breakfast_frequency: 'never',
  dinner_timing: '8_to_9_pm',
  late_night_snacking: 'never',
  cooking_oil_primary: 'mustard_oil',
  raw_salt_added_at_table: 'never',
  fluid_intake_glasses_per_day: '7_9_glasses',
  is_past_week_representative: true
};

describe('R9.1 E08 — Question-Level Traceability, Unknown Uncertainty & 7-Day Recall vs FFQ Separation', () => {
  it('1. Question traceability JSON covers 100% of coreQuestions (all 190 questions across 14 domains)', () => {
    assert.equal(traceabilityRegistry.total_questions, coreQuestions.length);
    assert.equal(traceabilityRegistry.domain_count, ASSESSMENT_DOMAINS.length);

    const mappedIds = new Set(traceabilityRegistry.questions.map(q => q.question_id));
    assert.equal(mappedIds.size, coreQuestions.length);
    for (const q of coreQuestions) {
      assert.ok(mappedIds.has(q.id), `Missing question traceability entry for ${q.id}`);
    }
    const validCategories = new Set([
      'safety_gate',
      'matrix_observation',
      'nutrition_contract',
      'clinician_documentation_only'
    ]);
    for (const entry of traceabilityRegistry.questions) {
      assert.ok(validCategories.has(entry.effect_category));
      assert.ok(entry.unknown_handling && entry.unknown_handling.length > 0);
    }
  });

  it('2. "not_sure" and "unknown" assessment answers never fabricate pathological findings', () => {
    assert.equal(isAffirmativeAbnormalResponse('not_sure'), false);
    assert.equal(isAffirmativeAbnormalResponse('unknown'), false);
    assert.equal(isAffirmativeAbnormalResponse('not_recorded'), false);

    const pt = makeBasePatient();
    const unknownAnswers: Record<string, any> = {
      bloating_frequency: 'not_sure',
      acid_reflux_frequency: 'unknown',
      postprandial_fatigue: 'not_sure',
      sugar_carbohydrate_cravings: 'not_sure',
      shakiness_if_meal_delayed: 'not_sure',
      thyroid_condition_diagnosed: 'not_sure',
      menstrual_regularity: 'unknown',
      fatty_liver_diagnosis: 'not_sure',
      sleep_duration_hours: 'not_sure',
      perceived_stress_level: 'not_sure',
      nsaid_painkiller_frequency: 'not_sure',
      statin_myopathy_muscle_ache: 'not_sure',
      tobacco_smoking_usage: 'not_sure'
    };

    const sysResult = evaluateFunctionalMatrix(
      adaptAssessmentEvidenceToMatrixInput(pt, unknownAnswers, pt.labs, undefined, [], [])
    );
    assert.equal(sysResult.total_observations, 0);

    const assessment: ClinicalAssessment = {
      patient_id: pt.id,
      visit_id: 'vis_e08_1',
      assessment_id: 'asmt_e08_1',
      assessment_date: '2026-12-01',
      mode: 'comprehensive',
      questionnaire_version: 'v2.2.0',
      primary_population: 'adult_standard',
      clinical_pathways: [],
      feeding_status: pt.feeding_status!,
      anthropometrics: { height_cm: 160, weight_kg: 62, waist_cm: 80, bmi: 24.2, whtr: 0.5, bmr: 1350, target_calories: 1650 },
      functional_answers: unknownAnswers,
      dietary_frequency: analyzeDietaryFrequency({}, defaultHabits),
      ayurveda: {
        prakriti: {
          vata_score: 34,
          pitta_score: 33,
          kapha_score: 33,
          primary_constitution: 'tridoshic',
          is_preliminary: true,
          total_questions_evaluated: 0
        },
        vikriti: {
          vata_aggravation: 0,
          pitta_aggravation: 0,
          kapha_aggravation: 0,
          dominant_imbalance: 'sannipata_balanced',
          active_aggravations: []
        },
        agni: {
          type: 'unassessed',
          name_en: 'Unassessed',
          name_bn: 'অমূল্যায়িত',
          clinical_summary_en: 'Pending',
          clinical_summary_bn: 'অপেক্ষমাণ',
          supporting_answers: []
        },
        ama_status: 'none',
        answers: {},
        assessment_date: '2026-12-01',
        is_complete: false
      },
      safety_warnings_acknowledged: false,
      population_data: {},
      labs: { entries: {}, last_updated: '2026-12-01', total_tested_count: 0, pending_count: 0 },
      completion: {
        administrative_completed: true,
        clinical_safety_completed: false,
        mandatory_sections_completed: false,
        laboratory_data_available: false,
        requires_clinical_review: true,
        unanswered_critical_questions: [],
        is_provisional: true
      }
    };
    const obs = buildP2ClinicalObservations(assessment, pt);
    assert.equal(obs.some(o => o.id === 'obs_bloating_reported' || o.id === 'obs_acid_reflux_reported'), false);
  });

  it('3. Feeding route "unknown" fails closed with FEEDING_ROUTE_UNKNOWN_STOP rather than assuming oral_standard or NPO', () => {
    const pt = makeBasePatient({
      feeding_status: {
        route: 'unknown',
        oral_intake_permitted: false,
        requires_specialist_support: true
      }
    });
    const safety = evaluateFeedingRouteSafety(pt, []);
    assert.equal(safety.length, 1);
    assert.equal(safety[0].rule_id, 'FEEDING_ROUTE_UNKNOWN_STOP');
    assert.equal(safety[0].decision, 'HARD_STOP');
  });

  it('4. Retrospective 7-Day Dietary Recall supports partial/skipped days without fabricating missing days and stays distinct from FFQ', () => {
    const days = createDefaultSevenDayRecallDays();
    days[1] = {
      day_offset: 1,
      status: 'recorded',
      breakfast_note: '2 roti + dal',
      lunch_note: 'rice + rui fish',
      dinner_note: 'mixed veg'
    };
    days[2] = {
      day_offset: 2,
      status: 'skipped',
      skipped_reason: 'patient_could_not_recall'
    };

    const recall = summarizeSevenDayDietaryRecall(days);
    assert.equal(recall.recall_type, 'retrospective_7_day_recall');
    assert.equal(recall.recorded_days_count, 1);
    assert.equal(recall.skipped_days_count, 6);
    assert.equal(recall.is_partial_recall, true);
    assert.equal(recall.fabricated_missing_days, false);
    assert.equal(recall.days[2].status, 'not_recorded');
    assert.equal(recall.days[2].breakfast_note, undefined);

    const ffq = analyzeDietaryFrequency(
      {
        rice_white_brown: { food_group_id: 'rice_white_brown', frequency: '7_10_times', portion_size: 'medium' }
      },
      defaultHabits,
      days
    );
    assert.equal(ffq.retrospective_7_day_recall?.recorded_days_count, 1);
    assert.equal(ffq.retrospective_7_day_recall?.days[1].status, 'skipped');
  });
});
