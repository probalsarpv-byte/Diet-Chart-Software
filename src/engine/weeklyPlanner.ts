import { reconcileFluidCeilings } from './clinicalCorrection/ca0203Safety';
/**
 * SHUDDHO Clinical Nutrition Planning Engine
 * Deterministic 7-Day Personalized Nutrition Plan Generator (Phase P3)
 * 
 * Complies with:
 * - Bangladesh Food Composition Database (FCTB)
 * - P2->P3 Authoritative Planning Handoff Contract
 * - Clinical Safety Precedence (Allergies > Feeding Route > Prescriptions > Medications > Disease Rules > Preferences)
 * - Deterministic ingredient variation across 7 days
 * - Item, Meal, and Day level lock preservation
 */

import { 
  FoodItem, 
  DietChartMeal, 
  DietChartMealItem, 
  FoodExchangeItem, 
  MealSlotConstraintError,
  PatientProfile, 
  TrafficLightResult,
  DayPlan,
  DayPlanSummary,
  WeeklyDietPlan,
  WeeklyDietPlanApprovalRecord,
  FoodCategory,
  FastingScheduleInfo,
  NutritionalAdequacyEvaluation
} from '../types';
import { 
  getCookedDisplay, 
  detectIncompatibleCombinations, 
  generateExchangesForFood, 
  selectSafeMealCandidate, createFoodRotationLedger, rankRotationCandidates, normalizeRotationMode,
  type RotationDay, type FoodRotationMode
} from './mealScaler';
import { P3NutritionPlanningContext } from './p2/types';
import {currentDraftReview,channelNotes,rankGreenDraftCandidates} from './p2/iciPrescriptionReview';
import {currentICIResponse,preferPreviouslyTolerated,pendingFoodReviewIds,responseSignature,macroTargetReview,responseNeedsReassessment,retainHardStop} from './p2/iciAdaptiveResponse';
import { validateInterventionPlan } from '../clinical-safety/interventionValidation';
import { evaluateFastingEligibility } from '../clinical-safety/fastingSafetyEngine';
import { evaluateMealScheduleTiming, parseTimeString } from '../clinical-safety/mealTimingEngine';
import { evaluateMenstrualCycleNutritionContext, resolvePlanDayCalendarDate } from './r91/menstrualCycleEngine';

function formatMinutesAs12h(totalMins: number): string {
  const norm = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const mins = norm % 60;
  const meridian = h24 >= 12 ? 'PM' : 'AM';
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return `${String(h12).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${meridian}`;
}

function adjustEatingWindowToMaxFastingHours(
  startStr: string,
  endStr: string,
  targetFastingHours: number
): { start: string; end: string } {
  const pStart = parseTimeString(startStr);
  const pEnd = parseTimeString(endStr);
  if (!pStart || !pEnd || targetFastingHours <= 0 || targetFastingHours >= 24) {
    return { start: startStr, end: endStr };
  }
  const desiredEatingMins = (24 - targetFastingHours) * 60;
  const currentEatingMins = ((pEnd.totalMinutes - pStart.totalMinutes) + 1440) % 1440;
  if (currentEatingMins >= desiredEatingMins - 15) {
    return { start: startStr, end: endStr };
  }
  const expandBy = desiredEatingMins - currentEatingMins;
  return {
    start: formatMinutesAs12h(pStart.totalMinutes - expandBy),
    end: endStr
  };
}

export function resolvePatientDayFastingConfig(
  patient: PatientProfile,
  dayNumber: number,
  calendarDate?: string
): {
  isPrescribedFasting: boolean;
  regimenType: 'intermittent_fasting_16_8' | 'time_restricted_14_10' | 'time_restricted_18_6' | 'circadian_12_12' | 'custom' | 'none';
  plannedFastingHours: number;
  eatingWindowStart: string;
  eatingWindowEnd: string;
  spansMidnight: boolean;
  cyclePhaseTemplateApplied?: boolean;
  cycleMealAdjustment?: 'standard' | 'frequent_gentle_meals';
} {
  const reg = patient.fasting_regimen;
  const effectiveDateStr = calendarDate || resolvePlanDayCalendarDate(reg?.intended_start_date || patient.visit_date, dayNumber);
  const dayDate = new Date(`${effectiveDateStr}T12:00:00Z`);
  const cycleCtx = evaluateMenstrualCycleNutritionContext(patient, Number.isNaN(dayDate.getTime()) ? new Date() : dayDate);

  const dayOverride = reg?.day_specific_overrides?.[dayNumber];
  if (dayOverride) {
    if (!dayOverride.is_fasting || dayOverride.regimen_type === 'none') {
      return {
        isPrescribedFasting: false,
        regimenType: 'none',
        plannedFastingHours: 0,
        eatingWindowStart: dayOverride.eating_window_start || '07:30 AM',
        eatingWindowEnd: dayOverride.eating_window_end || '08:00 PM',
        spansMidnight: false
      };
    }
    const start = dayOverride.eating_window_start || reg?.eating_window_start || '12:00 PM';
    const end = dayOverride.eating_window_end || reg?.eating_window_end || '08:00 PM';
    const pStart = parseTimeString(start);
    const pEnd = parseTimeString(end);
    const spansMidnight = Boolean(pStart && pEnd && pStart.totalMinutes > pEnd.totalMinutes);
    const hours = dayOverride.planned_fasting_hours ?? reg?.planned_fasting_hours ?? 16;
    return {
      isPrescribedFasting: true,
      regimenType: (dayOverride.regimen_type as any) || (hours === 12 ? 'circadian_12_12' : hours === 14 ? 'time_restricted_14_10' : hours === 18 ? 'time_restricted_18_6' : hours === 16 ? 'intermittent_fasting_16_8' : 'custom'),
      plannedFastingHours: hours,
      eatingWindowStart: start,
      eatingWindowEnd: end,
      spansMidnight
    };
  }

  let basePrescribed = false;
  let baseRegimen: 'intermittent_fasting_16_8' | 'time_restricted_14_10' | 'time_restricted_18_6' | 'circadian_12_12' | 'custom' | 'none' = 'none';
  let baseHours = 0;
  let baseStart = '07:30 AM';
  let baseEnd = '08:00 PM';

  if (reg) {
    if (!reg.is_prescribed_fasting || reg.regimen_type === 'none') {
      basePrescribed = false;
    } else {
      basePrescribed = true;
      baseRegimen = reg.regimen_type || 'intermittent_fasting_16_8';
      baseHours = reg.planned_fasting_hours || 16;
      baseStart = reg.eating_window_start || '12:00 PM';
      baseEnd = reg.eating_window_end || '08:00 PM';
    }
  } else if (patient.dietary_preferences?.meal_structure === 'intermittent_fasting_16_8') {
    basePrescribed = true;
    baseRegimen = 'intermittent_fasting_16_8';
    baseHours = 16;
    baseStart = (patient.dietary_preferences as any)?.eating_window_start || '12:00 PM';
    baseEnd = (patient.dietary_preferences as any)?.eating_window_end || '08:00 PM';
  }

  // Date-specific menstrual cycle phase template & never-auto-escalate fasting guard (E05)
  if (cycleCtx.phase_template_override) {
    const tpl = cycleCtx.phase_template_override;
    if (!tpl.allow_fasting) {
      return {
        isPrescribedFasting: false,
        regimenType: 'none',
        plannedFastingHours: 0,
        eatingWindowStart: tpl.eating_window_start || '07:30 AM',
        eatingWindowEnd: tpl.eating_window_end || '08:00 PM',
        spansMidnight: false,
        cyclePhaseTemplateApplied: true,
        cycleMealAdjustment: tpl.meal_frequency_adjustment
      };
    }
    if (basePrescribed) {
      const cappedHours = tpl.max_fasting_hours ? Math.min(baseHours, tpl.max_fasting_hours) : baseHours;
      const startCand = tpl.eating_window_start || baseStart;
      const endCand = tpl.eating_window_end || baseEnd;
      const adjusted = adjustEatingWindowToMaxFastingHours(startCand, endCand, cappedHours);
      const pS = parseTimeString(adjusted.start);
      const pE = parseTimeString(adjusted.end);
      return {
        isPrescribedFasting: true,
        regimenType: cappedHours === 12 ? 'circadian_12_12' : cappedHours === 14 ? 'time_restricted_14_10' : baseRegimen,
        plannedFastingHours: cappedHours,
        eatingWindowStart: adjusted.start,
        eatingWindowEnd: adjusted.end,
        spansMidnight: Boolean(pS && pE && pS.totalMinutes > pE.totalMinutes),
        cyclePhaseTemplateApplied: true,
        cycleMealAdjustment: tpl.meal_frequency_adjustment
      };
    }
  }

  if (basePrescribed && cycleCtx.is_applicable && !reg?.clinician_override_approved) {
    if (cycleCtx.max_recommended_fasting_hours === 0) {
      return {
        isPrescribedFasting: false,
        regimenType: 'none',
        plannedFastingHours: 0,
        eatingWindowStart: '07:30 AM',
        eatingWindowEnd: '08:00 PM',
        spansMidnight: false,
        cyclePhaseTemplateApplied: true
      };
    }
    if (baseHours > cycleCtx.max_recommended_fasting_hours) {
      const capped = cycleCtx.max_recommended_fasting_hours;
      const adjusted = adjustEatingWindowToMaxFastingHours(baseStart, baseEnd, capped);
      const pS = parseTimeString(adjusted.start);
      const pE = parseTimeString(adjusted.end);
      return {
        isPrescribedFasting: true,
        regimenType: capped === 12 ? 'circadian_12_12' : capped === 14 ? 'time_restricted_14_10' : baseRegimen,
        plannedFastingHours: capped,
        eatingWindowStart: adjusted.start,
        eatingWindowEnd: adjusted.end,
        spansMidnight: Boolean(pS && pE && pS.totalMinutes > pE.totalMinutes),
        cyclePhaseTemplateApplied: true
      };
    }
  }

  const pStart = parseTimeString(baseStart);
  const pEnd = parseTimeString(baseEnd);
  return {
    isPrescribedFasting: basePrescribed,
    regimenType: baseRegimen,
    plannedFastingHours: basePrescribed ? baseHours : 0,
    eatingWindowStart: baseStart,
    eatingWindowEnd: baseEnd,
    spansMidnight: Boolean(basePrescribed && pStart && pEnd && pStart.totalMinutes > pEnd.totalMinutes)
  };
}

function computeDynamicFastingSlotTimes(eatingWindowStart: string, eatingWindowEnd: string): {
  firstMealTime: string;
  midWindowSnackTime: string;
  lastMealTime: string;
} {
  const pStart = parseTimeString(eatingWindowStart);
  const pEnd = parseTimeString(eatingWindowEnd);
  if (!pStart || !pEnd) {
    return { firstMealTime: '12:30 PM', midWindowSnackTime: '04:30 PM', lastMealTime: '07:30 PM' };
  }
  const durationMins = ((pEnd.totalMinutes - pStart.totalMinutes) + 1440) % 1440 || 480;
  const firstOffset = Math.min(30, Math.floor(durationMins * 0.1));
  const lastOffset = Math.max(firstOffset + 60, durationMins - Math.min(30, Math.floor(durationMins * 0.1)));
  const spanMins = lastOffset - firstOffset;
  const midOffset = firstOffset + Math.round((spanMins * 0.57) / 30) * 30;
  return {
    firstMealTime: formatMinutesAs12h(pStart.totalMinutes + firstOffset),
    midWindowSnackTime: formatMinutesAs12h(pStart.totalMinutes + midOffset),
    lastMealTime: formatMinutesAs12h(pStart.totalMinutes + lastOffset)
  };
}
import { aggregateMealItemsNutrients, getPreferredCookingFatKeywords, fn05PortionPresentation } from './r8/foodFoundation';
import { evaluateDailyPlanConstraints } from './r8/substitutionEngine';
import {
  InsulinAdministrationEvent,
  MealCarbohydrateTargetSpec,
  R5NutritionAdjustmentContract
} from '../types/r5Systems';
import { buildR5NutritionAdjustmentContract } from './r5NutritionContract';
import { resolveUnifiedPatientMedications } from './canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from './r5InsulinEngine';
import foodsData from '../data/foods.json';

const defaultFoods = foodsData as FoodItem[];

export const DAY_NAMES: { bn: string; en: string }[] = [
  { bn: '১ম দিন (শনিবার / শুরু)', en: 'Day 1 (Saturday / Kickoff)' },
  { bn: '২য় দিন (রবিবার)', en: 'Day 2 (Sunday)' },
  { bn: '৩য় দিন (সোমবার)', en: 'Day 3 (Monday)' },
  { bn: '৪র্থ দিন (মঙ্গলবার)', en: 'Day 4 (Tuesday)' },
  { bn: '৫ম দিন (বুধবার)', en: 'Day 5 (Wednesday)' },
  { bn: '৬ষ্ঠ দিন (বৃহস্পতিবার)', en: 'Day 6 (Thursday)' },
  { bn: '৭ম দিন (শুক্রবার)', en: 'Day 7 (Friday)' },
];

export interface DayRotationKeywordTemplate {
  morningVeg: string[];
  breakfastProtein: string[];
  breakfastGrain: string[];
  breakfastVeg: string[];
  lunchGrain: string[];
  lunchProtein: string[];
  lunchVeg: string[];
  eveningSeed: string[];
  dinnerProtein: string[];
  dinnerVeg: string[];
}

export const DAY_ROTATION_TEMPLATES: DayRotationKeywordTemplate[] = [
  // Day 1
  {
    morningVeg: ['cucumber', 'gourd', 'papaya', 'শসা'],
    breakfastProtein: ['egg', 'chicken', 'ডিম', 'lentil', 'paneer'],
    breakfastGrain: ['flour', 'roti', 'ruti', 'atta', 'oats', 'রুটি'],
    breakfastVeg: ['papaya', 'gourd', 'pepe', 'পেঁপে', 'ঝিঙে'],
    lunchGrain: ['red rice', 'rice', 'চাল', 'ভাত'],
    lunchProtein: ['rui', 'fish', 'মাছ', 'chicken'],
    lunchVeg: ['spinach', 'palong', 'shak', 'শাক'],
    eveningSeed: ['pumpkin', 'chia', 'seed', 'বীজ'],
    dinnerProtein: ['chicken', 'মুরগি', 'fish', 'egg', 'ডিম'],
    dinnerVeg: ['bottle gourd', 'gourd', 'লাউ', 'pepe'],
  },
  // Day 2
  {
    morningVeg: ['gourd', 'cucumber', 'ঝিঙে', 'শসা'],
    breakfastProtein: ['egg', 'ডিম', 'boiled egg', 'moong', 'lentil'],
    breakfastGrain: ['oats', 'atta', 'roti', 'রুটি'],
    breakfastVeg: ['gourd', 'ঝিঙে', 'pepe'],
    lunchGrain: ['rice', 'atash', 'চাল', 'ভাত'],
    lunchProtein: ['katla', 'fish', 'মাছ', 'chicken'],
    lunchVeg: ['lal shak', 'লাল শাক', 'amaranth', 'শাক'],
    eveningSeed: ['chia', 'seed', 'almond', 'বাদাম'],
    dinnerProtein: ['fish', 'মাছ', 'chicken', 'egg'],
    dinnerVeg: ['jhinge', 'ঝিঙে', 'pepe'],
  },
  // Day 3
  {
    morningVeg: ['papaya', 'cucumber', 'পেঁপে', 'শসা'],
    breakfastProtein: ['lentil', 'ডাল', 'paneer', 'egg', 'ডিম'],
    breakfastGrain: ['flour', 'roti', 'রুটি'],
    breakfastVeg: ['potol', 'পটল', 'gourd'],
    lunchGrain: ['brown rice', 'red rice', 'rice', 'ভাত'],
    lunchProtein: ['chicken', 'মুরগি', 'fish', 'ডাল'],
    lunchVeg: ['danta shak', 'ডাটা শাক', 'shak'],
    eveningSeed: ['roasted chickpea', 'seed', 'ছোলা'],
    dinnerProtein: ['telapia', 'fish', 'মাছ', 'chicken', 'tofu'],
    dinnerVeg: ['chichinga', 'চিচিঙ্গা', 'gourd', 'লাউ'],
  },
  // Day 4
  {
    morningVeg: ['cucumber', 'gourd', 'শসা'],
    breakfastProtein: ['egg', 'ডিম', 'chicken', 'paneer'],
    breakfastGrain: ['roti', 'atta', 'রুটি'],
    breakfastVeg: ['papaya', 'pepe', 'পেঁপে'],
    lunchGrain: ['rice', 'চাল', 'ভাত'],
    lunchProtein: ['shol', 'fish', 'মাছ', 'mrigel', 'chicken'],
    lunchVeg: ['palong', 'spinach', 'shak', 'শাক'],
    eveningSeed: ['sunflower', 'seed', 'almond'],
    dinnerProtein: ['lentil', 'ডাল', 'egg', 'ডিম', 'chicken'],
    dinnerVeg: ['potol', 'পটল', 'ঝিঙে'],
  },
  // Day 5
  {
    morningVeg: ['papaya', 'cucumber', 'পেঁপে', 'লাউ'],
    breakfastProtein: ['egg', 'ডিম', 'chickpea', 'lentil'],
    breakfastGrain: ['oats', 'roti', 'রুটি'],
    breakfastVeg: ['gourd', 'লাউ', 'pepe'],
    lunchGrain: ['red rice', 'rice', 'ভাত'],
    lunchProtein: ['boal', 'pangas', 'fish', 'মাছ', 'chicken'],
    lunchVeg: ['lal shak', 'লাল শাক', 'শাক'],
    eveningSeed: ['pumpkin', 'seed', 'বীজ'],
    dinnerProtein: ['chicken', 'মুরগি', 'fish', 'egg'],
    dinnerVeg: ['bottle gourd', 'লাউ', 'ঝিঙে'],
  },
  // Day 6
  {
    morningVeg: ['gourd', 'cucumber', 'ঝিঙে'],
    breakfastProtein: ['egg', 'ডিম', 'paneer', 'lentil'],
    breakfastGrain: ['roti', 'atta', 'রুটি'],
    breakfastVeg: ['pepe', 'পেঁপে', 'gourd'],
    lunchGrain: ['rice', 'চাল', 'ভাত'],
    lunchProtein: ['magur', 'shing', 'fish', 'মাছ', 'chicken'],
    lunchVeg: ['danta shak', 'ডাটা শাক', 'shak', 'শাক'],
    eveningSeed: ['chia', 'seed', 'বাদাম'],
    dinnerProtein: ['fish', 'মাছ', 'chicken', 'egg'],
    dinnerVeg: ['jhinge', 'ঝিঙে', 'লাউ'],
  },
  // Day 7
  {
    morningVeg: ['cucumber', 'papaya', 'শসা', 'পেঁপে'],
    breakfastProtein: ['egg', 'ডিম', 'lentil', 'ডাল'],
    breakfastGrain: ['roti', 'flour', 'রুটি'],
    breakfastVeg: ['potol', 'পটল', 'pepe'],
    lunchGrain: ['rice', 'চাল', 'ভাত'],
    lunchProtein: ['katla', 'rui', 'fish', 'মাছ', 'chicken'],
    lunchVeg: ['shak', 'শাক', 'palong', 'সবজি'],
    eveningSeed: ['sunflower', 'seed', 'nuts'],
    dinnerProtein: ['chicken', 'মুরগি', 'fish', 'মাছ'],
    dinnerVeg: ['bottle gourd', 'লাউ', 'pepe'],
  },
];

