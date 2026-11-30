/**
 * SHUDDHO Phase R9.1 — Universal Authoring Modes & Real-Time Clinical Feedback Engine (W11–W15)
 *
 * Implements two independent axes:
 *   - Authoring Mode: 'automatic' | 'manual_assisted' | 'hybrid'
 *   - Delivery Mode:  'structured' | 'flexible' | 'hybrid'
 *
 * Key Guarantees:
 *   1. Manual Assisted mode NEVER pre-populates automatic foods, supplements, or exercises.
 *   2. Candidate clinical suggestions are generated deterministically on-demand only.
 *   3. Real-time feedback checks calories, macros, allergens, RED/YELLOW foods, R5/R7/R8 nutrient
 *      ceilings, insulin/secretagogue carb consistency, and cumulative supplement ULs immediately.
 */

import {
  DayPlan,
  DietChartMeal,
  FoodItem,
  PatientProfile,
  TrafficLightResult,
  WeeklyDietPlan
} from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R4ProtocolStudioData } from '../../types/r4Protocol';
import { P3NutritionPlanningContext } from '../p2/types';
import { DAY_NAMES, DAY_ROTATION_TEMPLATES, calculateMealTotals, createPlanMealItem } from '../weeklyPlanner';
import { evaluateDailyPlanConstraints } from '../r8/substitutionEngine';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import { evaluateR4ProtocolSafety } from '../r4SafetyEngine';

export type ClinicalAuthoringMode = 'automatic' | 'manual_assisted' | 'hybrid';
export type ClinicalDeliveryMode = 'structured' | 'flexible' | 'hybrid';

export interface DietCandidateSuggestion {
  meal_slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner';
  food_id: string;
  name_en: string;
  name_bn: string;
  suggested_raw_grams: number;
  traffic_status: 'GREEN' | 'YELLOW';
  kcal_est: number;
  protein_est_g: number;
  carbs_est_g: number;
  rationale_en: string;
  rationale_bn: string;
}

export interface RealTimeDietFeedback {
  overall_status: 'SAFE' | 'REVIEW_REQUIRED' | 'HARD_STOP';
  allergen_alerts_en: string[];
  red_food_alerts_en: string[];
  yellow_food_cautions_en: string[];
  nutrient_cap_alerts_en: string[];
  medication_timing_alerts_en: string[];
  macro_adequacy: {
    calories: number;
    target_calories: number;
    calorie_pct: number;
    protein_g: number;
    target_protein_g: number;
    protein_pct: number;
    carbs_g: number;
    target_carbs_g: number;
    carbs_pct: number;
    fat_g: number;
    target_fat_g: number;
    fat_pct: number;
  };
  is_empty_draft: boolean;
}

export interface RealTimeProtocolFeedback {
  overall_status: 'SAFE' | 'REVIEW_REQUIRED' | 'HARD_STOP';
  hard_stop_alerts_en: string[];
  supplement_ul_alerts_en: string[];
  spacing_conflict_alerts_en: string[];
  hydration_alerts_en: string[];
  exercise_alerts_en: string[];
}

/**
 * Creates a genuinely EMPTY 7-day Manual Assisted weekly diet skeleton with zero prefilled foods.
 */
