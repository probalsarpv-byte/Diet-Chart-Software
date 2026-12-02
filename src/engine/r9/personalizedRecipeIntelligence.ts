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
  R9AuthorizedSeasoningAllowance,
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
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import { validateClinicianCredentials } from '../longitudinal/comparisonEngine';
import { computeFlexibleRulesFingerprint, computeFlexibleSnapshotContentFingerprint, validateFlexibleSelectionSpace } from './affordabilityOptimizer';
import { buildR5NutritionAdjustmentContract } from '../r5NutritionContract';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';
import { calculateMealTotals, createPlanMealItem, evaluateWeeklyPlanClinicalSafety, invalidateWeeklyPlanApproval, recalculateDayPlan } from '../weeklyPlanner';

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
function isPlainNonNutritiveCookingWater(food: FoodItem): boolean {
  if (food.id === 'f_14_0010') return true;
  return /^water,\s*drinking$/i.test((food.name_en || '').trim()) && (food.per_100g?.kcal ?? 0) === 0;
}

export function validateAuthorizedClinicianContext(options: {
  clinicianId?: string;
  clinicianRole?: string;
}): { ok: true } | { ok: false; reason: string } {
  const { clinicianId, clinicianRole } = options;
  if (!clinicianId || !validateClinicianCredentials(clinicianId)) {
    return { ok: false, reason: 'Valid licensed clinician identity is required.' };
  }
  const normalizedId = clinicianId.trim().toLowerCase();
  const blockedPlaceholderIds = new Set([
    'dr_recipe_md',
    'dr_r9_flex_md',
    'dr_r9g_md',
    'clinician_verified',
    'dr_1',
    'arbitrary',
    'arbitrary_clinician',
    'placeholder',
    'unknown',
  ]);
  if (blockedPlaceholderIds.has(normalizedId) || /^dr_[a-z0-9_]+_md$/i.test(clinicianId.trim())) {
    return {
      ok: false,
      reason: `Hardcoded or arbitrary clinician identifier ("${clinicianId}") cannot bypass credential verification.`,
    };
  }
  if (clinicianRole === 'ASSISTANT_DIETITIAN') {
    return {
      ok: false,
      reason: 'Assistant Dietitians are not authorized to approve clinical patient recipes.',
    };
  }
  const allowedRoles = new Set(['CLINICAL_DIRECTOR', 'CLINICAL_DIETITIAN', 'DIETITIAN', 'PHYSICIAN']);
  if (!clinicianRole || !allowedRoles.has(clinicianRole)) {
    return {
      ok: false,
      reason: 'Verified clinical role (e.g., CLINICAL_DIRECTOR or CLINICAL_DIETITIAN) is required for authorization.',
    };
  }
  return { ok: true };
}

function reconcileLedgerAndScaledIngredients(options: {
  recipe: R8Recipe;
  prescribedServings: number;
  dayNumber: number;
  mealId: string;
  mealItems: Array<{ id: string; food_id: string; food_name_en: string; raw_weight_g: number }>;
  allocationLedger?: R9IngredientAllocationEntry[];
  authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
  existingHistory?: R9PatientRecipeRecord[];
  excludeHistoryId?: string;
  patientId: string;
  visitId: string;
  r5Contract?: R5NutritionAdjustmentContract;
  foodMap: Map<string, FoodItem>;
  requireStrictLedger: boolean;
  historicalSourceSnapshot?: Array<{ item_id: string; food_id: string; food_name_en: string; raw_weight_g: number }>;
}): { ok: true } | { ok: false; error: string } {
  const {
    recipe,
    prescribedServings,
    dayNumber,
    mealId,
    mealItems,
    allocationLedger,
    authorizedSeasoningAllowances = [],
    existingHistory = [],
    excludeHistoryId,
    patientId,
    visitId,
    r5Contract,
    foodMap,
    requireStrictLedger,
    historicalSourceSnapshot,
  } = options;

  const scaleToPatient = prescribedServings / recipe.servings;
  const neededByFood = new Map<string, number>();
  let addedCookingWaterMl = 0;

  const hasActiveFluidLimit =
    typeof r5Contract?.nutrient_constraints?.fluid_ml_max === 'number' &&
    Number.isFinite(r5Contract.nutrient_constraints.fluid_ml_max);

  for (const ing of recipe.ingredients) {
    const f = foodMap.get(ing.food_id);
    if (!f) {
      return { ok: false, error: `Unrecognized recipe ingredient "${ing.food_id}".` };
    }
    const scaledG = ing.raw_weight_g * scaleToPatient;
    if (isPlainNonNutritiveCookingWater(f)) {
      addedCookingWaterMl += scaledG;
      if (!hasActiveFluidLimit) {
        continue;
      }
    }
    neededByFood.set(ing.food_id, (neededByFood.get(ing.food_id) || 0) + scaledG);
  }

  // Water is non-nutritive cooking input ONLY within fluid limits
  if (addedCookingWaterMl > 0 && hasActiveFluidLimit && r5Contract?.nutrient_constraints?.fluid_ml_max !== undefined) {
    if (addedCookingWaterMl > r5Contract.nutrient_constraints.fluid_ml_max) {
      return {
        ok: false,
        error: `Added cooking water (${addedCookingWaterMl.toFixed(0)} mL) exceeds prescribed fluid ceiling (${r5Contract.nutrient_constraints.fluid_ml_max} mL).`,
      };
    }
  }

  if (neededByFood.size === 0 && !requireStrictLedger) {
    return { ok: true };
  }
  if (!allocationLedger || allocationLedger.length === 0) {
    if (requireStrictLedger && neededByFood.size > 0) {
      return {
        ok: false,
        error: 'Mandatory Ingredient Allocation Ledger is missing; preparation-only or ledger-bound recipes require explicit allocation provenance.',
      };
    }
    return { ok: true };
  }

  const activePriorRecords = existingHistory.filter(
    rec =>
      rec.history_id !== excludeHistoryId &&
      rec.patient_id === patientId &&
      rec.visit_id === visitId &&
      rec.status !== 'archived' &&
      rec.status !== 'stale_needs_review' &&
      rec.linked_day_number === dayNumber &&
      rec.linked_meal_id === mealId &&
      Boolean(rec.allocation_ledger?.length)
  );
  const priorAllocatedBySource = new Map<string, number>();
  for (const prevRec of activePriorRecords) {
    for (const ent of prevRec.allocation_ledger || []) {
      const key = ent.clinician_seasoning_allowance_id
        ? `allow:${ent.clinician_seasoning_allowance_id}`
        : `item:${ent.source_item_id}`;
      priorAllocatedBySource.set(
        key,
        (priorAllocatedBySource.get(key) || 0) + (Number(ent.allocated_to_recipe_raw_g) || 0)
      );
    }
  }

  const allowanceMap = new Map(authorizedSeasoningAllowances.map(a => [a.allowance_id, a]));
  const availableSources = historicalSourceSnapshot && historicalSourceSnapshot.length > 0
    ? historicalSourceSnapshot.map(s => ({ id: s.item_id, food_id: s.food_id, food_name_en: s.food_name_en, raw_weight_g: s.raw_weight_g }))
    : mealItems;

  const seenSourceEntries = new Set<string>();
  const newAllocBySource = new Map<string, { alloc: number; maxG: number; name: string }>();
  const allocatedByFood = new Map<string, number>();

  for (const ent of allocationLedger) {
    if (ent.day_number !== dayNumber || ent.meal_id !== mealId) {
      return {
        ok: false,
        error: `Allocation ledger entry for Day ${ent.day_number} ${ent.meal_id} does not match target Day ${dayNumber} ${mealId}.`,
      };
    }
    if (!Number.isFinite(ent.allocated_to_recipe_raw_g) || ent.allocated_to_recipe_raw_g <= 0) {
      return { ok: false, error: `Invalid allocation weight (${ent.allocated_to_recipe_raw_g}) for "${ent.food_name_en}".` };
    }
    if (!Number.isFinite(ent.prescribed_raw_g) || ent.prescribed_raw_g <= 0) {
      return { ok: false, error: `Invalid prescribed_raw_g (${ent.prescribed_raw_g}) in allocation ledger for "${ent.food_name_en}".` };
    }

    const allowanceId = ent.clinician_seasoning_allowance_id || (allowanceMap.has(ent.source_item_id) ? ent.source_item_id : undefined);
    const dedupKey = `${allowanceId ? `allow:${allowanceId}` : `item:${ent.source_item_id}`}:${ent.food_id}`;
    if (seenSourceEntries.has(dedupKey)) {
      return { ok: false, error: `Duplicate allocation ledger entry for "${dedupKey}".` };
    }
    seenSourceEntries.add(dedupKey);

    if (allowanceId) {
      const allow = allowanceMap.get(allowanceId);
      if (!allow || allow.food_id !== ent.food_id) {
        return {
          ok: false,
          error: `Unrecognized or mismatched clinician seasoning allowance "${allowanceId}" for "${ent.food_name_en}".`,
        };
      }
      if (Math.abs(allow.max_raw_g - ent.prescribed_raw_g) > 0.01) {
        return {
          ok: false,
          error: `Seasoning allowance prescribed weight mismatch (${ent.prescribed_raw_g}g vs authorized ${allow.max_raw_g}g).`,
        };
      }
      const key = `allow:${allowanceId}`;
      const cur = newAllocBySource.get(key) || { alloc: 0, maxG: allow.max_raw_g, name: allow.food_name_en || ent.food_name_en };
      cur.alloc += ent.allocated_to_recipe_raw_g;
      newAllocBySource.set(key, cur);
    } else {
      const mealItem = availableSources.find(it => it.id === ent.source_item_id && it.food_id === ent.food_id);
      if (!mealItem) {
        return {
          ok: false,
          error: `Allocation ledger references nonexistent or mismatched meal item "${ent.source_item_id}" (${ent.food_id}).`,
        };
      }
      if (Math.abs((mealItem.raw_weight_g || 0) - ent.prescribed_raw_g) > 0.01) {
        return {
          ok: false,
          error: `Allocation ledger prescribed_raw_g (${ent.prescribed_raw_g}g) does not match actual meal item (${mealItem.raw_weight_g}g).`,
        };
      }
      const key = `item:${ent.source_item_id}`;
      const cur = newAllocBySource.get(key) || { alloc: 0, maxG: mealItem.raw_weight_g, name: mealItem.food_name_en };
      cur.alloc += ent.allocated_to_recipe_raw_g;
      newAllocBySource.set(key, cur);
    }

    allocatedByFood.set(ent.food_id, (allocatedByFood.get(ent.food_id) || 0) + ent.allocated_to_recipe_raw_g);
  }

  for (const [srcKey, info] of Array.from(newAllocBySource.entries())) {
    const prior = priorAllocatedBySource.get(srcKey) || 0;
    const cumulative = prior + info.alloc;
    if (cumulative > info.maxG + 0.001) {
      return {
        ok: false,
        error: `Ingredient allocation exceedance: "${info.name}" cumulative allocated ${cumulative.toFixed(2)}g exceeds prescribed ${info.maxG}g.`,
      };
    }
  }

  if (requireStrictLedger) {
    for (const [fid, neededG] of Array.from(neededByFood.entries())) {
      const allocG = allocatedByFood.get(fid) || 0;
      const fname = foodMap.get(fid)?.name_en || fid;
      if (Math.abs(allocG - neededG) > 0.01) {
        return {
          ok: false,
          error: `Unreconciled preparation-only ingredient "${fname}": actual scaled recipe uses ${neededG.toFixed(2)}g while allocation ledger accounts for ${allocG.toFixed(2)}g.`,
        };
      }
    }
    for (const [fid, allocG] of Array.from(allocatedByFood.entries())) {
      const neededG = neededByFood.get(fid) || 0;
      if (Math.abs(allocG - neededG) > 0.01) {
        const fname = foodMap.get(fid)?.name_en || fid;
        return {
          ok: false,
          error: `Ledger mismatch for "${fname}": allocated ${allocG.toFixed(2)}g does not match actual scaled recipe (${neededG.toFixed(2)}g).`,
        };
      }
    }
  }

  return { ok: true };
}

