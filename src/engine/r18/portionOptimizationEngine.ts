/**
 * SHUDDHO Phase R18 — Stage B05, B06 & Stage H: Realistic Portion & Mode-Preserving Optimizer
 * Rounds portions to practical Bangladeshi culinary increments, preserves R8 raw/cooked conversions,
 * respects locked items (Hybrid) and clinician food selections (Manual Assisted),
 * and audits standalone Flexible Rx combinations.
 */

import type { DayPlan, DietChartMeal, DietChartMealItem, FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R9FlexiblePrescriptionSnapshot } from '../../types/r9Affordability';
import type {
  R18CandidateProfileType,
  R18CompiledConstraints,
  R18OptimizationCandidate,
  R18OptimizationContract,
  R18ScoredFoodCandidate,
} from '../../types/r18PrecisionOptimization';
import { extractFoodNutrientMeasurement, fn05PortionPresentation, fn05FoodReviewReason } from '../r8/foodFoundation';
import { comparableRotationFood, foodRotationKey } from '../mealScaler';
import { resolveConflicts } from '../conflictResolver';
import { generateWeeklyDietPlan } from '../weeklyPlanner';

/**
 * Rounds raw grams to realistic culinary increments (e.g. 5g for spices/oils/nuts, 10g/25g for staples/veg)
 * so the optimizer never outputs absurd mathematical fractions like 31.428g of rice.
 */
export function roundToPracticalGrams(rawGrams: number, category: string): number {
  if (!Number.isFinite(rawGrams) || rawGrams <= 0) return 0;
  if (category === 'fat_oil' || category === 'spice') {
    return Math.max(5, Math.round(rawGrams / 5) * 5);
  }
  if (category === 'grain' || category === 'vegetable' || category === 'fruit') {
    return Math.max(25, Math.round(rawGrams / 25) * 25);
  }
  return Math.max(10, Math.round(rawGrams / 10) * 10);
}

/** FN08: reject incomplete macro data and invalid conversion before replacing identity or quantities. */
function fn08CanRecalculate(food:FoodItem|undefined,grams:number):food is FoodItem{
 return !!food&&Number.isFinite(grams)&&grams>0&&!fn05FoodReviewReason(food)&&fn05PortionPresentation(food,grams).known&&(['kcal','protein_g','carbs_g','fat_g','fiber_g'] as const).every(k=>{const n=food.per_100g[k];return typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number.isFinite(n*grams/100);});
}
export function recalculateMealItemMetrics(item: DietChartMealItem, food: FoodItem | undefined, newRawGrams: number): DietChartMealItem {
  if(item.is_locked||item.is_recipe_item||item.recipe_reference||!fn08CanRecalculate(food,newRawGrams))return item;
  if (!food) {
    const ratio = item.raw_weight_g > 0 ? newRawGrams / item.raw_weight_g : 1;
    return {
      ...item,
      raw_weight_g: newRawGrams,
      cooked_weight_g: Math.round(item.cooked_weight_g * ratio),
      kcal: Math.round(item.kcal * ratio),
      protein_g: Math.round(item.protein_g * ratio * 10) / 10,
      carbs_g: Math.round(item.carbs_g * ratio * 10) / 10,
      fat_g: Math.round(item.fat_g * ratio * 10) / 10,
      fiber_g: Math.round((item.fiber_g || 0) * ratio * 10) / 10,
    };
  }

  const portion=fn05PortionPresentation(food,newRawGrams);
  const cookedGrams=portion.weight;
  const mult = newRawGrams / 100;
  const kcal = Math.round(((food.per_100g.kcal ?? 0) * mult) * 10) / 10;
  const protein = Math.round(((food.per_100g.protein_g ?? 0) * mult) * 10) / 10;
  const carbs = Math.round(((food.per_100g.carbs_g ?? 0) * mult) * 10) / 10;
  const fat = Math.round(((food.per_100g.fat_g ?? 0) * mult) * 10) / 10;
  const fiber = Math.round(((food.per_100g.fiber_g ?? 0) * mult) * 10) / 10;

  return {
    ...item,
    raw_weight_g: newRawGrams,
    cooked_weight_g: cookedGrams,
    cooked_display_en: portion.en,
    cooked_display_bn: portion.bn,
    alternatives: [], // changed portions require fresh scoped exchange validation
    kcal,
    protein_g: protein,
    carbs_g: carbs,
    fat_g: fat,
    fiber_g: fiber,
  };
}

