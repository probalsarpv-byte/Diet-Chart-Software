/**
 * SHUDDHO PHASE R9-G: PERSONALIZED CLINICAL RECIPE INTELLIGENCE ENGINE
 * - Reads Day 1–7 meal slots to derive clinical recipes strictly from prescribed raw edible weights.
 * - Maintains an Ingredient Allocation Ledger so shared ingredients/oil/salt are NEVER double counted.
 * - Separates Preparation-only mapping vs Replace-Meal-Items vs Add-Additional-Recipe.
 * - Recommends recipes deterministically across Structured, Flexible, and Hybrid modes.
 * - Manages Patient Recipe History with automatic staleness detection on Diet Chart changes.
 */

import { FoodItem, PatientProfile, TrafficLightResult, WeeklyDietPlan } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R8Recipe } from '../../types/r8FoodKnowledge';
import { R9PatientVisitConfig, R9PriceSnapshot, R9FlexiblePrescriptionSnapshot } from '../../types/r9Affordability';
import {
  R9DietChartRecipeCandidate,
  R9IngredientAllocationEntry,
  R9PatientRecipeRecord,
  R9RecipeAllocationMode,
  R9RecommendedRecipeEntry,
} from '../../types/r9RecipeIntelligence';
import { ALL_REVIEWED_BD_RECIPES } from '../../data/r8RecipesData';
import { R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { computeRecipeAnalysis } from '../r8/recipeEngine';
import { evaluateDailyPlanConstraints } from '../r8/substitutionEngine';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';
import { createPlanMealItem, evaluateWeeklyPlanClinicalSafety, recalculateDayPlan } from '../weeklyPlanner';

/**
 * Deterministic signature of a patient's prescribed weekly diet items (day/meal/food/raw_g)
 * used for deduplication and automatic stale-recipe detection.
 */
export function computeDietChartSignature(
  plan?: WeeklyDietPlan | null,
  dayNumber?: number,
  mealId?: string
): string {
  if (!plan?.days?.length) return 'no_plan';
  const days = dayNumber ? plan.days.filter(d => d.day_number === dayNumber) : plan.days;
  return days
    .map(d => {
      const meals = mealId ? d.meals.filter(m => m.id === mealId) : d.meals;
      const mSig = meals
        .map(m => `${m.id}[${m.items.map(it => `${it.id}:${it.food_id}:${Math.round(it.raw_weight_g || 0)}`).join(',')}]`)
        .join(';');
      return `d${d.day_number}(${mSig})`;
    })
    .join('|');
}

function estimateRecipeCostBdt(
  recipe: R8Recipe,
  division: string,
  snapshot?: R9PriceSnapshot | null,
  foodPool: FoodItem[] = R8_BASELINE_FOODS
): number | null {
  if (!snapshot) return null;
  const foodMap = new Map(foodPool.map(f => [f.id, f]));
  let total = 0;
  for (const ing of recipe.ingredients) {
    const f = foodMap.get(ing.food_id);
    const res = resolveFoodMarketPrice({
      food_id: ing.food_id,
      comparison_group: f?.exchange_group || f?.category,
      division,
      snapshot,
    });
    const sc = calculateServingCostFromPrice({
      food: f,
      prescribed_edible_g: ing.raw_weight_g,
      resolved_price: res,
    });
    if (!sc.is_available || sc.serving_cost_bdt === null) return null;
    total += sc.serving_cost_bdt;
  }
  return Math.round((total / Math.max(1, recipe.servings)) * 100) / 100;
}

/**
 * Derives personalized cooking recipes directly from a patient's Diet Chart slots.
 * Strictly maps prescribed foods and caps allocated quantities at prescribed weights (no silent nutrient drift or double counting).
 */
export function deriveRecipesFromDietChart(options: {
  weeklyDietPlan: WeeklyDietPlan;
  dayNumber?: number;
  patient: Partial<PatientProfile>;
  r5Contract?: R5NutritionAdjustmentContract;
  trafficLight?: TrafficLightResult;
  snapshot?: R9PriceSnapshot | null;
  division?: string;
  templateLibrary?: R8Recipe[];
  foodPool?: FoodItem[];
}): R9DietChartRecipeCandidate[] {
  const { weeklyDietPlan, patient, r5Contract, trafficLight, snapshot } = options;
  const division = options.division || 'Dhaka';
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const templates = options.templateLibrary || ALL_REVIEWED_BD_RECIPES;
  const targetDays = options.dayNumber
    ? (weeklyDietPlan.days || []).filter(d => d.day_number === options.dayNumber)
    : (weeklyDietPlan.days || []).slice(0, 2); // primary day + day 2 preview unless scoped

  const candidates: R9DietChartRecipeCandidate[] = [];

  for (const day of targetDays) {
    for (const meal of day.meals || []) {
      const mealFoodIds = new Set(meal.items.map(it => it.food_id));
      const combinableItems = meal.items.filter(it => !it.is_recipe_item);
      if (combinableItems.length === 0) continue;

      // 1) Try matching reviewed Bangladeshi templates whose core (non-seasoning) foods exist in the meal
      let bestTemplate: { template: R8Recipe; overlapIds: string[] } | null = null;
      for (const tpl of templates) {
        const coreIngs = tpl.ingredients.filter(i => !i.is_added_seasoning_or_fat);
        const overlapIds = coreIngs.filter(i => mealFoodIds.has(i.food_id)).map(i => i.food_id);
        if (overlapIds.length >= 2 || (coreIngs.length <= 2 && overlapIds.length >= 1)) {
          if (!bestTemplate || overlapIds.length > bestTemplate.overlapIds.length) {
            bestTemplate = { template: tpl, overlapIds };
          }
        }
      }

      if (bestTemplate) {
        const tpl = bestTemplate.template;
        const matchedItems = combinableItems.filter(it => bestTemplate!.overlapIds.includes(it.food_id));
        const ledger: R9IngredientAllocationEntry[] = matchedItems.map(it => ({
          day_number: day.day_number,
          meal_id: meal.id,
          source_item_id: it.id,
          food_id: it.food_id,
          food_name_en: it.food_name_en,
          prescribed_raw_g: it.raw_weight_g,
          allocated_to_recipe_raw_g: it.raw_weight_g,
        }));

        // Construct derived recipe scaled faithfully to prescribed meal weights without inventing extra base calories
        const derivedIngredients = matchedItems.map(it => ({
          food_id: it.food_id,
          raw_weight_g: it.raw_weight_g,
          edible_portion_applied: true,
          preparation_note_en: `From ${meal.title_en} (${it.cooked_display_en || `${it.raw_weight_g}g raw`})`,
        }));
        const totalG = derivedIngredients.reduce((s, i) => s + i.raw_weight_g, 0);
        const derivedRecipe: R8Recipe = {
          ...tpl,
          recipe_id: `derived_${tpl.recipe_id}_d${day.day_number}_${meal.id}`,
          name_en: `${tpl.name_en} (Day ${day.day_number} ${meal.title_en})`,
          name_bn: `${tpl.name_bn} (দিন ${day.day_number} · ${meal.title_bn})`,
          ingredients: derivedIngredients,
          servings: 1,
          final_cooked_yield_g: Math.max(100, Math.round(totalG * 1.4)),
          household_serving_en: `1 prescribed ${meal.title_en} portion (~${Math.round(totalG * 1.4)}g cooked)`,
          household_serving_bn: `১ বেলার নির্ধারিত পরিমাণ (~${Math.round(totalG * 1.4)} গ্রাম রান্না করা)`,
          guidance_en: `${tpl.guidance_en} Uses strictly the ingredients already prescribed in Day ${day.day_number} ${meal.title_en}; shared kitchen spices/oil remain within daily household cap.`,
          guidance_bn: `${tpl.guidance_bn} দিন ${day.day_number}-এর ${meal.title_bn}-এ নির্ধারিত কাঁচা উপাদান থেকেই প্রস্তুতযোগ্য; বাড়তি তেল বা লবণ যোগ করবেন না।`,
          provenance: `Derived deterministically from Patient Diet Chart (Day ${day.day_number} ${meal.title_en})`,
          patient_id: patient.id,
          visit_id: weeklyDietPlan.visit_id,
        };

        const analysis = computeRecipeAnalysis(derivedRecipe, {
          foods: pool,
          patient: patient as PatientProfile,
          r5NutritionContract: r5Contract,
          trafficLight,
        });

        candidates.push({
          candidate_id: `cand_${day.day_number}_${meal.id}_${tpl.recipe_id}`,
          day_number: day.day_number,
          meal_id: meal.id,
          meal_title_en: meal.title_en,
          meal_title_bn: meal.title_bn,
          matched_template_id: tpl.recipe_id,
          recipe: derivedRecipe,
          matched_food_ids: bestTemplate.overlapIds,
          matched_item_ids: matchedItems.map(i => i.id),
          allocation_ledger: ledger,
          unallocated_meal_item_ids: combinableItems
            .filter(i => !matchedItems.some(m => m.id === i.id))
            .map(i => i.id),
          match_reason_en: `Matched ${matchedItems.map(m => m.food_name_en).join(' + ')} to reviewed template "${tpl.name_en}" without altering daily macros.`,
          match_reason_bn: `নির্ধারিত ${matchedItems.map(m => m.food_name_bn).join(' ও ')} থেকে "${tpl.name_bn}" প্রস্তুতি নির্দেশিকা তৈরি হয়েছে।`,
          safety: analysis.safety,
          estimated_cost_bdt: estimateRecipeCostBdt(derivedRecipe, division, snapshot, pool),
        });
      } else if (combinableItems.length >= 2) {
        // 2) Fallback: compose a meal-faithful preparation recipe directly from the prescribed savory/whole items
        const selected = combinableItems.slice(0, 3);
        const ledger: R9IngredientAllocationEntry[] = selected.map(it => ({
          day_number: day.day_number,
          meal_id: meal.id,
          source_item_id: it.id,
          food_id: it.food_id,
          food_name_en: it.food_name_en,
          prescribed_raw_g: it.raw_weight_g,
          allocated_to_recipe_raw_g: it.raw_weight_g,
        }));
        const totalG = selected.reduce((s, i) => s + i.raw_weight_g, 0);
        const customDerived: R8Recipe = {
          recipe_id: `derived_meal_d${day.day_number}_${meal.id}`,
          version: '1.0',
          name_en: `Prescribed ${meal.title_en} Home Combo (Day ${day.day_number})`,
          name_bn: `দিন ${day.day_number} · ${meal.title_bn}-এর সমন্বিত রান্না`,
          category: 'Diet-Derived Prep',
          preparation_method: 'bengali_curry',
          ingredients: selected.map(it => ({
            food_id: it.food_id,
            raw_weight_g: it.raw_weight_g,
            edible_portion_applied: true,
            preparation_note_en: it.prep_note_en || 'Exact prescribed portion',
          })),
          water_added_ml: 150,
          final_cooked_yield_g: Math.max(100, Math.round(totalG * 1.3)),
          servings: 1,
          household_serving_en: `1 prescribed ${meal.title_en} serving`,
          household_serving_bn: `১ বেলার নির্ধারিত পরিবেশন`,
          guidance_en: `Cook together cleanly using only daily measured oil and spices; preserves exact prescribed raw food weights.`,
          guidance_bn: `শুধুমাত্র নির্ধারিত পরিমাপের উপাদান ও দৈনিক পরিমিত তেল দিয়ে হালকা রান্না করুন।`,
          provenance: `Composed directly from Patient Diet Chart (Day ${day.day_number} ${meal.title_en})`,
          patient_id: patient.id,
          visit_id: weeklyDietPlan.visit_id,
        };
        const analysis = computeRecipeAnalysis(customDerived, {
          foods: pool,
          patient: patient as PatientProfile,
          r5NutritionContract: r5Contract,
          trafficLight,
        });
        candidates.push({
          candidate_id: `cand_${day.day_number}_${meal.id}_combo`,
          day_number: day.day_number,
          meal_id: meal.id,
          meal_title_en: meal.title_en,
          meal_title_bn: meal.title_bn,
          recipe: customDerived,
          matched_food_ids: selected.map(i => i.food_id),
          matched_item_ids: selected.map(i => i.id),
          allocation_ledger: ledger,
          unallocated_meal_item_ids: combinableItems.slice(3).map(i => i.id),
          match_reason_en: `Combines ${selected.map(i => i.food_name_en).join(' + ')} directly from Day ${day.day_number} ${meal.title_en}.`,
          match_reason_bn: `দিন ${day.day_number}-এর ${meal.title_bn}-এর নির্ধারিত খাবারগুলো একসাথে রান্নার নির্দেশিকা।`,
          safety: analysis.safety,
          estimated_cost_bdt: estimateRecipeCostBdt(customDerived, division, snapshot, pool),
        });
      }
    }
  }

  return candidates;
}

/**
 * Recommends safe Bangladeshi recipes aligned across Structured, Flexible, and Hybrid modes.
 * Excludes all allergen/RED/contraindicated recipes deterministically.
 */
export function recommendPersonalizedRecipes(options: {
  patient: Partial<PatientProfile>;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  config?: R9PatientVisitConfig | null;
  r5Contract?: R5NutritionAdjustmentContract;
  trafficLight?: TrafficLightResult;
  snapshot?: R9PriceSnapshot | null;
  templateLibrary?: R8Recipe[];
  foodPool?: FoodItem[];
}): R9RecommendedRecipeEntry[] {
  const mode = options.config?.prescription_mode || 'structured';
  const division = options.config?.selected_division || 'Dhaka';
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const templates = options.templateLibrary || ALL_REVIEWED_BD_RECIPES;

  const dietFoodIds = new Set<string>(
    (options.weeklyDietPlan?.days || [])
      .flatMap(d => d.meals)
      .flatMap(m => m.items)
      .map(i => i.food_id)
  );
  const flexFoodIds = new Set<string>(
    (options.flexibleRx?.meal_rules || [])
      .flatMap(r => r.authorized_options)
      .map(o => o.food_id)
  );

  const results: R9RecommendedRecipeEntry[] = [];
  for (const rec of templates) {
    const analysis = computeRecipeAnalysis(rec, {
      foods: pool,
      patient: options.patient as PatientProfile,
      r5NutritionContract: options.r5Contract,
      trafficLight: options.trafficLight,
    });
    if (!analysis.safety.is_safe_for_patient) continue;

    const coreIds = rec.ingredients.filter(i => !i.is_added_seasoning_or_fat).map(i => i.food_id);
    const dietHits = coreIds.filter(id => dietFoodIds.has(id)).length;
    const flexHits = coreIds.filter(id => flexFoodIds.has(id)).length;
    const costPerServing = estimateRecipeCostBdt(rec, division, options.snapshot, pool);

    let score = 50;
    if (mode === 'structured') score += dietHits * 20;
    else if (mode === 'flexible') score += flexHits * 20;
    else score += (dietHits + flexHits) * 14;
    if (costPerServing !== null && costPerServing <= 45) score += 10;

    results.push({
      recipe: rec,
      prescription_mode: mode,
      match_score: Math.min(100, score),
      eligibility_ok: true,
      rationale_en:
        mode === 'flexible'
          ? `Compatible with authorized Flexible Food Selection options (${flexHits} matched item(s); allergen-safe).`
          : mode === 'hybrid'
          ? `Aligned with Hybrid Diet + Flexible groups (${dietHits} diet / ${flexHits} flexible matches).`
          : `Clinically eligible Bangladeshi dish matching ${dietHits} prescribed staple(s).`,
      rationale_bn:
        mode === 'flexible'
          ? `অনুমোদিত ফ্লেক্সিবল খাদ্য তালিকার সাথে সামঞ্জস্যপূর্ণ ও নিরাপদ।`
          : `রোগীর ক্লিনিক্যাল অবস্থা ও নির্ধারিত খাদ্যের সাথে সামঞ্জস্যপূর্ণ নিরাপদ বাংলাদেশি পদ।`,
      cost_per_serving_bdt: costPerServing,
    });
  }

  return results.sort((a, b) => b.match_score - a.match_score);
}

/**
 * Applies a derived or custom recipe safely into a Weekly Diet Plan using one of 3 explicit modes:
 * - preparation_only: attaches instructions only (NO plan mutation, NO duplicate kcal/macros).
 * - replace_meal_items: removes linked sourceItemIds and inserts the single recipe item cleanly.
 * - add_additional_recipe: appends as a new recipe item cleanly.
 * Mutating modes re-evaluate daily & weekly safety and invalidate prior Diet Plan approval.
 */
export function applyRecipeToMealSafely(options: {
  weeklyDietPlan: WeeklyDietPlan;
  dayNumber: number;
  mealId: string;
  recipe: R8Recipe;
  prescribedServings: number;
  mode: R9RecipeAllocationMode;
  sourceItemIdsToReplace?: string[];
  patient: Partial<PatientProfile>;
  r5Contract?: R5NutritionAdjustmentContract;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}):
  | { ok: true; updatedPlan: WeeklyDietPlan | null; mode: R9RecipeAllocationMode; message_en: string }
  | { ok: false; error: string } {
  const { weeklyDietPlan, dayNumber, mealId, recipe, prescribedServings, mode, patient, r5Contract, trafficLight } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;

  if (!patient.id || weeklyDietPlan.patient_id !== patient.id) {
    return { ok: false, error: 'Patient context mismatch.' };
  }
  const analysis = computeRecipeAnalysis(recipe, {
    foods: pool,
    patient: patient as PatientProfile,
    r5NutritionContract: r5Contract,
    trafficLight,
  });
  if (!analysis.safety.is_safe_for_patient) {
    return {
      ok: false,
      error: analysis.safety.hard_contraindications_en.join('; ') || 'Recipe is unsafe for patient.',
    };
  }

  if (mode === 'preparation_only') {
    return {
      ok: true,
      updatedPlan: null,
      mode,
      message_en: `Recorded "${recipe.name_en}" as Cooking Instructions Only (prescribed meal items & macros unchanged; zero double counting).`,
    };
  }

  const targetDay = weeklyDietPlan.days.find(d => d.day_number === dayNumber);
  const targetMeal = targetDay?.meals.find(m => m.id === mealId);
  if (!targetDay || !targetMeal) {
    return { ok: false, error: `Day ${dayNumber} meal "${mealId}" not found.` };
  }

  if (mode === 'replace_meal_items') {
    const replaceSet = new Set(options.sourceItemIdsToReplace || []);
    if (replaceSet.size === 0) {
      return { ok: false, error: 'No source meal items selected to replace.' };
    }
    const lockedHit = targetMeal.items.find(it => replaceSet.has(it.id) && it.is_locked);
    if (lockedHit) {
      return { ok: false, error: `Locked meal item "${lockedHit.food_name_en}" cannot be replaced by a recipe.` };
    }
  }

  const mult = Math.max(0.25, prescribedServings || 1);
  const kcal = Math.round((analysis.nutrients['energy']?.per_serving ?? 0) * mult);
  const protein_g = Math.round((analysis.nutrients['protein']?.per_serving ?? 0) * mult * 10) / 10;
  const carbs_g = Math.round((analysis.nutrients['available_carbohydrate']?.per_serving ?? 0) * mult * 10) / 10;
  const fat_g = Math.round((analysis.nutrients['total_fat']?.per_serving ?? 0) * mult * 10) / 10;
  const fiber_g = Math.round((analysis.nutrients['dietary_fiber']?.per_serving ?? 0) * mult * 10) / 10;
  const rawTotalG = Math.round((analysis.total_raw_ingredient_g / Math.max(1, recipe.servings)) * mult);
  const cookedG = Math.round(analysis.per_serving_weight_g * mult);

  const foodMap = new Map(pool.map(f => [f.id, f]));
  const greenIds = new Set((trafficLight?.green || []).map(f => f.id));
  const redIds = new Set((trafficLight?.red || []).map(f => f.id));
  const yellowIds = new Set((trafficLight?.yellow || []).map(f => f.id));

  // Build synthetic plan item cleanly representing the composite recipe once
  const firstIngFood = foodMap.get(recipe.ingredients[0]?.food_id || '');
  const baseTemplate = firstIngFood
    ? createPlanMealItem(firstIngFood, rawTotalG, pool, greenIds, redIds, yellowIds, analysis.safety.traffic_status === 'YELLOW' ? 'YELLOW' : 'GREEN')
    : null;

  const replaceSet = new Set(mode === 'replace_meal_items' ? (options.sourceItemIdsToReplace || []) : []);

  const recipeItem: any = {
    ...(baseTemplate || {}),
    id: `rec_item_${recipe.recipe_id}_${Date.now()}`,
    food_id: recipe.recipe_id,
    food_name_en: recipe.name_en,
    food_name_bn: recipe.name_bn,
    raw_weight_g: rawTotalG,
    cooked_weight_g: cookedG,
    cooked_display_bn: `${mult} × ${recipe.household_serving_bn}`,
    cooked_display_en: `${mult} × ${recipe.household_serving_en}`,
    kcal,
    protein_g,
    carbs_g,
    fat_g,
    fiber_g,
    prep_note_bn: recipe.guidance_bn,
    prep_note_en: recipe.guidance_en,
    traffic_status: analysis.safety.traffic_status === 'RED' ? 'RED' : analysis.safety.traffic_status === 'YELLOW' ? 'YELLOW' : 'GREEN',
    is_locked: false,
    alternatives: [],
    is_recipe_item: true,
    recipe_reference: {
      recipe_id: recipe.recipe_id,
      version: recipe.version || '1.0',
      name_en: recipe.name_en,
      name_bn: recipe.name_bn,
      recipe_servings_base: recipe.servings,
      prescribed_servings: mult,
      preparation_method: recipe.preparation_method,
      cooked_yield_g: recipe.final_cooked_yield_g,
      is_nutrition_incomplete: analysis.is_nutrition_incomplete,
      ingredients_snapshot: recipe.ingredients.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g })),
    },
  };

  const nextDays = weeklyDietPlan.days.map(d => {
    if (d.day_number !== dayNumber) return d;
    const nextMeals = d.meals.map(m => {
      if (m.id !== mealId) return m;
      const kept = m.items.filter(it => !replaceSet.has(it.id));
      return { ...m, items: [...kept, recipeItem] };
    });
    return recalculateDayPlan(
      { ...d, meals: nextMeals },
      weeklyDietPlan.target_macros || { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
      patient as PatientProfile,
      pool
    );
  });

  const targetUpdatedDay = nextDays.find(d => d.day_number === dayNumber)!;
  const dailyEval = evaluateDailyPlanConstraints({
    daily_items: targetUpdatedDay.meals.flatMap(m =>
      m.items.map(it => ({
        item_id: it.id,
        meal_id: m.id,
        food_id: it.food_id,
        raw_weight_g: it.raw_weight_g,
        is_recipe_item: it.is_recipe_item,
        recipe_reference: it.recipe_reference,
      }))
    ),
    patient,
    r5_nutrition_contract: r5Contract,
    foodPool: pool,
  });

  if (dailyEval.hard_limit_violations_en.length > 0 || dailyEval.indeterminate_reasons_en.length > 0 || dailyEval.acute_release_blocked) {
    const msgs = [...dailyEval.hard_limit_violations_en, ...dailyEval.indeterminate_reasons_en];
    return { ok: false, error: `Recipe replacement violated daily safety constraint: ${msgs[0] || 'Blocked'}` };
  }

  const candidatePlan: WeeklyDietPlan = {
    ...weeklyDietPlan,
    days: nextDays,
    status: weeklyDietPlan.status === 'approved' ? 'requires_review' : 'draft',
    is_approved: false,
    invalidated_at: weeklyDietPlan.status === 'approved' ? new Date().toISOString() : weeklyDietPlan.invalidated_at,
    invalidation_reason:
      weeklyDietPlan.status === 'approved'
        ? `Recipe "${recipe.name_en}" applied (${mode})`
        : weeklyDietPlan.invalidation_reason,
    updated_at: new Date().toISOString(),
  };

  const weeklySafety = evaluateWeeklyPlanClinicalSafety(
    patient as PatientProfile,
    candidatePlan,
    pool,
    undefined,
    r5Contract
  );
  if (!weeklySafety.is_eligible_for_approval || weeklySafety.overall_decision === 'HARD_STOP') {
    return { ok: false, error: weeklySafety.unresolved_hard_stops[0] || 'Weekly plan clinical safety failed.' };
  }

  return {
    ok: true,
    updatedPlan: candidatePlan,
    mode,
    message_en:
      mode === 'replace_meal_items'
        ? `Replaced ${replaceSet.size} prescribed item(s) with "${recipe.name_en}" in Diet Plan draft (prior approval invalidated for clinical review).`
        : `Added "${recipe.name_en}" as additional recipe in Diet Plan draft (prior approval invalidated for clinical review).`,
  };
}