/**
 * Score a meal's nutritional totals and check for incompatible combinations
 */
export function calculateMealTotals(
  items: DietChartMealItem[], 
  allFoods?: FoodItem[],
  slotErrors: MealSlotConstraintError[] = []
) {
  const resolvedFoods = (allFoods && allFoods.length > 0) ? allFoods : defaultFoods;
  let meal_calories = 0;
  let meal_protein_g = 0;
  let meal_carbs_g = 0;
  let meal_fat_g = 0;

  for (const item of items) {
    if (item.is_recipe_item || item.recipe_reference) {
      const recTotals = aggregateMealItemsNutrients([item], ['energy', 'protein', 'available_carbohydrate', 'total_fat'], resolvedFoods);
      meal_calories += Math.round(recTotals['energy']?.known_total ?? item.kcal ?? 0);
      meal_protein_g += recTotals['protein']?.known_total ?? item.protein_g ?? 0;
      meal_carbs_g += recTotals['available_carbohydrate']?.known_total ?? item.carbs_g ?? 0;
      meal_fat_g += recTotals['total_fat']?.known_total ?? item.fat_g ?? 0;
    } else {
      meal_calories += item.kcal || 0;
      meal_protein_g += item.protein_g || 0;
      meal_carbs_g += item.carbs_g || 0;
      meal_fat_g += item.fat_g || 0;
    }
  }
  meal_calories = Math.round(meal_calories);
  meal_protein_g = Math.round(meal_protein_g * 10) / 10;
  meal_carbs_g = Math.round(meal_carbs_g * 10) / 10;
  meal_fat_g = Math.round(meal_fat_g * 10) / 10;

  // Approximate Glycemic Load (GL) with is_estimated flag
  const meal_gl = Math.round(items.reduce((sum, i) => {
    const food = resolvedFoods.find(f => f.id === i.food_id);
    const estGi = food?.glycemic_load === 'low' ? 35 : food?.glycemic_load === 'medium' ? 55 : 75;
    return sum + ((i.carbs_g * estGi) / 100);
  }, 0));

  const meal_pral = Math.round(items.reduce((sum, i) => {
    const food = resolvedFoods.find(f => f.id === i.food_id);
    return sum + ((food?.pral_score || 0) * (i.raw_weight_g / 100));
  }, 0) * 10) / 10;

  return {
    meal_calories,
    meal_protein_g,
    meal_carbs_g,
    meal_fat_g,
    meal_gl,
    meal_gl_is_estimated: true,
    meal_pral,
    incompatible_warnings: detectIncompatibleCombinations(items),
    slot_errors: slotErrors.length > 0 ? slotErrors : undefined
  };
}

/**
 * Creates a single DietChartMealItem with food exchanges, cooked portion display, and traffic status.
 */