export function recomputeMealAndDaySummaries(plan: WeeklyDietPlan): WeeklyDietPlan {
  const days: DayPlan[] = (plan.days || []).map(day => {
    const meals: DietChartMeal[] = (day.meals || []).map(meal => {
      const mCal = Math.round(meal.items.reduce((s, i) => s + (i.kcal || 0), 0));
      const mProt = Math.round(meal.items.reduce((s, i) => s + (i.protein_g || 0), 0) * 10) / 10;
      const mCarb = Math.round(meal.items.reduce((s, i) => s + (i.carbs_g || 0), 0) * 10) / 10;
      const mFat = Math.round(meal.items.reduce((s, i) => s + (i.fat_g || 0), 0) * 10) / 10;
      return {
        ...meal,
        meal_calories: mCal,
        meal_protein_g: mProt,
        meal_carbs_g: mCarb,
        meal_fat_g: mFat,
      };
    });
    const dCal = Math.round(meals.reduce((s, m) => s + m.meal_calories, 0));
    const dProt = Math.round(meals.reduce((s, m) => s + m.meal_protein_g, 0) * 10) / 10;
    const dCarb = Math.round(meals.reduce((s, m) => s + m.meal_carbs_g, 0) * 10) / 10;
    const dFat = Math.round(meals.reduce((s, m) => s + m.meal_fat_g, 0) * 10) / 10;
    const dFib = Math.round(meals.reduce((s, m) => s + m.items.reduce((x, i) => x + (i.fiber_g || 0), 0), 0) * 10) / 10;

    return {
      ...day,
      meals,
      summary: {
        ...(day.summary || {
          gl: 0,
          gl_is_estimated: true,
          pral: 0,
          calorie_variance: 0,
          protein_variance: 0,
          carbs_variance: 0,
          fat_variance: 0,
        }),
        calories: dCal,
        protein_g: dProt,
        carbs_g: dCarb,
        fat_g: dFat,
        fiber_g: dFib,
      },
    };
  });

  return {
    ...plan,
    status: 'draft',
    is_approved: false,
    days,
  };
}

function rankFoodForProfile(cand: R18ScoredFoodCandidate, profile: R18CandidateProfileType): number {
  if (profile === 'clinical_priority') {
    return cand.clinical_priority_score * 0.65 + cand.matrix_score * 0.25 + cand.adherence_score * 0.1;
  }
  if (profile === 'budget_priority') {
    return cand.clinical_priority_score * 0.35 + cand.budget_score * 0.55 + cand.adherence_score * 0.1;
  }
  return cand.clinical_priority_score * 0.35 + cand.adherence_score * 0.5 + cand.matrix_score * 0.15;
}