/**
 * Deduplicates and records a patient recipe history item cleanly.
 */
export function upsertPatientRecipeRecord(
  existingList: R9PatientRecipeRecord[],
  incoming: Omit<R9PatientRecipeRecord, 'history_id' | 'recipe_version' | 'created_at' | 'updated_at'>
): { list: R9PatientRecipeRecord[]; record: R9PatientRecipeRecord; deduplicated: boolean } {
  const nowIso = new Date().toISOString();
  const duplicate = existingList.find(
    r =>
      r.patient_id === incoming.patient_id &&
      r.visit_id === incoming.visit_id &&
      r.recipe.recipe_id === incoming.recipe.recipe_id &&
      r.linked_day_number === incoming.linked_day_number &&
      r.linked_meal_id === incoming.linked_meal_id &&
      r.allocation_mode === incoming.allocation_mode &&
      r.source_diet_signature === incoming.source_diet_signature &&
      r.status !== 'archived'
  );
  if (duplicate) {
    return { list: existingList, record: duplicate, deduplicated: true };
  }

  const sameRecipeVersions = existingList.filter(
    r => r.patient_id === incoming.patient_id && r.recipe.recipe_id === incoming.recipe.recipe_id
  );
  const nextVer = sameRecipeVersions.length > 0 ? Math.max(...sameRecipeVersions.map(v => v.recipe_version)) + 1 : 1;

  const created: R9PatientRecipeRecord = {
    ...incoming,
    recipe: JSON.parse(JSON.stringify(incoming.recipe)),
    history_id: `rec_hist_${incoming.patient_id}_${incoming.recipe.recipe_id}_v${nextVer}_${Date.now()}`,
    recipe_version: nextVer,
    created_at: nowIso,
    updated_at: nowIso,
  };
  return { list: [created, ...existingList], record: created, deduplicated: false };
}

/**
 * Marks prior diet-chart-derived recipes as stale when underlying Diet Plan changes.
 */
export function markStalePatientRecipesForDietChange(
  records: R9PatientRecipeRecord[],
  patientId: string,
  newDietSignature: string,
  reason: string
): R9PatientRecipeRecord[] {
  const nowIso = new Date().toISOString();
  return records.map(r => {
    if (r.patient_id !== patientId) return r;
    if (r.origin !== 'diet_chart_derived') return r;
    if (r.source_diet_signature === newDietSignature) return r;
    if (r.status === 'archived' || r.status === 'stale_needs_review') return r;
    return {
      ...r,
      status: 'stale_needs_review',
      is_approved: false,
      stale_reason: reason,
      updated_at: nowIso,
    };
  });
}

export function approvePatientRecipeSnapshot(
  record: R9PatientRecipeRecord,
  clinicianId: string
): R9PatientRecipeRecord {
  const nowIso = new Date().toISOString();
  return {
    ...record,
    recipe: JSON.parse(JSON.stringify(record.recipe)),
    status: 'approved',
    is_approved: true,
    approved_by: clinicianId,
    approved_at: nowIso,
    stale_reason: undefined,
    include_in_patient_report: true,
    updated_at: nowIso,
  };
}