export function createEmptyManualWeeklyPlan(
  patient: PatientProfile,
  p3Context?: P3NutritionPlanningContext | null,
  deliveryMode: ClinicalDeliveryMode = 'structured'
): WeeklyDietPlan {
  const visitId = patient.current_visit_id || `vis_${patient.id}_manual`;
  const targetMacros = {
    calories: Math.round(p3Context?.energyTargetCalories ?? patient.calculated.target_calories ?? 1800),
    protein_g: Math.round((p3Context?.proteinTargetGrams ?? patient.calculated.target_protein_g ?? 75) * 10) / 10,
    carbs_g: Math.round((patient.calculated.target_carbs_g ?? 200) * 10) / 10,
    fat_g: Math.round((patient.calculated.target_fat_g ?? 60) * 10) / 10
  };
  const now = new Date().toISOString();

  const days: DayPlan[] = Array.from({ length: 7 }, (_, i) => {
    const dayNumber = i + 1;
    const dayMeta = DAY_NAMES[i] || { bn: `দিন ${dayNumber}`, en: `Day ${dayNumber}` };
    const emptyMeals: DietChartMeal[] = [
      {
        id: `meal_breakfast_d${dayNumber}`,
        meal_type: 'breakfast',
        title_bn: 'সকালের নাশতা (কাস্টম / খালি)',
        title_en: 'Breakfast (Manual Authoring Slot)',
        target_time: '08:00 AM',
        scheduled_time: '08:00 AM',
        items: [],
        meal_calories: 0,
        meal_protein_g: 0,
        meal_carbs_g: 0,
        meal_fat_g: 0,
        meal_gl: 0,
        meal_gl_is_estimated: true,
        meal_pral: 0,
        incompatible_warnings: []
      },
      {
        id: `meal_lunch_d${dayNumber}`,
        meal_type: 'lunch',
        title_bn: 'দুপুরের খাবার (কাস্টম / খালি)',
        title_en: 'Lunch (Manual Authoring Slot)',
        target_time: '01:30 PM',
        scheduled_time: '01:30 PM',
        items: [],
        meal_calories: 0,
        meal_protein_g: 0,
        meal_carbs_g: 0,
        meal_fat_g: 0,
        meal_gl: 0,
        meal_gl_is_estimated: true,
        meal_pral: 0,
        incompatible_warnings: []
      },
      {
        id: `meal_evening_snack_d${dayNumber}`,
        meal_type: 'evening_snack',
        title_bn: 'বিকেলের নাস্তা (কাস্টম / খালি)',
        title_en: 'Evening Snack (Manual Authoring Slot)',
        target_time: '05:00 PM',
        scheduled_time: '05:00 PM',
        items: [],
        meal_calories: 0,
        meal_protein_g: 0,
        meal_carbs_g: 0,
        meal_fat_g: 0,
        meal_gl: 0,
        meal_gl_is_estimated: true,
        meal_pral: 0,
        incompatible_warnings: []
      },
      {
        id: `meal_dinner_d${dayNumber}`,
        meal_type: 'dinner',
        title_bn: 'রাতের খাবার (কাস্টম / খালি)',
        title_en: 'Dinner (Manual Authoring Slot)',
        target_time: '08:00 PM',
        scheduled_time: '08:00 PM',
        items: [],
        meal_calories: 0,
        meal_protein_g: 0,
        meal_carbs_g: 0,
        meal_fat_g: 0,
        meal_gl: 0,
        meal_gl_is_estimated: true,
        meal_pral: 0,
        incompatible_warnings: []
      }
    ];

    return {
      day_number: dayNumber,
      day_name_bn: dayMeta.bn,
      day_name_en: dayMeta.en,
      is_locked: false,
      meal_structure: '3_meals_1_snack',
      meals: emptyMeals,
      summary: {
        calories: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        fiber_g: 0,
        gl: 0,
        gl_is_estimated: true,
        pral: 0,
        calorie_variance: -targetMacros.calories,
        protein_variance: -targetMacros.protein_g,
        carbs_variance: -targetMacros.carbs_g,
        fat_variance: -targetMacros.fat_g
      },
      safety_decision: 'CLINICAL_REVIEW_REQUIRED',
      safety_notes: ['Manual Assisted blank workspace: add clinical meals or apply suggested candidates.'],
      safety_notes_bn: ['ম্যানুয়াল ওয়ার্কস্পেস: রোগীর জন্য খাবার যুক্ত করুন বা প্রস্তাবিত অপশন ব্যবহার করুন।']
    };
  });

  return {
    plan_id: `plan_manual_${patient.id}_${visitId}_${Date.now()}`,
    patient_id: patient.id,
    visit_id: visitId,
    version: 1,
    schema_version: 2,
    created_at: now,
    updated_at: now,
    status: 'draft',
    is_approved: false,
    authoring_mode: 'manual_assisted',
    delivery_mode: deliveryMode,
    target_macros: targetMacros,
    days,
    overall_safety_status: 'CLINICAL_REVIEW_REQUIRED',
    unresolved_hard_stops: [],
    meal_structure: '3_meals_1_snack',
    p2_handoff_summary: {
      clinicalAssessmentApproved: Boolean(p3Context?.clinicalAssessmentApproved),
      confirmedAllergies: patient.confirmed_allergies || [],
      feedingRoute: patient.feeding_status?.route || 'oral_standard',
      prescriptions: {},
      targetsDerivedFrom: 'Manual Assisted Plan'
    }
  };
}