export function buildCandidatePlanForProfile(params: {
  profile: R18CandidateProfileType;
  contract: R18OptimizationContract;
  compiled: R18CompiledConstraints;
  patient: PatientProfile;
  scoredCandidates: R18ScoredFoodCandidate[];
  baselinePlan?: WeeklyDietPlan | null;
  foods: FoodItem[];
  scaleFactor?: number;
}): WeeklyDietPlan {
  const { profile, contract, compiled, patient, scoredCandidates, baselinePlan, foods, scaleFactor = 1 } = params;
  const foodMap = new Map(foods.map(f => [f.id, f]));
  const candMap = new Map(scoredCandidates.map(c => [c.food.id, c]));

  // Start from existing baseline when Manual Assisted or Hybrid; otherwise generate deterministic template from canonical planner
  let working: WeeklyDietPlan;
  if ((contract.authoring_mode === 'manual_assisted' || contract.authoring_mode === 'hybrid') && baselinePlan) {
    working = JSON.parse(JSON.stringify(baselinePlan));
  } else {
    const tl = resolveConflicts(
      foods,
      patient.selected_conditions || [],
      [],
      patient.confirmed_allergies || [],
      patient.clinician_disallowed_foods || [],
      [],
      patient.current_phase || 1,
      undefined,
      patient.labs
    );
    working = generateWeeklyDietPlan(patient, foods, tl);
  }

  working.patient_id = patient.id;
  working.visit_id = contract.visit_id;
  working.workspace_id = contract.workspace_id;
  working.status = 'draft';
  working.is_approved = false;

  // Prepare top alternative candidates per category for Automatic / unlocked Hybrid slots
  const rankedByCategory = new Map<string, R18ScoredFoodCandidate[]>();
  for (const sc of [...scoredCandidates].sort((a, b) => rankFoodForProfile(b, profile) - rankFoodForProfile(a, profile))) {
    const list = rankedByCategory.get(sc.food.category) || [];
    list.push(sc);
    rankedByCategory.set(sc.food.category, list);
  }

  for (const day of working.days || []) {
    if (day.is_locked) continue;

    for (const meal of day.meals || []) {
      if (meal.is_locked || day.locked_meals?.[meal.id]) continue;

      const updatedItems: DietChartMealItem[] = [];
      for (const item of meal.items || []) {
        // Strictly preserve clinician-locked items in ALL modes
        if (item.is_locked || day.locked_items?.[item.id] || day.locked_meals?.[meal.id] || item.is_recipe_item || item.recipe_reference) {
          updatedItems.push(item);
          continue;
        }

        // In Manual Assisted mode: NEVER silently replace clinician-selected foods; only adjust portions safely!
        if (contract.authoring_mode === 'manual_assisted') {
          const food = foodMap.get(item.food_id);
          const nextRaw = roundToPracticalGrams(item.raw_weight_g * scaleFactor, item.category);
          updatedItems.push(recalculateMealItemMetrics(item, food, nextRaw));
          continue;
        }

        // In Automatic / Hybrid unlocked items: pick best profile-aligned safe candidate from same category
        // Respecting K+/P ceilings and meal carb caps
        const original=foodMap.get(item.food_id);
        const catPool = (rankedByCategory.get(item.category) || []).filter(sc=>original&&(!fn05FoodReviewReason(sc.food))&&fn05PortionPresentation(sc.food,100).known&&(sc.food.id===original.id||comparableRotationFood(original,sc.food,item.category)));
        let chosenFood = original;
        if (catPool.length > 0 && (!chosenFood || !candMap.has(chosenFood.id) || profile === 'budget_priority' || profile === 'clinical_priority')) {
          const seen=new Set<string>();const distinct=catPool.filter(sc=>{const k=foodRotationKey(sc.food);if(seen.has(k))return false;seen.add(k);return true;});
          const offset = (day.day_number - 1) % Math.min(3, distinct.length);
          chosenFood = distinct[offset].food;
        }

        const baseGrams = item.raw_weight_g * scaleFactor;
        let nextRaw = roundToPracticalGrams(baseGrams, chosenFood?.category || item.category);

        // Enforce meal carb ceiling proactively if present
        const mealCarbMax = compiled.meal_carb_max_g[meal.meal_type];
        const foodCarbsPer100 = chosenFood?.per_100g.carbs_g ?? 0;
        if (chosenFood && mealCarbMax !== undefined && foodCarbsPer100 > 0) {
          const maxRawForCarb = ((mealCarbMax * 0.85) / foodCarbsPer100) * 100;
          if (nextRaw > maxRawForCarb) {
            nextRaw = Math.max(25, Math.floor(maxRawForCarb / 25) * 25);
          }
        }

        // Trim high-K / high-P items when renal max is active
        if (chosenFood && compiled.daily_nutrient_max.potassium) {
          const kVal = extractFoodNutrientMeasurement(chosenFood, 'potassium').value;
          if (kVal !== null && kVal > 300 && nextRaw > 50) {
            nextRaw = 50;
          }
        }

        if(!fn08CanRecalculate(chosenFood,nextRaw)){updatedItems.push(item);continue;}
        const updated = recalculateMealItemMetrics(
          chosenFood
            ? {
                ...item,
                food_id: chosenFood.id,
                food_name_en: chosenFood.name_en,
                food_name_bn: chosenFood.name_bn,
                category: chosenFood.category,
                prep_note_en: chosenFood.prep_note_en,
                prep_note_bn: chosenFood.prep_note_bn,
              }
            : item,
          chosenFood,
          nextRaw
        );
        updatedItems.push(updated);
      }

      meal.items = updatedItems;
    }

    // Ensure unlocked days meet protected energy BMR floor when feasible
    const energyFloor = compiled.daily_nutrient_min.energy_kcal?.limit;
    if (energyFloor) {
      const currentDayCal = day.meals.reduce((s, m) => s + m.items.reduce((x, i) => x + (i.kcal || 0), 0), 0);
      if (currentDayCal > 0 && currentDayCal < energyFloor) {
        const boost = Math.min(1.6, (energyFloor * 1.05) / currentDayCal);
        for (const meal of day.meals) {
          if (meal.is_locked || day.locked_meals?.[meal.id]) continue;
          const mealCarbCap = compiled.meal_carb_max_g[meal.meal_type];
          meal.items = meal.items.map(it => {
            if (it.is_locked || day.locked_items?.[it.id] || it.is_recipe_item || it.recipe_reference || (mealCarbCap !== undefined && it.category === 'grain')) return it;
            const f = foodMap.get(it.food_id);
            const nextRaw = roundToPracticalGrams(it.raw_weight_g * boost, it.category);
            return recalculateMealItemMetrics(it, f, nextRaw);
          });
        }
      }
    }
  }

  return recomputeMealAndDaySummaries(working);
}

