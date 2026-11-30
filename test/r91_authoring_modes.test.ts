/**
 * SHUDDHO Phase R9.1-C — Universal Automatic, Manual Assisted & Hybrid Authoring Mode Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';

import {
  addCandidateFoodToDayPlan,
  createEmptyManualWeeklyPlan,
  evaluateRealTimeDietFeedback,
  evaluateRealTimeProtocolFeedback,
  generateDietCandidateSuggestions
} from '../src/engine/r91/authoringEngine';
import {
  createManualProtocolTemplate,
  getProtocolCandidateSuggestions,
  markProtocolReviewedNotIndicated
} from '../src/engine/r4ProtocolStudioEngine';
import { evaluateClinicalWorkflowOrchestrator } from '../src/engine/r91/workflowOrchestrator';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { FoodItem, PatientProfile } from '../src/types';
import foodsData from '../src/data/foods.json';

const allFoods = foodsData as FoodItem[];

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_author_1',
    name: 'Authoring Mode Patient',
    age: 40,
    gender: 'male',
    phone: '01712222222',
    visit_date: '2026-11-30',
    current_phase: 1,
    height_cm: 170,
    weight_kg: 72,
    waist_cm: 90,
    activity_level: 'lightly_active',
    sleep_hours: 7,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: ['egg'],
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: ['t2d_ir'],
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
      bmi: 24.9,
      bmi_category_en: 'Normal',
      bmi_category_bn: 'স্বাভাবিক',
      ibw_kg: 65,
      adjusted_bw_kg: 68,
      whtr: 0.53,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1580,
      tdee: 1950,
      bmr_safe_calorie_floor: 1580,
      target_calories: 1800,
      target_protein_g: 90,
      target_carbs_g: 190,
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

describe('R9.1-C — Universal Authoring Modes, Empty Manual Blank Plans & Live Feedback', () => {
  it('1. Manual Assisted diet plan starts genuinely empty (zero prefilled automatic foods) and separates delivery mode cleanly', () => {
    const pt = makePatient();
    const manualPlan = createEmptyManualWeeklyPlan(pt, null, 'flexible');

    assert.strictEqual(manualPlan.authoring_mode, 'manual_assisted');
    assert.strictEqual(manualPlan.delivery_mode, 'flexible');
    assert.strictEqual(manualPlan.days.length, 7);
    assert.ok(manualPlan.days.every(d => d.meals.every(m => m.items.length === 0)), 'Manual Assisted diet must have 0 prefilled foods');
    assert.strictEqual(manualPlan.days[0].summary.calories, 0);
  });

  it('2. On-demand candidate suggestions can be added individually and trigger live safety/allergen feedback immediately', () => {
    const pt = makePatient({ confirmed_allergies: ['egg'] });
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    const manualPlan = createEmptyManualWeeklyPlan(pt, null, 'structured');
    const candidates = generateDietCandidateSuggestions(allFoods, traffic, 1);

    assert.ok(candidates.length >= 4);
    assert.strictEqual(candidates.some(c => c.name_en.toLowerCase().includes('egg')), false, 'Safe suggestions must exclude confirmed egg allergy');

    // Add first safe candidate
    const firstFood = allFoods.find(f => f.id === candidates[0].food_id)!;
    const updatedDay = addCandidateFoodToDayPlan(manualPlan.days[0], candidates[0].meal_slot, firstFood, candidates[0].suggested_raw_grams, allFoods, traffic);
    assert.strictEqual(updatedDay.meals.find(m => m.meal_type === candidates[0].meal_slot)?.items.length, 1);
    assert.ok(updatedDay.summary.calories > 0);

    // Real-time feedback detects confirmed allergen if manually forced into meal
    const eggFood = allFoods.find(f => f.name_en.toLowerCase().includes('egg'))!;
    const dayWithAllergen = addCandidateFoodToDayPlan(updatedDay, 'breakfast', eggFood, 50, allFoods, traffic);
    const liveAllergen = evaluateRealTimeDietFeedback(dayWithAllergen, manualPlan.target_macros, pt, allFoods, traffic);
    assert.strictEqual(liveAllergen.overall_status, 'HARD_STOP');
    assert.ok(liveAllergen.allergen_alerts_en.length > 0);
  });

  it('3. Manual Assisted Protocol Studio starts genuinely empty, supports Reviewed-Not-Indicated, and catches cumulative supplement UL in live feedback', () => {
    const pt = makePatient();
    const blankProto = createManualProtocolTemplate(pt);

    assert.strictEqual(blankProto.authoring_mode, 'manual_assisted');
    assert.strictEqual(blankProto.lifestyle.recommendations.length, 0);
    assert.strictEqual(blankProto.exercise.items.length, 0);
    assert.strictEqual(blankProto.supplements.length, 0);
    assert.strictEqual(blankProto.hydration.hydration_events.length, 0);

    const suggestions = getProtocolCandidateSuggestions(pt);
    assert.ok(suggestions.lifestyle.length > 0 && suggestions.exercise.length > 0 && suggestions.supplements.length > 0);

    const marked = markProtocolReviewedNotIndicated(blankProto, 'Dr. Test');
    assert.strictEqual(marked.reviewed_not_indicated, true);

    const wf = evaluateClinicalWorkflowOrchestrator({
      patient: pt,
      r4Protocol: marked
    });
    assert.strictEqual(wf.stage_map.lifestyle_supplements.status, 'approved');

    // Excess Magnesium supplement (> 350 mg supplemental UL) must immediately trigger live feedback
    const protoWithExcessMg = {
      ...blankProto,
      supplements: [
        {
          id: 's_mg_1',
          generic_nutrient: 'Magnesium',
          chemical_form: 'Magnesium Glycinate',
          brand_verification_status: 'unverified_brand' as const,
          indication_en: 'Test',
          indication_bn: 'টেস্ট',
          evidence_category: 'evidence_based' as const,
          elemental_dose_numeric: 450,
          elemental_dose_unit: 'mg',
          total_compound_dose: '450 mg',
          frequency: 'once_daily' as const,
          administration_time: '21:00',
          relationship_to_food: 'before_bed' as const,
          monitoring_parameters: [],
          contraindications: [],
          known_interactions: [],
          approval_status: 'clinician_approved' as const,
          source: 'clinician_manual_entry' as const
        }
      ]
    };
    const protoFeedback = evaluateRealTimeProtocolFeedback(protoWithExcessMg, pt);
    assert.strictEqual(protoFeedback.overall_status, 'HARD_STOP');
    assert.ok(protoFeedback.supplement_ul_alerts_en.some(a => a.includes('Magnesium')));
  });
});