/**
 * Generates safe on-demand clinical candidate food suggestions for Manual Assisted / Hybrid Diet Authoring.
 * Never mutates the active plan; caller chooses what to apply.
 */
export function generateDietCandidateSuggestions(
  allFoods: FoodItem[],
  trafficLight: TrafficLightResult,
  dayNumber: number = 1
): DietCandidateSuggestion[] {
  const safePool = [...(trafficLight.green || []), ...(trafficLight.yellow || [])];
  const greenIds = new Set((trafficLight.green || []).map(f => f.id));
  const tmpl = DAY_ROTATION_TEMPLATES[(dayNumber - 1) % DAY_ROTATION_TEMPLATES.length];

  const pickBySlot = (
    slot: DietCandidateSuggestion['meal_slot'],
    keywords: string[],
    category: FoodItem['category'],
    grams: number,
    rationaleEn: string,
    rationaleBn: string
  ): DietCandidateSuggestion | null => {
    const match =
      safePool.find(
        f =>
          f.category === category &&
          keywords.some(k => `${f.name_en} ${f.name_bn}`.toLowerCase().includes(k.toLowerCase()))
      ) || safePool.find(f => f.category === category);
    if (!match) return null;
    const mult = grams / 100;
    return {
      meal_slot: slot,
      food_id: match.id,
      name_en: match.name_en,
      name_bn: match.name_bn,
      suggested_raw_grams: grams,
      traffic_status: greenIds.has(match.id) ? 'GREEN' : 'YELLOW',
      kcal_est: Math.round((match.per_100g.kcal ?? 0) * mult),
      protein_est_g: Math.round((match.per_100g.protein_g ?? 0) * mult * 10) / 10,
      carbs_est_g: Math.round((match.per_100g.carbs_g ?? 0) * mult * 10) / 10,
      rationale_en: rationaleEn,
      rationale_bn: rationaleBn
    };
  };

  const candidates = [
    pickBySlot('breakfast', tmpl.breakfastGrain, 'grain', 60, 'Complex unrefined carbohydrate anchor', 'সকালের সুষম শর্করা উৎস'),
    pickBySlot('breakfast', tmpl.breakfastProtein, 'protein', 100, 'Morning protein satiety anchor', 'সকালের মানসম্মত প্রোটিন'),
    pickBySlot('breakfast', tmpl.breakfastVeg, 'vegetable', 120, 'Non-starchy morning fiber', 'সকালের আঁশযুক্ত সবজি'),
    pickBySlot('lunch', tmpl.lunchGrain, 'grain', 75, 'Sustained lunch carbohydrate exchange', 'দুপুরের পরিমিত শর্করা'),
    pickBySlot('lunch', tmpl.lunchProtein, 'protein', 120, 'Midday bioavailable protein', 'দুপুরের মূল প্রোটিন'),
    pickBySlot('lunch', tmpl.lunchVeg, 'vegetable', 150, 'Phytonutrient & potassium-checked greens', 'দুপুরের সবুজ শাকসবজি'),
    pickBySlot('evening_snack', tmpl.eveningSeed, 'seed_nut', 20, 'Micronutrient-rich afternoon seed/nut', 'বিকেলের স্বাস্থ্যকর বীজ/বাদাম'),
    pickBySlot('dinner', tmpl.dinnerProtein, 'protein', 110, 'Evening light lean protein', 'রাতের সহজপাচ্য প্রোটিন'),
    pickBySlot('dinner', tmpl.dinnerVeg, 'vegetable', 160, 'Low-glycemic evening vegetable', 'রাতের হালকা সবজি')
  ].filter((c): c is DietCandidateSuggestion => c !== null);

  // Deduplicate exact (meal_slot, food_id)
  const seen = new Set<string>();
  return candidates.filter(c => {
    const k = `${c.meal_slot}:${c.food_id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Adds a specific candidate or catalog food item to a DayPlan meal immutably.
 */
export function addCandidateFoodToDayPlan(
  dayPlan: DayPlan,
  mealType: DietChartMeal['meal_type'],
  food: FoodItem,
  rawGrams: number,
  allFoods: FoodItem[],
  trafficLight: TrafficLightResult
): DayPlan {
  const greenIds = new Set((trafficLight.green || []).map(f => f.id));
  const yellowIds = new Set((trafficLight.yellow || []).map(f => f.id));
  const redIds = new Set((trafficLight.red || []).map(f => f.id));
  const itemStatus: 'GREEN' | 'YELLOW' = yellowIds.has(food.id) ? 'YELLOW' : 'GREEN';
  const newItem = createPlanMealItem(food, rawGrams, allFoods, greenIds, redIds, yellowIds, itemStatus);

  const updatedMeals = dayPlan.meals.map(m => {
    if (m.meal_type !== mealType) return m;
    const nextItems = [...m.items, newItem];
    const totals = calculateMealTotals(nextItems, allFoods, m.slot_errors);
    return {
      ...m,
      items: nextItems,
      ...totals
    };
  });

  const calories = updatedMeals.reduce((s, m) => s + m.meal_calories, 0);
  const protein_g = Math.round(updatedMeals.reduce((s, m) => s + m.meal_protein_g, 0) * 10) / 10;
  const carbs_g = Math.round(updatedMeals.reduce((s, m) => s + m.meal_carbs_g, 0) * 10) / 10;
  const fat_g = Math.round(updatedMeals.reduce((s, m) => s + m.meal_fat_g, 0) * 10) / 10;
  const fiber_g = Math.round(updatedMeals.flatMap(m => m.items).reduce((s, i) => s + (i.fiber_g || 0), 0) * 10) / 10;

  return {
    ...dayPlan,
    meals: updatedMeals,
    summary: {
      ...dayPlan.summary,
      calories,
      protein_g,
      carbs_g,
      fat_g,
      fiber_g
    }
  };
}

/**
 * Evaluates real-time clinical feedback on any automatic, manual, or hybrid DayPlan (W15).
 */
export function evaluateRealTimeDietFeedback(
  dayPlan: DayPlan | undefined,
  targetMacros: { calories: number; protein_g: number; carbs_g: number; fat_g: number },
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLight: TrafficLightResult,
  r5Contract?: R5NutritionAdjustmentContract
): RealTimeDietFeedback {
  const redIds = new Set((trafficLight.red || []).map(f => f.id));
  const yellowIds = new Set((trafficLight.yellow || []).map(f => f.id));
  const items = (dayPlan?.meals || []).flatMap(m => m.items || []);

  const allergenAlerts: string[] = [];
  const redAlerts: string[] = [];
  const yellowAlerts: string[] = [];
  const medTimingAlerts: string[] = [];

  for (const item of items) {
    if (redIds.has(item.food_id) || item.traffic_status === 'RED') {
      const redMatch = trafficLight.red.find(r => r.id === item.food_id);
      const isAllergy = redMatch?.reasons?.some(rs => rs.category === 'confirmed_allergy');
      if (isAllergy) {
        allergenAlerts.push(`Confirmed allergen food in plan: ${item.food_name_en || item.food_name_bn}`);
      } else {
        redAlerts.push(`RED/Contraindicated food: ${item.food_name_en || item.food_name_bn}`);
      }
    } else if (yellowIds.has(item.food_id) || item.traffic_status === 'YELLOW') {
      yellowAlerts.push(`Conditional YELLOW food (portion check): ${item.food_name_en || item.food_name_bn}`);
    }
  }

  const r8Check = evaluateDailyPlanConstraints({
    daily_items: (dayPlan?.meals || []).flatMap(m =>
      (m.items || []).map(it => ({
        item_id: it.id,
        meal_id: m.id,
        food_id: it.food_id,
        raw_weight_g: it.raw_weight_g,
        is_recipe_item: it.is_recipe_item,
        recipe_reference: it.recipe_reference
      }))
    ),
    patient,
    r5_nutrition_contract: r5Contract,
    foodPool: allFoods
  });

  if (r5Contract?.nutrient_constraints?.carbohydrate_consistency_required && dayPlan) {
    const bf = dayPlan.meals.find(m => m.meal_type === 'breakfast');
    if (bf && bf.items.length === 0) {
      medTimingAlerts.push('Breakfast slot is currently empty despite active insulin/hypoglycemic medication therapy.');
    }
  }

  const cals = dayPlan?.summary?.calories || 0;
  const prot = dayPlan?.summary?.protein_g || 0;
  const carb = dayPlan?.summary?.carbs_g || 0;
  const fat = dayPlan?.summary?.fat_g || 0;

  const calPct = targetMacros.calories > 0 ? Math.round((cals / targetMacros.calories) * 100) : 0;
  const protPct = targetMacros.protein_g > 0 ? Math.round((prot / targetMacros.protein_g) * 100) : 0;
  const carbPct = targetMacros.carbs_g > 0 ? Math.round((carb / targetMacros.carbs_g) * 100) : 0;
  const fatPct = targetMacros.fat_g > 0 ? Math.round((fat / targetMacros.fat_g) * 100) : 0;

  const hasHardStop =
    allergenAlerts.length > 0 ||
    redAlerts.length > 0 ||
    r8Check.hard_limit_violations_en.length > 0;
  const hasReview =
    items.length === 0 ||
    calPct < 75 ||
    calPct > 125 ||
    yellowAlerts.length > 0 ||
    medTimingAlerts.length > 0;

  return {
    overall_status: hasHardStop ? 'HARD_STOP' : hasReview ? 'REVIEW_REQUIRED' : 'SAFE',
    allergen_alerts_en: allergenAlerts,
    red_food_alerts_en: redAlerts,
    yellow_food_cautions_en: yellowAlerts,
    nutrient_cap_alerts_en: [...r8Check.hard_limit_violations_en, ...r8Check.indeterminate_reasons_en],
    medication_timing_alerts_en: medTimingAlerts,
    macro_adequacy: {
      calories: cals,
      target_calories: targetMacros.calories,
      calorie_pct: calPct,
      protein_g: prot,
      target_protein_g: targetMacros.protein_g,
      protein_pct: protPct,
      carbs_g: carb,
      target_carbs_g: targetMacros.carbs_g,
      carbs_pct: carbPct,
      fat_g: fat,
      target_fat_g: targetMacros.fat_g,
      fat_pct: fatPct
    },
    is_empty_draft: items.length === 0
  };
}

/**
 * Evaluates real-time clinical safety, cumulative supplement ULs & interactions for Protocol Studio (W13-W15).
 */
export function evaluateRealTimeProtocolFeedback(
  protocol: R4ProtocolStudioData,
  patient: PatientProfile,
  r5Contract?: R5NutritionAdjustmentContract
): RealTimeProtocolFeedback {
  const r4Safety = evaluateR4ProtocolSafety(
    protocol.lifestyle,
    protocol.exercise,
    protocol.sleep,
    protocol.hydration,
    protocol.supplements,
    protocol.safety_evaluation?.timing_conflicts || [],
    patient
  );
  const suppExposure = calculateR7SupplementExposure({
    supplements: protocol.supplements,
    patient
  });

  const hardStops = r4Safety.hard_stops.map(h => `${h.title_en}: ${h.rationale_en}`);
  const ulAlerts = [
    ...Object.values(suppExposure.exposures_by_nutrient || {})
      .filter(b => b.exceeds_ul)
      .map(b => `${b.nutrient_name}: ${b.combined_daily} ${b.unit} exceeds UL (${b.tolerable_upper_limit} ${b.unit})`),
    ...(suppExposure.safety_blocks || [])
  ];
  const spacingAlerts = (protocol.safety_evaluation?.timing_conflicts || []).map(
    c => `${c.item1_title} vs ${c.item2_title}: ${c.warning_en}`
  );
  const hydrationAlerts: string[] = [];
  const fluidMax = r5Contract?.nutrient_constraints?.fluid_ml_max;
  if (fluidMax && protocol.hydration.total_scheduled_ml > fluidMax) {
    hydrationAlerts.push(`Scheduled hydration (${protocol.hydration.total_scheduled_ml} mL) exceeds prescribed fluid cap (${fluidMax} mL).`);
  }
  const exerciseAlerts = protocol.exercise.clinical_contraindications || [];

  const hasUlBreach = Object.values(suppExposure.exposures_by_nutrient || {}).some(b => b.exceeds_ul) || (suppExposure.safety_blocks || []).length > 0;
  const overall =
    r4Safety.overall_status === 'HARD_STOP' || hasUlBreach || hydrationAlerts.length > 0
      ? 'HARD_STOP'
      : r4Safety.overall_status === 'REQUIRES_REVIEW' || spacingAlerts.length > 0 || (suppExposure.safety_reviews || []).length > 0
      ? 'REVIEW_REQUIRED'
      : 'SAFE';

  return {
    overall_status: overall,
    hard_stop_alerts_en: hardStops,
    supplement_ul_alerts_en: ulAlerts,
    spacing_conflict_alerts_en: spacingAlerts,
    hydration_alerts_en: hydrationAlerts,
    exercise_alerts_en: exerciseAlerts
  };
}
