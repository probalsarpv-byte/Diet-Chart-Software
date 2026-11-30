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
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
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
import { buildR5NutritionAdjustmentContract } from '../r5NutritionContract';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';
import { createPlanMealItem, evaluateWeeklyPlanClinicalSafety, invalidateWeeklyPlanApproval, recalculateDayPlan } from '../weeklyPlanner';

export function computeRecipeClinicalContextSignature(options: {
  patient: Partial<PatientProfile>;
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
}): string {
  const { patient, r5Contract, r7LabSummary } = options;
  const nc = r5Contract?.nutrient_constraints;
  return JSON.stringify({
    pid: patient.id || '',
    allergies: [...(patient.confirmed_allergies || [])].sort(),
    disallowed: [...(patient.clinician_disallowed_foods || [])].sort(),
    conditions: [...(patient.selected_conditions || [])].sort(),
    meds: [...(patient.active_medications || [])].sort(),
    kMax: nc?.potassium_mg_max ?? null,
    naMax: nc?.sodium_mg_max ?? null,
    pMax: nc?.phosphorus_mg_max ?? null,
    r7Block: Boolean(r7LabSummary?.blocks_patient_release),
  });
}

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

        const tplCoreCount = tpl.ingredients.filter(i => !i.is_added_seasoning_or_fat).length;
        const matchedCoreCount = bestTemplate.overlapIds.length;
        const isFullCoreMatch = tplCoreCount > 0 && matchedCoreCount >= tplCoreCount;
        const tplCoreTotalG = tpl.ingredients
          .filter(i => !i.is_added_seasoning_or_fat)
          .reduce((s, i) => s + (Number(i.raw_weight_g) || 0), 0);

        // Construct derived recipe scaled faithfully to prescribed meal weights without inventing extra base calories or fabricated cooked yields
        const derivedIngredients = matchedItems.map(it => ({
          food_id: it.food_id,
          raw_weight_g: it.raw_weight_g,
          edible_portion_applied: true,
          preparation_note_en: `From ${meal.title_en} (${it.cooked_display_en || `${it.raw_weight_g}g raw`})`,
        }));
        const totalG = derivedIngredients.reduce((s, i) => s + i.raw_weight_g, 0);
        const scaledCookedYield =
          isFullCoreMatch && tpl.final_cooked_yield_g > 0 && tplCoreTotalG > 0
            ? Math.round((tpl.final_cooked_yield_g * totalG) / tplCoreTotalG)
            : 0;
        const recipeTitleEn = isFullCoreMatch
          ? `${tpl.name_en} (Day ${day.day_number} ${meal.title_en})`
          : `Adapted ${tpl.name_en} — ${matchedItems.map(m => m.food_name_en).join(' + ')} only (Day ${day.day_number} ${meal.title_en})`;
        const recipeTitleBn = isFullCoreMatch
          ? `${tpl.name_bn} (দিন ${day.day_number} · ${meal.title_bn})`
          : `সমন্বিত ${tpl.name_bn} — শুধুমাত্র ${matchedItems.map(m => m.food_name_bn).join(' ও ')} (দিন ${day.day_number})`;
        const derivedRecipe: R8Recipe = {
          ...tpl,
          recipe_id: `derived_${tpl.recipe_id}_d${day.day_number}_${meal.id}`,
          name_en: recipeTitleEn,
          name_bn: recipeTitleBn,
          ingredients: derivedIngredients,
          servings: 1,
          final_cooked_yield_g: scaledCookedYield,
          household_serving_en:
            scaledCookedYield > 0
              ? `1 prescribed ${meal.title_en} portion (~${scaledCookedYield}g cooked from ${Math.round(totalG)}g raw)`
              : `1 prescribed ${meal.title_en} portion (${Math.round(totalG)}g raw prescribed; cooked yield unmeasured)`,
          household_serving_bn:
            scaledCookedYield > 0
              ? `১ বেলার নির্ধারিত পরিমাণ (প্রায় ${scaledCookedYield} গ্রাম রান্না, ${Math.round(totalG)} গ্রাম কাঁচা থেকে)`
              : `১ বেলার নির্ধারিত পরিমাণ (${Math.round(totalG)} গ্রাম কাঁচা উপাদান; রান্না করা ওজন পরিমাপকৃত নয়)`,
          guidance_en: `${tpl.guidance_en} Uses strictly the ingredients already prescribed in Day ${day.day_number} ${meal.title_en}; shared kitchen spices/oil remain within daily household cap.`,
          guidance_bn: `${tpl.guidance_bn} দিন ${day.day_number}-এর ${meal.title_bn}-এ নির্ধারিত কাঁচা উপাদান থেকেই প্রস্তুতযোগ্য; বাড়তি তেল বা লবণ যোগ করবেন না।`,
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
          water_added_ml: 0,
          final_cooked_yield_g: 0,
          servings: 1,
          household_serving_en: `1 prescribed ${meal.title_en} serving (${Math.round(totalG)}g raw prescribed; cooked yield unmeasured)`,
          household_serving_bn: `১ বেলার নির্ধারিত পরিবেশন (${Math.round(totalG)} গ্রাম কাঁচা; রান্না করা ওজন পরিমাপকৃত নয়)`,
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
  allocationLedger?: R9IngredientAllocationEntry[];
  existingHistory?: R9PatientRecipeRecord[];
  patient: Partial<PatientProfile>;
  r5Contract?: R5NutritionAdjustmentContract;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}):
  | { ok: true; updatedPlan: WeeklyDietPlan | null; mode: R9RecipeAllocationMode; message_en: string }
  | { ok: false; error: string } {
  const { weeklyDietPlan, dayNumber, mealId, recipe, prescribedServings, mode, patient, r5Contract, trafficLight } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  if (!patient.id || weeklyDietPlan.patient_id !== patient.id) {
    return { ok: false, error: 'Patient context mismatch.' };
  }
  if (typeof prescribedServings !== 'number' || !Number.isFinite(prescribedServings) || prescribedServings <= 0 || prescribedServings > 12) {
    return { ok: false, error: `Invalid prescribedServings (${prescribedServings}); must be finite and > 0 (max 12).` };
  }
  if (typeof recipe.servings !== 'number' || !Number.isFinite(recipe.servings) || recipe.servings <= 0) {
    return { ok: false, error: 'Recipe servings denominator must be finite and > 0.' };
  }
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) {
    return { ok: false, error: 'Recipe has no valid ingredients.' };
  }
  for (const ing of recipe.ingredients) {
    if (!foodMap.has(ing.food_id)) {
      return { ok: false, error: `Unrecognized recipe ingredient food_id "${ing.food_id}".` };
    }
    if (typeof ing.raw_weight_g !== 'number' || !Number.isFinite(ing.raw_weight_g) || ing.raw_weight_g <= 0) {
      return { ok: false, error: `Invalid ingredient raw_weight_g for "${ing.food_id}".` };
    }
  }

  const targetDay = weeklyDietPlan.days.find(d => d.day_number === dayNumber);
  const targetMeal = targetDay?.meals.find(m => m.id === mealId);
  if (!targetDay || !targetMeal) {
    return { ok: false, error: `Day ${dayNumber} meal "${mealId}" not found.` };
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

  // Enforce cumulative Ingredient Allocation Ledger cap (prevents unprescribed oil/ingredients in preparation_only or double allocation across recipes)
  const scaleToPatient = prescribedServings / recipe.servings;
  const activePriorRecords = (options.existingHistory || []).filter(
    rec =>
      rec.patient_id === patient.id &&
      rec.visit_id === weeklyDietPlan.visit_id &&
      rec.status !== 'archived' &&
      rec.status !== 'stale_needs_review' &&
      rec.linked_day_number === dayNumber &&
      rec.linked_meal_id === mealId &&
      Boolean(rec.allocation_ledger?.length)
  );
  const priorAllocatedBySource = new Map<string, number>();
  for (const prevRec of activePriorRecords) {
    for (const ent of prevRec.allocation_ledger || []) {
      priorAllocatedBySource.set(
        ent.source_item_id,
        (priorAllocatedBySource.get(ent.source_item_id) || 0) + (Number(ent.allocated_to_recipe_raw_g) || 0)
      );
    }
  }

  if (options.allocationLedger && options.allocationLedger.length > 0) {
    const newAllocBySource = new Map<string, number>();
    for (const ent of options.allocationLedger) {
      if (ent.day_number !== dayNumber || ent.meal_id !== mealId) {
        return { ok: false, error: `Allocation ledger entry for Day ${ent.day_number} ${ent.meal_id} does not match target Day ${dayNumber} ${mealId}.` };
      }
      const mealItem = targetMeal.items.find(it => it.id === ent.source_item_id && it.food_id === ent.food_id);
      if (!mealItem) {
        return { ok: false, error: `Allocation ledger references nonexistent or mismatched meal item "${ent.source_item_id}" (${ent.food_id}).` };
      }
      if (!Number.isFinite(ent.allocated_to_recipe_raw_g) || ent.allocated_to_recipe_raw_g <= 0) {
        return { ok: false, error: `Invalid allocation weight for "${ent.food_name_en}".` };
      }
      newAllocBySource.set(ent.source_item_id, (newAllocBySource.get(ent.source_item_id) || 0) + ent.allocated_to_recipe_raw_g);
    }
    for (const [srcId, newAlloc] of Array.from(newAllocBySource.entries())) {
      const mealItem = targetMeal.items.find(it => it.id === srcId)!;
      const cumulative = (priorAllocatedBySource.get(srcId) || 0) + newAlloc;
      if (cumulative > mealItem.raw_weight_g + 0.05) {
        return {
          ok: false,
          error: `Ingredient allocation exceedance: "${mealItem.food_name_en}" cumulative allocated ${cumulative.toFixed(1)}g exceeds prescribed ${mealItem.raw_weight_g}g.`,
        };
      }
    }
  }

  if (mode === 'preparation_only') {
    // Reject unprescribed non-spice/non-herb caloric ingredients in preparation_only mode (e.g., extra oil/butter/grains)
    const mealFoodTotals = new Map<string, number>();
    for (const it of targetMeal.items) {
      mealFoodTotals.set(it.food_id, (mealFoodTotals.get(it.food_id) || 0) + (it.raw_weight_g || 0));
    }
    const recipeNeedByFood = new Map<string, number>();
    for (const ing of recipe.ingredients) {
      const f = foodMap.get(ing.food_id);
      const isTraceSpice =
        f &&
        (f.category === 'spice_herb' || (f.per_100g.kcal ?? 0) <= 5) &&
        ing.raw_weight_g * scaleToPatient <= 10;
      if (isTraceSpice) continue;
      recipeNeedByFood.set(
        ing.food_id,
        (recipeNeedByFood.get(ing.food_id) || 0) + ing.raw_weight_g * scaleToPatient
      );
    }
    for (const [fid, neededG] of Array.from(recipeNeedByFood.entries())) {
      const prescribedTotal = mealFoodTotals.get(fid) || 0;
      if (prescribedTotal <= 0 || neededG > prescribedTotal + 0.5) {
        const fname = foodMap.get(fid)?.name_en || fid;
        return {
          ok: false,
          error: `Preparation-only mode cannot include unprescribed or excess "${fname}" (${neededG.toFixed(1)}g needed vs ${prescribedTotal}g prescribed in meal).`,
        };
      }
    }
    return {
      ok: true,
      updatedPlan: null,
      mode,
      message_en: `Recorded "${recipe.name_en}" as Cooking Instructions Only (prescribed meal items & macros unchanged; zero double counting).`,
    };
  }

  if (mode === 'replace_meal_items') {
    const rawIds = options.sourceItemIdsToReplace || [];
    if (rawIds.length === 0) {
      return { ok: false, error: 'No source meal items selected to replace.' };
    }
    const replaceSet = new Set(rawIds);
    if (replaceSet.size !== rawIds.length) {
      return { ok: false, error: 'Duplicate source item IDs in replace_meal_items.' };
    }
    for (const reqId of rawIds) {
      if (!targetMeal.items.some(it => it.id === reqId)) {
        return { ok: false, error: `Replacement source item "${reqId}" does not exist in Day ${dayNumber} meal "${mealId}".` };
      }
    }
    const lockedHit = targetMeal.items.find(it => replaceSet.has(it.id) && it.is_locked);
    if (lockedHit) {
      return { ok: false, error: `Locked meal item "${lockedHit.food_name_en}" cannot be replaced by a recipe.` };
    }
  }

  const authoritativeMacros =
    weeklyDietPlan.target_macros && weeklyDietPlan.target_macros.calories > 0
      ? weeklyDietPlan.target_macros
      : patient.calculated && !patient.calculated.is_unmeasured && patient.calculated.target_calories > 0
      ? {
          calories: patient.calculated.target_calories,
          protein_g: patient.calculated.target_protein_g,
          carbs_g: patient.calculated.target_carbs_g,
          fat_g: patient.calculated.target_fat_g,
        }
      : null;
  if (!authoritativeMacros) {
    return {
      ok: false,
      error: 'Missing authoritative target_macros or clinician-assessed patient targets; reconciliation required before recipe plan mutation.',
    };
  }

  const mult = prescribedServings;
  const kcal = Math.round((analysis.nutrients['energy']?.per_serving ?? 0) * mult);
  const protein_g = Math.round((analysis.nutrients['protein']?.per_serving ?? 0) * mult * 10) / 10;
  const carbs_g = Math.round((analysis.nutrients['available_carbohydrate']?.per_serving ?? 0) * mult * 10) / 10;
  const fat_g = Math.round((analysis.nutrients['total_fat']?.per_serving ?? 0) * mult * 10) / 10;
  const fiber_g = Math.round((analysis.nutrients['dietary_fiber']?.per_serving ?? 0) * mult * 10) / 10;
  const rawTotalG = Math.round((analysis.total_raw_ingredient_g / recipe.servings) * mult);
  const cookedG = Math.round(analysis.per_serving_weight_g * mult);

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
      authoritativeMacros,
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

  const candidatePlan: WeeklyDietPlan = invalidateWeeklyPlanApproval(
    {
      ...weeklyDietPlan,
      days: nextDays,
      updated_at: new Date().toISOString(),
    },
    `Recipe "${recipe.name_en}" applied (${mode})`
  );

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

function computeRecipeContentFingerprint(incoming: {
  recipe: R8Recipe;
  prescribed_servings?: number;
  linked_source_item_ids?: string[];
  allocation_ledger?: R9IngredientAllocationEntry[];
}): string {
  return JSON.stringify({
    name_en: incoming.recipe.name_en,
    name_bn: incoming.recipe.name_bn,
    prep: incoming.recipe.preparation_method,
    servings: incoming.recipe.servings,
    yield_g: incoming.recipe.final_cooked_yield_g || 0,
    prescribed_servings: incoming.prescribed_servings ?? 1,
    ings: incoming.recipe.ingredients.map(i => `${i.food_id}:${i.raw_weight_g}`),
    srcIds: [...(incoming.linked_source_item_ids || [])].sort(),
    ledger: (incoming.allocation_ledger || []).map(l => `${l.source_item_id}:${l.food_id}:${l.allocated_to_recipe_raw_g}`),
  });
}

/**
 * Deduplicates ONLY exact same recipe content, servings, ledger, and plan signature.
 * Edited ingredients, weights, or servings always create a new version.
 */
export function upsertPatientRecipeRecord(
  existingList: R9PatientRecipeRecord[],
  incoming: Omit<R9PatientRecipeRecord, 'history_id' | 'recipe_version' | 'created_at' | 'updated_at'>
): { list: R9PatientRecipeRecord[]; record: R9PatientRecipeRecord; deduplicated: boolean } {
  const nowIso = new Date().toISOString();
  const incomingSig = computeRecipeContentFingerprint(incoming);
  const duplicate = existingList.find(
    r =>
      r.patient_id === incoming.patient_id &&
      r.visit_id === incoming.visit_id &&
      r.plan_id === incoming.plan_id &&
      r.plan_version === incoming.plan_version &&
      r.recipe.recipe_id === incoming.recipe.recipe_id &&
      r.linked_day_number === incoming.linked_day_number &&
      r.linked_meal_id === incoming.linked_meal_id &&
      r.allocation_mode === incoming.allocation_mode &&
      r.source_diet_signature === incoming.source_diet_signature &&
      computeRecipeContentFingerprint(r) === incomingSig &&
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
    prescribed_servings: incoming.prescribed_servings ?? 1,
    recipe: JSON.parse(JSON.stringify(incoming.recipe)),
    history_id: `rec_hist_${incoming.patient_id}_${incoming.recipe.recipe_id}_v${nextVer}_${Date.now()}`,
    recipe_version: nextVer,
    created_at: nowIso,
    updated_at: nowIso,
  };
  return { list: [created, ...existingList], record: created, deduplicated: false };
}

/**
 * Marks prior diet-chart-derived or plan-mutating recipes for the active visit/plan as stale when Diet Plan changes.
 * Scoped by visitId / planId so historical finalized visit snapshots remain immutable.
 */
export function markStalePatientRecipesForDietChange(
  records: R9PatientRecipeRecord[],
  patientId: string,
  newDietSignature: string,
  reason: string,
  scope?: { visitId?: string; planId?: string }
): R9PatientRecipeRecord[] {
  const nowIso = new Date().toISOString();
  return records.map(r => {
    if (r.patient_id !== patientId) return r;
    if (scope?.visitId && r.visit_id !== scope.visitId) return r;
    if (scope?.planId && r.plan_id && r.plan_id !== scope.planId) return r;
    const isDietLinked =
      r.origin === 'diet_chart_derived' ||
      r.allocation_mode === 'replace_meal_items' ||
      r.allocation_mode === 'add_additional_recipe';
    if (!isDietLinked) return r;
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

export function authorizeAndApprovePatientRecipe(options: {
  record: R9PatientRecipeRecord;
  clinicianId: string;
  clinicianRole?: string;
  patient: Partial<PatientProfile>;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}): { ok: true; record: R9PatientRecipeRecord } | { ok: false; reason: string } {
  const { record, clinicianId, clinicianRole, patient, visitId, weeklyDietPlan, flexiblePrescription, trafficLight } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  if (!clinicianId || clinicianId.trim().length < 3 || clinicianId === 'CLINICIAN_VERIFIED' || clinicianId === 'DR_RECIPE_MD') {
    return { ok: false, reason: 'Valid licensed clinician credentials required to authorize patient recipes.' };
  }
  if (clinicianRole === 'ASSISTANT_DIETITIAN') {
    return { ok: false, reason: 'Assistant Dietitians are not authorized to approve clinical patient recipes.' };
  }
  if (!record.history_id || !record.recipe?.recipe_id || !record.patient_id || !record.visit_id || record.recipe_version < 1) {
    return { ok: false, reason: 'Recipe history record is missing mandatory identity/version metadata.' };
  }
  if (!patient.id || record.patient_id !== patient.id) {
    return { ok: false, reason: `Patient mismatch: recipe belongs to ${record.patient_id}, active patient is ${patient.id || 'none'}.` };
  }
  if (!visitId || record.visit_id !== visitId) {
    return { ok: false, reason: `Visit mismatch: recipe belongs to visit ${record.visit_id}, active visit is ${visitId || 'none'}.` };
  }
  if (record.status === 'stale_needs_review' || record.status === 'archived') {
    return { ok: false, reason: `Cannot approve ${record.status} recipe ("${record.stale_reason || 'Diet or clinical context changed'}"). Regenerate or re-reconcile first.` };
  }
  const servings = Number(record.recipe.servings);
  const prescribed = Number(record.prescribed_servings ?? 1);
  if (!Number.isFinite(servings) || servings <= 0 || !Number.isFinite(prescribed) || prescribed <= 0 || prescribed > 12) {
    return { ok: false, reason: 'Recipe servings and prescribed servings must be positive finite numbers.' };
  }
  if (!Array.isArray(record.recipe.ingredients) || record.recipe.ingredients.length === 0) {
    return { ok: false, reason: 'Recipe has no ingredients.' };
  }
  for (const ing of record.recipe.ingredients) {
    if (!foodMap.has(ing.food_id) || !Number.isFinite(ing.raw_weight_g) || ing.raw_weight_g <= 0) {
      return { ok: false, reason: `Recipe contains invalid or unrecognized ingredient "${ing.food_id}".` };
    }
  }

  // Re-verify Diet Plan link & signature if tied to a structured plan
  const isPlanLinked = record.origin === 'diet_chart_derived' || Boolean(record.plan_id);
  if (isPlanLinked) {
    if (!weeklyDietPlan || weeklyDietPlan.patient_id !== patient.id || weeklyDietPlan.visit_id !== visitId) {
      return { ok: false, reason: 'No matching active weekly Diet Plan for patient/visit.' };
    }
    if (record.plan_id && weeklyDietPlan.plan_id !== record.plan_id) {
      return { ok: false, reason: 'Recipe references a different Diet Plan ID; regenerate against active plan.' };
    }
    if (record.plan_version !== undefined && weeklyDietPlan.version !== record.plan_version) {
      return { ok: false, reason: `Recipe bound to Diet Plan v${record.plan_version}, current plan is v${weeklyDietPlan.version}.` };
    }
    const liveSig = computeDietChartSignature(weeklyDietPlan);
    if (record.source_diet_signature !== liveSig) {
      return { ok: false, reason: 'Diet Chart has changed since this recipe was derived; regenerate and verify allocations before approval.' };
    }
    if (record.linked_day_number !== undefined && record.linked_meal_id) {
      const targetDay = weeklyDietPlan.days.find(d => d.day_number === record.linked_day_number);
      const targetMeal = targetDay?.meals.find(m => m.id === record.linked_meal_id);
      if (!targetDay || !targetMeal) {
        return { ok: false, reason: `Linked Day ${record.linked_day_number} meal "${record.linked_meal_id}" no longer exists.` };
      }
      if (record.allocation_ledger?.length) {
        for (const ent of record.allocation_ledger) {
          const matchedItem = targetMeal.items.find(it => it.id === ent.source_item_id && it.food_id === ent.food_id);
          if (!matchedItem || ent.allocated_to_recipe_raw_g > matchedItem.raw_weight_g + 0.05) {
            return { ok: false, reason: `Allocated ingredient "${ent.food_name_en}" no longer matches active meal prescription.` };
          }
        }
      }
    }
  } else if (flexiblePrescription) {
    if (flexiblePrescription.patient_id !== patient.id || flexiblePrescription.visit_id !== visitId) {
      return { ok: false, reason: 'Flexible prescription patient/visit mismatch.' };
    }
  }

  const r7Summary =
    options.r7LabSummary ||
    evaluateR7LaboratoryIntelligence({ patient, visitId });
  if (r7Summary.blocks_patient_release) {
    return {
      ok: false,
      reason: r7Summary.blocking_reasons_en?.[0] || 'Critical R7 lab safety gate blocks recipe approval.',
    };
  }
  const r5c =
    options.r5Contract ||
    buildR5NutritionAdjustmentContract({ patient: patient as PatientProfile });
  const analysis = computeRecipeAnalysis(record.recipe, {
    foods: pool,
    patient: patient as PatientProfile,
    r5NutritionContract: r5c,
    trafficLight,
  });
  if (!analysis.safety.is_safe_for_patient) {
    return {
      ok: false,
      reason: analysis.safety.hard_contraindications_en.join('; ') || 'Recipe fails live clinical allergy/safety evaluation.',
    };
  }

  const nowIso = new Date().toISOString();
  const ctxSig = computeRecipeClinicalContextSignature({
    patient,
    r5Contract: r5c,
    r7LabSummary: r7Summary,
  });

  return {
    ok: true,
    record: {
      ...record,
      recipe: JSON.parse(JSON.stringify(record.recipe)),
      status: 'approved',
      is_approved: true,
      approved_by: clinicianId,
      approval_role: clinicianRole,
      approved_at: nowIso,
      clinical_context_signature: ctxSig,
      stale_reason: undefined,
      include_in_patient_report: true,
      updated_at: nowIso,
    },
  };
}

export function approvePatientRecipeSnapshot(
  record: R9PatientRecipeRecord,
  clinicianId: string
): R9PatientRecipeRecord {
  if (
    !clinicianId ||
    clinicianId.trim().length < 3 ||
    !record.patient_id ||
    !record.visit_id ||
    record.status === 'stale_needs_review' ||
    record.status === 'archived'
  ) {
    return {
      ...record,
      is_approved: false,
      include_in_patient_report: false,
      stale_reason:
        record.stale_reason ||
        'Blocked: stale/archived/unscoped recipe records cannot be blindly approved without live reconciliation.',
      updated_at: new Date().toISOString(),
    };
  }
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
