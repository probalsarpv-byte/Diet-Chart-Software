import assert from 'node:assert';
import test, { describe } from 'node:test';
import foodsData from '../src/data/foods.json';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { buildAutoScaledDietChart } from '../src/engine/mealScaler';
import { generateWeeklyDietPlan, evaluateWeeklyPlanClinicalSafety } from '../src/engine/weeklyPlanner';
import { generateHydrationProtocol } from '../src/engine/hydrationEngine';
import { evaluateR4ProtocolSafety } from '../src/engine/r4SafetyEngine';
import { evaluateCrossProtocolSafetyGate } from '../src/engine/r91/crossProtocolSafetyGate';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { runP2Analysis } from '../src/engine/p2';
import { fn05FoodReviewReason } from '../src/engine/r8/foodFoundation';
import { FoodItem, PatientProfile } from '../src/types';

const allFoods = foodsData as FoodItem[];

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    id: 'pat_phase3',
    schema_version: 2,
    name: 'Phase 3 Patient',
    age: 50,
    gender: 'male',
    weight_kg: 70,
    height_cm: 170,
    activity_level: 'light',
    selected_conditions: ['t2d_ir'],
    confirmed_allergies: [],
    current_medications: [],
    current_phase: 1,
    population_group: 'adult',
    bmi: 24.2,
    bmr: 1550,
    tdee: 1900,
    target_calories: 1750,
    calculated: {
      bmi: 24.2,
      bmi_category_en: 'Normal',
      bmi_category_bn: 'স্বাভাবিক',
      ibw_kg: 66,
      adjusted_bw_kg: 68,
      whtr: 0.5,
      whtr_risk_en: 'Normal',
      whtr_risk_bn: 'স্বাভাবিক',
      bmr: 1550,
      tdee: 1900,
      bmr_safe_calorie_floor: 1550,
      target_calories: 1750,
      target_protein_g: 75,
      target_carbs_g: 165,
      target_fat_g: 68,
      protein_ratio_used: '1.07 g/kg',
      population_group: 'adult',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: false,
    },
    ...overrides,
  } as PatientProfile;
}

