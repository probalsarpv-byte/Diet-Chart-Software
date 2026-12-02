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
import { parseTimeString } from '../../clinical-safety/mealTimingEngine';
import { DAY_NAMES, DAY_ROTATION_TEMPLATES, calculateMealTotals, createPlanMealItem } from '../weeklyPlanner';
import { evaluateDailyPlanConstraints } from '../r8/substitutionEngine';
import { foodBelongsToCategory } from '../r8/foodFoundation';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import { evaluateR4ProtocolSafety } from '../r4SafetyEngine';

export type ClinicalAuthoringMode = 'automatic' | 'manual_assisted' | 'hybrid';
export type ClinicalDeliveryMode = 'structured' | 'flexible' | 'hybrid';

export type TargetProvenance =
  | 'clinician_approved'
  | 'prescriber_documented'
  | 'evidence_based_estimate'
  | 'unconfirmed_candidate'
  | 'missing_required_info';

export interface AuthoritativeTargetResolution {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  completeness_status: 'complete' | 'incomplete_requires_reconciliation';
  provenance: TargetProvenance;
  missing_fields: string[];
}

export interface DietCandidateSuggestion {
  meal_slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner';
  food_id: string;
  name_en: string;
  name_bn: string;
  suggested_raw_grams: number;
  portion_provenance: 'reference_exchange_portion' | 'individualized_prescribed_portion';
  eligibility_status: 'safe_green' | 'caution_yellow';
  traffic_status: 'GREEN' | 'YELLOW';
  restrictions_en: string[];
  uncertainty_note_en?: string;
  kcal_est: number;
  protein_est_g: number;
  carbs_est_g: number;
  fat_est_g: number;
  fiber_est_g: number;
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
  missing_target_alerts_en: string[];
  target_completeness_status: 'complete' | 'incomplete_requires_reconciliation';
  macro_adequacy: {
    calories: number;
    target_calories: number;
    calorie_pct: number | null;
    protein_g: number;
    target_protein_g: number;
    protein_pct: number | null;
    carbs_g: number;
    target_carbs_g: number;
    carbs_pct: number | null;
    fat_g: number;
    target_fat_g: number;
    fat_pct: number | null;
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
 * Resolves authoritative daily nutrition targets WITHOUT fabricating 1800 kcal / 75g / 200g / 60g fallbacks.
 * Missing or zero targets leave completeness_status = 'incomplete_requires_reconciliation'.
 */
export function resolveAuthoritativeNutritionTargets(
  patient: PatientProfile,
  p3Context?: P3NutritionPlanningContext | null,
  r5Contract?: R5NutritionAdjustmentContract | null
): AuthoritativeTargetResolution {
  const missing: string[] = [];

  const rawCal = p3Context?.energyTargetCalories && p3Context.energyTargetCalories > 0
    ? p3Context.energyTargetCalories
    : patient.calculated?.target_calories && patient.calculated.target_calories > 0
    ? patient.calculated.target_calories
    : 0;
  if (rawCal <= 0) missing.push('calories');

  const rawProt = p3Context?.proteinTargetGrams && p3Context.proteinTargetGrams > 0
    ? p3Context.proteinTargetGrams
    : patient.calculated?.target_protein_g && patient.calculated.target_protein_g > 0
    ? patient.calculated.target_protein_g
    : 0;
  if (rawProt <= 0) missing.push('protein_g');

  const contractChoMax = (r5Contract?.nutrient_constraints as any)?.carbohydrate_g_max;
  const rawCarbs = contractChoMax && contractChoMax > 0
    ? contractChoMax
    : patient.calculated?.target_carbs_g && patient.calculated.target_carbs_g > 0
    ? patient.calculated.target_carbs_g
    : 0;
  if (rawCarbs <= 0) missing.push('carbs_g');

  const rawFat = patient.calculated?.target_fat_g && patient.calculated.target_fat_g > 0
    ? patient.calculated.target_fat_g
    : 0;
  if (rawFat <= 0) missing.push('fat_g');

  const provenance: TargetProvenance =
    missing.length > 0
      ? 'missing_required_info'
      : p3Context?.clinicalAssessmentApproved
      ? 'clinician_approved'
      : contractChoMax && contractChoMax > 0
      ? 'prescriber_documented'
      : patient.calculated?.is_estimated
      ? 'evidence_based_estimate'
      : 'unconfirmed_candidate';

  return {
    calories: rawCal > 0 ? Math.round(rawCal) : 0,
    protein_g: rawProt > 0 ? Math.round(rawProt * 10) / 10 : 0,
    carbs_g: rawCarbs > 0 ? Math.round(rawCarbs * 10) / 10 : 0,
    fat_g: rawFat > 0 ? Math.round(rawFat * 10) / 10 : 0,
    completeness_status: missing.length === 0 ? 'complete' : 'incomplete_requires_reconciliation',
    provenance,
    missing_fields: missing
  };
}

/**
 * Creates a genuinely EMPTY 7-day Manual Assisted weekly diet skeleton with zero prefilled foods
 * and zero fabricated nutritional targets (E03).
 */
export function createEmptyManualWeeklyPlan(
  patient: PatientProfile,
  p3Context?: P3NutritionPlanningContext | null,
  deliveryMode: ClinicalDeliveryMode = 'structured',
  r5Contract?: R5NutritionAdjustmentContract | null
): WeeklyDietPlan {
  const visitId = patient.current_visit_id || `vis_${patient.id}_manual`;
  const resolved = resolveAuthoritativeNutritionTargets(patient, p3Context, r5Contract);
  const targetMacros = {
    calories: resolved.calories,
    protein_g: resolved.protein_g,
    carbs_g: resolved.carbs_g,
    fat_g: resolved.fat_g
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
    target_completeness_status: resolved.completeness_status,
    target_provenance: resolved.provenance,
    missing_target_fields: resolved.missing_fields.length > 0 ? resolved.missing_fields : undefined,
    days,
    overall_safety_status: 'CLINICAL_REVIEW_REQUIRED',
    unresolved_hard_stops: [],
    meal_structure: '3_meals_1_snack',
    p2_handoff_summary: {
      clinicalAssessmentApproved: Boolean(p3Context?.clinicalAssessmentApproved),
      confirmedAllergies: patient.confirmed_allergies || [],
      feedingRoute: patient.feeding_status?.route || 'oral_standard',
      prescriptions: {},
      targetsDerivedFrom: resolved.completeness_status === 'complete'
        ? `Manual Assisted (${resolved.provenance})`
        : 'Manual Assisted (Incomplete Target Context — Clinician Reconciliation Required)'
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
          foodBelongsToCategory(f, category) &&
          keywords.some(k => `${f.name_en} ${f.name_bn}`.toLowerCase().includes(k.toLowerCase()))
      ) || safePool.find(f => foodBelongsToCategory(f, category));
    if (!match) return null;
    const isGreen = greenIds.has(match.id);
    const yellowEntry = !isGreen ? trafficLight.yellow.find(y => y.id === match.id) : undefined;
    const mult = grams / 100;
    const missingMicros: string[] = [];
    if (match.micronutrients?.potassium_mg == null) missingMicros.push('potassium');
    if (match.micronutrients?.phosphorus_mg == null) missingMicros.push('phosphorus');
    return {
      meal_slot: slot,
      food_id: match.id,
      name_en: match.name_en,
      name_bn: match.name_bn,
      suggested_raw_grams: grams,
      portion_provenance: 'reference_exchange_portion',
      eligibility_status: isGreen ? 'safe_green' : 'caution_yellow',
      traffic_status: isGreen ? 'GREEN' : 'YELLOW',
      restrictions_en: yellowEntry?.reasons?.map(r => r.note_en).filter(Boolean) || [],
      uncertainty_note_en: missingMicros.length > 0
        ? `Reference exchange portion (${grams}g); composition missing ${missingMicros.join(', ')} — verify individualized portion.`
        : `Standard reference exchange (${grams}g); adjust to individualized patient targets before approval.`,
      kcal_est: Math.round((match.per_100g.kcal ?? 0) * mult),
      protein_est_g: Math.round((match.per_100g.protein_g ?? 0) * mult * 10) / 10,
      carbs_est_g: Math.round((match.per_100g.carbs_g ?? 0) * mult * 10) / 10,
      fat_est_g: Math.round((match.per_100g.fat_g ?? 0) * mult * 10) / 10,
      fiber_est_g: Math.round((match.per_100g.fiber_g ?? 0) * mult * 10) / 10,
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

  let medHardStop = false;
  if (dayPlan) {
    const mealsByType = new Map<string, DietChartMeal>();
    for (const m of dayPlan.meals) {
      mealsByType.set(m.meal_type, m);
    }

    // Check EVERY insulin administration event (prandial rapid/regular, premixed, NPH)
    const adminEvents = r5Contract?.insulin_regimen?.administration_events || [];
    for (const ev of adminEvents) {
      if (ev.insulin_class === 'basal') continue;
      if (ev.is_timing_unknown || !ev.time || ev.time === 'UNKNOWN' || !ev.meal_slot_hint || ev.meal_slot_hint === 'unspecified') {
        medTimingAlerts.push(
          `Insulin "${ev.formulation_name}" timing/meal slot unknown — confirm injection-to-meal synchronization.`
        );
        continue;
      }
      const slotName =
        ev.meal_slot_hint === 'bedtime' && ev.insulin_class === 'premixed'
          ? 'dinner'
          : ev.meal_slot_hint;
      const meal = mealsByType.get(slotName);
      if (!meal || meal.items.length === 0) {
        medHardStop = true;
        medTimingAlerts.push(
          `HARD STOP: "${ev.formulation_name}" (${ev.time}) requires a coordinated ${slotName} meal with CHO.`
        );
        continue;
      }
      if ((meal.meal_carbs_g || 0) < 15) {
        medHardStop = true;
        medTimingAlerts.push(
          `HARD STOP: ${slotName} CHO (${meal.meal_carbs_g || 0}g) is <15g under active "${ev.formulation_name}" coverage.`
        );
      }
      const injParsed = parseTimeString(ev.time);
      const mealParsed = parseTimeString(meal.scheduled_time || meal.target_time || '');
      if (injParsed && mealParsed) {
        const gapMin = mealParsed.totalMinutes - injParsed.totalMinutes;
        const maxGap = ev.insulin_class === 'bolus_rapid' || ev.insulin_class === 'pump_rapid'
          ? 45
          : ev.insulin_class === 'premixed' || ev.insulin_class === 'bolus_regular'
          ? 60
          : 360;
        if (gapMin < -15 || gapMin > maxGap) {
          medHardStop = true;
          medTimingAlerts.push(
            `HARD STOP: Unsafe timing gap (${gapMin} min) between "${ev.formulation_name}" (${ev.time}) and ${slotName} (${meal.scheduled_time || meal.target_time}).`
          );
        }
      }
    }

    // Enforce clinician/prescriber meal-specific CHO bounds on authored meals
    const mealCarbSpecs = r5Contract?.meal_carbohydrate_targets;
    if (mealCarbSpecs) {
      for (const sk of ['breakfast', 'lunch', 'evening_snack', 'dinner'] as const) {
        const spec = mealCarbSpecs[sk];
        if (!spec || (spec.provenance !== 'clinician_approved' && spec.provenance !== 'prescriber_documented')) continue;
        const meal = mealsByType.get(sk);
        if (spec.required_meal_occasion && (!meal || meal.items.length === 0)) {
          medHardStop = true;
          medTimingAlerts.push(`HARD STOP: Required ${sk} meal is empty despite ${spec.provenance} CHO prescription.`);
          continue;
        }
        if (meal && meal.items.length > 0 && (
          (spec.min_carbs_g !== undefined && (meal.meal_carbs_g || 0) < spec.min_carbs_g - 3) ||
          (spec.max_carbs_g !== undefined && (meal.meal_carbs_g || 0) > spec.max_carbs_g + 3)
        )) {
          medHardStop = true;
          medTimingAlerts.push(
            `HARD STOP: ${sk} CHO (${meal.meal_carbs_g || 0}g) outside ${spec.provenance} range [${spec.min_carbs_g ?? '?'}g–${spec.max_carbs_g ?? '?'}g].`
          );
        }
      }
    }

    if (r5Contract?.nutrient_constraints?.carbohydrate_consistency_required) {
      const bf = mealsByType.get('breakfast');
      if (bf && bf.items.length === 0) {
        medHardStop = true;
        medTimingAlerts.push('Breakfast slot is currently empty despite active insulin/hypoglycemic medication therapy.');
      }
    }
  }

  const cals = dayPlan?.summary?.calories || 0;
  const prot = dayPlan?.summary?.protein_g || 0;
  const carb = dayPlan?.summary?.carbs_g || 0;
  const fat = dayPlan?.summary?.fat_g || 0;

  const missingTargetAlerts: string[] = [];
  if (!targetMacros.calories || targetMacros.calories <= 0) {
    missingTargetAlerts.push('Daily calorie target missing — complete anthropometrics/clinical reconciliation before approval.');
  }
  if (!targetMacros.protein_g || targetMacros.protein_g <= 0) {
    missingTargetAlerts.push('Daily protein target missing — complete clinical reconciliation before approval.');
  }
  if (!targetMacros.carbs_g || targetMacros.carbs_g <= 0) {
    missingTargetAlerts.push('Daily carbohydrate target missing — complete clinical reconciliation before approval.');
  }
  if (!targetMacros.fat_g || targetMacros.fat_g <= 0) {
    missingTargetAlerts.push('Daily fat target missing — complete clinical reconciliation before approval.');
  }

  const calPct = targetMacros.calories > 0 ? Math.round((cals / targetMacros.calories) * 100) : null;
  const protPct = targetMacros.protein_g > 0 ? Math.round((prot / targetMacros.protein_g) * 100) : null;
  const carbPct = targetMacros.carbs_g > 0 ? Math.round((carb / targetMacros.carbs_g) * 100) : null;
  const fatPct = targetMacros.fat_g > 0 ? Math.round((fat / targetMacros.fat_g) * 100) : null;

  const hasHardStop =
    allergenAlerts.length > 0 ||
    redAlerts.length > 0 ||
    medHardStop ||
    r8Check.hard_limit_violations_en.length > 0;
  const hasReview =
    items.length === 0 ||
    missingTargetAlerts.length > 0 ||
    (calPct !== null && (calPct < 75 || calPct > 125)) ||
    yellowAlerts.length > 0 ||
    medTimingAlerts.length > 0;

  return {
    overall_status: hasHardStop ? 'HARD_STOP' : hasReview ? 'REVIEW_REQUIRED' : 'SAFE',
    allergen_alerts_en: allergenAlerts,
    red_food_alerts_en: redAlerts,
    yellow_food_cautions_en: yellowAlerts,
    nutrient_cap_alerts_en: [...r8Check.hard_limit_violations_en, ...r8Check.indeterminate_reasons_en],
    medication_timing_alerts_en: medTimingAlerts,
    missing_target_alerts_en: missingTargetAlerts,
    target_completeness_status: missingTargetAlerts.length === 0 ? 'complete' : 'incomplete_requires_reconciliation',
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