export function applyRecipeToMealSafely(options: {
  weeklyDietPlan: WeeklyDietPlan;
  dayNumber: number;
  mealId: string;
  recipe: R8Recipe;
  prescribedServings: number;
  mode: R9RecipeAllocationMode;
  sourceItemIdsToReplace?: string[];
  allocationLedger?: R9IngredientAllocationEntry[];
  authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
  existingHistory?: R9PatientRecipeRecord[];
  patient: Partial<PatientProfile>;
  r5Contract?: R5NutritionAdjustmentContract;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}):
  | {
      ok: true;
      updatedPlan: WeeklyDietPlan | null;
      mode: R9RecipeAllocationMode;
      resultingRecipeItemId?: string;
      originalSourceItemsSnapshot?: Array<{ item_id: string; food_id: string; food_name_en: string; raw_weight_g: number }>;
      message_en: string;
    }
  | {
      ok: false;
      error: string;
      suggestedModifiedDraft?: {
        mode: 'add_additional_recipe';
        recipe: R8Recipe;
        prescribedServings: number;
      };
    } {
  const { weeklyDietPlan, dayNumber, mealId, recipe, prescribedServings, mode, patient, r5Contract, trafficLight } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  if (!patient.id || weeklyDietPlan.patient_id !== patient.id) {
    return { ok: false, error: 'Patient context mismatch.' };
  }
  if (!weeklyDietPlan.plan_id || !Number.isFinite(weeklyDietPlan.version) || weeklyDietPlan.version < 1 || !weeklyDietPlan.visit_id) {
    return { ok: false, error: 'WeeklyDietPlan is missing mandatory plan_id, version, or visit_id identity.' };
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

  const ledgerCheck = reconcileLedgerAndScaledIngredients({
    recipe,
    prescribedServings,
    dayNumber,
    mealId,
    mealItems: targetMeal.items,
    allocationLedger: options.allocationLedger,
    authorizedSeasoningAllowances: options.authorizedSeasoningAllowances,
    existingHistory: options.existingHistory,
    patientId: patient.id,
    visitId: weeklyDietPlan.visit_id,
    r5Contract,
    foodMap,
    requireStrictLedger: mode === 'preparation_only',
  });
  if (!ledgerCheck.ok) {
    return {
      ok: false,
      error: ledgerCheck.error,
      ...(mode === 'preparation_only'
        ? {
            suggestedModifiedDraft: {
              mode: 'add_additional_recipe' as const,
              recipe: JSON.parse(JSON.stringify(recipe)),
              prescribedServings,
            },
          }
        : {}),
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

  let originalSourceItemsSnapshot: Array<{ item_id: string; food_id: string; food_name_en: string; raw_weight_g: number }> | undefined;
  if (mode === 'replace_meal_items') {
    const rawIds = options.sourceItemIdsToReplace || [];
    if (rawIds.length === 0) {
      return { ok: false, error: 'No source meal items selected to replace.' };
    }
    const replaceSet = new Set(rawIds);
    if (replaceSet.size !== rawIds.length) {
      return { ok: false, error: 'Duplicate source item IDs in replace_meal_items.' };
    }
    originalSourceItemsSnapshot = [];
    for (const reqId of rawIds) {
      const srcIt = targetMeal.items.find(it => it.id === reqId);
      if (!srcIt) {
        return { ok: false, error: `Replacement source item "${reqId}" does not exist in Day ${dayNumber} meal "${mealId}".` };
      }
      originalSourceItemsSnapshot.push({
        item_id: srcIt.id,
        food_id: srcIt.food_id,
        food_name_en: srcIt.food_name_en,
        raw_weight_g: srcIt.raw_weight_g,
      });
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
  const resultingRecipeItemId = `rec_item_${recipe.recipe_id}_${Date.now()}`;

  const recipeItem: any = {
    ...(baseTemplate || {}),
    id: resultingRecipeItemId,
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
      requires_r9_history_authorization: true,
      ingredients_snapshot: recipe.ingredients.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g })),
    },
  };

  const nextDays = weeklyDietPlan.days.map(d => {
    if (d.day_number !== dayNumber) return d;
    const nextMeals = d.meals.map(m => {
      if (m.id !== mealId) return m;
      const kept = m.items.filter(it => !replaceSet.has(it.id));
      const nextItems = [...kept, recipeItem];
      const mealTotals = calculateMealTotals(nextItems, pool);
      return {
        ...m,
        items: nextItems,
        meal_calories: mealTotals.meal_calories,
        meal_protein_g: mealTotals.meal_protein_g,
        meal_carbs_g: mealTotals.meal_carbs_g,
        meal_fat_g: mealTotals.meal_fat_g,
        meal_gl: mealTotals.meal_gl,
        meal_pral: mealTotals.meal_pral,
      };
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
    const priorRecalculatedPlan: WeeklyDietPlan = {
      ...weeklyDietPlan,
      days: weeklyDietPlan.days.map(d =>
        d.day_number === dayNumber
          ? recalculateDayPlan(d, authoritativeMacros, patient as PatientProfile, pool)
          : d
      ),
    };
    const priorSafety = evaluateWeeklyPlanClinicalSafety(
      patient as PatientProfile,
      priorRecalculatedPlan,
      pool,
      undefined,
      r5Contract
    );
    const priorHasDeficit = priorSafety.unresolved_hard_stops.some(s => s.includes('Nutritional Deficit:'));
    const priorDayCalories =
      priorRecalculatedPlan.days.find(d => d.day_number === dayNumber)?.summary?.calories ?? 0;
    const nextDayCalories = targetUpdatedDay.summary?.calories ?? 0;
    const blockingStops = weeklySafety.unresolved_hard_stops.filter(msg => {
      if (
        msg.includes('Nutritional Deficit:') &&
        priorHasDeficit &&
        (mode === 'add_additional_recipe' || nextDayCalories >= priorDayCalories)
      ) {
        return false;
      }
      return true;
    });
    if (blockingStops.length > 0 || (weeklySafety.overall_decision === 'HARD_STOP' && weeklySafety.unresolved_hard_stops.length === 0)) {
      return { ok: false, error: blockingStops[0] || weeklySafety.unresolved_hard_stops[0] || 'Weekly plan clinical safety failed.' };
    }
  }

  return {
    ok: true,
    updatedPlan: candidatePlan,
    mode,
    resultingRecipeItemId,
    originalSourceItemsSnapshot,
    message_en:
      mode === 'replace_meal_items'
        ? `Replaced ${replaceSet.size} prescribed item(s) with "${recipe.name_en}" in Diet Plan draft (prior approval invalidated for clinical review).`
        : `Added "${recipe.name_en}" as additional recipe in Diet Plan draft (prior approval invalidated for clinical review).`,
  };
}

export function computeRecipeContentFingerprint(incoming: {
  recipe: R8Recipe;
  prescribed_servings?: number;
  allocation_mode?: R9RecipeAllocationMode;
  linked_day_number?: number;
  linked_meal_id?: string;
  linked_source_item_ids?: string[];
  allocation_ledger?: R9IngredientAllocationEntry[];
}): string {
  return JSON.stringify({
    recipe_id: incoming.recipe.recipe_id,
    recipe_ver: incoming.recipe.version || '1.0',
    name_en: incoming.recipe.name_en,
    name_bn: incoming.recipe.name_bn,
    prep: incoming.recipe.preparation_method,
    servings: incoming.recipe.servings,
    yield_g: incoming.recipe.final_cooked_yield_g || 0,
    prescribed_servings: incoming.prescribed_servings,
    mode: incoming.allocation_mode,
    day: incoming.linked_day_number ?? null,
    meal: incoming.linked_meal_id ?? null,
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
      r.flexible_prescription_id === incoming.flexible_prescription_id &&
      r.flexible_prescription_version === incoming.flexible_prescription_version &&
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

/**
 * Shared authoritative validation boundary used symmetrically for:
 * - Recipe History authorization (authorizeAndApprovePatientRecipe / PracticeContext)
 * - Current Patient Report projection & Print/PDF release gating (dualReportEngine)
 * Rejects incomplete metadata, missing prescribed_servings, unverified clinicians, or unreconciled allocations.
 */
export function validatePatientRecipeAuthorization(options: {
  record: R9PatientRecipeRecord;
  mode: 'approval' | 'report_projection';
  clinicianId?: string;
  clinicianRole?: string;
  patient: Partial<PatientProfile>;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
  existingHistory?: R9PatientRecipeRecord[];
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}): { ok: true; clinicalContextSignature: string; contentFingerprint: string } | { ok: false; reason: string } {
  const { record, mode, patient, visitId, weeklyDietPlan, flexiblePrescription, trafficLight } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  const actorId = mode === 'approval' ? options.clinicianId : record.approved_by;
  const actorRole = mode === 'approval' ? options.clinicianRole : record.approval_role;
  const credCheck = validateAuthorizedClinicianContext({ clinicianId: actorId, clinicianRole: actorRole });
  if (!credCheck.ok) {
    return { ok: false, reason: credCheck.reason };
  }

  if (
    !record.history_id ||
    !record.recipe?.recipe_id ||
    !record.patient_id ||
    !record.visit_id ||
    typeof record.recipe_version !== 'number' ||
    !Number.isInteger(record.recipe_version) ||
    record.recipe_version < 1 ||
    !['preparation_only', 'replace_meal_items', 'add_additional_recipe'].includes(record.allocation_mode)
  ) {
    return { ok: false, reason: 'Recipe record is missing mandatory identity, version, or allocation_mode metadata.' };
  }
  if (!patient.id || record.patient_id !== patient.id) {
    return { ok: false, reason: `Patient mismatch: recipe belongs to ${record.patient_id}, active patient is ${patient.id || 'none'}.` };
  }
  if (!visitId || record.visit_id !== visitId) {
    return { ok: false, reason: `Visit mismatch: recipe belongs to visit ${record.visit_id}, active visit is ${visitId || 'none'}.` };
  }

  if (mode === 'approval') {
    if (record.status === 'stale_needs_review' || record.status === 'archived') {
      return {
        ok: false,
        reason: `Cannot approve ${record.status} recipe ("${record.stale_reason || 'Diet or clinical context changed'}"). Re-reconcile first.`,
      };
    }
  } else {
    if (!record.is_approved || record.status !== 'approved' || !record.approved_at || record.reconciliation_status === 'requires_review') {
      return { ok: false, reason: 'Recipe is unapproved, stale, or requires clinical reconciliation.' };
    }
  }

  const baseServings = Number(record.recipe.servings);
  const prescribed = record.prescribed_servings;
  if (
    typeof baseServings !== 'number' ||
    !Number.isFinite(baseServings) ||
    baseServings <= 0 ||
    typeof prescribed !== 'number' ||
    !Number.isFinite(prescribed) ||
    prescribed <= 0 ||
    prescribed > 12
  ) {
    return { ok: false, reason: 'Explicit positive finite base servings and prescribed_servings are required (zero implicit 1x defaults).' };
  }
  if (!Array.isArray(record.recipe.ingredients) || record.recipe.ingredients.length === 0) {
    return { ok: false, reason: 'Recipe has empty ingredients list.' };
  }
  for (const ing of record.recipe.ingredients) {
    if (!foodMap.has(ing.food_id) || typeof ing.raw_weight_g !== 'number' || !Number.isFinite(ing.raw_weight_g) || ing.raw_weight_g <= 0) {
      return { ok: false, reason: `Recipe contains invalid or unrecognized ingredient "${ing.food_id}".` };
    }
  }

  const contentFingerprint = computeRecipeContentFingerprint(record);
  if (mode === 'report_projection' || record.authorized_recipe_fingerprint) {
    if (!record.authorized_recipe_fingerprint || record.authorized_recipe_fingerprint !== contentFingerprint) {
      return {
        ok: false,
        reason: 'Recipe content fingerprint missing or modified since last authorization; reauthorization required.',
      };
    }
  }

  const r7Summary =
    options.r7LabSummary ||
    evaluateR7LaboratoryIntelligence({ patient, visitId });
  if (r7Summary.blocks_patient_release) {
    return {
      ok: false,
      reason: r7Summary.blocking_reasons_en?.[0] || 'Critical R7 lab safety gate blocks recipe authorization.',
    };
  }
  const r5c =
    options.r5Contract ||
    buildR5NutritionAdjustmentContract({ patient: patient as PatientProfile });
  if (r5c.acute_escalation?.block_release) {
    return {
      ok: false,
      reason: r5c.acute_escalation.message_en || 'Acute clinical escalation blocks recipe authorization.',
    };
  }
  const liveCtxSig = computeRecipeClinicalContextSignature({
    patient,
    r5Contract: r5c,
    r7LabSummary: r7Summary,
  });
  if (mode === 'report_projection') {
    if (!record.clinical_context_signature || record.clinical_context_signature !== liveCtxSig) {
      return {
        ok: false,
        reason: 'Clinical context signature is missing or changed since recipe authorization.',
      };
    }
  }

  // Reject orphan unassociated recipes that claim neither an active Structured Diet Plan nor an approved Flexible Prescription
  const hasStructuredBinding = Boolean(record.plan_id && record.plan_id !== 'no_plan');
  const hasFlexibleBinding = Boolean(record.flexible_prescription_id);
  if (!hasStructuredBinding && !hasFlexibleBinding) {
    return {
      ok: false,
      reason: 'Unassociated recipe is neither linked to a Structured Diet Plan nor bound to an approved Flexible Food Selection Prescription.'
    };
  }

  // Branch A: Flexible Prescription-linked recipe (standalone flexible mode without a structured 7-day plan)
  const isFlexibleLinked = Boolean(record.flexible_prescription_id) && (!record.plan_id || record.plan_id === 'no_plan');
  if (isFlexibleLinked) {
    if (
      !record.flexible_prescription_id ||
      typeof record.flexible_prescription_version !== 'number' ||
      !Number.isFinite(record.flexible_prescription_version) ||
      !record.flexible_selection_fingerprint
    ) {
      return { ok: false, reason: 'Flexible-linked recipe is missing flexible_prescription_id, version, or selection_fingerprint.' };
    }
    if (!flexiblePrescription || flexiblePrescription.prescription_id !== record.flexible_prescription_id) {
      return { ok: false, reason: 'Active matching Flexible Prescription is required.' };
    }
    if (!flexiblePrescription.is_approved || flexiblePrescription.status !== 'approved') {
      return { ok: false, reason: 'Linked Flexible Prescription is not clinically approved.' };
    }
    if (flexiblePrescription.patient_id !== patient.id || flexiblePrescription.visit_id !== visitId) {
      return { ok: false, reason: 'Linked Flexible Prescription patient/visit mismatch.' };
    }
    if (flexiblePrescription.version !== record.flexible_prescription_version) {
      return { ok: false, reason: 'Linked Flexible Prescription version changed; re-reconcile flexible recipe.' };
    }
    const expectedFlexFp = computeFlexibleSnapshotContentFingerprint(flexiblePrescription);
    if (!flexiblePrescription.selection_fingerprint || flexiblePrescription.selection_fingerprint !== expectedFlexFp || record.flexible_selection_fingerprint !== expectedFlexFp) {
      return { ok: false, reason: 'Linked Flexible Prescription selection fingerprint mismatch.' };
    }
    // Verify EVERY non-water recipe ingredient & scaled portion belongs to the authorized flexible rules
    const scaleToPatient = prescribed / baseServings;
    // E07: Aggregate repeated ingredient food_id quantities FIRST and validate against Flexible rules + mutual exclusivity
    const candidateRules = record.linked_meal_id
      ? flexiblePrescription.meal_rules.filter(r => r.meal_slot === record.linked_meal_id)
      : flexiblePrescription.meal_rules;
    const allowedOptions = candidateRules.flatMap(r => r.authorized_options);

    const aggregatedByFoodId = new Map<string, { food: FoodItem; totalScaledG: number; optMatch: typeof allowedOptions[number] }>();
    for (let idx = 0; idx < record.recipe.ingredients.length; idx++) {
      const ing = record.recipe.ingredients[idx];
      const f = foodMap.get(ing.food_id)!;
      if (isPlainNonNutritiveCookingWater(f)) continue;
      const scaledG = ing.raw_weight_g * scaleToPatient;
      const optMatch = allowedOptions.find(o => o.food_id === ing.food_id);
      if (!optMatch) {
        return { ok: false, reason: `Ingredient "${f.name_en}" is not authorized within the linked Flexible Prescription.` };
      }
      const prev = aggregatedByFoodId.get(ing.food_id);
      if (prev) {
        prev.totalScaledG += scaledG;
      } else {
        aggregatedByFoodId.set(ing.food_id, { food: f, totalScaledG: scaledG, optMatch });
      }
    }

    const usedExclusiveGroups = new Set<string>();
    const recipeFixedOptions: typeof allowedOptions = [];
    for (const { food: f, totalScaledG, optMatch } of aggregatedByFoodId.values()) {
      if (totalScaledG <= 0) {
        return {
          ok: false,
          reason: `Aggregated ingredient "${f.name_en}" scaled weight (${totalScaledG.toFixed(1)}g) must be positive.`,
        };
      }
      if (totalScaledG > optMatch.max_portion_g + 0.01) {
        return {
          ok: false,
          reason: `Aggregated ingredient "${f.name_en}" scaled weight (${totalScaledG.toFixed(1)}g) exceeds Flexible Prescription maximum (${optMatch.max_portion_g}g).`,
        };
      }
      if (optMatch.mutually_exclusive_group) {
        if (usedExclusiveGroups.has(optMatch.mutually_exclusive_group)) {
          return {
            ok: false,
            reason: `Recipe combines multiple mutually exclusive options in group "${optMatch.mutually_exclusive_group}".`,
          };
        }
        usedExclusiveGroups.add(optMatch.mutually_exclusive_group);
      }
      // Preserve original food_group_key and mutually_exclusive_group faithfully!
      recipeFixedOptions.push({
        ...optMatch,
        raw_weight_g: Math.round(totalScaledG * 10) / 10,
        max_portion_g: Math.round(totalScaledG * 10) / 10,
      });
    }

    // E07: Validate FULL selection-space combinations preserving original required groups & non-recipe groups!
    if (recipeFixedOptions.length > 0 && flexiblePrescription.meal_rules.length > 0) {
      const targetSlotId = record.linked_meal_id || flexiblePrescription.meal_rules[0].meal_slot;
      const simulatedRules = flexiblePrescription.meal_rules.map(rule => {
        if (rule.meal_slot !== targetSlotId) return rule;
        const fixedFoodGroups = new Set(recipeFixedOptions.map(o => o.food_group_key));
        // Keep unchosen required group options (while locking any group/exclusive-group covered by the recipe)
        const preservedRemainingOptions = rule.authorized_options.filter(
          o =>
            (!o.mutually_exclusive_group || !usedExclusiveGroups.has(o.mutually_exclusive_group)) &&
            !fixedFoodGroups.has(o.food_group_key)
        );
        const mergedOptions = [...recipeFixedOptions, ...preservedRemainingOptions];
        const ruleMissingGroups = (rule.required_food_groups_en || []).filter(
          req => !mergedOptions.some(o => o.food_group_key === req)
        );
        if (ruleMissingGroups.length > 0) {
          // Preserve original required groups so validateFlexibleSelectionSpace detects missing required groups honestly
          return {
            ...rule,
            required_food_groups_en: rule.required_food_groups_en,
            authorized_options: mergedOptions,
          };
        }
        return {
          ...rule,
          required_food_groups_en: rule.required_food_groups_en,
          authorized_options: mergedOptions,
        };
      });
      const selectionEnvelopeCheck = validateFlexibleSelectionSpace({
        mealRules: simulatedRules,
        patient,
        r5Contract: r5c,
        r7LabSummary: r7Summary,
        foodPool: pool,
        allowNarrowing: false,
      });
      if (!selectionEnvelopeCheck.safetyCompliant) {
        return {
          ok: false,
          reason: selectionEnvelopeCheck.blockingReasons[0] ||
            'Flexible-linked recipe violates daily clinical nutrient/safety bounds across permitted Flexible Prescription combinations.',
        };
      }
    }
  } else {
    // Branch B: Structured Diet Chart-linked recipe — ALL metadata mandatory (never optional)
    if (
      !record.plan_id ||
      typeof record.plan_version !== 'number' ||
      !Number.isFinite(record.plan_version) ||
      record.plan_version < 1 ||
      !record.source_diet_signature ||
      record.source_diet_signature === 'no_plan' ||
      record.linked_day_number === undefined ||
      !record.linked_meal_id
    ) {
      return {
        ok: false,
        reason: 'Structured recipe authorization requires complete plan_id, plan_version, source_diet_signature, linked_day_number, and linked_meal_id.',
      };
    }
    if (!weeklyDietPlan || weeklyDietPlan.patient_id !== patient.id || weeklyDietPlan.visit_id !== visitId) {
      return { ok: false, reason: 'No matching active weekly Diet Plan for patient/visit.' };
    }
    if (weeklyDietPlan.plan_id !== record.plan_id || weeklyDietPlan.version !== record.plan_version) {
      return {
        ok: false,
        reason: `Recipe bound to Diet Plan ${record.plan_id} v${record.plan_version}, active plan is ${weeklyDietPlan.plan_id} v${weeklyDietPlan.version}.`,
      };
    }
    const liveSig = computeDietChartSignature(weeklyDietPlan);
    if (record.source_diet_signature !== liveSig) {
      return { ok: false, reason: 'Diet Chart changed since recipe derivation; regenerate and verify allocations before authorization.' };
    }
    const targetDay = weeklyDietPlan.days.find(d => d.day_number === record.linked_day_number);
    const targetMeal = targetDay?.meals.find(m => m.id === record.linked_meal_id);
    if (!targetDay || !targetMeal) {
      return { ok: false, reason: `Linked Day ${record.linked_day_number} meal "${record.linked_meal_id}" not found.` };
    }

    if (record.allocation_mode === 'preparation_only') {
      const ledgerCheck = reconcileLedgerAndScaledIngredients({
        recipe: record.recipe,
        prescribedServings: prescribed,
        dayNumber: record.linked_day_number,
        mealId: record.linked_meal_id,
        mealItems: targetMeal.items,
        allocationLedger: record.allocation_ledger,
        authorizedSeasoningAllowances: options.authorizedSeasoningAllowances,
        existingHistory: options.existingHistory,
        excludeHistoryId: record.history_id,
        patientId: patient.id,
        visitId,
        r5Contract: r5c,
        foodMap,
        requireStrictLedger: true,
      });
      if (!ledgerCheck.ok) {
        return { ok: false, reason: ledgerCheck.error };
      }
    } else if (record.allocation_mode === 'replace_meal_items') {
      // Replacement lifecycle: verify resulting composite recipe item in current meal AND immutable source provenance!
      if (
        !record.original_plan_id ||
        typeof record.original_plan_version !== 'number' ||
        !Array.isArray(record.original_source_items_snapshot) ||
        record.original_source_items_snapshot.length === 0 ||
        !record.resulting_recipe_item_id
      ) {
        return {
          ok: false,
          reason: 'Replacement recipe requires immutable original_plan_id, original_plan_version, original_source_items_snapshot, and resulting_recipe_item_id.',
        };
      }
      const compositeItem = targetMeal.items.find(
        it =>
          it.id === record.resulting_recipe_item_id &&
          it.is_recipe_item &&
          it.recipe_reference?.recipe_id === record.recipe.recipe_id
      );
      if (!compositeItem) {
        return {
          ok: false,
          reason: `Resulting composite recipe item "${record.resulting_recipe_item_id}" not found in active Day ${record.linked_day_number} meal "${record.linked_meal_id}".`,
        };
      }
      if (
        Math.abs((compositeItem.recipe_reference?.prescribed_servings ?? 0) - prescribed) > 0.001 ||
        Math.abs((compositeItem.recipe_reference?.recipe_servings_base ?? 0) - baseServings) > 0.001
      ) {
        return { ok: false, reason: 'Resulting composite meal item serving ratio does not match recipe history record.' };
      }
      if (record.allocation_ledger?.length) {
        const provLedgerCheck = reconcileLedgerAndScaledIngredients({
          recipe: record.recipe,
          prescribedServings: prescribed,
          dayNumber: record.linked_day_number,
          mealId: record.linked_meal_id,
          mealItems: targetMeal.items,
          allocationLedger: record.allocation_ledger,
          authorizedSeasoningAllowances: options.authorizedSeasoningAllowances,
          existingHistory: options.existingHistory,
          excludeHistoryId: record.history_id,
          patientId: patient.id,
          visitId,
          r5Contract: r5c,
          foodMap,
          requireStrictLedger: false,
          historicalSourceSnapshot: record.original_source_items_snapshot,
        });
        if (!provLedgerCheck.ok) {
          return { ok: false, reason: provLedgerCheck.error };
        }
      }
    } else if (record.allocation_mode === 'add_additional_recipe') {
      if (!record.resulting_recipe_item_id) {
        return { ok: false, reason: 'Additional recipe requires resulting_recipe_item_id referencing the active meal item.' };
      }
      const addedItem = targetMeal.items.find(
        it =>
          it.id === record.resulting_recipe_item_id &&
          it.is_recipe_item &&
          it.recipe_reference?.recipe_id === record.recipe.recipe_id
      );
      if (!addedItem) {
        return {
          ok: false,
          reason: `Added composite recipe item "${record.resulting_recipe_item_id}" not found in Day ${record.linked_day_number} meal "${record.linked_meal_id}".`,
        };
      }
      if (Math.abs((addedItem.recipe_reference?.prescribed_servings ?? 0) - prescribed) > 0.001) {
        return { ok: false, reason: 'Added composite meal item servings do not match recipe record.' };
      }
    }
  }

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

  // Daily hard nutrient limits check across ingredients if active hard limits exist
  if (r5c.nutrient_constraints.potassium_mg_max || r5c.nutrient_constraints.sodium_mg_max || r5c.nutrient_constraints.phosphorus_mg_max) {
    const scaleToPatient = prescribed / baseServings;
    const recipeDailyEval = evaluateDailyPlanConstraints({
      daily_items: record.recipe.ingredients.map((ing, idx) => ({
        item_id: `ing_${idx}_${ing.food_id}`,
        meal_id: record.linked_meal_id || 'recipe',
        food_id: ing.food_id,
        raw_weight_g: ing.raw_weight_g * scaleToPatient,
      })),
      patient,
      r5_nutrition_contract: r5c,
      r7_lab_summary: r7Summary,
      foodPool: pool,
    });
    if (recipeDailyEval.hard_limit_violations_en.length > 0 || recipeDailyEval.indeterminate_reasons_en.length > 0) {
      return {
        ok: false,
        reason: [...recipeDailyEval.hard_limit_violations_en, ...recipeDailyEval.indeterminate_reasons_en][0],
      };
    }
  }

  return { ok: true, clinicalContextSignature: liveCtxSig, contentFingerprint };
}

export function authorizeAndApprovePatientRecipe(options: {
  record: R9PatientRecipeRecord;
  clinicianId: string;
  clinicianRole?: string;
  patient: Partial<PatientProfile>;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
  existingHistory?: R9PatientRecipeRecord[];
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}): { ok: true; record: R9PatientRecipeRecord } | { ok: false; reason: string } {
  const { record, clinicianId, clinicianRole } = options;
  const check = validatePatientRecipeAuthorization({
    ...options,
    mode: 'approval',
  });
  if (!check.ok) {
    return { ok: false, reason: check.reason };
  }

  const nowIso = new Date().toISOString();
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
      clinical_context_signature: check.clinicalContextSignature,
      authorized_recipe_fingerprint: check.contentFingerprint,
      reconciliation_status: 'valid',
      stale_reason: undefined,
      include_in_patient_report: true,
      updated_at: nowIso,
    },
  };
}

/**
 * Legacy status-only approval helper — restricted so it CANNOT bypass clinical authorization
 * or produce releasable recipes. Always forces reconciliation/review.
 */
export function approvePatientRecipeSnapshot(
  record: R9PatientRecipeRecord,
  _clinicianId: string
): R9PatientRecipeRecord {
  return {
    ...record,
    status: 'stale_needs_review',
    is_approved: false,
    include_in_patient_report: false,
    reconciliation_status: 'requires_review',
    stale_reason:
      'Legacy status-only approval cannot produce releasable clinical recipes; use authorizeAndApprovePatientRecipe with verified clinician credentials and live context.',
    updated_at: new Date().toISOString(),
  };
}

// ── FINDING IX: TWO-PHASE ATOMIC RECIPE PERSISTENCE & REPLACEMENT LIFECYCLE ──

export interface RecipeStorageAdapter {
  getItem<T = any>(key: string): T | null;
  setItem(key: string, value: any): boolean;
  removeItem(key: string): boolean | void;
}

export interface PendingRecipeTransactionJournal {
  tx_id: string;
  patient_id: string;
  visit_id: string;
  status: 'prepared' | 'recovery_required';
  plan_key: string;
  history_key: string;
  flex_key?: string;
  before: {
    plan: WeeklyDietPlan | null;
    history: R9PatientRecipeRecord[];
    flexible_rx_map?: Record<string, R9FlexiblePrescriptionSnapshot> | null;
  };
  after: {
    plan: WeeklyDietPlan | null;
    history: R9PatientRecipeRecord[];
    flexible_rx_map?: Record<string, R9FlexiblePrescriptionSnapshot> | null;
  };
  reason?: string;
  created_at: string;
}

export const RECIPE_HISTORY_STORAGE_KEY = 'shuddho_recipe_history';
export const FLEXIBLE_RX_STORAGE_KEY = 'shuddho_flexible_rx';
export const PENDING_RECIPE_TX_KEY = 'shuddho_tx_recipe_pending';

export function getWeeklyPlanStorageKey(patientId: string, visitId: string, workspaceId?: string): string {
  return workspaceId
    ? `shuddho_weekly_plan_${patientId}_${visitId}_${workspaceId}`
    : `shuddho_weekly_plan_${patientId}_${visitId}`;
}

export function getRecipeRecoveryFlagKey(patientId: string, visitId: string): string {
  return `shuddho_recipe_recovery_${patientId}_${visitId}`;
}

export function hasUnresolvedRecipeRecoveryState(
  storage: RecipeStorageAdapter,
  patientId?: string,
  visitId?: string
): boolean {
  if (patientId && visitId) {
    const flag = storage.getItem<{ recovery_required?: boolean }>(getRecipeRecoveryFlagKey(patientId, visitId));
    if (flag?.recovery_required === true) return true;
  }
  const journal = storage.getItem<PendingRecipeTransactionJournal>(PENDING_RECIPE_TX_KEY);
  if (journal && journal.status === 'recovery_required') {
    if (!patientId || !visitId || (journal.patient_id === patientId && journal.visit_id === visitId)) {
      return true;
    }
  }
  return false;
}

export function clearRecipeRecoveryState(
  storage: RecipeStorageAdapter,
  patientId: string,
  visitId: string
): boolean {
  storage.removeItem(getRecipeRecoveryFlagKey(patientId, visitId));
  const journal = storage.getItem<PendingRecipeTransactionJournal>(PENDING_RECIPE_TX_KEY);
  if (journal && journal.patient_id === patientId && journal.visit_id === visitId) {
    storage.removeItem(PENDING_RECIPE_TX_KEY);
  }
  return !hasUnresolvedRecipeRecoveryState(storage, patientId, visitId);
}

function rollbackJournaledRecipeTransaction(
  storage: RecipeStorageAdapter,
  journal: PendingRecipeTransactionJournal,
  reason: string
): { rolledBack: boolean; recoveryRequired: boolean } {
  const verifyHistoryRollback = (): boolean => {
    const wrote = storage.setItem(journal.history_key, journal.before.history);
    if (!wrote) return false;
    const rb = storage.getItem<R9PatientRecipeRecord[]>(journal.history_key);
    return Array.isArray(rb) && JSON.stringify(rb) === JSON.stringify(journal.before.history);
  };

  const verifyPlanRollback = (): boolean => {
    if (journal.after.plan === null && journal.before.plan === null) {
      return true;
    }
    if (journal.before.plan !== null) {
      const wrote = storage.setItem(journal.plan_key, journal.before.plan);
      if (!wrote) return false;
      const rb = storage.getItem<WeeklyDietPlan>(journal.plan_key);
      return Boolean(
        rb &&
          rb.plan_id === journal.before.plan.plan_id &&
          rb.version === journal.before.plan.version &&
          computeDietChartSignature(rb) === computeDietChartSignature(journal.before.plan)
      );
    }
    storage.removeItem(journal.plan_key);
    return storage.getItem(journal.plan_key) === null;
  };

  const verifyFlexRollback = (): boolean => {
    if (!journal.flex_key || journal.before.flexible_rx_map === undefined) return true;
    if (journal.before.flexible_rx_map === null) {
      storage.removeItem(journal.flex_key);
      return storage.getItem(journal.flex_key) === null;
    }
    const wrote = storage.setItem(journal.flex_key, journal.before.flexible_rx_map);
    if (!wrote) return false;
    const rb = storage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>(journal.flex_key);
    return Boolean(rb && JSON.stringify(rb) === JSON.stringify(journal.before.flexible_rx_map));
  };

  const hOk = verifyHistoryRollback();
  const pOk = verifyPlanRollback();
  const fOk = verifyFlexRollback();

  if (hOk && pOk && fOk) {
    storage.removeItem(PENDING_RECIPE_TX_KEY);
    storage.removeItem(getRecipeRecoveryFlagKey(journal.patient_id, journal.visit_id));
    return { rolledBack: true, recoveryRequired: false };
  }

  storage.setItem(getRecipeRecoveryFlagKey(journal.patient_id, journal.visit_id), {
    recovery_required: true,
    tx_id: journal.tx_id,
    reason,
    detected_at: new Date().toISOString(),
  });
  storage.setItem(PENDING_RECIPE_TX_KEY, {
    ...journal,
    status: 'recovery_required',
    reason,
  });
  return { rolledBack: false, recoveryRequired: true };
}

export function recoverPendingRecipeTransaction(
  storage: RecipeStorageAdapter,
  patientId?: string,
  visitId?: string
): {
  recovered: boolean;
  recoveredForActiveContext: boolean;
  recoveryRequired: boolean;
  restoredPlan?: WeeklyDietPlan | null;
  restoredHistory?: R9PatientRecipeRecord[];
  restoredFlexibleRxMap?: Record<string, R9FlexiblePrescriptionSnapshot> | null;
  error?: string;
} {
  const journal = storage.getItem<PendingRecipeTransactionJournal>(PENDING_RECIPE_TX_KEY);
  if (!journal) {
    const blocked = hasUnresolvedRecipeRecoveryState(storage, patientId, visitId);
    return {
      recovered: false,
      recoveredForActiveContext: false,
      recoveryRequired: blocked,
      error: blocked ? 'Unresolved recipe persistence recovery state detected.' : undefined,
    };
  }

  const matchesActiveContext = Boolean(
    (!patientId && !visitId) ||
    (patientId && visitId && journal.patient_id === patientId && journal.visit_id === visitId)
  );

  if (journal.status === 'recovery_required') {
    return {
      recovered: false,
      recoveredForActiveContext: false,
      recoveryRequired: matchesActiveContext,
      error: matchesActiveContext ? journal.reason || 'Unresolved recipe persistence recovery state detected.' : undefined,
    };
  }

  if (journal.status === 'prepared') {
    // E07: Check if the commit ACTUALLY succeeded cleanly across all storage keys and only the trailing marker cleanup failed!
    const livePlan = journal.after.plan ? storage.getItem<WeeklyDietPlan>(journal.plan_key) : null;
    const liveHist = storage.getItem<R9PatientRecipeRecord[]>(journal.history_key);
    const liveFlex = journal.flex_key ? storage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>(journal.flex_key) : undefined;
    const afterPlanOk = journal.after.plan === null || Boolean(
      livePlan &&
      livePlan.plan_id === journal.after.plan.plan_id &&
      livePlan.version === journal.after.plan.version &&
      computeDietChartSignature(livePlan) === computeDietChartSignature(journal.after.plan)
    );
    const afterHistOk = Array.isArray(liveHist) && JSON.stringify(liveHist) === JSON.stringify(journal.after.history);
    const afterFlexOk = !journal.flex_key || JSON.stringify(liveFlex) === JSON.stringify(journal.after.flexible_rx_map);

    if (afterPlanOk && afterHistOk && afterFlexOk) {
      storage.removeItem(PENDING_RECIPE_TX_KEY);
      storage.removeItem(getRecipeRecoveryFlagKey(journal.patient_id, journal.visit_id));
      return {
        recovered: true,
        recoveredForActiveContext: matchesActiveContext,
        recoveryRequired: false,
        restoredPlan: matchesActiveContext ? (livePlan || null) : undefined,
        restoredHistory: matchesActiveContext ? (liveHist || []) : undefined,
        restoredFlexibleRxMap: matchesActiveContext ? (liveFlex ?? null) : undefined,
      };
    }
  }

  const rb = rollbackJournaledRecipeTransaction(storage, journal, 'Crash/reload recovery of pending recipe transaction');
  if (rb.rolledBack) {
    // W09-B Strict (patientId, visitId) isolation: recover another patient/visit's journal to STORAGE ONLY, never inject into active React workspace state!
    if (!matchesActiveContext) {
      return {
        recovered: true,
        recoveredForActiveContext: false,
        recoveryRequired: hasUnresolvedRecipeRecoveryState(storage, patientId, visitId),
      };
    }
    return {
      recovered: true,
      recoveredForActiveContext: true,
      recoveryRequired: false,
      restoredPlan:
        journal.before.plan && journal.before.plan.patient_id === journal.patient_id
          ? journal.before.plan
          : null,
      restoredHistory: journal.before.history,
      restoredFlexibleRxMap: journal.before.flexible_rx_map ?? null,
    };
  }

  return {
    recovered: false,
    recoveredForActiveContext: false,
    recoveryRequired: matchesActiveContext || hasUnresolvedRecipeRecoveryState(storage, patientId, visitId),
    error: matchesActiveContext
      ? 'Pending recipe transaction could not be rolled back safely on startup; clinician recovery required.'
      : undefined,
  };
}

export function executeAtomicRecipeApplicationTransaction(options: {
  storage: RecipeStorageAdapter;
  patientId: string;
  visitId: string;
  nextPlan: WeeklyDietPlan | null;
  nextHistory: R9PatientRecipeRecord[];
  expectedRecordId: string;
  nextFlexibleRxMap?: Record<string, R9FlexiblePrescriptionSnapshot> | null;
  txId?: string;
}):
  | {
      ok: true;
      txId: string;
      committedPlan: WeeklyDietPlan | null;
      committedHistory: R9PatientRecipeRecord[];
      committedFlexibleRxMap: Record<string, R9FlexiblePrescriptionSnapshot> | null;
    }
  | {
      ok: false;
      txId: string;
      rolledBack: boolean;
      recoveryRequired: boolean;
      error: string;
    } {
  const { storage, patientId, visitId, nextPlan, nextHistory, expectedRecordId, nextFlexibleRxMap } = options;
  const txId = options.txId || `tx_recipe_${Date.now()}`;

  if (hasUnresolvedRecipeRecoveryState(storage, patientId, visitId)) {
    return {
      ok: false,
      txId,
      rolledBack: false,
      recoveryRequired: true,
      error: 'Recovery required from an earlier incomplete recipe transaction; release and recipe writes are blocked.',
    };
  }

  const planKey = getWeeklyPlanStorageKey(patientId, visitId, nextPlan?.workspace_id);
  const beforePlan = storage.getItem<WeeklyDietPlan>(planKey);
  const beforeHistory = storage.getItem<R9PatientRecipeRecord[]>(RECIPE_HISTORY_STORAGE_KEY) || [];
  const beforeFlexMap = nextFlexibleRxMap
    ? storage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>(FLEXIBLE_RX_STORAGE_KEY) || {}
    : undefined;

  const journal: PendingRecipeTransactionJournal = {
    tx_id: txId,
    patient_id: patientId,
    visit_id: visitId,
    status: 'prepared',
    plan_key: planKey,
    history_key: RECIPE_HISTORY_STORAGE_KEY,
    flex_key: nextFlexibleRxMap ? FLEXIBLE_RX_STORAGE_KEY : undefined,
    before: {
      plan: beforePlan ? JSON.parse(JSON.stringify(beforePlan)) : null,
      history: JSON.parse(JSON.stringify(beforeHistory)),
      flexible_rx_map: beforeFlexMap !== undefined ? JSON.parse(JSON.stringify(beforeFlexMap)) : undefined,
    },
    after: {
      plan: nextPlan ? JSON.parse(JSON.stringify(nextPlan)) : null,
      history: JSON.parse(JSON.stringify(nextHistory)),
      flexible_rx_map: nextFlexibleRxMap ? JSON.parse(JSON.stringify(nextFlexibleRxMap)) : undefined,
    },
    created_at: new Date().toISOString(),
  };

  const journalWrote = storage.setItem(PENDING_RECIPE_TX_KEY, journal);
  const journalRb = journalWrote ? storage.getItem<PendingRecipeTransactionJournal>(PENDING_RECIPE_TX_KEY) : null;
  if (!journalWrote || !journalRb || journalRb.tx_id !== txId) {
    storage.removeItem(PENDING_RECIPE_TX_KEY);
    return {
      ok: false,
      txId,
      rolledBack: true,
      recoveryRequired: false,
      error: 'Failed to prepare durable atomic recipe transaction journal.',
    };
  }

  if (nextPlan !== null) {
    const planWrote = storage.setItem(planKey, nextPlan);
    const rbPlan = planWrote ? storage.getItem<WeeklyDietPlan>(planKey) : null;
    const planMatches = Boolean(
      rbPlan &&
        rbPlan.plan_id === nextPlan.plan_id &&
        rbPlan.version === nextPlan.version &&
        rbPlan.updated_at === nextPlan.updated_at &&
        computeDietChartSignature(rbPlan) === computeDietChartSignature(nextPlan)
    );
    if (!planWrote || !planMatches) {
      const rb = rollbackJournaledRecipeTransaction(storage, journal, 'Weekly Diet Plan persistence verification failed.');
      return {
        ok: false,
        txId,
        rolledBack: rb.rolledBack,
        recoveryRequired: rb.recoveryRequired,
        error: rb.recoveryRequired
          ? 'CRITICAL PERSISTENCE FAILURE: Weekly Diet Plan write failed and rollback verification failed. Clinician recovery required.'
          : 'Failed to persist updated Weekly Diet Plan cleanly; transaction rolled back.',
      };
    }
  }

  const histWrote = storage.setItem(RECIPE_HISTORY_STORAGE_KEY, nextHistory);
  const rbHist = histWrote ? storage.getItem<R9PatientRecipeRecord[]>(RECIPE_HISTORY_STORAGE_KEY) : null;
  const expectedRec = nextHistory.find(r => r.history_id === expectedRecordId && r.patient_id === patientId && r.visit_id === visitId);
  const histMatches = Boolean(
    Array.isArray(rbHist) &&
      JSON.stringify(rbHist) === JSON.stringify(nextHistory) &&
      expectedRec &&
      rbHist.some(
        r =>
          r.history_id === expectedRecordId &&
          r.recipe_version === expectedRec.recipe_version &&
          r.authorized_recipe_fingerprint === expectedRec.authorized_recipe_fingerprint &&
          r.linked_meal_id === expectedRec.linked_meal_id
      )
  );
  if (!histWrote || !histMatches) {
    const rb = rollbackJournaledRecipeTransaction(storage, journal, 'Patient Recipe History persistence verification failed.');
    return {
      ok: false,
      txId,
      rolledBack: rb.rolledBack,
      recoveryRequired: rb.recoveryRequired,
      error: rb.recoveryRequired
        ? 'CRITICAL PERSISTENCE FAILURE: Patient Recipe History write failed and rollback verification failed. Clinician recovery required.'
        : 'Failed to persist Patient Recipe History cleanly; Diet Plan & Recipe transaction rolled back atomically.',
    };
  }

  if (nextFlexibleRxMap) {
    const flexWrote = storage.setItem(FLEXIBLE_RX_STORAGE_KEY, nextFlexibleRxMap);
    const rbFlex = flexWrote ? storage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>(FLEXIBLE_RX_STORAGE_KEY) : null;
    if (!flexWrote || !rbFlex || JSON.stringify(rbFlex) !== JSON.stringify(nextFlexibleRxMap)) {
      const rb = rollbackJournaledRecipeTransaction(storage, journal, 'Flexible Prescription invalidation persistence failed.');
      return {
        ok: false,
        txId,
        rolledBack: rb.rolledBack,
        recoveryRequired: rb.recoveryRequired,
        error: rb.recoveryRequired
          ? 'CRITICAL PERSISTENCE FAILURE: Flexible Prescription invalidation failed and rollback verification failed. Clinician recovery required.'
          : 'Failed to persist Flexible Prescription invalidation; recipe transaction rolled back atomically.',
      };
    }
  }

  storage.removeItem(PENDING_RECIPE_TX_KEY);
  return {
    ok: true,
    txId,
    committedPlan: nextPlan,
    committedHistory: nextHistory,
    committedFlexibleRxMap: nextFlexibleRxMap || null,
  };
}

/**
 * Rebinds verified approved recipes when genuine clinician Diet Plan approval advances
 * plan version without changing underlying diet composition/portions, while preserving
 * immutable original_plan_id/original_plan_version & leaving other visits untouched.
 */
export function reconcileApprovedRecipesOnPlanApproval(options: {
  records: R9PatientRecipeRecord[];
  patientId: string;
  visitId: string;
  previousPlanVersion: number;
  approvedPlan: WeeklyDietPlan;
  patient?: Partial<PatientProfile>;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
  trafficLight?: TrafficLightResult;
  foodPool?: FoodItem[];
}): {
  updatedRecords: R9PatientRecipeRecord[];
  reboundCount: number;
  staledCount: number;
} {
  const {
    records,
    patientId,
    visitId,
    previousPlanVersion,
    approvedPlan,
    patient,
    flexiblePrescription,
    r5Contract,
    r7LabSummary,
    trafficLight,
    foodPool,
  } = options;
  const approvedSig = computeDietChartSignature(approvedPlan);
  const nowIso = new Date().toISOString();
  let reboundCount = 0;
  let staledCount = 0;

  const updatedRecords = records.map(rec => {
    if (rec.patient_id !== patientId || rec.visit_id !== visitId || rec.plan_id !== approvedPlan.plan_id) {
      return rec;
    }
    if (rec.status === 'archived' || rec.status === 'stale_needs_review') {
      return rec;
    }

    const sigMatches = rec.source_diet_signature === approvedSig;
    if (rec.status === 'draft') {
      if (!sigMatches) {
        staledCount += 1;
        return {
          ...rec,
          status: 'stale_needs_review' as const,
          is_approved: false,
          reconciliation_status: 'requires_review' as const,
          stale_reason: 'Diet plan composition changed prior to approval; recipe draft requires clinician review.',
          updated_at: nowIso,
        };
      }
      return rec;
    }

    if (rec.status === 'approved' && rec.is_approved) {
      if (!sigMatches) {
        staledCount += 1;
        return {
          ...rec,
          status: 'stale_needs_review' as const,
          is_approved: false,
          reconciliation_status: 'requires_review' as const,
          stale_reason: 'Diet plan composition changed before approval; previously approved recipe requires clinician re-review.',
          updated_at: nowIso,
        };
      }

      if (rec.plan_version === approvedPlan.version) {
        return rec;
      }

      if (rec.plan_version === previousPlanVersion) {
        const expectedFp = computeRecipeContentFingerprint(rec);
        const hasValidFp = Boolean(rec.authorized_recipe_fingerprint && rec.authorized_recipe_fingerprint === expectedFp);
        const hasReplaceProvenance =
          rec.allocation_mode !== 'replace_meal_items' ||
          Boolean(
            rec.original_plan_id &&
              typeof rec.original_plan_version === 'number' &&
              Array.isArray(rec.original_source_items_snapshot) &&
              rec.original_source_items_snapshot.length > 0 &&
              rec.resulting_recipe_item_id
          );
        const reboundCandidate: R9PatientRecipeRecord = {
          ...rec,
          plan_version: approvedPlan.version,
          updated_at: nowIso,
        };
        const authValid = patient
          ? validatePatientRecipeAuthorization({
              mode: 'report_projection',
              record: reboundCandidate,
              patient,
              visitId,
              weeklyDietPlan: approvedPlan,
              flexiblePrescription,
              existingHistory: records,
              r5Contract,
              r7LabSummary,
              trafficLight,
              foodPool,
            }).ok
          : true;

        if (hasValidFp && hasReplaceProvenance && authValid) {
          reboundCount += 1;
          return reboundCandidate;
        }

        staledCount += 1;
        return {
          ...rec,
          status: 'stale_needs_review' as const,
          is_approved: false,
          reconciliation_status: 'requires_review' as const,
          stale_reason: 'Approved recipe failed rebinding verification against newly approved Diet Plan.',
          updated_at: nowIso,
        };
      }

      staledCount += 1;
      return {
        ...rec,
        status: 'stale_needs_review' as const,
        is_approved: false,
        reconciliation_status: 'requires_review' as const,
        stale_reason: `Recipe bound to superseded plan v${rec.plan_version} prior to v${approvedPlan.version} approval.`,
        updated_at: nowIso,
      };
    }

    return rec;
  });

  return { updatedRecords, reboundCount, staledCount };
}