describe('Phase 3: Planner, Meal Scaler, Insulin-CHO Sync & Hydration Enforcement', () => {
  test('1. buildAutoScaledDietChart balances dinner CHO and honors preferred fat only when source basis is verified', () => {
    const pMustard = makePatient({ dietary_preferences: { preferred_oil: 'mustard' } as any });
    const tlMustard = resolveConflicts(allFoods, pMustard.selected_conditions);
    const mealsMustard = buildAutoScaledDietChart(pMustard, allFoods, tlMustard);
    const bfMustard = mealsMustard.find(m => m.meal_type === 'breakfast')!;
    const dinnerMustard = mealsMustard.find(m => m.meal_type === 'dinner')!;

    assert(bfMustard.items.some(i => i.food_id === 'f_13_0008'), 'Breakfast chooses Mustard oil by default');
    assert((dinnerMustard.meal_carbs_g || 0) >= 15, `Dinner balances complex carbs (${dinnerMustard.meal_carbs_g}g)`);

    const pGhee = makePatient({ dietary_preferences: { preferred_oil: 'desi_ghee' } as any });
    const tlGhee = resolveConflicts(allFoods, pGhee.selected_conditions);
    const mealsGhee = buildAutoScaledDietChart(pGhee, allFoods, tlGhee);
    const bfGhee = mealsGhee.find(m => m.meal_type === 'breakfast')!;
    const dinnerGhee = mealsGhee.find(m => m.meal_type === 'dinner')!;
    const productionGhee = allFoods.find(f => f.id === 'f_13_0004')!;
    assert(fn05FoodReviewReason(productionGhee), 'Canonical ghee row is blocked for source-basis review');
    assert(![bfGhee, dinnerGhee].some(m => m.items.some(i => i.food_id === productionGhee.id)), 'Preference cannot bypass an unknown production source basis');

    // Synthetic verified fixture; the published dataset is not changed.
    const fixtureGhee: FoodItem = { ...productionGhee, id: 'test_verified_ghee', raw_vs_cooked_state: 'cooked' };
    assert.strictEqual(fn05FoodReviewReason(fixtureGhee), undefined);
    const fixtureFoods = [...allFoods.filter(f => f.id !== productionGhee.id), fixtureGhee];
    const fixtureTraffic = resolveConflicts(fixtureFoods, pGhee.selected_conditions);
    const fixtureMeals = buildAutoScaledDietChart(pGhee, fixtureFoods, fixtureTraffic);
    for (const slot of ['breakfast', 'dinner']) {
      assert(fixtureMeals.find(m => m.meal_type === slot)?.items.some(i => i.food_id === fixtureGhee.id), `${slot} honors eligible preferred fat`);
    }
  });

  test('2. hydrationEngine honors canonical R7 reported_egfr < 20, hepatic ascites, and overrides Gout 3.5L flushing', () => {
    const renalGoutPatient = makePatient({
      selected_conditions: ['ckd_stage_1_3b', 'uric_acid_gout'],
      labs: { reported_egfr: 16, potassium: 5.1, lab_flags: [] } as any,
    });
    const hydro = generateHydrationProtocol(renalGoutPatient);
    assert.strictEqual(hydro.is_restricted, true, 'Canonical reported_egfr < 20 enforces fluid restriction');
    assert.strictEqual(hydro.clinician_fluid_limit_ml, undefined, 'No fabricated renal ceiling');
    assert(hydro.requires_individualized_fluid_review && hydro.hydration_events.length===0);
    assert(hydro.hydration_events.length===0, 'No automatic gout flushing volume in renal context');
    assert(hydro.total_scheduled_ml <= 1200, 'Scheduled events stay within 1200 mL ceiling');

    const ascitesPatient = makePatient({
      selected_conditions: ['fatty_liver'],
      confirmed_conditions: ['Decompensated Cirrhosis', 'Ascites'],
    });
    const ascitesHydro = generateHydrationProtocol(ascitesPatient);
    assert.strictEqual(ascitesHydro.is_restricted, true, 'Confirmed ascites/cirrhosis triggers fluid restriction');
  });

  test('3. Weekly plan fluid restriction check catches excess liquid beverages while ignoring dry milk powder', () => {
    const fluidPatient = makePatient({
      selected_conditions: ['ckd_stage_1_3b'],
      fluid_prescription: { total_fluid_limit_ml: 1000, is_restricted: true, accounting: { plain_water_ml: 600, functional_drinks_ml: 0, beverages_tea_coffee_ml: 0, milk_dairy_liquids_ml: 0, soups_liquid_foods_ml: 0, oral_nutrition_supplements_ml: 0 } } as any,
    });
    const tl = resolveConflicts(allFoods, fluidPatient.selected_conditions);
    const plan = generateWeeklyDietPlan(fluidPatient, allFoods, tl);

    // Inject excessive 1200g liquid coconut water into Day 1
    const coconutWater = allFoods.find(f => f.id === 'f_14_0001')!;
    plan.days[0].meals[0].items.push({
      id: 'fluid_excess_item',
      food_id: coconutWater.id,
      food_name_bn: coconutWater.name_bn,
      food_name_en: coconutWater.name_en,
      category: coconutWater.category,
      raw_weight_g: 1200,
      cooked_weight_g: 1200,
      cooked_display_bn: '1200 ml',
      cooked_display_en: '1200 ml',
      kcal: 240,
      protein_g: 7,
      carbs_g: 38,
      fat_g: 3,
      fiber_g: 0,
      prep_note_bn: '',
      prep_note_en: '',
      alternatives: [],
      traffic_status: 'YELLOW',
    });

    const safety = evaluateWeeklyPlanClinicalSafety(fluidPatient, plan, allFoods);
    assert.strictEqual(safety.overall_decision, 'HARD_STOP', 'Excess dietary liquid (>1000mL limit) triggers HARD_STOP in weekly planner safety');
    assert(safety.unresolved_hard_stops.some(s => s.includes('Restricted total fluid exposure unverified')), 'Unknown fluid volume blocks without equating grams with mL');

    // Cross-protocol fluid gate does not double count dry milk powder as liquid
    const milkPowder = allFoods.find(f => f.id === 'f_12_0005')!;
    const cleanPlan = generateWeeklyDietPlan(fluidPatient, allFoods, tl);
    cleanPlan.days[0].meals[1].items.push({
      id: 'dry_powder_item',
      food_id: milkPowder.id,
      food_name_bn: milkPowder.name_bn,
      food_name_en: milkPowder.name_en,
      category: milkPowder.category,
      raw_weight_g: 30,
      cooked_weight_g: 30,
      cooked_display_bn: '30g',
      cooked_display_en: '30g',
      kcal: 107,
      protein_g: 11,
      carbs_g: 15,
      fat_g: 0.3,
      fiber_g: 0,
      prep_note_bn: '',
      prep_note_en: '',
      alternatives: [],
      traffic_status: 'GREEN',
    });
    const gate = evaluateCrossProtocolSafetyGate({
      patient: fluidPatient,
      weeklyDietPlan: cleanPlan,
      r4Protocol: { hydration: { total_scheduled_ml: 900, baseline_fluid_target_ml: 900, is_restricted: true, clinician_fluid_limit_ml: 1000, hydration_events: [], timing_guidance_bn: '', timing_guidance_en: '' } } as any,
      r5NutritionContract: buildR5NutritionAdjustmentContract({ patient: fluidPatient }),
    });
    assert(!gate.findings.some(f => f.code === 'CROSS_FLUID_LIMIT_EXCEEDED'), 'Dry milk powder is NOT falsely counted as liquid mL in fluid ceiling check');
  });

  test('4. Premixed AM/PM insulin peak snack automatically provides >=15g CHO when indicated', () => {
    const premixMeds = [{
      id: 'm_premix',
      generic_name: 'Insulin Human Mixtard 30/70',
      brand_name: 'Mixtard 30',
      route: 'Subcutaneous',
      administration_times: ['07:30', '19:30'],
      is_timing_unknown: false,
      relationship_to_meals: 'before_meal_empty_stomach' as const,
      is_prn: false,
      verification_status: 'clinician_verified' as const,
      status: 'active' as const,
      rule_coverage: 'fully_covered' as const,
      source: 'clinician_entry' as const,
    }];
    const pInsulin = makePatient({
      visit_date: '2026-04-01',
      current_visit_id: 'vis_phase3_test',
      active_medications: ['insulin human premixed'],
      feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
      labs: { lab_flags: [] },
      gut_profile: { bloating: 'none', acid_reflux_hypoacidity: false, bristol_stool_score: 4, energy_score: 7, sleep_quality_score: 7, digestive_fire_agni: 'samagni' },
      dietary_preferences: { meal_structure: '3_meals_1_snack' } as any,
      r5_clinical_context: { medications: premixMeds },
    } as any);
    const r5Contract = buildR5NutritionAdjustmentContract({
      patient: pInsulin,
      r5Medications: premixMeds,
    });
    const tl = resolveConflicts(allFoods, pInsulin.selected_conditions, [], [], [], [], 1, r5Contract);
    const p3Context = { ...runP2Analysis(pInsulin).p3PlanningContext, r5NutritionConstraints: r5Contract };
    assert.throws(() => generateWeeklyDietPlan(pInsulin, allFoods, tl, { ...p3Context, patientId: 'unrelated_fixture' }), /different patient or visit/);
    const plan = generateWeeklyDietPlan(pInsulin, allFoods, tl, p3Context);
    const day1Snack = plan.days[0].meals.find(m => m.meal_type === 'evening_snack');
    assert(day1Snack && (day1Snack.meal_carbs_g || 0) >= 15, `AM premix peak snack provides >= 15g CHO (got ${day1Snack?.meal_carbs_g}g)`);
  });
});