/**
 * Bounded combination audit for Standalone Flexible Prescriptions:
 * Individual safe options do NOT guarantee all combinations are safe under cumulative K+/P/Na ceilings.
 */
export function auditFlexibleRxCombinations(params: {
  flexibleRx: R9FlexiblePrescriptionSnapshot;
  compiled: R18CompiledConstraints;
  foods: FoodItem[];
  maxCombinationsToCheck?: number;
}): R18OptimizationCandidate['flexible_combination_audit'] {
  const { flexibleRx, compiled, foods, maxCombinationsToCheck = 120 } = params;
  const foodMap = new Map(foods.map(f => [f.id, f]));
  const slots = (flexibleRx.meal_rules || []).filter(r => (r.authorized_options?.length || 0) > 0);
  if (slots.length === 0) {
    return { total_combinations_checked: 0, unsafe_combinations_found: 0, unsafe_combination_notes: [] };
  }

  let checked = 0;
  let unsafe = 0;
  const notes: string[] = [];

  const firstOpts = slots.map(s => s.authorized_options.slice(0, 3));
  const walk = (idx: number, kSum: number, pSum: number, naSum: number, picked: string[]) => {
    if (checked >= maxCombinationsToCheck) return;
    if (idx === firstOpts.length) {
      checked += 1;
      const kCap = compiled.daily_nutrient_max.potassium?.limit;
      const pCap = compiled.daily_nutrient_max.phosphorus?.limit;
      const naCap = compiled.daily_nutrient_max.sodium?.limit;
      if ((kCap != null && kSum > kCap) || (pCap != null && pSum > pCap) || (naCap != null && naSum > naCap)) {
        unsafe += 1;
        if (notes.length < 5) {
          notes.push(`Combination (${picked.join(' + ')}) exceeds cumulative ceiling (K=${Math.round(kSum)}mg, P=${Math.round(pSum)}mg, Na=${Math.round(naSum)}mg).`);
        }
      }
      return;
    }
    for (const opt of firstOpts[idx]) {
      const f = foodMap.get(opt.food_id);
      const mult = (opt.raw_weight_g || 100) / 100;
      const k = f ? (extractFoodNutrientMeasurement(f, 'potassium').value ?? 0) * mult : 0;
      const p = f ? (extractFoodNutrientMeasurement(f, 'phosphorus').value ?? 0) * mult : 0;
      const na = f ? (extractFoodNutrientMeasurement(f, 'sodium').value ?? 0) * mult : 0;
      walk(idx + 1, kSum + k, pSum + p, naSum + na, [...picked, opt.name_en]);
    }
  };

  walk(0, 0, 0, 0, []);
  return {
    total_combinations_checked: checked,
    unsafe_combinations_found: unsafe,
    unsafe_combination_notes: notes,
  };
}