export function createPlanMealItem(
  food: FoodItem, 
  rawG: number, 
  allFoods: FoodItem[],
  greenIds: Set<string>,
  redIds: Set<string>,
  yellowIds: Set<string>,
  trafficStatus: 'GREEN' | 'YELLOW' = 'GREEN'
): DietChartMealItem {
  const portion=fn05PortionPresentation(food,rawG);
  const cookedG=portion.weight;
  const display=portion.known&&food.raw_vs_cooked_state!=='cooked'?getCookedDisplay(food,rawG,cookedG):{en:portion.en,bn:portion.bn};
  const multiplier = rawG / 100;
  return {
    id: `item_${food.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    food_id: food.id,
    food_name_bn: food.name_bn,
    food_name_en: food.name_en,
    category: food.category,
    raw_weight_g: rawG,
    cooked_weight_g: cookedG,
    cooked_display_bn: display.bn,
    cooked_display_en: display.en,
    kcal: Math.round((food.per_100g.kcal ?? 0) * multiplier),
    protein_g: Math.round((food.per_100g.protein_g ?? 0) * multiplier * 10) / 10,
    carbs_g: Math.round((food.per_100g.carbs_g ?? 0) * multiplier * 10) / 10,
    fat_g: Math.round((food.per_100g.fat_g ?? 0) * multiplier * 10) / 10,
    fiber_g: Math.round((food.per_100g.fiber_g ?? 0) * multiplier * 10) / 10,
    prep_note_bn: food.prep_note_bn,
    prep_note_en: food.prep_note_en,
    alternatives: generateExchangesForFood(food, rawG, allFoods, greenIds, redIds, yellowIds),
    traffic_status: trafficStatus
  };
}

/**
 * Portion Input Validation Guard
 * Guards against extreme, non-numeric, or corrupting portion inputs.
 */
export function validatePortionInput(rawGrams: number): { 
  is_valid: boolean; 
  error_en?: string; 
  error_bn?: string; 
  sanitized_grams: number 
} {
  if (typeof rawGrams !== 'number' || isNaN(rawGrams) || !isFinite(rawGrams)) {
    return {
      is_valid: false,
      error_en: 'Portion size must be a valid numeric value.',
      error_bn: 'পরিমাণের মান অবশ্যই একটি বৈধ সংখ্যা হতে হবে।',
      sanitized_grams: 100
    };
  }
  if (rawGrams <= 0) {
    return {
      is_valid: false,
      error_en: 'Portion size must be greater than 0 grams.',
      error_bn: 'পরিমাণ ০ গ্রামের চেয়ে বেশি হতে হবে।',
      sanitized_grams: 50
    };
  }
  if (rawGrams > 1500) {
    return {
      is_valid: false,
      error_en: 'Portion size cannot exceed 1,500 grams per single ingredient.',
      error_bn: 'একটি উপাদানের পরিমাণ ১,৫০০ গ্রামের বেশি হতে পারে না।',
      sanitized_grams: 1500
    };
  }
  return {
    is_valid: true,
    sanitized_grams: Math.round(rawGrams * 10) / 10
  };
}

/**
 * Evaluates whether a planned day meets authoritative nutritional targets.
 * Flags significant caloric deficit (>15%), protein deficit (>15%), or adult BMR floor violations.
 * Provides transparent parameter-level adequacy evaluation without false unqualified claims.
 */
export function evaluateNutritionalAdequacy(
  plannedDaySummary: DayPlanSummary,
  targetMacros: { calories: number; protein_g: number; carbs_g: number; fat_g: number },
  patient: PatientProfile
): NutritionalAdequacyEvaluation {
  const calPct = Math.round((plannedDaySummary.calories / Math.max(1, targetMacros.calories)) * 100);
  const protPct = Math.round((plannedDaySummary.protein_g / Math.max(1, targetMacros.protein_g)) * 100);

  const deficits: string[] = [];
  const deficits_bn: string[] = [];

  // Calorie deficit check: >15% deficit (i.e. <85% of target) is clinically significant
  let energyStatus: 'adequate' | 'deficit' | 'excess' | 'bmr_floor_breach' = 'adequate';
  if (calPct < 85) {
    energyStatus = 'deficit';
    const missingKcal = targetMacros.calories - plannedDaySummary.calories;
    deficits.push(`Calorie intake is ${calPct}% of target (Deficit: -${missingKcal} kcal).`);
    deficits_bn.push(`দৈনিক ক্যালোরি লক্ষ্যমাত্রার ${calPct}% (ঘাটতি: -${missingKcal} কিলোক্যালোরি)।`);
  } else if (calPct > 120) {
    energyStatus = 'excess';
    const excessKcal = plannedDaySummary.calories - targetMacros.calories;
    deficits.push(`Calorie intake is ${calPct}% of target (Excess: +${excessKcal} kcal).`);
    deficits_bn.push(`দৈনিক ক্যালোরি লক্ষ্যমাত্রার চেয়ে বেশি (${calPct}%, অতিরিক্ত: +${excessKcal} কিলোক্যালোরি)।`);
  }

  // Protein deficit check: >15% deficit
  let proteinStatus: 'adequate' | 'deficit' | 'excess' = 'adequate';
  if (protPct < 85) {
    proteinStatus = 'deficit';
    const missingProt = Math.round((targetMacros.protein_g - plannedDaySummary.protein_g) * 10) / 10;
    deficits.push(`Protein intake is ${protPct}% of target (Deficit: -${missingProt}g).`);
    deficits_bn.push(`আমিষ গ্রহণ লক্ষ্যমাত্রার ${protPct}% (ঘাটতি: -${missingProt} গ্রাম)।`);
  } else if (protPct > 150) {
    proteinStatus = 'excess';
  }

  // Check adult BMR floor
  const bmr = patient.calculated?.bmr;
  if (bmr && plannedDaySummary.calories < bmr && patient.population_group !== 'pediatric' && patient.population_group !== 'adolescent') {
    energyStatus = 'bmr_floor_breach';
    deficits.push(`Planned calories (${plannedDaySummary.calories} kcal) fall below somatic BMR floor (${bmr} kcal).`);
    deficits_bn.push(`পরিকল্পিত ক্যালোরি (${plannedDaySummary.calories} kcal) রোগীর বিএমআর (${bmr} kcal) এর চেয়ে কম।`);
  }

  // Macronutrient balance (Atwater-derived proportions of planned intake)
  const totalMacroKcal = (plannedDaySummary.carbs_g * 4) + (plannedDaySummary.protein_g * 4) + (plannedDaySummary.fat_g * 9);
  let carbsPct = 0;
  let proteinPct = 0;
  let fatPct = 0;
  if (totalMacroKcal > 0) {
    carbsPct = Math.round(((plannedDaySummary.carbs_g * 4) / totalMacroKcal) * 100);
    proteinPct = Math.round(((plannedDaySummary.protein_g * 4) / totalMacroKcal) * 100);
    fatPct = Math.round(((plannedDaySummary.fat_g * 9) / totalMacroKcal) * 100);
  }
  const isBalanced = carbsPct >= 40 && carbsPct <= 70 && proteinPct >= 10 && proteinPct <= 35 && fatPct >= 15 && fatPct <= 40;

  const isAdequate = deficits.length === 0;

  return {
    is_adequate: isAdequate,
    calorie_achievement_pct: calPct,
    protein_achievement_pct: protPct,
    deficits,
    deficits_bn,
    overall_status: isAdequate ? 'adequate_for_evaluated_parameters' : 'targets_not_achieved',
    status_label_en: isAdequate ? 'Nutritional Targets Achieved (Evaluated Parameters)' : 'Nutritional Targets Not Achieved',
    status_label_bn: isAdequate ? 'মূল্যায়িত প্যারামিটারে পুষ্টির লক্ষ্যমাত্রা অর্জিত' : 'পুষ্টির লক্ষ্যমাত্রা অর্জিত হয়নি',
    energy_assessment: {
      target_kcal: targetMacros.calories,
      planned_kcal: plannedDaySummary.calories,
      achievement_pct: calPct,
      status: energyStatus
    },
    protein_assessment: {
      target_g: targetMacros.protein_g,
      planned_g: plannedDaySummary.protein_g,
      achievement_pct: protPct,
      status: proteinStatus
    },
    macronutrient_balance: {
      carbs_pct: carbsPct,
      protein_pct: proteinPct,
      fat_pct: fatPct,
      is_balanced: isBalanced
    },
    micronutrient_assessment: {
      evaluated_nutrients: ['Fiber', 'PRAL', 'Glycemic Load'],
      missing_nutrients: ['Vitamins A, C, D, B12', 'Folate', 'Iron (bioavailable)', 'Zinc', 'Calcium'],
      has_incomplete_data: true
    },
    data_completeness: {
      status: 'partial',
      note_en: 'Macronutrients, Fiber, and Glycemic metrics evaluated. Detailed micronutrient adequacy requires laboratory biomarker correlation or comprehensive FCTB profiling.',
      note_bn: 'ম্যাক্রোনিউট্রিয়েন্ট, ফাইবার এবং গ্লাইসেমিক মান মূল্যায়িত হয়েছে। মাইক্রোনিউট্রিয়েন্টের সম্পূর্ণ পর্যালোচনার জন্য ল্যাব টেস্ট বা পূর্ণাঙ্গ ডাটাবেস প্রয়োজন।'
    }
  };
}

function synchronizeSlotTimeWithInsulin(
  slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner',
  defaultTime: string,
  adminEvents: InsulinAdministrationEvent[]
): { scheduledTime: string; coordinatedEventIds: string[] } {
  const matched = adminEvents.filter(ev => {
    if (ev.is_timing_unknown || !ev.time || ev.time === 'UNKNOWN') return false;
    if (ev.insulin_class === 'basal' || ev.insulin_class === 'unknown') return false;
    if (ev.meal_slot_hint === slot) return true;
    if (slot === 'dinner' && ev.meal_slot_hint === 'bedtime' && ev.insulin_class === 'premixed') return true;
    return false;
  });

  if (matched.length === 0) {
    return { scheduledTime: defaultTime, coordinatedEventIds: [] };
  }

  const primary = matched[0];
  const parsed = parseTimeString(primary.time);
  if (!parsed) {
    return { scheduledTime: defaultTime, coordinatedEventIds: matched.map(e => `${e.record_id}@${e.time}`) };
  }

  const offsetMin =
    primary.insulin_class === 'bolus_rapid' || primary.insulin_class === 'pump_rapid'
      ? 10
      : primary.insulin_class === 'premixed'
      ? 20
      : 30; // bolus_regular / nph

  return {
    scheduledTime: formatMinutesAs12h(parsed.totalMinutes + offsetMin),
    coordinatedEventIds: matched.map(e => `${e.record_id}@${e.time}`)
  };
}

/**
 * Generates meals for one day adhering strictly to deterministic clinical rotation templates,
 * reconciled medication/insulin constraints, authoritative meal CHO targets, and locks.
 */
export function generateMealsForDay(
  dayNumber: number, // 1 to 7
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLightResult: TrafficLightResult,
  targetMacros: { calories: number; protein_g: number; carbs_g: number; fat_g: number },
  existingDayMeals?: DietChartMeal[],
  lockedMeals?: Record<string, boolean>,
  lockedItems?: Record<string, boolean>,
  p3Context?: P3NutritionPlanningContext | null,
  dayCalendarDate?: string,
  rotation?: {history:readonly RotationDay[];previousDay?:RotationDay;mode:FoodRotationMode;onRotation?:()=>void}
): DietChartMeal[] {
  const templateIndex = (dayNumber - 1) % DAY_ROTATION_TEMPLATES.length;
  const tmpl = DAY_ROTATION_TEMPLATES[templateIndex];

  const { green: eligibleGreenFoods, yellow: yellowFoods, red: redFoods } = trafficLightResult;
  const iciReview=currentDraftReview(p3Context?.iciDraftReview,patient.id,patient.current_visit_id);
  const greenFoods=rankGreenDraftCandidates(eligibleGreenFoods,p3Context?.clinicalAssessmentApproved&&!p3Context.analysisInvalidatedAt?iciReview:undefined);
  // Historical reported tolerance is a soft, exact-ID preference within the same safety tier.
  // Never override locked items, prescribed exclusions or the original eligibility algorithm.
  const iciResponse=currentICIResponse(p3Context?.iciResponseReview,patient.id,patient.current_visit_id);
  const previousSymptomIds=iciResponse?.deprioritizeFoodIds||[];
  const avoidedFoods=new Set(previousSymptomIds);
  const blockedFoods=new Set(redFoods.map(f=>f.id));
  const rotationPriority=p3Context?.clinicalAssessmentApproved&&!p3Context.analysisInvalidatedAt?iciReview?.foodPriority||'none':'none';
  const rotationLedger=rotation ? createFoodRotationLedger(allFoods,rotation.history,dayNumber,rotation.previousDay,rotation.mode) : undefined;
  // A clinically constrained warfarin schedule needs vitamin K consistency, not automatic rotation.
  // Other clinically constrained days still pass the existing daily/weekly clinical validators.
  const warfarinActive=resolveUnifiedPatientMedications(patient).active_records.some(m=>
    `${m.generic_name||''} ${m.brand_name||''} ${(m.active_ingredients||[]).join(' ')}`.toLowerCase().includes('warfarin'));
  let activeRotationMeal:string|undefined;
  const selectICIMealCandidate=(...args:Parameters<typeof selectSafeMealCandidate>):ReturnType<typeof selectSafeMealCandidate>=>{
    const original=selectSafeMealCandidate(...args);
    const baseline=preferPreviouslyTolerated(original,previousSymptomIds,()=>selectSafeMealCandidate(args[0],args[1],args[2],args[3],args[4].filter(f=>!avoidedFoods.has(f.id)),args[5].filter(f=>!avoidedFoods.has(f.id)),args[6],args[7]));
    if(!rotationLedger||!activeRotationMeal||warfarinActive||!baseline.food||baseline.trafficStatus!=='GREEN'||avoidedFoods.has(baseline.food.id))return baseline;
    const candidates=rankRotationCandidates(baseline.food,args[4],args[1],args[2],rotationLedger,activeRotationMeal,avoidedFoods,blockedFoods,rotationPriority);
    // Re-use the native selector for every shortlisted candidate, including all preference/category checks.
    // No relaxation of RED exclusion, no change of traffic tier, no unreviewed alternative.
    for(const candidate of candidates){
      const checked=selectSafeMealCandidate(args[0],args[1],args[2],args[3],[candidate],[],args[6],args[7]);
      if(checked.food?.id===candidate.id&&checked.trafficStatus==='GREEN'){rotation?.onRotation?.();return checked;}
    }
    return baseline;
  };
  const greenIds = new Set(greenFoods.map(f => f.id));
  const yellowIds = new Set(yellowFoods.map(f => f.id));
  const redIds = new Set(redFoods.map(f => f.id));

  // 1. Evaluate Fasting Eligibility with proposed day-specific duration & calendar date (E05 date-specific cycle + dynamic fasting)
  const resolvedCalDate = dayCalendarDate || resolvePlanDayCalendarDate(patient.fasting_regimen?.intended_start_date || patient.visit_date, dayNumber);
  const dayDateObj = new Date(`${resolvedCalDate}T12:00:00Z`);
  const dayFastingCfg = resolvePatientDayFastingConfig(patient, dayNumber, resolvedCalDate);
  const isExplicitFastingPrescribed = dayFastingCfg.isPrescribedFasting;
  const pref = patient.dietary_preferences?.meal_structure;
  const proposedFastingHours = isExplicitFastingPrescribed ? dayFastingCfg.plannedFastingHours : 0;
  const fastingCheck = evaluateFastingEligibility(
    patient,
    proposedFastingHours > 0 ? proposedFastingHours : 16,
    Number.isNaN(dayDateObj.getTime()) ? new Date() : dayDateObj
  );
  const isFastingContraindicated = !fastingCheck.eligibility.is_eligible_for_fasting || 
    fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP');

  // 1b. Reconciled medication & insulin/secretagogue coordination (E01)
  const unifiedMeds = resolveUnifiedPatientMedications(patient);
  const effectiveR5Contract =
    p3Context?.r5NutritionConstraints ||
    buildR5NutritionAdjustmentContract({ patient, r5Medications: unifiedMeds.active_records });
  const insulinCtx = analyzeInsulinRegimen(unifiedMeds.active_records);
  const diabetesMedRisk = analyzeCombinedDiabetesMedications(unifiedMeds.active_records);
  const adminEvents = insulinCtx.regimen_context.administration_events || [];
  const mealCarbContract = effectiveR5Contract.meal_carbohydrate_targets;
  const requiresConsistentMeals =
    insulinCtx.has_insulin ||
    diabetesMedRisk.active_classes.includes('sulfonylurea') ||
    diabetesMedRisk.active_classes.includes('meglitinide') ||
    insulinCtx.regimen_context.is_fixed_meal_dosing;
  const snackIndicatedByMeds = Boolean(mealCarbContract?.evening_snack?.clinically_indicated_snack);

  // 2. Determine Meal Structure
  let structure: '3_meals' | '3_meals_1_snack' | '5_meals_traditional' | 'intermittent_fasting_16_8' = '3_meals_1_snack';

  if (existingDayMeals && existingDayMeals.length > 0) {
    const hasMorning = existingDayMeals.some(m => m.meal_type === 'morning_protocol');
    const hasBreakfast = existingDayMeals.some(m => m.meal_type === 'breakfast');
    const hasSnack = existingDayMeals.some(m => m.meal_type === 'evening_snack' || m.meal_type === 'mid_morning');
    if (!hasBreakfast && existingDayMeals.some(m => m.meal_type === 'lunch')) {
      if (isExplicitFastingPrescribed && !isFastingContraindicated && !requiresConsistentMeals) {
        structure = 'intermittent_fasting_16_8';
      } else {
        structure = (pref === '3_meals' && !snackIndicatedByMeds) ? '3_meals' : '3_meals_1_snack';
      }
    } else if (hasMorning) {
      structure = '5_meals_traditional';
    } else if (hasSnack || snackIndicatedByMeds) {
      structure = '3_meals_1_snack';
    } else {
      structure = '3_meals';
    }
  } else {
    if (dayFastingCfg.cycleMealAdjustment === 'frequent_gentle_meals' && !isExplicitFastingPrescribed) {
      structure = '5_meals_traditional';
    } else if (isExplicitFastingPrescribed) {
      if (isFastingContraindicated || requiresConsistentMeals) {
        structure = snackIndicatedByMeds ? '3_meals_1_snack' : pref === '3_meals' ? '3_meals' : '3_meals_1_snack';
      } else if (dayFastingCfg.plannedFastingHours <= 12 && !dayFastingCfg.spansMidnight) {
        // 12:12 circadian rest preserves morning breakfast within 12h daytime window
        structure = '3_meals_1_snack';
      } else {
        structure = 'intermittent_fasting_16_8';
      }
    } else if (pref === '3_meals') {
      structure = snackIndicatedByMeds ? '3_meals_1_snack' : '3_meals';
    } else if (pref === '3_meals_1_snack') {
      structure = '3_meals_1_snack';
    } else if (patient.dietary_preferences?.include_morning_protocol === true) {
      structure = '5_meals_traditional';
    } else if (patient.population_group === 'pediatric' || (patient.age && patient.age < 18)) {
      structure = '5_meals_traditional';
    } else {
      structure = '3_meals_1_snack';
    }
  }

  // 3. Authoritative Meal-Specific Carbohydrate & Macro Allocation (replaces fixed shares whenever contract defines meal targets!)
  const { protein_g: targetProtein, carbs_g: targetCarbs, fat_g: targetFat } = targetMacros;
  let breakfastShare = { protein: 0.25, carbs: 0.25, fat: 0.20 };
  let lunchShare = { protein: 0.40, carbs: 0.45, fat: 0.45 };
  let snackShare = { protein: 0.10, carbs: 0.10, fat: 0.10 };
  let dinnerShare = { protein: 0.25, carbs: 0.20, fat: 0.25 };

  if (structure === 'intermittent_fasting_16_8') {
    breakfastShare = { protein: 0, carbs: 0, fat: 0 };
    lunchShare = { protein: 0.45, carbs: 0.50, fat: 0.45 };
    snackShare = { protein: 0.10, carbs: 0.15, fat: 0.20 };
    dinnerShare = { protein: 0.45, carbs: 0.35, fat: 0.35 };
  } else if (structure === '3_meals') {
    breakfastShare = { protein: 0.30, carbs: 0.30, fat: 0.25 };
    lunchShare = { protein: 0.40, carbs: 0.45, fat: 0.45 };
    snackShare = { protein: 0, carbs: 0, fat: 0 };
    dinnerShare = { protein: 0.30, carbs: 0.25, fat: 0.30 };
  } else if (structure === '3_meals_1_snack') {
    breakfastShare = { protein: 0.25, carbs: 0.25, fat: 0.20 };
    lunchShare = { protein: 0.40, carbs: 0.45, fat: 0.45 };
    snackShare = { protein: 0.10, carbs: 0.10, fat: 0.10 };
    dinnerShare = { protein: 0.25, carbs: 0.20, fat: 0.25 };
  } else {
    breakfastShare = { protein: 0.25, carbs: 0.25, fat: 0.20 };
    lunchShare = { protein: 0.40, carbs: 0.40, fat: 0.45 };
    snackShare = { protein: 0.10, carbs: 0.10, fat: 0.10 };
    dinnerShare = { protein: 0.25, carbs: 0.20, fat: 0.25 };
  }

  const resolveSlotCarbSpec = (slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner', fallbackShare: number): MealCarbohydrateTargetSpec => {
    const cSpec = mealCarbContract?.[slot];
    if (cSpec && typeof cSpec.target_carbs_g === 'number') {
      if (slot === 'evening_snack' && cSpec.clinically_indicated_snack && cSpec.provenance !== 'clinician_approved' && cSpec.target_carbs_g < 15) {
        return { ...cSpec, target_carbs_g: 15, min_carbs_g: Math.max(15, cSpec.min_carbs_g ?? 15) };
      }
      return cSpec;
    }
    const minFallback = slot === 'evening_snack' ? (cSpec?.clinically_indicated_snack ? 15 : 10) : 20;
    const estG = fallbackShare > 0 ? Math.max(minFallback, Math.round(targetCarbs * fallbackShare)) : (cSpec?.clinically_indicated_snack ? 15 : 0);
    return {
      meal_slot: slot,
      target_carbs_g: estG,
      min_carbs_g: estG > 0 ? Math.max(0, estG - 12) : 0,
      max_carbs_g: estG > 0 ? estG + 12 : 10,
      required_meal_occasion: fallbackShare > 0 || Boolean(cSpec?.clinically_indicated_snack),
      provenance: 'evidence_based_estimate',
      rationale_en: `Evidence-based planning share (${Math.round(fallbackShare * 100)}%)`
    };
  };

  const bfSpec = resolveSlotCarbSpec('breakfast', breakfastShare.carbs);
  const lunchSpec = resolveSlotCarbSpec('lunch', lunchShare.carbs);
  const snackSpec = resolveSlotCarbSpec('evening_snack', snackShare.carbs);
  const dinnerSpec = resolveSlotCarbSpec('dinner', dinnerShare.carbs);

  const breakfastCarbG = bfSpec.target_carbs_g ?? 0;
  const lunchCarbG = lunchSpec.target_carbs_g ?? 0;
  const snackCarbG = snackSpec.target_carbs_g ?? 0;
  const dinnerCarbG = dinnerSpec.target_carbs_g ?? 0;

  const existingMealMap = new Map<string, DietChartMeal>();
  if (existingDayMeals) {
    for (const m of existingDayMeals) {
      existingMealMap.set(m.meal_type, m);
    }
  }

  // Helper to re-use or generate a meal slot with coordinated medication metadata
  function buildSlotCore(
    mealType: 'morning_protocol' | 'breakfast' | 'lunch' | 'evening_snack' | 'dinner',
    titleBn: string,
    titleEn: string,
    defaultTargetTime: string,
    generateFreshItems: () => { items: DietChartMealItem[]; errors: MealSlotConstraintError[] },
    carbSpec?: MealCarbohydrateTargetSpec
  ): DietChartMeal {
    const syncInfo =
      mealType === 'morning_protocol'
        ? { scheduledTime: defaultTargetTime, coordinatedEventIds: [] as string[] }
        : synchronizeSlotTimeWithInsulin(mealType, defaultTargetTime, adminEvents);
    const effectiveTime = syncInfo.scheduledTime;
    const coordinatedIds = Array.from(
      new Set([...(carbSpec?.linked_administration_event_ids || []), ...syncInfo.coordinatedEventIds])
    );

    const existing = existingMealMap.get(mealType);

    // If whole meal is locked, preserve it entirely (with target metadata attached)
    if (existing && lockedMeals && lockedMeals[existing.id]) {
      return {
        ...existing,
        target_carbs_g: carbSpec?.target_carbs_g,
        target_carbs_min_g: carbSpec?.min_carbs_g,
        target_carbs_max_g: carbSpec?.max_carbs_g,
        target_provenance: carbSpec?.provenance,
        coordinated_medication_events: coordinatedIds.length > 0 ? coordinatedIds : undefined
      };
    }

    // If some items in the meal are locked, preserve locked items and regenerate the rest
    if (existing && lockedItems && Object.keys(lockedItems).length > 0) {
      const lockedExistingItems = existing.items.filter(i => lockedItems[i.id]);
      if (lockedExistingItems.length > 0) {
        const fresh = generateFreshItems();
        const lockedFoodIds = new Set(lockedExistingItems.map(i => i.food_id));
        const combinedItems = [
          ...lockedExistingItems,
          ...fresh.items.filter(i => !lockedFoodIds.has(i.food_id))
        ];
        const scored = calculateMealTotals(combinedItems, allFoods, fresh.errors);
        return {
          id: existing.id,
          meal_type: mealType,
          title_bn: titleBn,
          title_en: titleEn,
          target_time: effectiveTime,
          scheduled_time: effectiveTime,
          items: combinedItems,
          ...scored,
          target_carbs_g: carbSpec?.target_carbs_g,
          target_carbs_min_g: carbSpec?.min_carbs_g,
          target_carbs_max_g: carbSpec?.max_carbs_g,
          target_provenance: carbSpec?.provenance,
          coordinated_medication_events: coordinatedIds.length > 0 ? coordinatedIds : undefined
        };
      }
    }

    const fresh = generateFreshItems();
    const scored = calculateMealTotals(fresh.items, allFoods, fresh.errors);
    return {
      id: existing ? existing.id : `meal_${mealType}_d${dayNumber}`,
      meal_type: mealType,
      title_bn: titleBn,
      title_en: titleEn,
      target_time: effectiveTime,
      scheduled_time: effectiveTime,
      items: fresh.items,
      ...scored,
      target_carbs_g: carbSpec?.target_carbs_g,
      target_carbs_min_g: carbSpec?.min_carbs_g,
      target_carbs_max_g: carbSpec?.max_carbs_g,
      target_provenance: carbSpec?.provenance,
      coordinated_medication_events: coordinatedIds.length > 0 ? coordinatedIds : undefined
    };
  }

  // Only emitted, non-skipped meals contribute to same-day history. Partial locks use the native
  // selection path to avoid introducing a different item for an already locked role.
  function buildSlot(...args:Parameters<typeof buildSlotCore>):DietChartMeal {
    const type=args[0];
    const included=type==='lunch'||type==='dinner'||(type==='breakfast'&&structure!=='intermittent_fasting_16_8')||
      (type==='evening_snack'&&structure!=='3_meals')||(type==='morning_protocol'&&structure==='5_meals_traditional');
    const old=existingMealMap.get(type);
    const partialLock=Boolean(old?.items.some(i=>i.is_locked||lockedItems?.[i.id]));
    activeRotationMeal=included&&!partialLock?type:undefined;
    const result=buildSlotCore(...args);
    activeRotationMeal=undefined;
    if(included)rotationLedger?.record(result);
    return result;
  }

  // Helper: subtract all non-grain canonical carbs (veg, protein, legumes, dairy, oil) before sizing grain to match targetMealCarbG!
  const addScaledGrainAnchor = (
    items: DietChartMealItem[],
    grainFood: FoodItem,
    trafficStatus: 'GREEN' | 'YELLOW',
    targetMealCarbG: number,
    minGrainG: number,
    maxGrainG: number
  ) => {
    const nonGrainCarbG = items.reduce((s, it) => s + (it.carbs_g || 0), 0);
    const remainingForGrain = Math.max(0, targetMealCarbG - nonGrainCarbG);
    const grainCarbRatio = (grainFood.per_100g.carbs_g ?? 0) / 100;
    if (remainingForGrain < 3 && targetMealCarbG < 12) {
      return;
    }
    const rawGrain = grainCarbRatio > 0.05
      ? Math.round(remainingForGrain / grainCarbRatio)
      : minGrainG;
    const isHighFatNonStaple = (grainFood.per_100g.fat_g ?? 0) > 10 || grainFood.category === 'seed_nut';
    const effectiveMaxGrainG = isHighFatNonStaple
      ? Math.min(maxGrainG, 30)
      : grainCarbRatio < 0.40
      ? Math.max(maxGrainG, 460)
      : maxGrainG;
    const boundedGrain = Math.max(minGrainG, Math.min(effectiveMaxGrainG, rawGrain));
    items.push(createPlanMealItem(grainFood, boundedGrain, allFoods, greenIds, redIds, yellowIds, trafficStatus));
  };

  // 1. Morning Protocol
  const morningMeal = buildSlot(
    'morning_protocol',
    'প্রাতঃকালীন গাট রিবুট প্রোটোকল (০৬:৩০ ঘটিকা)',
    'Morning Gut Reset Protocol (06:30 AM)',
    '06:30 AM',
    () => {
      const errors: MealSlotConstraintError[] = [];
      const items: DietChartMealItem[] = [];
      const veg = selectICIMealCandidate(
        'Morning Hydration Vegetable',
        'vegetable',
        tmpl.morningVeg,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (veg.food) {
        items.push(createPlanMealItem(veg.food, 80, allFoods, greenIds, redIds, yellowIds, veg.trafficStatus || 'GREEN'));
      } else if (veg.error) {
        errors.push(veg.error);
      }
      return { items, errors };
    }
  );

  // 2. Breakfast
  const breakfastMeal = buildSlot(
    'breakfast',
    'সকালের পুষ্টিকর নাশতা (০৮:০০ ঘটিকা)',
    'Functional Metabolic Breakfast (08:00 AM)',
    '08:00 AM',
    () => {
      const errors: MealSlotConstraintError[] = [];
      const items: DietChartMealItem[] = [];

      // Protein
      const proteinCand = selectICIMealCandidate(
        'Breakfast Protein',
        'protein',
        tmpl.breakfastProtein,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (proteinCand.food) {
        const proteinTargetG = targetProtein * breakfastShare.protein;
        const eggCount = proteinTargetG > 20 ? 2 : 1;
        const proteinGrams = proteinCand.food.name_en.toLowerCase().includes('egg') 
          ? eggCount * 50 
          : Math.max(40, Math.min(100, Math.round(proteinTargetG / Math.max(0.18, (proteinCand.food.per_100g.protein_g ?? 0) / 100))));
        items.push(createPlanMealItem(proteinCand.food, proteinGrams, allFoods, greenIds, redIds, yellowIds, proteinCand.trafficStatus || 'GREEN'));
      } else if (proteinCand.error) {
        errors.push(proteinCand.error);
      }

      // Vegetable (scale down slightly on tight clinician low-CHO targets so grain anchor can fit accurately)
      const vegCand = selectICIMealCandidate(
        'Breakfast Vegetable',
        'vegetable',
        tmpl.breakfastVeg,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (vegCand.food) {
        const vegGrams = breakfastCarbG < 35 ? 80 : 120;
        items.push(createPlanMealItem(vegCand.food, vegGrams, allFoods, greenIds, redIds, yellowIds, vegCand.trafficStatus || 'GREEN'));
      } else if (vegCand.error) {
        errors.push(vegCand.error);
      }

      // Healthy Cooking Fat / Ghee (prefers fat_oil group; Cow Ghee carries fat_oil primary + dairy secondary)
      const preferredOilKw = getPreferredCookingFatKeywords(patient);
      const fatCand = selectICIMealCandidate(
        'Breakfast Healthy Fat',
        'fat_oil',
        preferredOilKw,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      const breakfastOilG = Math.max(5, Math.round(targetFat * breakfastShare.fat));
      if (fatCand.food) {
        items.push(createPlanMealItem(fatCand.food, breakfastOilG, allFoods, greenIds, redIds, yellowIds, fatCand.trafficStatus || 'GREEN'));
      } else {
        const altFat = selectICIMealCandidate(
          'Breakfast Healthy Fat',
          'dairy',
          ['ghee', 'butter', 'ঘি'],
          allFoods, greenFoods, yellowFoods, redFoods, patient
        );
        if (altFat.food) {
          items.push(createPlanMealItem(altFat.food, breakfastOilG, allFoods, greenIds, redIds, yellowIds, altFat.trafficStatus || 'GREEN'));
        } else if (altFat.error) {
          errors.push(altFat.error);
        }
      }

      // Grain (scaled dynamically against remaining carb budget for breakfastCarbG)
      const grainCand = selectICIMealCandidate(
        'Breakfast Grain',
        'grain',
        tmpl.breakfastGrain,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (grainCand.food) {
        addScaledGrainAnchor(
          items,
          grainCand.food,
          grainCand.trafficStatus || 'GREEN',
          breakfastCarbG,
          15,
          220
        );
      } else if (grainCand.error) {
        errors.push(grainCand.error);
      }

      return { items, errors };
    },
    bfSpec
  );

  // 3. Lunch (Main Feast / Window Opening Meal when fasting)
  const dynamicFastingTimes = computeDynamicFastingSlotTimes(
    dayFastingCfg.eatingWindowStart,
    dayFastingCfg.eatingWindowEnd
  );
  const lunchTime = structure === 'intermittent_fasting_16_8' ? dynamicFastingTimes.firstMealTime : '01:30 PM';
  const lunchTitleBn = structure === 'intermittent_fasting_16_8' ? `খাওয়ার উইন্ডোর প্রথম আহার (${lunchTime})` : 'দুপুরের প্রধান আহার (০১:৩০ ঘটিকা)';
  const lunchTitleEn = structure === 'intermittent_fasting_16_8' ? `Eating Window Opening Meal (${lunchTime})` : 'Therapeutic Lunch (01:30 PM)';

  const lunchMeal = buildSlot(
    'lunch',
    lunchTitleBn,
    lunchTitleEn,
    lunchTime,
    () => {
      const errors: MealSlotConstraintError[] = [];
      const items: DietChartMealItem[] = [];

      // Protein
      const proteinCand = selectICIMealCandidate(
        'Lunch Therapeutic Protein',
        'protein',
        tmpl.lunchProtein,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (proteinCand.food) {
        const protPer100 = (proteinCand.food.per_100g.protein_g ?? 18) / 100;
        const lunchFishRawG = Math.round((targetProtein * lunchShare.protein) / Math.max(0.08, protPer100));
        items.push(createPlanMealItem(proteinCand.food, Math.max(80, Math.min(250, lunchFishRawG)), allFoods, greenIds, redIds, yellowIds, proteinCand.trafficStatus || 'GREEN'));
      } else if (proteinCand.error) {
        errors.push(proteinCand.error);
      }

      // Vegetable
      const vegCand = selectICIMealCandidate(
        'Lunch Fiber & Greens',
        'vegetable',
        tmpl.lunchVeg,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (vegCand.food) {
        const lunchVegGrams = lunchCarbG < 45 ? 100 : 140;
        items.push(createPlanMealItem(vegCand.food, lunchVegGrams, allFoods, greenIds, redIds, yellowIds, vegCand.trafficStatus || 'GREEN'));
      } else if (vegCand.error) {
        errors.push(vegCand.error);
      }

      // Cooking Oil
      const oilCand = selectICIMealCandidate(
        'Lunch Cooking Oil',
        'fat_oil',
        getPreferredCookingFatKeywords(patient),
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (oilCand.food) {
        const lunchOilG = Math.max(10, Math.round(targetFat * lunchShare.fat));
        items.push(createPlanMealItem(oilCand.food, lunchOilG, allFoods, greenIds, redIds, yellowIds, oilCand.trafficStatus || 'GREEN'));
      } else if (oilCand.error) {
        errors.push(oilCand.error);
      }

      // Grain (scaled dynamically against remaining carb budget for lunchCarbG)
      const grainCand = selectICIMealCandidate(
        'Lunch Complex Carbohydrate',
        'grain',
        tmpl.lunchGrain,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (grainCand.food) {
        addScaledGrainAnchor(
          items,
          grainCand.food,
          grainCand.trafficStatus || 'GREEN',
          lunchCarbG,
          15,
          260
        );
      } else if (grainCand.error) {
        errors.push(grainCand.error);
      }

      return { items, errors };
    },
    lunchSpec
  );

  // 4. Evening Snack
  const snackTime = structure === 'intermittent_fasting_16_8' ? dynamicFastingTimes.midWindowSnackTime : '05:00 PM';
  const snackTitleBn = structure === 'intermittent_fasting_16_8' ? `উপবাস-বান্ধব মাঝারি বিরতি (${snackTime})` : 'বিকেলের ভেষজ বিরতি (০৫:০০ ঘটিকা)';
  const snackTitleEn = structure === 'intermittent_fasting_16_8' ? `Mid-Window Nutrient Break (${snackTime})` : 'Evening Cellular Recovery (05:00 PM)';

  const eveningMeal = buildSlot(
    'evening_snack',
    snackTitleBn,
    snackTitleEn,
    snackTime,
    () => {
      const errors: MealSlotConstraintError[] = [];
      const items: DietChartMealItem[] = [];

      const seedCand = selectICIMealCandidate(
        'Evening Therapeutic Seed/Nut',
        'seed_nut',
        tmpl.eveningSeed,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (seedCand.food) {
        const seedGrams = structure === 'intermittent_fasting_16_8' ? 25 : 15;
        items.push(createPlanMealItem(seedCand.food, seedGrams, allFoods, greenIds, redIds, yellowIds, seedCand.trafficStatus || 'GREEN'));
      } else if (seedCand.error) {
        errors.push(seedCand.error);
      }

      // When insulin / prescriber target allocates substantive carbohydrate to snack (>=15g), add safe carb-bearing snack item
      if (snackCarbG >= 15) {
        const snackFruitCand = selectICIMealCandidate(
          'Evening Therapeutic Carbohydrate Snack',
          'fruit',
          ['guava', 'apple', 'পেয়ারা', 'আপেল', 'papaya'],
          allFoods, greenFoods, yellowFoods, redFoods, patient
        );
        const snackGrainCand = snackFruitCand.food
          ? snackFruitCand
          : selectICIMealCandidate(
              'Evening Complex Carbohydrate Snack',
              'grain',
              ['oats', 'ruti', 'whole', 'লাল আটা'],
              allFoods, greenFoods, yellowFoods, redFoods, patient
            );
        if (snackGrainCand.food) {
          addScaledGrainAnchor(
            items,
            snackGrainCand.food,
            snackGrainCand.trafficStatus || 'GREEN',
            snackCarbG,
            15,
            180
          );
        }
      }

      return { items, errors };
    },
    snackSpec
  );

  // 5. Dinner
  const dinnerTime = structure === 'intermittent_fasting_16_8' ? dynamicFastingTimes.lastMealTime : '08:00 PM';
  const dinnerTitleBn = structure === 'intermittent_fasting_16_8' ? `উইন্ডো সমাপ্তি আহার (${dinnerTime})` : 'রাতের সহজপাচ্য নৈশভোজ (০৮:০০ ঘটিকা)';
  const dinnerTitleEn = structure === 'intermittent_fasting_16_8' ? `Eating Window Dinner (${dinnerTime})` : 'Early Anti-Inflammatory Dinner (08:00 PM)';

  const dinnerMeal = buildSlot(
    'dinner',
    dinnerTitleBn,
    dinnerTitleEn,
    dinnerTime,
    () => {
      const errors: MealSlotConstraintError[] = [];
      const items: DietChartMealItem[] = [];

      // Protein
      const proteinCand = selectICIMealCandidate(
        'Dinner Lean Protein',
        'protein',
        tmpl.dinnerProtein,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (proteinCand.food) {
        const protPer100 = (proteinCand.food.per_100g.protein_g ?? 18) / 100;
        const dinnerChickenRawG = Math.round((targetProtein * dinnerShare.protein) / Math.max(0.08, protPer100));
        items.push(createPlanMealItem(proteinCand.food, Math.max(70, Math.min(220, dinnerChickenRawG)), allFoods, greenIds, redIds, yellowIds, proteinCand.trafficStatus || 'GREEN'));
      } else if (proteinCand.error) {
        errors.push(proteinCand.error);
      }

      // Vegetable
      const vegCand = selectICIMealCandidate(
        'Dinner Easy-Digesting Vegetable',
        'vegetable',
        tmpl.dinnerVeg,
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (vegCand.food) {
        const dinnerVegGrams = dinnerCarbG < 40 ? 110 : 160;
        items.push(createPlanMealItem(vegCand.food, dinnerVegGrams, allFoods, greenIds, redIds, yellowIds, vegCand.trafficStatus || 'GREEN'));
      } else if (vegCand.error) {
        errors.push(vegCand.error);
      }

      // Cooking Fat
      const oilCand = selectICIMealCandidate(
        'Dinner Cooking Fat',
        'fat_oil',
        getPreferredCookingFatKeywords(patient),
        allFoods, greenFoods, yellowFoods, redFoods, patient
      );
      if (oilCand.food) {
        const dinnerOilG = Math.max(8, Math.round(targetFat * dinnerShare.fat));
        items.push(createPlanMealItem(oilCand.food, dinnerOilG, allFoods, greenIds, redIds, yellowIds, oilCand.trafficStatus || 'GREEN'));
      } else if (oilCand.error) {
        errors.push(oilCand.error);
      }

      // Grain (ensure dinner satisfies authoritative meal CHO target when >= 12g, e.g., bolus/premix/clinician targets)
      if (dinnerCarbG >= 12) {
        const dinnerGrainCand = selectICIMealCandidate(
          'Dinner Complex Carbohydrate',
          'grain',
          tmpl.breakfastGrain,
          allFoods, greenFoods, yellowFoods, redFoods, patient
        );
        if (dinnerGrainCand.food) {
          addScaledGrainAnchor(
            items,
            dinnerGrainCand.food,
            dinnerGrainCand.trafficStatus || 'GREEN',
            dinnerCarbG,
            15,
            240
          );
        } else if (dinnerGrainCand.error) {
          errors.push(dinnerGrainCand.error);
        }
      }

      return { items, errors };
    },
    dinnerSpec
  );

  if (structure === 'intermittent_fasting_16_8') {
    return [lunchMeal, eveningMeal, dinnerMeal];
  } else if (structure === '3_meals') {
    return [breakfastMeal, lunchMeal, dinnerMeal];
  } else if (structure === '3_meals_1_snack') {
    return [breakfastMeal, lunchMeal, eveningMeal, dinnerMeal];
  }

  return [morningMeal, breakfastMeal, lunchMeal, eveningMeal, dinnerMeal];
}

/**
 * Builds and evaluates a DayPlan for a specific day number
 */
export function buildDayPlan(
  dayNumber: number, // 1 to 7
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLightResult: TrafficLightResult,
  targetMacros: { calories: number; protein_g: number; carbs_g: number; fat_g: number },
  existingDayPlan?: DayPlan,
  preserveLocks: boolean = true,
  p3Context?: P3NutritionPlanningContext,
  intendedStartDate?: string,
  rotation?: {history:readonly RotationDay[];previousDay?:RotationDay;mode:FoodRotationMode;onRotation?:()=>void}
): DayPlan {
  const dayName = DAY_NAMES[(dayNumber - 1) % DAY_NAMES.length];
  const dayCalendarDate = existingDayPlan?.calendar_date || resolvePlanDayCalendarDate(intendedStartDate || patient.fasting_regimen?.intended_start_date || patient.visit_date, dayNumber);
  const dayDateObj = new Date(`${dayCalendarDate}T12:00:00Z`);
  const effectiveDate = Number.isNaN(dayDateObj.getTime()) ? new Date() : dayDateObj;

  // If day is locked (or approved day must not be silently overwritten) and preserveLocks is true:
  if (preserveLocks && existingDayPlan && existingDayPlan.is_locked) {
    const isFastingDay = existingDayPlan.meal_structure === 'intermittent_fasting_16_8' || 
      existingDayPlan.fasting_schedule?.is_fasting ||
      (!existingDayPlan.meals.some(m => m.meal_type === 'breakfast') && existingDayPlan.meals.some(m => m.meal_type === 'lunch'));

    if (isFastingDay) {
      const lockedFastingHours = existingDayPlan.fasting_schedule?.planned_fasting_hours || 16;
      const fastingCheck = evaluateFastingEligibility(patient, lockedFastingHours, effectiveDate);
      const isFastingContraindicated = !fastingCheck.eligibility.is_eligible_for_fasting || fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP');
      if (isFastingContraindicated) {
        // Expose contraindication on the locked fasting day as HARD_STOP without rewriting meals
        return recalculateDayPlan(existingDayPlan, targetMacros, patient, allFoods, p3Context);
      }
    }
    return existingDayPlan;
  }

  const lockedMeals: Record<string, boolean> = { ...(existingDayPlan?.locked_meals || {}) };
  const lockedItems: Record<string, boolean> = { ...(existingDayPlan?.locked_items || {}) };
  if (preserveLocks && existingDayPlan?.meals) {
    for (const m of existingDayPlan.meals) {
      if (m.is_locked) lockedMeals[m.id] = true;
      for (const it of m.items) {
        if (it.is_locked) lockedItems[it.id] = true;
      }
    }
  }

  const meals = generateMealsForDay(
    dayNumber,
    patient,
    allFoods,
    trafficLightResult,
    targetMacros,
    existingDayPlan?.meals,
    lockedMeals,
    lockedItems,
    p3Context,
    dayCalendarDate,
    rotation
  );

  // Compute daily totals
  const totalCalories = meals.reduce((sum, m) => sum + m.meal_calories, 0);
  const totalProtein = Math.round(meals.reduce((sum, m) => sum + m.meal_protein_g, 0) * 10) / 10;
  const totalCarbs = Math.round(meals.reduce((sum, m) => sum + m.meal_carbs_g, 0) * 10) / 10;
  const totalFat = Math.round(meals.reduce((sum, m) => sum + m.meal_fat_g, 0) * 10) / 10;
  const totalFiber = Math.round(meals.reduce((sum, m) => sum + m.items.reduce((iSum, i) => iSum + (i.fiber_g || 0), 0), 0) * 10) / 10;
  const totalGl = Math.round(meals.reduce((sum, m) => sum + m.meal_gl, 0));
  const totalPral = Math.round(meals.reduce((sum, m) => sum + m.meal_pral, 0) * 10) / 10;

  const summary: DayPlanSummary = {
    calories: totalCalories,
    protein_g: totalProtein,
    carbs_g: totalCarbs,
    fat_g: totalFat,
    fiber_g: totalFiber,
    gl: totalGl,
    gl_is_estimated: true,
    pral: totalPral,
    calorie_variance: totalCalories - targetMacros.calories,
    protein_variance: Math.round((totalProtein - targetMacros.protein_g) * 10) / 10,
    carbs_variance: Math.round((totalCarbs - targetMacros.carbs_g) * 10) / 10,
    fat_variance: Math.round((totalFat - targetMacros.fat_g) * 10) / 10
  };

  // Determine day meal structure & dynamic planned fasting hours (E05 date-specific cycle & dynamic fasting)
  const dayFastingCfg = resolvePatientDayFastingConfig(patient, dayNumber, dayCalendarDate);
  const hasMorning = meals.some(m => m.meal_type === 'morning_protocol');
  const hasBreakfast = meals.some(m => m.meal_type === 'breakfast');
  const hasSnack = meals.some(m => m.meal_type === 'evening_snack' || m.meal_type === 'mid_morning');
  let dayStructure: '3_meals' | '3_meals_1_snack' | '5_meals_traditional' | 'intermittent_fasting_16_8' = '3_meals_1_snack';
  if (!hasBreakfast && meals.some(m => m.meal_type === 'lunch')) {
    dayStructure = 'intermittent_fasting_16_8';
  } else if (hasMorning) {
    dayStructure = '5_meals_traditional';
  } else if (hasSnack) {
    dayStructure = '3_meals_1_snack';
  } else {
    dayStructure = '3_meals';
  }

  const isCircadian12_12Allowed =
    dayFastingCfg.isPrescribedFasting &&
    dayFastingCfg.plannedFastingHours > 0 &&
    dayFastingCfg.plannedFastingHours <= 12 &&
    !dayFastingCfg.spansMidnight &&
    !evaluateFastingEligibility(patient, dayFastingCfg.plannedFastingHours, effectiveDate).eligibility.requires_medication_rescheduling;

  const plannedFastingHours =
    dayStructure === 'intermittent_fasting_16_8'
      ? (dayFastingCfg.isPrescribedFasting ? dayFastingCfg.plannedFastingHours : 16)
      : isCircadian12_12Allowed
      ? dayFastingCfg.plannedFastingHours
      : 0;

  // Evaluate clinical safety & date-specific fasting/cycle eligibility for this day's meals
  const fastingCheck = evaluateFastingEligibility(patient, plannedFastingHours, effectiveDate);
  const safetyEval = validateInterventionPlan(patient, meals, allFoods, { plannedFastingHours });
  const slotErrors = meals.flatMap(m => m.slot_errors || []);

  const safetyNotes: string[] = [];
  const safetyNotesBn: string[] = [];

  for (const stop of safetyEval.hardStops) {
    safetyNotes.push(stop.title_en + ': ' + stop.clinical_explanation_en);
    safetyNotesBn.push(stop.title_bn + ': ' + stop.clinical_explanation_bn);
  }
  for (const warn of safetyEval.clinicalReviewsRequired) {
    safetyNotes.push(warn.title_en + ': ' + warn.clinical_explanation_en);
    safetyNotesBn.push(warn.title_bn + ': ' + warn.clinical_explanation_bn);
  }

  // Check feeding route contraindications (P0-004)
  const isFeedingRouteContraindicated = 
    p3Context?.feedingRoute?.oral_intake_permitted === false ||
    patient.feeding_status?.oral_intake_permitted === false;

  if (isFeedingRouteContraindicated) {
    safetyNotes.unshift('Non-oral feeding route / NPO status prohibits standard solid food weekly diet plan.');
    safetyNotesBn.unshift('নন-ওরাল ফিডিং রুট / এনপিও স্ট্যাটাসের কারণে স্বাভাবিক কঠিন খাবারের পরিকল্পনা নিষিদ্ধ।');
  }

  const isFeedingRouteUnknown = (p3Context?.feedingRoute?.route === 'unknown') && !patient.feeding_status;
  if (isFeedingRouteUnknown) {
    safetyNotes.unshift('Feeding route unknown/unassessed. Requires clinical verification of oral intake clearance.');
    safetyNotesBn.unshift('ফিডিং রুট অজ্ঞাত বা অপরীক্ষিত। মুখে স্বাভাবিক খাদ্য গ্রহণের ক্লিনিক্যাল অনুমোদন যাচাই প্রয়োজন।');
  }

  // Check clinician-specified nutrient prescriptions
  if (p3Context?.prescriptions?.fluid?.hasConfirmedLimit && p3Context.prescriptions.fluid.numericalLimit) {
    const limit = p3Context.prescriptions.fluid.numericalLimit;
    const unit = p3Context.prescriptions.fluid.unit || 'mL/day';
    const reason = p3Context.prescriptions.fluid.clinicalReason ? ` (${p3Context.prescriptions.fluid.clinicalReason})` : '';
    const hasGoutOrStone = (patient.selected_conditions || []).some(c => c === 'uric_acid_gout' || c === 'nephrolithiasis_hyperoxaluria');
    const overrideEn = hasGoutOrStone ? ' — strictly supersedes 3.0-3.5L hydration protocol.' : '';
    const overrideBn = hasGoutOrStone ? ' — গাউট/পাথরের উচ্চ-তরল নির্দেশনাকে বাতিল করে।' : '';
    safetyNotes.push(`Fluid restriction: Maximum ${limit} ${unit}${reason}${overrideEn}`);
    safetyNotesBn.push(`তরল গ্রহণ সীমাবদ্ধতা: সর্বোচ্চ ${limit} ${unit}${reason}${overrideBn}`);
  }
  if (p3Context?.prescriptions?.sodium?.hasConfirmedLimit && p3Context.prescriptions.sodium.numericalLimit) {
    const limit = p3Context.prescriptions.sodium.numericalLimit;
    const unit = p3Context.prescriptions.sodium.unit || 'mg/day';
    const reason = p3Context.prescriptions.sodium.clinicalReason ? ` (${p3Context.prescriptions.sodium.clinicalReason})` : '';
    safetyNotes.push(`Sodium restriction: Maximum ${limit} ${unit}${reason}`);
    safetyNotesBn.push(`সোডিয়াম গ্রহণ সীমাবদ্ধতা: সর্বোচ্চ ${limit} ${unit}${reason}`);
  }
  if (p3Context?.prescriptions?.potassium?.hasConfirmedLimit && p3Context.prescriptions.potassium.numericalLimit) {
    const limit = p3Context.prescriptions.potassium.numericalLimit;
    const unit = p3Context.prescriptions.potassium.unit || 'mg/day';
    const reason = p3Context.prescriptions.potassium.clinicalReason ? ` (${p3Context.prescriptions.potassium.clinicalReason})` : '';
    safetyNotes.push(`Potassium restriction: Maximum ${limit} ${unit}${reason}`);
    safetyNotesBn.push(`পটাশিয়াম গ্রহণ সীমাবদ্ধতা: সর্বোচ্চ ${limit} ${unit}${reason}`);
  }
  if (p3Context?.prescriptions?.protein?.hasConfirmedLimit && p3Context.prescriptions.protein.numericalLimit) {
    const limit = p3Context.prescriptions.protein.numericalLimit;
    const unit = p3Context.prescriptions.protein.unit || 'g/day';
    const reason = p3Context.prescriptions.protein.clinicalReason ? ` (${p3Context.prescriptions.protein.clinicalReason})` : '';
    safetyNotes.push(`Protein prescription limit: ${limit} ${unit}${reason}`);
    safetyNotesBn.push(`আমিষ প্রেসক্রিপশন সীমা: ${limit} ${unit}${reason}`);
  }

  let safetyDecision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
  if (isFeedingRouteContraindicated || safetyEval.overallDecision === 'HARD_STOP') {
    safetyDecision = 'HARD_STOP';
  } else if (isFeedingRouteUnknown || safetyEval.overallDecision === 'CLINICAL_REVIEW_REQUIRED' || safetyEval.overallDecision === 'ADVISORY') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }

  if (slotErrors.length > 0 && safetyDecision === 'SAFE') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }

  const isFastingContraindicated = !fastingCheck.eligibility.is_eligible_for_fasting || fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP');
  if (patient.dietary_preferences?.meal_structure === 'intermittent_fasting_16_8' && isFastingContraindicated) {
    safetyNotes.push('Intermittent fasting is clinically contraindicated for this patient. Enforced safe regular non-fasting meal schedule.');
    safetyNotesBn.push('রোগীর শারীরিক অবস্থা বা ঔষধের কারণে উপবাস ঝুঁকিপূর্ণ হওয়ায় নিরাপদ নিয়মিত খাবারের সময়সূচি নির্ধারণ করা হয়েছে।');
  }

  // Fasting Schedule Metadata (P1-006 + R9.1-D/E05: Dynamic eating windows, date-specific cycle context, supervision gating & planned vs scheduled vs completed separation)
  const isFastingDay = plannedFastingHours > 0;
  const prescribedWindowStart = dayFastingCfg.eatingWindowStart || '12:00 PM';
  const prescribedWindowEnd = dayFastingCfg.eatingWindowEnd || '08:00 PM';
  const cycleCtx = evaluateMenstrualCycleNutritionContext(patient, effectiveDate);
  const dayCycleNotesEn: string[] = [...cycleCtx.nutrition_focus_en, ...cycleCtx.symptom_food_support_en];
  const dayCycleNotesBn: string[] = [...cycleCtx.nutrition_focus_bn];
  if (cycleCtx.is_applicable && cycleCtx.nutrition_focus_en.length > 0) {
    safetyNotes.push(`Cycle Guidance (${dayCalendarDate}): ${cycleCtx.nutrition_focus_en[0]}`);
    if (cycleCtx.nutrition_focus_bn.length > 0) {
      safetyNotesBn.push(`চক্র-ভিত্তিক নির্দেশনা (${dayCalendarDate}): ${cycleCtx.nutrition_focus_bn[0]}`);
    }
  }

  // Circadian & Meal Timing Evaluation
  const timingEval = evaluateMealScheduleTiming(meals, {
    eatingWindowStart: isFastingDay ? prescribedWindowStart : undefined,
    eatingWindowEnd: isFastingDay ? prescribedWindowEnd : undefined,
    plannedFastingHours
  });

  const requiresFastingClinicalReview = Boolean(
    isFastingDay && (
      fastingCheck.eligibility.medical_supervision_required ||
      fastingCheck.safetyResults.some(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')
    )
  );
  if (requiresFastingClinicalReview && safetyDecision === 'SAFE') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }
  for (const cr of fastingCheck.safetyResults.filter(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')) {
    const crMsg = `Fasting Supervision Required (${dayCalendarDate}): ${cr.title_en} — ${cr.clinical_explanation_en}`;
    if (!safetyNotes.includes(crMsg)) safetyNotes.push(crMsg);
  }

  let decisionStatus: 'no_fasting_prescribed' | 'fasting_contraindicated' | 'fasting_requires_review' | 'fasting_proposed_draft' | 'fasting_approved' = 'no_fasting_prescribed';

  if (isFastingContraindicated) {
    decisionStatus = 'fasting_contraindicated';
  } else if (isFastingDay) {
    if (existingDayPlan?.fasting_schedule?.decision_status === 'fasting_approved' && !requiresFastingClinicalReview) {
      decisionStatus = 'fasting_approved';
    } else if (!timingEval.is_valid || !timingEval.is_intake_within_permitted_window || requiresFastingClinicalReview) {
      decisionStatus = 'fasting_requires_review';
    } else {
      decisionStatus = 'fasting_proposed_draft';
    }
  }

  if (isFastingDay && !timingEval.is_intake_within_permitted_window) {
    for (const d of timingEval.timing_discrepancies) {
      safetyNotes.push(`Meal Timing: ${d}`);
    }
    for (const dbn of timingEval.timing_discrepancies_bn) {
      safetyNotesBn.push(`খাবারের সময়সূচি: ${dbn}`);
    }
    if (safetyDecision === 'SAFE') {
      safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const loggedCompletedHours = existingDayPlan?.fasting_schedule?.patient_completed_fasting_hours;

  const fastingSchedule: FastingScheduleInfo = {
    is_fasting: isFastingDay,
    is_fasting_active: isFastingDay,
    fasting_type: isFastingDay ? (dayFastingCfg.regimenType === 'none' ? 'intermittent_fasting_16_8' : dayFastingCfg.regimenType) : 'none',
    proposed_fasting_hours: plannedFastingHours,
    actual_fasting_hours: loggedCompletedHours ?? 0,
    patient_completed_fasting_hours: loggedCompletedHours,
    planned_fasting_hours: plannedFastingHours,
    scheduled_intake_window_hours: timingEval.scheduled_intake_window_hours,
    overnight_fasting_hours: timingEval.scheduled_overnight_fast_hours,
    first_meal_time: timingEval.first_meal_time,
    last_meal_time: timingEval.last_meal_time,
    is_intake_within_window: timingEval.is_intake_within_permitted_window,
    timing_discrepancies: timingEval.timing_discrepancies.length > 0 ? timingEval.timing_discrepancies : undefined,
    eating_window_start: isFastingDay ? prescribedWindowStart : undefined,
    eating_window_end: isFastingDay ? prescribedWindowEnd : undefined,
    eating_window_hours: isFastingDay ? (timingEval.permitted_eating_window_hours || (24 - plannedFastingHours)) : undefined,
    spans_midnight: timingEval.spans_midnight || dayFastingCfg.spansMidnight,
    eligibility_status: fastingCheck.eligibility.risk_level === 'contraindicated' ? 'contraindicated' : (fastingCheck.eligibility.risk_level === 'high_risk_supervised' ? 'high_risk_supervised' : (fastingCheck.eligibility.is_eligible_for_fasting ? 'eligible' : 'not_indicated')),
    decision_status: decisionStatus,
    decision_category: fastingCheck.eligibility.decision_category,
    medical_supervision_required: fastingCheck.eligibility.medical_supervision_required,
    monitoring_cadence_en: fastingCheck.eligibility.monitoring_cadence_en,
    stop_criteria_en: fastingCheck.eligibility.stop_criteria_en,
    cycle_phase_context: cycleCtx.is_applicable ? `${cycleCtx.estimated_phase} (${cycleCtx.uncertainty_state})` : undefined,
    cycle_day: cycleCtx.estimated_cycle_day ?? undefined,
    cycle_phase: cycleCtx.estimated_phase,
    fasting_phase_template_applied: dayFastingCfg.cyclePhaseTemplateApplied,
    rationale_en: fastingCheck.eligibility.contraindication_reasons_en.join('; ') || (isFastingDay ? `${plannedFastingHours}:${24 - plannedFastingHours} Fasting Schedule (${prescribedWindowStart} - ${prescribedWindowEnd})` : 'Standard regular meal schedule'),
    rationale_bn: fastingCheck.eligibility.contraindication_reasons_bn.join('; ') || (isFastingDay ? `${plannedFastingHours}:${24 - plannedFastingHours} উপবাস সময়সূচি (${prescribedWindowStart} - ${prescribedWindowEnd})` : 'নিয়মিত খাবারের সময়সূচি'),
    reasons_en: fastingCheck.eligibility.contraindication_reasons_en,
    reasons_bn: fastingCheck.eligibility.contraindication_reasons_bn
  };

  // Evaluate Nutritional Adequacy
  const nutritionalAdequacy = evaluateNutritionalAdequacy(summary, targetMacros, patient);
  if (!nutritionalAdequacy.is_adequate) {
    for (const d of nutritionalAdequacy.deficits) {
      safetyNotes.push(`Nutritional Adequacy: ${d}`);
    }
    for (const dbn of nutritionalAdequacy.deficits_bn) {
      safetyNotesBn.push(`পুষ্টির পর্যাপ্ততা: ${dbn}`);
    }
    if (safetyDecision === 'SAFE') {
      safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  return {
    day_number: dayNumber,
    calendar_date: dayCalendarDate,
    day_name_bn: dayName.bn,
    day_name_en: dayName.en,
    meal_structure: dayStructure,
    fasting_schedule: fastingSchedule,
    nutritional_adequacy: nutritionalAdequacy,
    cycle_estimated_phase: cycleCtx.is_applicable ? cycleCtx.estimated_phase : undefined,
    cycle_estimated_day: cycleCtx.estimated_cycle_day ?? undefined,
    cycle_nutrition_notes_en: dayCycleNotesEn.length > 0 ? dayCycleNotesEn : undefined,
    cycle_nutrition_notes_bn: dayCycleNotesBn.length > 0 ? dayCycleNotesBn : undefined,
    meals,
    is_locked: existingDayPlan?.is_locked || false,
    locked_items: lockedItems,
    locked_meals: lockedMeals,
    summary,
    slot_errors: slotErrors.length > 0 ? slotErrors : undefined,
    safety_decision: safetyDecision,
    safety_notes: safetyNotes.length > 0 ? safetyNotes : undefined,
    safety_notes_bn: safetyNotesBn.length > 0 ? safetyNotesBn : undefined
  };
}

/**
 * Recalculates nutritional totals, variances against authoritative targets, and clinical safety for an edited DayPlan.
 */
export function recalculateDayPlan(
  day: DayPlan,
  targetMacros: { calories: number; protein_g: number; carbs_g: number; fat_g: number },
  patient: PatientProfile,
  allFoods: FoodItem[],
  p3Context?: P3NutritionPlanningContext | null
): DayPlan {
  const totalCalories = day.meals.reduce((sum, m) => sum + m.meal_calories, 0);
  const totalProtein = Math.round(day.meals.reduce((sum, m) => sum + m.meal_protein_g, 0) * 10) / 10;
  const totalCarbs = Math.round(day.meals.reduce((sum, m) => sum + m.meal_carbs_g, 0) * 10) / 10;
  const totalFat = Math.round(day.meals.reduce((sum, m) => sum + m.meal_fat_g, 0) * 10) / 10;
  const totalFiber = Math.round(day.meals.reduce((sum, m) => sum + m.items.reduce((iSum, i) => iSum + (i.fiber_g || 0), 0), 0) * 10) / 10;
  const totalGl = Math.round(day.meals.reduce((sum, m) => sum + m.meal_gl, 0));
  const totalPral = Math.round(day.meals.reduce((sum, m) => sum + m.meal_pral, 0) * 10) / 10;

  const summary: DayPlanSummary = {
    calories: totalCalories,
    protein_g: totalProtein,
    carbs_g: totalCarbs,
    fat_g: totalFat,
    fiber_g: totalFiber,
    gl: totalGl,
    gl_is_estimated: true,
    pral: totalPral,
    calorie_variance: totalCalories - targetMacros.calories,
    protein_variance: Math.round((totalProtein - targetMacros.protein_g) * 10) / 10,
    carbs_variance: Math.round((totalCarbs - targetMacros.carbs_g) * 10) / 10,
    fat_variance: Math.round((totalFat - targetMacros.fat_g) * 10) / 10
  };

  // Determine day meal structure
  const hasMorning = day.meals.some(m => m.meal_type === 'morning_protocol');
  const hasBreakfast = day.meals.some(m => m.meal_type === 'breakfast');
  const hasSnack = day.meals.some(m => m.meal_type === 'evening_snack' || m.meal_type === 'mid_morning');
  let dayStructure: '3_meals' | '3_meals_1_snack' | '5_meals_traditional' | 'intermittent_fasting_16_8' = day.meal_structure || '3_meals_1_snack';
  if (!hasBreakfast && day.meals.some(m => m.meal_type === 'lunch')) {
    dayStructure = 'intermittent_fasting_16_8';
  } else if (hasMorning) {
    dayStructure = '5_meals_traditional';
  } else if (hasSnack) {
    dayStructure = '3_meals_1_snack';
  } else {
    dayStructure = '3_meals';
  }

  const dayCalendarDate = day.calendar_date || resolvePlanDayCalendarDate(patient.fasting_regimen?.intended_start_date || patient.visit_date, day.day_number);
  const dayDateObj = new Date(`${dayCalendarDate}T12:00:00Z`);
  const effectiveDate = Number.isNaN(dayDateObj.getTime()) ? new Date() : dayDateObj;
  const dayFastingCfg = resolvePatientDayFastingConfig(patient, day.day_number, dayCalendarDate);
  const isCircadian12_12Allowed =
    dayFastingCfg.isPrescribedFasting &&
    dayFastingCfg.plannedFastingHours > 0 &&
    dayFastingCfg.plannedFastingHours <= 12 &&
    !dayFastingCfg.spansMidnight &&
    !evaluateFastingEligibility(patient, dayFastingCfg.plannedFastingHours, effectiveDate).eligibility.requires_medication_rescheduling;
  const plannedFastingHours =
    dayStructure === 'intermittent_fasting_16_8'
      ? (day.fasting_schedule?.planned_fasting_hours ?? (dayFastingCfg.isPrescribedFasting ? dayFastingCfg.plannedFastingHours : 16))
      : isCircadian12_12Allowed
      ? dayFastingCfg.plannedFastingHours
      : 0;
  const safetyEval = validateInterventionPlan(patient, day.meals, allFoods, { plannedFastingHours });
  const slotErrors = day.meals.flatMap(m => m.slot_errors || []);

  const safetyNotes: string[] = [];
  const safetyNotesBn: string[] = [];

  for (const stop of safetyEval.hardStops) {
    safetyNotes.push(stop.title_en + ': ' + stop.clinical_explanation_en);
    safetyNotesBn.push(stop.title_bn + ': ' + stop.clinical_explanation_bn);
  }
  for (const warn of safetyEval.clinicalReviewsRequired) {
    safetyNotes.push(warn.title_en + ': ' + warn.clinical_explanation_en);
    safetyNotesBn.push(warn.title_bn + ': ' + warn.clinical_explanation_bn);
  }

  const isFeedingRouteContraindicated = 
    p3Context?.feedingRoute?.oral_intake_permitted === false ||
    patient.feeding_status?.oral_intake_permitted === false;

  if (isFeedingRouteContraindicated) {
    safetyNotes.unshift('Non-oral feeding route / NPO status prohibits standard solid food weekly diet plan.');
    safetyNotesBn.unshift('নন-ওরাল ফিডিং রুট / এনপিও স্ট্যাটাসের কারণে স্বাভাবিক কঠিন খাবারের পরিকল্পনা নিষিদ্ধ।');
  }

  const isFeedingRouteUnknown = (p3Context?.feedingRoute?.route === 'unknown') && !patient.feeding_status;
  if (isFeedingRouteUnknown) {
    safetyNotes.unshift('Feeding route unknown/unassessed. Requires clinical verification of oral intake clearance.');
    safetyNotesBn.unshift('ফিডিং রুট অজ্ঞাত বা অপরীক্ষিত। মুখে স্বাভাবিক খাদ্য গ্রহণের ক্লিনিক্যাল অনুমোদন যাচাই প্রয়োজন।');
  }

  let safetyDecision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
  if (isFeedingRouteContraindicated || safetyEval.overallDecision === 'HARD_STOP') {
    safetyDecision = 'HARD_STOP';
  } else if (isFeedingRouteUnknown || safetyEval.overallDecision === 'CLINICAL_REVIEW_REQUIRED' || safetyEval.overallDecision === 'ADVISORY') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }

  if (slotErrors.length > 0 && safetyDecision === 'SAFE') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }

  const fastingCheck = evaluateFastingEligibility(patient, plannedFastingHours, effectiveDate);
  const isFastingContraindicated = !fastingCheck.eligibility.is_eligible_for_fasting || fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP');
  const isFastingDay = plannedFastingHours > 0;
  const cycleCtx = evaluateMenstrualCycleNutritionContext(patient, effectiveDate);

  const prescribedWindowStart = day.fasting_schedule?.eating_window_start || dayFastingCfg.eatingWindowStart || '12:00 PM';
  const prescribedWindowEnd = day.fasting_schedule?.eating_window_end || dayFastingCfg.eatingWindowEnd || '08:00 PM';

  const timingEval = evaluateMealScheduleTiming(day.meals, {
    eatingWindowStart: isFastingDay ? prescribedWindowStart : undefined,
    eatingWindowEnd: isFastingDay ? prescribedWindowEnd : undefined,
    plannedFastingHours
  });

  const requiresFastingClinicalReview = Boolean(
    isFastingDay && (
      fastingCheck.eligibility.medical_supervision_required ||
      fastingCheck.safetyResults.some(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')
    )
  );
  if (requiresFastingClinicalReview && safetyDecision === 'SAFE') {
    safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
  }

  let decisionStatus: 'no_fasting_prescribed' | 'fasting_contraindicated' | 'fasting_requires_review' | 'fasting_proposed_draft' | 'fasting_approved' = 'no_fasting_prescribed';

  if (isFastingContraindicated) {
    decisionStatus = 'fasting_contraindicated';
  } else if (isFastingDay) {
    if (!timingEval.is_valid || !timingEval.is_intake_within_permitted_window || requiresFastingClinicalReview) {
      decisionStatus = 'fasting_requires_review';
    } else if (day.fasting_schedule?.decision_status === 'fasting_approved') {
      decisionStatus = 'fasting_requires_review';
    } else {
      decisionStatus = day.fasting_schedule?.decision_status || 'fasting_proposed_draft';
    }
  }

  if (isFastingDay && isFastingContraindicated) {
    safetyDecision = 'HARD_STOP';
    const reasons = fastingCheck.eligibility.contraindication_reasons_en.length > 0
      ? fastingCheck.eligibility.contraindication_reasons_en.join('; ')
      : 'Intermittent fasting is clinically contraindicated for this patient.';
    safetyNotes.unshift(`Fasting Contraindication (HARD_STOP): ${reasons}`);
    const reasonsBn = fastingCheck.eligibility.contraindication_reasons_bn.length > 0
      ? fastingCheck.eligibility.contraindication_reasons_bn.join('; ')
      : 'রোগীর জন্য উপবাস চিকিৎসাগতভাবে নিষিদ্ধ।';
    safetyNotesBn.unshift(`উপবাস নিষেধাজ্ঞা (HARD_STOP): ${reasonsBn}`);
  }

  if (isFastingDay && !timingEval.is_intake_within_permitted_window) {
    for (const d of timingEval.timing_discrepancies) {
      safetyNotes.push(`Meal Timing: ${d}`);
    }
    for (const dbn of timingEval.timing_discrepancies_bn) {
      safetyNotesBn.push(`খাবারের সময়সূচি: ${dbn}`);
    }
    if (safetyDecision === 'SAFE') {
      safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const loggedCompletedHours = day.fasting_schedule?.patient_completed_fasting_hours;

  const fastingSchedule: FastingScheduleInfo = {
    is_fasting: isFastingDay,
    is_fasting_active: isFastingDay,
    fasting_type: isFastingDay ? (day.fasting_schedule?.fasting_type || dayFastingCfg.regimenType || 'intermittent_fasting_16_8') : 'none',
    proposed_fasting_hours: plannedFastingHours,
    actual_fasting_hours: loggedCompletedHours ?? 0,
    patient_completed_fasting_hours: loggedCompletedHours,
    planned_fasting_hours: plannedFastingHours,
    scheduled_intake_window_hours: timingEval.scheduled_intake_window_hours,
    overnight_fasting_hours: timingEval.scheduled_overnight_fast_hours,
    first_meal_time: timingEval.first_meal_time,
    last_meal_time: timingEval.last_meal_time,
    is_intake_within_window: timingEval.is_intake_within_permitted_window,
    timing_discrepancies: timingEval.timing_discrepancies.length > 0 ? timingEval.timing_discrepancies : undefined,
    eating_window_start: isFastingDay ? prescribedWindowStart : undefined,
    eating_window_end: isFastingDay ? prescribedWindowEnd : undefined,
    eating_window_hours: isFastingDay ? (timingEval.permitted_eating_window_hours || (24 - plannedFastingHours)) : undefined,
    spans_midnight: timingEval.spans_midnight || dayFastingCfg.spansMidnight,
    eligibility_status: fastingCheck.eligibility.risk_level === 'contraindicated' ? 'contraindicated' : (fastingCheck.eligibility.risk_level === 'high_risk_supervised' ? 'high_risk_supervised' : (fastingCheck.eligibility.is_eligible_for_fasting ? 'eligible' : 'not_indicated')),
    decision_status: decisionStatus,
    decision_category: fastingCheck.eligibility.decision_category,
    medical_supervision_required: fastingCheck.eligibility.medical_supervision_required,
    monitoring_cadence_en: fastingCheck.eligibility.monitoring_cadence_en,
    stop_criteria_en: fastingCheck.eligibility.stop_criteria_en,
    cycle_phase_context: cycleCtx.is_applicable ? `${cycleCtx.estimated_phase} (${cycleCtx.uncertainty_state})` : undefined,
    cycle_day: cycleCtx.estimated_cycle_day ?? undefined,
    cycle_phase: cycleCtx.estimated_phase,
    rationale_en: fastingCheck.eligibility.contraindication_reasons_en.join('; ') || (isFastingDay ? `${plannedFastingHours}:${24 - plannedFastingHours} Fasting Schedule (${prescribedWindowStart} - ${prescribedWindowEnd})` : 'Standard regular meal schedule'),
    rationale_bn: fastingCheck.eligibility.contraindication_reasons_bn.join('; ') || (isFastingDay ? `${plannedFastingHours}:${24 - plannedFastingHours} উপবাস সময়সূচি (${prescribedWindowStart} - ${prescribedWindowEnd})` : 'নিয়মিত খাবারের সময়সূচি'),
    reasons_en: fastingCheck.eligibility.contraindication_reasons_en,
    reasons_bn: fastingCheck.eligibility.contraindication_reasons_bn
  };

  // Evaluate Nutritional Adequacy
  const nutritionalAdequacy = evaluateNutritionalAdequacy(summary, targetMacros, patient);
  if (!nutritionalAdequacy.is_adequate) {
    for (const d of nutritionalAdequacy.deficits) {
      safetyNotes.push(`Nutritional Adequacy: ${d}`);
    }
    for (const dbn of nutritionalAdequacy.deficits_bn) {
      safetyNotesBn.push(`পুষ্টির পর্যাপ্ততা: ${dbn}`);
    }
    if (safetyDecision === 'SAFE') {
      safetyDecision = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  return {
    ...day,
    meal_structure: dayStructure,
    fasting_schedule: fastingSchedule,
    nutritional_adequacy: nutritionalAdequacy,
    summary,
    safety_decision: safetyDecision,
    safety_notes: safetyNotes.length > 0 ? safetyNotes : undefined,
    safety_notes_bn: safetyNotesBn.length > 0 ? safetyNotesBn : undefined
  };
}

/**
 * Generates an authoritative 7-day personalized weekly nutrition plan.
 * Connects P2->P3 handoff, enforces clinical precedence, and respects locks.
 */
/** FN-02: bounded day search. A varied draft is never promoted over a safer native draft.
 * Existing R8 daily constraint evaluator stays authoritative, with no invented nutrient values.
 * No assertion that a failed bounded search proves clinical infeasibility.
 */
function buildRotationAwareDay(dayNumber:number,patient:PatientProfile,allFoods:FoodItem[],traffic:TrafficLightResult,
  macros:WeeklyDietPlan['target_macros'],existing:DayPlan|undefined,preserveLocks:boolean,p3:P3NutritionPlanningContext|undefined,
  startDate:string|undefined,history:readonly RotationDay[],previousDay:RotationDay|undefined,mode:FoodRotationMode):DayPlan {
  let changed=false;
  const varied=buildDayPlan(dayNumber,patient,allFoods,traffic,macros,existing,preserveLocks,p3,startDate,{history,previousDay,mode,onRotation:()=>{changed=true;}});
  if(preserveLocks&&existing?.is_locked)return varied;
  const quantitative=(d:DayPlan)=>evaluateDailyPlanConstraints({
    daily_items:d.meals.flatMap(m=>m.items.map(it=>({item_id:it.id,meal_id:m.id,food_id:it.food_id,raw_weight_g:it.raw_weight_g,is_recipe_item:it.is_recipe_item,recipe_reference:it.recipe_reference}))),
    patient,r5_nutrition_contract:p3?.r5NutritionConstraints,foodPool:allFoods});
  const checks=quantitative(varied);
  const rank=(d:DayPlan,q:ReturnType<typeof quantitative>)=>d.safety_decision==='HARD_STOP'||q.hard_limit_violations_en.length||q.indeterminate_reasons_en.length||q.acute_release_blocked?2:d.safety_decision==='CLINICAL_REVIEW_REQUIRED'||q.requires_safety_review?1:0;
  // Most ordinary days need only one build. A second bounded candidate is generated for flagged days.
  const variedRank=rank(varied,checks);
  let selected=varied,selectedChecks=checks;
  if(changed&&(variedRank!==0||varied.nutritional_adequacy?.is_adequate===false)){
    const baseline=buildDayPlan(dayNumber,patient,allFoods,traffic,macros,existing,preserveLocks,p3,startDate);
    const baselineChecks=quantitative(baseline),baseRank=rank(baseline,baselineChecks);
    // Do not choose a fallback which reintroduces an unreviewed food-associated symptom.
    const prior=currentICIResponse(p3?.iciResponseReview,patient.id,patient.current_visit_id);
    const adverse=(d:DayPlan)=>pendingFoodReviewIds(d.meals.flatMap(m=>m.items.map(i=>i.food_id)),prior);
    const variedAdverse=new Set(adverse(varied));
    if(baseRank<variedRank&&adverse(baseline).every(id=>variedAdverse.has(id))){selected=baseline;selectedChecks=baselineChecks;}
  }
  const hard=[...selectedChecks.hard_limit_violations_en,...selectedChecks.indeterminate_reasons_en];
  if(selectedChecks.acute_release_blocked&&!hard.length)hard.push('Acute clinical restriction requires review.');
  if(hard.length)return {...selected,safety_decision:'HARD_STOP',safety_notes:[...new Set([...(selected.safety_notes||[]),...hard])],
    safety_notes_bn:[...new Set([...(selected.safety_notes_bn||[]),'দৈনিক পুষ্টিগত সীমা অথবা অসম্পূর্ণ ডাটা যাচাই না হওয়ায় প্ল্যান প্রকাশ করা যাবে না।'])]};
  // Existing R8 advisory remains advisory: do not invent a new hard threshold.
  return selected;
}

export function generateWeeklyDietPlan(
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLightResult: TrafficLightResult,
  p3Context?: P3NutritionPlanningContext | null,
  existingPlan?: WeeklyDietPlan | null,
  options?: { preserveLocks?: boolean; forceRegenerate?: boolean; intendedStartDate?: string; varietyMode?:FoodRotationMode }
): WeeklyDietPlan {
  // A foreign handoff must not leak prescriptions or recommendations into a different patient's diet.
  if(p3Context&&(p3Context.patientId!==patient.id||(patient.current_visit_id&&p3Context.visitId!==patient.current_visit_id)))throw new Error('P2/P3 clinical context belongs to a different patient or visit. Re-run assessment.');
  if(existingPlan&&(existingPlan.patient_id!==patient.id||(patient.current_visit_id&&existingPlan.visit_id!==patient.current_visit_id)))throw new Error('Existing diet plan belongs to a different patient or visit.');
  const preserveLocks = options?.preserveLocks ?? true;
  const visitId = patient.current_visit_id || `vis_${patient.id}_initial`;
  const planId = existingPlan?.plan_id || `plan_${patient.id}_${visitId}_v1`;
  const intendedStartDate =
    options?.intendedStartDate ||
    existingPlan?.intended_start_date ||
    patient.fasting_regimen?.intended_start_date ||
    (patient.visit_date && /^\d{4}-\d{2}-\d{2}/.test(patient.visit_date) ? patient.visit_date.slice(0, 10) : new Date().toISOString().slice(0, 10));

  // Determine authoritative target macros from P3 context or patient.calculated
  let targetCalories = p3Context?.energyTargetCalories ?? patient.calculated.target_calories;
  let targetProtein = p3Context?.proteinTargetGrams ?? patient.calculated.target_protein_g;
  const targetCarbs = patient.calculated.target_carbs_g;
  const targetFat = patient.calculated.target_fat_g;

  // Apply confirmed protein cap if explicitly prescribed or derived from R5 multimorbidity
  if (p3Context?.prescriptions?.protein?.hasConfirmedLimit && p3Context.prescriptions.protein.numericalLimit) {
    targetProtein = Math.min(targetProtein, p3Context.prescriptions.protein.numericalLimit);
  } else if (p3Context?.r5NutritionConstraints?.nutrient_constraints?.protein_g_per_kg && patient.weight_kg > 0) {
    const r5ProteinCap = patient.weight_kg * p3Context.r5NutritionConstraints.nutrient_constraints.protein_g_per_kg;
    targetProtein = Math.min(targetProtein, r5ProteinCap);
  }

  const targetMacros = {
    calories: Math.round(targetCalories),
    protein_g: Math.round(targetProtein * 10) / 10,
    carbs_g: Math.round(targetCarbs * 10) / 10,
    fat_g: Math.round(targetFat * 10) / 10
  };

  // Build Day 1 to Day 7
  const days: DayPlan[] = [];
  const existingDaysMap = new Map<number, DayPlan>();
  if (existingPlan && existingPlan.days) {
    for (const d of existingPlan.days) {
      existingDaysMap.set(d.day_number, d);
    }
  }

  const varietyMode=normalizeRotationMode(options?.varietyMode??existingPlan?.food_variety_mode);
  for (let dayNum = 1; dayNum <= 7; dayNum++) {
    const existingDay = existingDaysMap.get(dayNum);
    // Include future locked days/meals/items as actual planned usage, without counting unlocked old draft items twice.
    const futureLocked:RotationDay[]=preserveLocks?Array.from(existingDaysMap.values()).filter(d=>d.day_number>dayNum).map(d=>({day_number:d.day_number,meals:d.is_locked?d.meals:d.meals.flatMap(m=>m.is_locked||d.locked_meals?.[m.id]?[m]:[{...m,items:m.items.filter(i=>i.is_locked||d.locked_items?.[i.id])}]).filter(m=>m.items.length>0)})):[];
    const dayPlan=buildRotationAwareDay(dayNum,patient,allFoods,trafficLightResult,targetMacros,existingDay,preserveLocks,
      p3Context||undefined,intendedStartDate,[...days,...futureLocked],options?.forceRegenerate?existingDay:undefined,varietyMode);
    days.push(dayPlan);
  }

  // Evaluate overall weekly safety status
  let overallSafety: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
  const unresolvedHardStops: string[] = [];
  const iciReview=currentDraftReview(p3Context?.iciDraftReview,patient.id,patient.current_visit_id);
  const iciResponse=currentICIResponse(p3Context?.iciResponseReview,patient.id,patient.current_visit_id);
  const repeatedFoodIds=pendingFoodReviewIds(days.flatMap(d=>d.meals.flatMap(m=>m.items.map(i=>i.food_id))),iciResponse);
  const macroReview=macroTargetReview(targetMacros);
  if(iciResponse?.status==='invalid'){overallSafety='HARD_STOP';unresolvedHardStops.push('ICI: longitudinal record needs scope/integrity review.');}
  else overallSafety=retainHardStop(overallSafety,Boolean(responseNeedsReassessment(iciResponse)||repeatedFoodIds.length||macroReview));
  if(iciReview?.blocked){overallSafety='HARD_STOP';unresolvedHardStops.push(...iciReview.blockingReasons.map(x=>'ICI clinical review: '+x));}
  else if(iciReview?.actions.some(a=>a.safetyReview||a.conflicting)&&overallSafety!=='HARD_STOP')overallSafety='CLINICAL_REVIEW_REQUIRED';

  // Check feeding route contraindications
  const isFeedingRouteContraindicated = 
    p3Context?.feedingRoute?.oral_intake_permitted === false ||
    patient.feeding_status?.oral_intake_permitted === false;

  if (isFeedingRouteContraindicated) {
    overallSafety = 'HARD_STOP';
    unresolvedHardStops.push('Non-oral feeding route / NPO status prohibits standard solid food weekly diet plan.');
  }

  for (const day of days) {
    if (day.safety_decision === 'HARD_STOP') {
      overallSafety = 'HARD_STOP';
      if (day.safety_notes) {
        for (const n of day.safety_notes) {
          if (!unresolvedHardStops.includes(n)) unresolvedHardStops.push(n);
        }
      }
    } else if (day.safety_decision === 'CLINICAL_REVIEW_REQUIRED' && overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  // Aggregate weekly nutritional adequacy across all 7 days
  const weeklyAvgCalories = Math.round(days.reduce((sum, d) => sum + d.summary.calories, 0) / Math.max(1, days.length));
  const weeklyAvgProtein = Math.round((days.reduce((sum, d) => sum + d.summary.protein_g, 0) / Math.max(1, days.length)) * 10) / 10;
  const weeklyAvgCarbs = Math.round((days.reduce((sum, d) => sum + d.summary.carbs_g, 0) / Math.max(1, days.length)) * 10) / 10;
  const weeklyAvgFat = Math.round((days.reduce((sum, d) => sum + d.summary.fat_g, 0) / Math.max(1, days.length)) * 10) / 10;
  const weeklyAvgSummary: DayPlanSummary = {
    calories: weeklyAvgCalories,
    protein_g: weeklyAvgProtein,
    carbs_g: weeklyAvgCarbs,
    fat_g: weeklyAvgFat,
    fiber_g: 0,
    gl: 0,
    gl_is_estimated: true,
    pral: 0,
    calorie_variance: weeklyAvgCalories - targetMacros.calories,
    protein_variance: Math.round((weeklyAvgProtein - targetMacros.protein_g) * 10) / 10,
    carbs_variance: Math.round((weeklyAvgCarbs - targetMacros.carbs_g) * 10) / 10,
    fat_variance: Math.round((weeklyAvgFat - targetMacros.fat_g) * 10) / 10
  };

  const weeklyNutritionalAdequacy = evaluateNutritionalAdequacy(weeklyAvgSummary, targetMacros, patient);
  const anyDayInadequate = days.some(d => d.nutritional_adequacy?.is_adequate === false);
  const anyDaySevereDeficit = days.some(d => {
    const a = d.nutritional_adequacy;
    return a && (!a.is_adequate) && (
      a.energy_assessment?.status === 'bmr_floor_breach' ||
      (a.calorie_achievement_pct < 70) ||
      (a.protein_achievement_pct < 50)
    );
  });
  const isWeeklySevereDeficit = 
    weeklyNutritionalAdequacy.energy_assessment?.status === 'bmr_floor_breach' ||
    (weeklyNutritionalAdequacy.calorie_achievement_pct < 70) ||
    (weeklyNutritionalAdequacy.protein_achievement_pct < 50);

  if (anyDaySevereDeficit || isWeeklySevereDeficit) {
    const reasonMsg = 'Nutritional Adequacy Severe Deficit: Planned meals fall below somatic BMR floor or have severe starvation (<70% calories or <50% protein).';
    if (!unresolvedHardStops.includes(reasonMsg)) {
      unresolvedHardStops.push(reasonMsg);
    }
    overallSafety = 'HARD_STOP';
  } else if (!weeklyNutritionalAdequacy.is_adequate || anyDayInadequate) {
    if (overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const p2HandoffSummary = p3Context ? {
    clinicalAssessmentApproved: Boolean(p3Context.clinicalAssessmentApproved),
    confirmedAllergies: p3Context.confirmedAllergies || [],
    feedingRoute: p3Context.feedingRoute?.route || patient.feeding_status?.route || 'oral_standard',
    prescriptions: p3Context.prescriptions || {},
    targetsDerivedFrom: p3Context.clinicalAssessmentApproved ? 'Authoritative Approved P2 Assessment' : 'Draft P2 Assessment / Anthropometrics',
    iciDraftReview: iciReview,
    iciResponseReview: iciResponse,
    iciDietReviewNotes: [...new Set([...channelNotes(iciReview,'diet'),...channelNotes(iciReview,'food_alternatives'),...(iciResponse?.reviewReasons||[]),...(macroReview?[macroReview]:[]),...(repeatedFoodIds.length?['Prior reported food-associated symptoms still present in plan: '+repeatedFoodIds.join(', ')+'; review portions/preparation or select eligible alternatives.']:[])])]
  } : undefined;

  const timestamp = new Date().toISOString();

  const rawPlan: WeeklyDietPlan = {
    plan_id: planId,
    patient_id: patient.id,
    visit_id: visitId,
    version: existingPlan ? existingPlan.version : 1,
    schema_version: 2,
    intended_start_date: intendedStartDate,
    created_at: existingPlan?.created_at || timestamp,
    updated_at: timestamp,
    status: existingPlan?.status || 'draft',
    is_approved: existingPlan?.is_approved || false,
    approved_by: existingPlan?.approved_by,
    approval_date: existingPlan?.approval_date,
    approved_at: existingPlan?.approved_at,
    approval_notes: existingPlan?.approval_notes,
    approval_metadata: existingPlan?.approval_metadata,
    previous_approval: existingPlan?.previous_approval,
    historical_approvals: existingPlan?.historical_approvals,
    food_variety_mode: varietyMode,
    meal_structure: days[0]?.meal_structure || '3_meals_1_snack',
    fasting_schedule: days[0]?.fasting_schedule,
    nutritional_adequacy: weeklyNutritionalAdequacy,
    target_macros: targetMacros,
    days,
    overall_safety_status: overallSafety,
    unresolved_hard_stops: unresolvedHardStops.length > 0 ? unresolvedHardStops : undefined,
    p2_handoff_summary: p2HandoffSummary
  };

  if(existingPlan&&(existingPlan.status==='approved'||existingPlan.is_approved)&&((iciReview&&(iciReview.blocked||JSON.stringify(existingPlan.p2_handoff_summary?.iciDraftReview)!==JSON.stringify(iciReview)))||responseSignature(existingPlan.p2_handoff_summary?.iciResponseReview)!==responseSignature(iciResponse)))return invalidateWeeklyPlanApproval(rawPlan,'ICI draft clinical/longitudinal context changed; review required');
  if (existingPlan && (existingPlan.status === 'approved' || existingPlan.is_approved)) {
    return invalidateWeeklyPlanApproval(rawPlan, 'Regenerated full 7-day plan');
  }

  if (existingPlan && options?.forceRegenerate) {
    return {
      ...rawPlan,
      status: existingPlan.status === 'requires_review' ? 'requires_review' : 'draft',
      version: existingPlan.version + 1,
      is_approved: false
    };
  }

  return rawPlan;
}

/**
 * Centralized Approval Invalidation Engine
 * Transitions approved weekly plan to 'requires_review', increments version,
 * transitions fasting decision status to 'fasting_requires_review',
 * and maintains immutable historical approval records with timestamp and reason.
 */
export function invalidateWeeklyPlanApproval(plan: WeeklyDietPlan, reason: string): WeeklyDietPlan {
  const isCurrentlyApproved = Boolean(plan.status === 'approved' || plan.is_approved === true);
  const timestamp = new Date().toISOString();

  const updatedDays = plan.days ? plan.days.map(d => {
    if (d.fasting_schedule?.decision_status === 'fasting_approved') {
      return {
        ...d,
        fasting_schedule: {
          ...d.fasting_schedule,
          decision_status: 'fasting_requires_review' as const
        }
      };
    }
    return d;
  }) : plan.days;

  const updatedFastingSchedule = plan.fasting_schedule?.decision_status === 'fasting_approved'
    ? { ...plan.fasting_schedule, decision_status: 'fasting_requires_review' as const }
    : plan.fasting_schedule;

  if (!isCurrentlyApproved) {
    // If not approved, preserve current status without fabricating previous_approval
    return {
      ...plan,
      days: updatedDays,
      fasting_schedule: updatedFastingSchedule,
      status: plan.status === 'requires_review' ? 'requires_review' : 'draft',
      is_approved: false,
      approved_by: undefined,
      approval_date: undefined,
      approved_at: undefined,
      approval_notes: undefined,
      approval_metadata: undefined,
      updated_at: timestamp
    };
  }

  const previousRecord: WeeklyDietPlanApprovalRecord = {
    approved_by: plan.approved_by || plan.approval_metadata?.clinician_name || 'Clinician',
    approval_date: plan.approval_date || plan.approved_at || timestamp,
    version: plan.version,
    approval_metadata: plan.approval_metadata,
    invalidated_at: timestamp,
    invalidation_reason: reason
  };

  return {
    ...plan,
    days: updatedDays,
    fasting_schedule: updatedFastingSchedule,
    version: plan.version + 1,
    status: 'requires_review',
    is_approved: false,
    approved_by: undefined,
    approval_date: undefined,
    approved_at: undefined,
    approval_notes: undefined,
    approval_metadata: undefined,
    invalidation_reason: reason,
    invalidated_at: timestamp,
    previous_approval: previousRecord,
    historical_approvals: [...(plan.historical_approvals || []), previousRecord],
    updated_at: timestamp
  };
}

/**
 * Pure helper to transition a weekly diet plan to approved status with clinician metadata.
 * Synchronizes plan-level and day-level fasting_schedule status to 'fasting_approved'.
 */
export function approveWeeklyDietPlan(
  plan: WeeklyDietPlan,
  clinicianId: string,
  notes?: string
): WeeklyDietPlan {
  const trimmed = clinicianId ? clinicianId.trim() : '';
  if (!trimmed) {
    throw new Error('Approval blocked: Valid clinician ID or credential is required.');
  }
  if (plan.overall_safety_status === 'HARD_STOP') {
    throw new Error('Approval blocked: Weekly plan contains unresolved clinical hard stops.');
  }
  if (
    plan.target_completeness_status === 'incomplete_requires_reconciliation' ||
    !plan.target_macros?.calories ||
    plan.target_macros.calories <= 0
  ) {
    throw new Error('Approval blocked: Authoritative nutritional targets are incomplete and require clinician reconciliation.');
  }
  const timestamp = new Date().toISOString();

  const updatedDays = (plan.days || []).map(day => {
    if (day.fasting_schedule && day.fasting_schedule.is_fasting_active) {
      return {
        ...day,
        fasting_schedule: {
          ...day.fasting_schedule,
          decision_status: 'fasting_approved' as const
        }
      };
    }
    return day;
  });

  const updatedFastingSchedule = plan.fasting_schedule && plan.fasting_schedule.is_fasting_active
    ? { ...plan.fasting_schedule, decision_status: 'fasting_approved' as const }
    : plan.fasting_schedule;

  const approvedVersion = plan.status === 'approved' ? plan.version : plan.version + 1;

  return {
    ...plan,
    days: updatedDays,
    fasting_schedule: updatedFastingSchedule,
    version: approvedVersion,
    status: 'approved',
    is_approved: true,
    approved_by: trimmed,
    approval_date: timestamp,
    approved_at: timestamp,
    approval_notes: notes?.trim() || undefined,
    clinician_notes: notes?.trim() || plan.clinician_notes,
    invalidation_reason: undefined,
    invalidated_at: undefined,
    approval_metadata: {
      clinician_id: trimmed,
      clinician_name: trimmed,
      approval_timestamp: timestamp,
      license_number: trimmed,
      notes: notes?.trim() || undefined,
      plan_version: approvedVersion
    },
    updated_at: timestamp
  };
}

export interface WeeklyPlanSafetyEvaluation {
  overall_decision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP';
  is_eligible_for_approval: boolean;
  unresolved_hard_stops: string[];
  reasons: string[];
  day_evaluations: {
    day_number: number;
    decision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP';
    notes: string[];
  }[];
}

/**
 * Comprehensive 7-Day Clinical Safety Revalidation Engine
 * Evaluates all 7 days without trusting cached safety flags.
 * Validates allergies, food contraindications (RED), feeding route (NPO),
 * drug-nutrient interactions, and clinician prescriptions.
 */
export function evaluateWeeklyPlanClinicalSafety(
  patient: PatientProfile,
  weeklyPlan: WeeklyDietPlan,
  allFoods: FoodItem[],
  p3Context?: P3NutritionPlanningContext | null,
  r5NutritionContract?: R5NutritionAdjustmentContract
): WeeklyPlanSafetyEvaluation {
  const unresolvedHardStops: string[] = [];
  const reasons: string[] = [];
  const dayEvals: WeeklyPlanSafetyEvaluation['day_evaluations'] = [];

  // 1. Feeding Route Safety (NPO, enteral, parenteral prohibition for standard solid food plans)
  const routeStr = String(patient.feeding_status?.route || p3Context?.feedingRoute?.route || '').toLowerCase();
  const isFeedingRouteContraindicated = 
    p3Context?.feedingRoute?.oral_intake_permitted === false ||
    patient.feeding_status?.oral_intake_permitted === false ||
    routeStr.includes('npo') ||
    routeStr.includes('enteral') ||
    routeStr.includes('parenteral');

  if (isFeedingRouteContraindicated) {
    const routeMsg = 'Non-oral feeding route / NPO status prohibits standard solid food weekly diet plan.';
    unresolvedHardStops.push(routeMsg);
    reasons.push(routeMsg);
  }

  const isFeedingRouteUnknown = !isFeedingRouteContraindicated && (routeStr === 'unknown' || (p3Context?.feedingRoute?.route === 'unknown'));
  if (isFeedingRouteUnknown) {
    const unknownMsg = 'Feeding route unknown/unassessed. Requires clinical verification of oral intake clearance.';
    reasons.push(unknownMsg);
  }

  // 2. Evaluate all 7 days independently without relying on cached flags
  let overallDecision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = isFeedingRouteContraindicated 
    ? 'HARD_STOP' 
    : (isFeedingRouteUnknown ? 'CLINICAL_REVIEW_REQUIRED' : 'SAFE');

  // Merge allergies from both patient.confirmed_allergies and p3Context?.confirmedAllergies
  const mergedPatient: PatientProfile = {
    ...patient,
    confirmed_allergies: Array.from(new Set([
      ...(patient.confirmed_allergies || []),
      ...(p3Context?.confirmedAllergies || [])
    ]))
  };

  // 3. Fasting Safety Screening for entire weekly plan (R9.1-D: per-day duration accurate)
  const dayFastingDurations = (weeklyPlan.days || [])
    .filter(d => d.fasting_schedule?.is_fasting_active || d.meal_structure === 'intermittent_fasting_16_8')
    .map(d => d.fasting_schedule?.planned_fasting_hours || d.fasting_schedule?.actual_fasting_hours || 16);
  const proposedFastingHours = dayFastingDurations.length > 0
    ? Math.max(...dayFastingDurations)
    : (weeklyPlan.meal_structure === 'intermittent_fasting_16_8' ? 16 : 0);
  if (proposedFastingHours > 0) {
    const fastingCheck = evaluateFastingEligibility(mergedPatient, proposedFastingHours);
    if (!fastingCheck.eligibility.is_eligible_for_fasting || fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP')) {
      overallDecision = 'HARD_STOP';
      for (const stop of fastingCheck.safetyResults.filter(r => r.decision === 'HARD_STOP')) {
        const msg = `Fasting Safety Contraindication: ${stop.title_en} - ${stop.clinical_explanation_en}`;
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
      }
    }
  }

  for (const day of (weeklyPlan.days || [])) {
    const dayNotes: string[] = [];
    const dayFastingHours = (day.fasting_schedule?.is_fasting_active || day.meal_structure === 'intermittent_fasting_16_8') ? (day.fasting_schedule?.planned_fasting_hours || 16) : 0;
    const dayCalDate = day.calendar_date || resolvePlanDayCalendarDate(weeklyPlan.intended_start_date || mergedPatient.fasting_regimen?.intended_start_date || mergedPatient.visit_date, day.day_number);
    const dayDate = new Date(`${dayCalDate}T12:00:00Z`);
    const effectiveDayDate = Number.isNaN(dayDate.getTime()) ? new Date() : dayDate;

    if (dayFastingHours > 0) {
      const dayFastCheck = evaluateFastingEligibility(mergedPatient, dayFastingHours, effectiveDayDate);
      for (const stop of dayFastCheck.safetyResults.filter(r => r.decision === 'HARD_STOP')) {
        const msg = `Day ${day.day_number} (${dayCalDate}) Fasting Stop: ${stop.title_en} - ${stop.clinical_explanation_en}`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) unresolvedHardStops.push(msg);
      }
      for (const cr of dayFastCheck.safetyResults.filter(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')) {
        dayNotes.push(`Day ${day.day_number} (${dayCalDate}) Fasting Supervision: ${cr.title_en} - ${cr.clinical_explanation_en}`);
      }
    }

    const dayEval = validateInterventionPlan(mergedPatient, day.meals, allFoods, { plannedFastingHours: dayFastingHours });

    if (dayEval.hardStops.length > 0) {
      for (const hs of dayEval.hardStops) {
        const msg = `Day ${day.day_number}: ${hs.title_en} - ${hs.clinical_explanation_en}`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
      }
    }

    if (dayEval.clinicalReviewsRequired.length > 0) {
      for (const cr of dayEval.clinicalReviewsRequired) {
        const msg = `Day ${day.day_number}: ${cr.title_en} - ${cr.clinical_explanation_en}`;
        dayNotes.push(msg);
      }
    }

    // Nutritional Adequacy evaluation for the day
    if (weeklyPlan.target_macros) {
      const adequacy = evaluateNutritionalAdequacy(day.summary, weeklyPlan.target_macros, mergedPatient);
      if (!adequacy.is_adequate) {
        for (const d of adequacy.deficits) {
          const msg = `Day ${day.day_number} Nutritional Deficit: ${d}`;
          dayNotes.push(msg);
          // Severe starvation (<70% calories), BMR floor breach, or severe protein starvation (<50%) constitutes HARD_STOP
          const isSevereDeficit = adequacy.energy_assessment?.status === 'bmr_floor_breach' || 
                                  (adequacy.calorie_achievement_pct < 70) ||
                                  (adequacy.protein_achievement_pct < 50);
          if (isSevereDeficit && !unresolvedHardStops.includes(msg)) {
            unresolvedHardStops.push(msg);
          }
        }
      }
    }

    // Checkpoint G4 & H4: Shared R8 quantitative daily constraint check across ordinary foods AND recipes
    const effectiveR5Contract =
      r5NutritionContract ||
      p3Context?.r5NutritionConstraints ||
      buildR5NutritionAdjustmentContract({
        patient: mergedPatient,
        r5Medications: resolveUnifiedPatientMedications(mergedPatient).active_records
      });
    const dailyResolvableItems = (day.meals || []).flatMap(m =>
      (m.items || []).map(it => ({
        item_id: it.id,
        meal_id: m.id,
        food_id: it.food_id,
        raw_weight_g: it.raw_weight_g,
        is_recipe_item: it.is_recipe_item,
        recipe_reference: it.recipe_reference,
      }))
    );
    const r8DailyEval = evaluateDailyPlanConstraints({
      daily_items: dailyResolvableItems,
      patient: mergedPatient,
      r5_nutrition_contract: effectiveR5Contract,
      foodPool: allFoods,
    });
    for (const v of r8DailyEval.hard_limit_violations_en) {
      const msg = `Day ${day.day_number} Nutrient Constraint Violation: ${v}`;
      dayNotes.push(msg);
      if (!unresolvedHardStops.includes(msg)) {
        unresolvedHardStops.push(msg);
      }
    }
    for (const ind of r8DailyEval.indeterminate_reasons_en) {
      const msg = `Day ${day.day_number} Indeterminate Clinical Constraint: ${ind}`;
      dayNotes.push(msg);
      if (!unresolvedHardStops.includes(msg)) {
        unresolvedHardStops.push(msg);
      }
    }

    // E01: Per-event Insulin Administration Timing & Meal-Specific CHO Range Verification
    const mealsByType = new Map<string, DietChartMeal>();
    for (const m of day.meals || []) {
      mealsByType.set(m.meal_type, m);
    }

    const adminEvents = effectiveR5Contract?.insulin_regimen?.administration_events || [];
    for (const ev of adminEvents) {
      if (ev.insulin_class === 'basal') continue;

      if (ev.is_timing_unknown || !ev.time || ev.time === 'UNKNOWN' || !ev.meal_slot_hint || ev.meal_slot_hint === 'unspecified') {
        dayNotes.push(
          `Day ${day.day_number}: Insulin administration event "${ev.formulation_name}" (${ev.prescribed_units ? ev.prescribed_units + 'U' : 'dose unspecified'}) has unknown timing or meal slot — confirm injection-to-meal synchronization.`
        );
        continue;
      }

      const targetSlotName =
        ev.meal_slot_hint === 'bedtime' && ev.insulin_class === 'premixed'
          ? 'dinner'
          : ev.meal_slot_hint;
      const targetMeal = mealsByType.get(targetSlotName);

      if (!targetMeal) {
        const msg = `Day ${day.day_number} HARD STOP: "${ev.formulation_name}" (${ev.time}) requires a coordinated ${targetSlotName} meal, which is missing from the plan.`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
        continue;
      }

      const authorizedSlotMin = effectiveR5Contract?.meal_carbohydrate_targets?.[targetSlotName as 'breakfast' | 'lunch' | 'dinner' | 'evening_snack']?.min_g;
      const minSafeCho = typeof authorizedSlotMin === 'number' ? authorizedSlotMin : 15;
      if ((targetMeal.meal_carbs_g || 0) < minSafeCho) {
        const floorNote = typeof authorizedSlotMin === 'number'
          ? `(<${authorizedSlotMin}g clinician-authorized minimum)`
          : '(<15g acute hypoglycemia safety floor; prescriber meal CHO target not set)';
        const msg = `Day ${day.day_number} HARD STOP: ${targetSlotName} provides only ${targetMeal.meal_carbs_g || 0}g CHO ${floorNote} under active "${ev.formulation_name}" prandial/premix/NPH insulin coverage.`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
      }

      // Check timing window alignment between injection time and meal scheduled_time
      const injTime = parseTimeString(ev.time);
      const mealTime = parseTimeString(targetMeal.scheduled_time || targetMeal.target_time || '');
      if (injTime && mealTime) {
        const diffMin = mealTime.totalMinutes - injTime.totalMinutes;
        const maxGap = ev.insulin_class === 'bolus_rapid' || ev.insulin_class === 'pump_rapid'
          ? 45
          : ev.insulin_class === 'premixed' || ev.insulin_class === 'bolus_regular'
          ? 60
          : 360; // NPH/intermediate covers broader daytime window
        if (diffMin < -15 || diffMin > maxGap) {
          const msg = `Day ${day.day_number} HARD STOP: Unsafe meal timing gap (${diffMin} min) between "${ev.formulation_name}" at ${ev.time} and ${targetSlotName} at ${targetMeal.scheduled_time || targetMeal.target_time}.`;
          dayNotes.push(msg);
          if (!unresolvedHardStops.includes(msg)) {
            unresolvedHardStops.push(msg);
          }
        }
      }
    }

    // Check meal-specific authoritative CHO ranges (clinician_approved / prescriber_documented)
    const mealCarbSpecs = effectiveR5Contract?.meal_carbohydrate_targets;
    if (mealCarbSpecs) {
      const slotKeys: Array<'breakfast' | 'lunch' | 'evening_snack' | 'dinner'> = [
        'breakfast',
        'lunch',
        'evening_snack',
        'dinner'
      ];
      for (const sk of slotKeys) {
        const spec = mealCarbSpecs[sk];
        if (!spec || (spec.provenance !== 'clinician_approved' && spec.provenance !== 'prescriber_documented')) {
          continue;
        }
        const meal = mealsByType.get(sk);
        if (spec.required_meal_occasion && !meal) {
          const msg = `Day ${day.day_number} HARD STOP: Required ${sk} meal is missing despite prescriber/clinician meal carbohydrate specification.`;
          dayNotes.push(msg);
          if (!unresolvedHardStops.includes(msg)) {
            unresolvedHardStops.push(msg);
          }
          continue;
        }
        if (meal) {
          const minC = meal.target_carbs_min_g ?? spec.min_carbs_g;
          const maxC = meal.target_carbs_max_g ?? spec.max_carbs_g;
          const actualC = meal.meal_carbs_g || 0;
          if ((minC !== undefined && actualC < minC - 3) || (maxC !== undefined && actualC > maxC + 3)) {
            const msg = `Day ${day.day_number} HARD STOP: ${sk} CHO (${actualC}g) violates ${spec.provenance} range [${minC}g–${maxC}g].`;
            dayNotes.push(msg);
            if (!unresolvedHardStops.includes(msg)) {
              unresolvedHardStops.push(msg);
            }
          }
        }
      }
    }

    // R9.1 W26-W29: Insulin / Hypoglycemic Secretagogue Carbohydrate Consistency & SGLT2i euDKA Check
    const activeMedClasses = effectiveR5Contract?.diabetes_medications_risk?.active_classes || [];
    const hasAcuteHypoMed =
      Boolean(effectiveR5Contract?.insulin_regimen?.active) ||
      activeMedClasses.includes('sulfonylurea') ||
      activeMedClasses.includes('meglitinide');
    const hasSglt2Only = activeMedClasses.includes('sglt2_inhibitor') && !hasAcuteHypoMed;

    if (hasAcuteHypoMed || (hasSglt2Only && (dayFastingHours > 14 || (day.summary?.carbs_g || 0) < 60))) {
      const breakfastSlot = mealsByType.get('breakfast');
      const lunchSlot = mealsByType.get('lunch');
      const dinnerSlot = mealsByType.get('dinner');
      if (hasSglt2Only && (dayFastingHours > 14 || (day.summary?.carbs_g || 0) < 60)) {
        const msg = `Day ${day.day_number}: SGLT2i euglycemic DKA hazard — fasting (${dayFastingHours}h) >14h or total CHO (${day.summary?.carbs_g || 0}g) <60g is blocked.`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
      } else if (hasAcuteHypoMed && !breakfastSlot && (effectiveR5Contract?.insulin_regimen?.fasting_contraindicated || effectiveR5Contract?.diabetes_medications_risk?.prolonged_fasting_contraindicated)) {
        const msg = `Day ${day.day_number}: Breakfast omitted despite active insulin/secretagogue therapy requiring consistent carbohydrate coverage.`;
        dayNotes.push(msg);
        if (!unresolvedHardStops.includes(msg)) {
          unresolvedHardStops.push(msg);
        }
      } else if (hasAcuteHypoMed && ((breakfastSlot && (breakfastSlot.meal_carbs_g || 0) < 10) || (lunchSlot && (lunchSlot.meal_carbs_g || 0) < 10) || (dinnerSlot && (dinnerSlot.meal_carbs_g || 0) < 10))) {
        const msg = `Day ${day.day_number}: Main meal has very low carbohydrate content (<10g) while on hypoglycemic/insulin therapy; verify prandial dose & carb match.`;
        dayNotes.push(msg);
        if (effectiveR5Contract?.insulin_regimen?.carbohydrate_consistency_mandate || activeMedClasses.includes('sulfonylurea') || activeMedClasses.includes('meglitinide')) {
          if (!unresolvedHardStops.includes(msg)) {
            unresolvedHardStops.push(msg);
          }
        }
      }
    } else if (hasSglt2Only && dayFastingHours > 0) {
      dayNotes.push(`Day ${day.day_number}: SGLT2i active with <=14h supervised window — confirm clinician supervision, hydration, and ketone monitoring prior to approval.`);
    }

    // No measured day-scoped total-fluid ledger is available in this schema.
    // Never infer fluid volume from raw food weight or a food name.
    const fluid = reconcileFluidCeilings([
      effectiveR5Contract?.nutrient_constraints?.fluid_ml_max,
      mergedPatient.fluid_prescription?.total_fluid_limit_ml,
      mergedPatient.clinical_safety?.fluid_restriction?.is_restricted ? mergedPatient.clinical_safety.fluid_restriction.limit_ml : undefined
    ], Boolean(mergedPatient.clinical_safety?.fluid_restriction?.is_restricted||mergedPatient.fluid_prescription?.is_restricted));
    if (fluid.active) {
      const msg = `Day ${day.day_number}: Restricted total fluid exposure unverified; measured day-specific fluid ledger and prescriber reconciliation required.`;
      dayNotes.push(msg);
      if (!unresolvedHardStops.includes(msg)) unresolvedHardStops.push(msg);
    }

    let dayDecision: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
    if (dayNotes.some(n => unresolvedHardStops.includes(n))) {
      dayDecision = 'HARD_STOP';
      overallDecision = 'HARD_STOP';
    } else if (dayNotes.length > 0) {
      dayDecision = 'CLINICAL_REVIEW_REQUIRED';
      if (overallDecision !== 'HARD_STOP') {
        overallDecision = 'CLINICAL_REVIEW_REQUIRED';
      }
    }

    dayEvals.push({
      day_number: day.day_number,
      decision: dayDecision,
      notes: dayNotes
    });
  }

  const liveICI=currentDraftReview(p3Context?.iciDraftReview,patient.id,patient.current_visit_id);
  if(p3Context&&(p3Context.patientId!==patient.id||(patient.current_visit_id&&p3Context.visitId!==patient.current_visit_id))){overallDecision='HARD_STOP';unresolvedHardStops.push('Foreign P2/P3 context: reconcile patient and visit before approval.');}
  if(liveICI?.blocked){overallDecision='HARD_STOP';unresolvedHardStops.push(...liveICI.blockingReasons.map(x=>'ICI clinical review: '+x));}
  else if(liveICI?.actions.some(a=>a.safetyReview||a.conflicting)&&overallDecision!=='HARD_STOP'){overallDecision='CLINICAL_REVIEW_REQUIRED';reasons.push('ICI: cross-domain safety or conflicting evidence needs clinician review.');}
  const liveResponse=currentICIResponse(p3Context?.iciResponseReview,patient.id,patient.current_visit_id);
  const planResponse=weeklyPlan.p2_handoff_summary?.iciResponseReview;
  if(liveResponse?.status==='invalid'||(p3Context?.analysisInvalidatedAt)||(liveResponse?.status==='available'||planResponse?.status==='available')&&responseSignature(planResponse)!==responseSignature(liveResponse)){
    overallDecision='HARD_STOP';unresolvedHardStops.push('ICI: updated or invalid response evidence requires reassessment and regenerated draft before approval.');
  }
  const repeatIds=pendingFoodReviewIds(weeklyPlan.days.flatMap(d=>d.meals.flatMap(m=>m.items.map(i=>i.food_id))),liveResponse);
  const targetReview=macroTargetReview(weeklyPlan.target_macros);
  if(overallDecision!=='HARD_STOP'&&(responseNeedsReassessment(liveResponse)||repeatIds.length||targetReview)){
    overallDecision='CLINICAL_REVIEW_REQUIRED';reasons.push(...(liveResponse?.reviewReasons||[]),...(targetReview?[targetReview]:[]),...(repeatIds.length?['Review previously reported food-associated symptoms for: '+repeatIds.join(', ')]:[]));
  }
  const isEligible = overallDecision !== 'HARD_STOP' && unresolvedHardStops.length === 0;

  return {
    overall_decision: overallDecision,
    is_eligible_for_approval: isEligible,
    unresolved_hard_stops: unresolvedHardStops,
    reasons: unresolvedHardStops.length > 0 ? unresolvedHardStops : reasons,
    day_evaluations: dayEvals
  };
}

/**
 * Regenerates ONLY a single day in an existing weekly diet plan, preserving other 6 days completely.
 */
export function regenerateDayInWeeklyPlan(
  dayNumber: number, // 1 to 7
  currentPlan: WeeklyDietPlan,
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLightResult: TrafficLightResult,
  p3Context?: P3NutritionPlanningContext | null,
  preserveLocks: boolean = true
): WeeklyDietPlan {
  if(currentPlan.patient_id!==patient.id||(patient.current_visit_id&&currentPlan.visit_id!==patient.current_visit_id)||
    (p3Context&&(p3Context.patientId!==patient.id||p3Context.visitId!==currentPlan.visit_id)))throw new Error('FN-02: regeneration patient/visit mismatch.');
  const updatedDays = currentPlan.days.map(d => {
    if (d.day_number !== dayNumber) {
      return d; // Completely untouched
    }
    return buildRotationAwareDay(dayNumber,patient,allFoods,trafficLightResult,currentPlan.target_macros,d,preserveLocks,
      p3Context||undefined,currentPlan.intended_start_date,currentPlan.days.filter(other=>other.day_number!==dayNumber),d,normalizeRotationMode(currentPlan.food_variety_mode));
  });

  // Recheck overall safety
  let overallSafety: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
  const unresolvedHardStops: string[] = [];

  for (const day of updatedDays) {
    if (day.safety_decision === 'HARD_STOP') {
      overallSafety = 'HARD_STOP';
      if (day.safety_notes) {
        for (const n of day.safety_notes) {
          if (!unresolvedHardStops.includes(n)) unresolvedHardStops.push(n);
        }
      }
    } else if (day.safety_decision === 'CLINICAL_REVIEW_REQUIRED' && overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const weeklyAvgCalories = Math.round(updatedDays.reduce((sum, d) => sum + d.summary.calories, 0) / Math.max(1, updatedDays.length));
  const weeklyAvgProtein = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.protein_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgCarbs = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.carbs_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgFat = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.fat_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgSummary: DayPlanSummary = {
    calories: weeklyAvgCalories,
    protein_g: weeklyAvgProtein,
    carbs_g: weeklyAvgCarbs,
    fat_g: weeklyAvgFat,
    fiber_g: 0,
    gl: 0,
    gl_is_estimated: true,
    pral: 0,
    calorie_variance: weeklyAvgCalories - currentPlan.target_macros.calories,
    protein_variance: Math.round((weeklyAvgProtein - currentPlan.target_macros.protein_g) * 10) / 10,
    carbs_variance: Math.round((weeklyAvgCarbs - currentPlan.target_macros.carbs_g) * 10) / 10,
    fat_variance: Math.round((weeklyAvgFat - currentPlan.target_macros.fat_g) * 10) / 10
  };
  const weeklyNutritionalAdequacy = evaluateNutritionalAdequacy(weeklyAvgSummary, currentPlan.target_macros, patient);
  const anyDayInadequate = updatedDays.some(d => d.nutritional_adequacy?.is_adequate === false);
  const anyDaySevereDeficit = updatedDays.some(d => {
    const a = d.nutritional_adequacy;
    return a && (!a.is_adequate) && (
      a.energy_assessment?.status === 'bmr_floor_breach' ||
      (a.calorie_achievement_pct < 70) ||
      (a.protein_achievement_pct < 50)
    );
  });
  const isWeeklySevereDeficit = 
    weeklyNutritionalAdequacy.energy_assessment?.status === 'bmr_floor_breach' ||
    (weeklyNutritionalAdequacy.calorie_achievement_pct < 70) ||
    (weeklyNutritionalAdequacy.protein_achievement_pct < 50);

  if (anyDaySevereDeficit || isWeeklySevereDeficit) {
    const reasonMsg = 'Nutritional Adequacy Severe Deficit: Planned meals fall below somatic BMR floor or have severe starvation (<70% calories or <50% protein).';
    if (!unresolvedHardStops.includes(reasonMsg)) {
      unresolvedHardStops.push(reasonMsg);
    }
    overallSafety = 'HARD_STOP';
  } else if (!weeklyNutritionalAdequacy.is_adequate || anyDayInadequate) {
    if (overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const updatedPlan: WeeklyDietPlan = {
    ...currentPlan,
    days: updatedDays,
    updated_at: new Date().toISOString(),
    overall_safety_status: overallSafety,
    unresolved_hard_stops: unresolvedHardStops.length > 0 ? unresolvedHardStops : undefined,
    nutritional_adequacy: weeklyNutritionalAdequacy
  };

  return invalidateWeeklyPlanApproval(updatedPlan, `Regenerated Day ${dayNumber}`);
}

/**
 * Copies one day's meal plan to another day, giving fresh item IDs and revalidating safety.
 */
export function copyDayInWeeklyPlan(
  sourceDayNumber: number,
  targetDayNumber: number,
  currentPlan: WeeklyDietPlan,
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLightResult: TrafficLightResult
): WeeklyDietPlan {
  const sourceDay = currentPlan.days.find(d => d.day_number === sourceDayNumber);
  if (!sourceDay) return currentPlan;

  const targetDayName = DAY_NAMES[(targetDayNumber - 1) % DAY_NAMES.length];

  // Deep clone meals with fresh unique IDs
  const copiedMeals: DietChartMeal[] = sourceDay.meals.map(m => ({
    ...m,
    id: `meal_${m.meal_type}_d${targetDayNumber}_${Date.now()}`,
    items: m.items.map(item => ({
      ...item,
      id: `item_${item.food_id}_d${targetDayNumber}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    }))
  }));

  // Re-calculate totals and validate safety for the copied day
  let targetDayPlan: DayPlan = {
    ...sourceDay,
    day_number: targetDayNumber,
    day_name_bn: targetDayName.bn,
    day_name_en: targetDayName.en,
    meals: copiedMeals,
    is_locked: false,
    locked_items: {},
    locked_meals: {}
  };

  targetDayPlan = recalculateDayPlan(targetDayPlan, currentPlan.target_macros, patient, allFoods);

  const updatedDays = currentPlan.days.map(d => {
    if (d.day_number === targetDayNumber) {
      return targetDayPlan;
    }
    return d;
  });

  // Recheck overall safety
  let overallSafety: 'SAFE' | 'CLINICAL_REVIEW_REQUIRED' | 'HARD_STOP' = 'SAFE';
  const unresolvedHardStops: string[] = [];

  for (const day of updatedDays) {
    if (day.safety_decision === 'HARD_STOP') {
      overallSafety = 'HARD_STOP';
      if (day.safety_notes) {
        for (const n of day.safety_notes) {
          if (!unresolvedHardStops.includes(n)) unresolvedHardStops.push(n);
        }
      }
    } else if (day.safety_decision === 'CLINICAL_REVIEW_REQUIRED' && overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const weeklyAvgCalories = Math.round(updatedDays.reduce((sum, d) => sum + d.summary.calories, 0) / Math.max(1, updatedDays.length));
  const weeklyAvgProtein = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.protein_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgCarbs = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.carbs_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgFat = Math.round((updatedDays.reduce((sum, d) => sum + d.summary.fat_g, 0) / Math.max(1, updatedDays.length)) * 10) / 10;
  const weeklyAvgSummary: DayPlanSummary = {
    calories: weeklyAvgCalories,
    protein_g: weeklyAvgProtein,
    carbs_g: weeklyAvgCarbs,
    fat_g: weeklyAvgFat,
    fiber_g: 0,
    gl: 0,
    gl_is_estimated: true,
    pral: 0,
    calorie_variance: weeklyAvgCalories - currentPlan.target_macros.calories,
    protein_variance: Math.round((weeklyAvgProtein - currentPlan.target_macros.protein_g) * 10) / 10,
    carbs_variance: Math.round((weeklyAvgCarbs - currentPlan.target_macros.carbs_g) * 10) / 10,
    fat_variance: Math.round((weeklyAvgFat - currentPlan.target_macros.fat_g) * 10) / 10
  };
  const weeklyNutritionalAdequacy = evaluateNutritionalAdequacy(weeklyAvgSummary, currentPlan.target_macros, patient);
  const anyDayInadequate = updatedDays.some(d => d.nutritional_adequacy?.is_adequate === false);
  const anyDaySevereDeficit = updatedDays.some(d => {
    const a = d.nutritional_adequacy;
    return a && (!a.is_adequate) && (
      a.energy_assessment?.status === 'bmr_floor_breach' ||
      (a.calorie_achievement_pct < 70) ||
      (a.protein_achievement_pct < 50)
    );
  });
  const isWeeklySevereDeficit = 
    weeklyNutritionalAdequacy.energy_assessment?.status === 'bmr_floor_breach' ||
    (weeklyNutritionalAdequacy.calorie_achievement_pct < 70) ||
    (weeklyNutritionalAdequacy.protein_achievement_pct < 50);

  if (anyDaySevereDeficit || isWeeklySevereDeficit) {
    const reasonMsg = 'Nutritional Adequacy Severe Deficit: Planned meals fall below somatic BMR floor or have severe starvation (<70% calories or <50% protein).';
    if (!unresolvedHardStops.includes(reasonMsg)) {
      unresolvedHardStops.push(reasonMsg);
    }
    overallSafety = 'HARD_STOP';
  } else if (!weeklyNutritionalAdequacy.is_adequate || anyDayInadequate) {
    if (overallSafety !== 'HARD_STOP') {
      overallSafety = 'CLINICAL_REVIEW_REQUIRED';
    }
  }

  const updatedPlan: WeeklyDietPlan = {
    ...currentPlan,
    days: updatedDays,
    updated_at: new Date().toISOString(),
    overall_safety_status: overallSafety,
    unresolved_hard_stops: unresolvedHardStops.length > 0 ? unresolvedHardStops : undefined,
    nutritional_adequacy: weeklyNutritionalAdequacy
  };

  return invalidateWeeklyPlanApproval(updatedPlan, `Copied Day ${sourceDayNumber} to Day ${targetDayNumber}`);
}
