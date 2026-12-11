/**
 * SHUDDHO Phase R18 — Stage E: Post-Rounding Feasibility Validator
 * Revalidates ACTUAL final displayed rounded food quantities across every meal,
 * every day, and the whole week. Preserves measured vs estimated vs unknown
 * provenance and never uses weekly averages to hide a daily or meal violation.
 */

import priceSnapshotData from '../../data/r9/priceSnapshot.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R9PatientVisitConfig, R9PriceSnapshot } from '../../types/r9Affordability';
import type {
  R18CompiledConstraints,
  R18FeasibilityStatus,
  R18HardConstraintViolation,
  R18OptimizationCandidate,
  R18OptimizationContract,
} from '../../types/r18PrecisionOptimization';
import { aggregateMealItemsNutrients, resolveR8NutrientId, fn05PortionPresentation } from '../r8/foodFoundation';
import { checkBound, convertKnownUnit, validRecipeBasis, mealSlotProblems, validNonnegative } from '../clinicalCorrection/constraintAudit';
import { calculateWeeklyPlanMarketCost } from '../r9/affordabilityOptimizer';

const PRICE_SNAPSHOT: R9PriceSnapshot = {
  baseline_tiers: [],
  historical_series: [],
  commodity_mappings: [],
  manual_overrides: [],
  sync_sources: [],
  observations: [],
  ...(priceSnapshotData as unknown as Partial<R9PriceSnapshot>),
} as R9PriceSnapshot;

export function validateOptimizationCandidateFeasibility(params: {
  candidatePlan: WeeklyDietPlan;
  contract: R18OptimizationContract;
  compiled: R18CompiledConstraints;
  patient: PatientProfile;
  r9Config?: R9PatientVisitConfig | null;
  foods: FoodItem[];
}): {
  feasibility_status: R18FeasibilityStatus;
  violations: R18HardConstraintViolation[];
  indeterminate_ceilings: string[];
  calculated_exposure: R18OptimizationCandidate['calculated_exposure'];
  estimated_weekly_cost_bdt: number | null;
  cost_provenance: R18OptimizationCandidate['cost_provenance'];
  missing_price_food_count: number;
  target_deviations: R18OptimizationCandidate['target_deviations'];
} {
  const { candidatePlan, contract, compiled, patient, r9Config, foods } = params;
  const violations: R18HardConstraintViolation[] = [...compiled.pre_search_infeasibilities];
  const indeterminateCeilings = new Set<string>();
  const canonicalFoodMap = new Map(foods.map(f => [f.id, f]));
  if (!candidatePlan.days?.length) indeterminateCeilings.add('empty_plan');
  if (candidatePlan.patient_id !== contract.patient_id || candidatePlan.visit_id !== contract.visit_id || patient.id !== contract.patient_id || compiled.patient_id !== contract.patient_id || compiled.visit_id !== contract.visit_id) indeterminateCeilings.add('plan_scope_mismatch');
  const canonicalId = (id: string) => id === 'energy_kcal' ? 'energy' : resolveR8NutrientId(id);
  const mealSpecs = Object.entries(contract.meal_carb_constraints || {});
  const requiredMealSlots = mealSpecs.filter(([,m])=>m.required_meal_occasion || (m.min_g != null && m.min_g > 0)).map(([slot])=>slot);
  const constrainedMealSlots = mealSpecs.filter(([,m])=>m.min_g != null || m.max_g != null || m.required_meal_occasion).map(([slot])=>slot);
  const nutrientIds = [...new Set(['energy','protein','available_carbohydrate','total_fat','potassium','phosphorus','sodium', ...Object.keys(compiled.daily_nutrient_max).map(canonicalId), ...Object.keys(compiled.daily_nutrient_min).map(canonicalId)])];
  const seenDays = new Set<number>();
  const addBoundViolation = (code: string, scope: 'day' | 'meal', scopeId: string, nutrient: string, actual: number, limit: number, unit: string, direction: 'min'|'max') => violations.push({
    code, scope, scope_id: scopeId, nutrient_or_rule: nutrient, actual_value: actual, limit_value: limit, unit,
    explanation_en: `${scopeId}: ${nutrient} (${actual} ${unit}) ${direction === 'max' ? 'exceeds' : 'falls below'} the compiled ${direction} (${limit} ${unit}).`,
    explanation_bn: `${scopeId}: ${nutrient} (${actual} ${unit}) নির্ধারিত ${direction === 'max' ? 'সর্বোচ্চ' : 'ন্যূনতম'} সীমা (${limit} ${unit}) মানছে না।`,
    suggested_clinician_action_en: 'Reconcile clinical bounds and revise the actual food portions; do not relax constraints automatically.',
    suggested_clinician_action_bn: 'ক্লিনিক্যাল সীমা যাচাই করে খাবারের পরিমাণ সংশোধন করুন।'
  });

  const dailyK: R18OptimizationCandidate['calculated_exposure']['daily_potassium_measured_vs_estimated_mg'] = [];
  const dailyP: R18OptimizationCandidate['calculated_exposure']['daily_phosphorus_measured_vs_estimated_mg'] = [];
  const dailyNa: R18OptimizationCandidate['calculated_exposure']['daily_sodium_measured_vs_estimated_mg'] = [];

  let totalKcal = 0, totalProtein = 0, totalCarbs = 0, totalFat = 0;
  for (const day of candidatePlan.days || []) {
    const dayId = `day_${day.day_number}`;
    if (seenDays.has(day.day_number) || !Number.isInteger(day.day_number) || day.day_number < 1) indeterminateCeilings.add(`invalid_day_identity:${dayId}`);
    seenDays.add(day.day_number);
    if (!day.meals.length || !day.meals.some(m=>m.items.length)) indeterminateCeilings.add(`empty_day:${dayId}`);
    for (const problem of mealSlotProblems(day.meals.map(m=>m.meal_type), constrainedMealSlots, requiredMealSlots)) indeterminateCeilings.add(`${dayId}:${problem}`);
    const allDayItems = day.meals.flatMap(m => m.items);
    for (const meal of day.meals) {
      const scopeId = `${dayId}_${meal.meal_type}`;
      for (const item of meal.items) {
        const recipe = Boolean(item.is_recipe_item || item.recipe_reference);
        const ref = item.recipe_reference;
        if (recipe && !validRecipeBasis(ref)) indeterminateCeilings.add(`recipe_basis:${item.food_id}`);
        if (!recipe && (!validNonnegative(item.raw_weight_g) || item.raw_weight_g === 0)) indeterminateCeilings.add(`invalid_portion:${item.food_id}`);
        const ingredients = Array.isArray(ref?.ingredients_snapshot) ? ref.ingredients_snapshot.filter(ing=>ing && typeof ing.food_id==='string') : [];
        const ids = recipe ? [item.food_id, ...ingredients.map(ing=>ing.food_id)] : [item.food_id];
        for (const id of ids) {
          // A recipe wrapper is not a canonical food; every actual ingredient is.
          if (!recipe || id !== item.food_id || ingredients.some(ing=>ing.food_id===id)) {
            const food = canonicalFoodMap.get(id);
            if(food&&!recipe&&!fn05PortionPresentation(food,item.raw_weight_g).known)indeterminateCeilings.add(`portion_basis:${id}:${scopeId}`);
            if (!food || food.review_status === 'unreviewed_import' || food.review_status === 'flagged_for_review') indeterminateCeilings.add(`food_review:${id}`);
          }
          if (compiled.excluded_food_ids.has(id)) violations.push({
            code:'EXCLUDED_FOOD_IN_CANDIDATE', scope:'meal', scope_id:scopeId, nutrient_or_rule:id,
            explanation_en:`Excluded food or recipe ingredient ${id} in ${scopeId}.`, explanation_bn:`${scopeId}-এ নিষিদ্ধ খাবার বা রেসিপির উপাদান ${id} রয়েছে।`,
            suggested_clinician_action_en:'Remove the excluded ingredient or replace the recipe.', suggested_clinician_action_bn:'নিষিদ্ধ উপাদান বা রেসিপি পরিবর্তন করুন।'
          });
        }
      }
      const carbMax = compiled.meal_carb_max_g[meal.meal_type];
      const carbMin = contract.meal_carb_constraints?.[meal.meal_type]?.min_g;
      if (carbMax !== undefined || carbMin != null) {
        const carb = aggregateMealItemsNutrients(meal.items, ['available_carbohydrate'], foods).available_carbohydrate;
        for (const [direction,limit] of [['min',carbMin],['max',carbMax]] as const) {
          if (limit == null) continue;
          const result = checkBound({subtotal:carb,bound:{limit,unit:'g'},direction});
          if (result.status === 'review_required') indeterminateCeilings.add(`meal_carbs:${day.day_number}:${meal.meal_type}`);
          else if (result.status === 'violated') addBoundViolation(direction==='max'?'MEAL_CARB_CEILING_EXCEEDED':'MEAL_CARB_MINIMUM_NOT_MET','meal',scopeId,'carbohydrates_g',result.actual!,limit,'g',direction);
        }
      }
    }
    const dayAgg = aggregateMealItemsNutrients(allDayItems, nutrientIds, foods);
    for (const id of ['energy','protein','available_carbohydrate','total_fat']) {
      const sub=dayAgg[id];
      if (!sub || sub.is_incomplete || sub.total_foods_count===0) indeterminateCeilings.add(`core_nutrient_incomplete:${id}:${dayId}`);
    }
    // Use recalculated known food subtotals, not cached plan summaries, for reported averages.
    totalKcal += dayAgg.energy?.known_total ?? 0;
    totalProtein += dayAgg.protein?.known_total ?? 0;
    totalCarbs += dayAgg.available_carbohydrate?.known_total ?? 0;
    totalFat += dayAgg.total_fat?.known_total ?? 0;
    // All clinical bounds are checked. Missing/estimated/unsupported data never imply compliance.
    for (const [direction, specs] of [['min',compiled.daily_nutrient_min],['max',compiled.daily_nutrient_max]] as const) {
      for (const [nid,bound] of Object.entries(specs)) {
        const cid = canonicalId(nid);
        const bucket = dayAgg[cid];
        let extra = 0;
        let extraUncertain = direction === 'max' && contract.supplement_exposure_summary.incomplete_items_count > 0;
        if (direction === 'max') for (const [key,amount] of Object.entries(contract.supplement_exposure_summary.supplemental_totals_by_nutrient || {})) {
          if (canonicalId(key) !== cid) continue;
          if (!validNonnegative(amount)) { extraUncertain = true; continue; }
          if (amount === 0) continue;
          // R7 totals can include proposed/period-averaged products. Keep such exposure review-required even when units match.
          extraUncertain = true;
          const converted = convertKnownUnit(amount,contract.supplement_exposure_summary.supplemental_units_by_nutrient?.[key] || '',bound.unit);
          if (converted !== null) extra += converted;
        }
        const result = checkBound({subtotal:bucket,bound,direction,extraExposure:extra,extraUncertain});
        if (result.status === 'review_required') indeterminateCeilings.add(`${cid}:${dayId}`);
        else if (result.status === 'violated') {
          const code = direction==='min' && cid==='energy'?'DAILY_ENERGY_BELOW_BMR_FLOOR':direction==='max'&&cid==='protein'?'DAILY_PROTEIN_CEILING_EXCEEDED':`DAILY_${nid.toUpperCase()}_${direction==='max'?'EXCEEDED':'MINIMUM_NOT_MET'}`;
          addBoundViolation(code,'day',dayId,nid,result.actual!,bound.limit,bound.unit,direction);
        }
      }
    }
    for (const [nid,target] of [['potassium',dailyK],['phosphorus',dailyP],['sodium',dailyNa]] as const) {
      const bucket = dayAgg[nid]; const foodTotal = bucket?.known_total ?? 0;
      const mixed = Boolean(bucket?.estimated_food_ids?.length);
      const supp = contract.supplement_exposure_summary.supplemental_totals_by_nutrient[nid] ?? 0;
      const converted = convertKnownUnit(supp,contract.supplement_exposure_summary.supplemental_units_by_nutrient?.[nid] || '', 'mg');
      target.push({day:day.day_number, measured:mixed?0:foodTotal, estimated:(mixed?foodTotal:0)+(converted??0), unknown_count:(bucket?.missing_food_ids?.length ?? 0)+(supp!==0&&converted===null?1:0)});
    }
  }
  if (contract.supplement_exposure_summary.ul_exceeded_nutrients.length) indeterminateCeilings.add('supplement_ul_requires_review');

  if (compiled.fluid_limit_ml != null) indeterminateCeilings.add('fluid_exposure_requires_independent_verification');
  // Weekly averages (NEVER hide daily/meal violations checked above!)
  const numDays = Math.max(1, candidatePlan.days?.length || 1);
  const avgKcal = Math.round(totalKcal / numDays);
  const avgProtein = Math.round(totalProtein / numDays * 10) / 10;
  const avgCarbs = Math.round(totalCarbs / numDays * 10) / 10;
  const avgFat = Math.round(totalFat / numDays * 10) / 10;

  // R9 Market cost calculation (missing prices never 0)
  const costSummary = calculateWeeklyPlanMarketCost({
    plan: candidatePlan,
    division: (r9Config as any)?.market_profile || 'dhaka_urban',
    snapshot: PRICE_SNAPSHOT,
    foodPool: foods,
    clinician_local_prices: (r9Config as any)?.clinician_local_prices,
  });
  const missingPriceCnt = costSummary.unique_unpriced_food_ids?.length ?? 0;
  const weeklyCostBdt =
    missingPriceCnt > 0 && costSummary.total_weekly_known_cost_bdt === 0
      ? null
      : costSummary.total_weekly_known_cost_bdt > 0
        ? Math.round(costSummary.total_weekly_known_cost_bdt * 100) / 100
        : null;
  const costProvenance: R18OptimizationCandidate['cost_provenance'] =
    missingPriceCnt > 0
      ? 'incomplete_missing_prices'
      : costSummary.priced_item_count === costSummary.total_item_count
        ? 'verified_current'
        : 'estimated_mixed';

  // Target deviations
  const targetKcal = patient.calculated?.target_calories;
  const targetProt = patient.calculated?.target_protein_g;
  const kcalPctDiff =
    typeof targetKcal === 'number' && targetKcal > 0
      ? Math.round(((avgKcal - targetKcal) / targetKcal) * 1000) / 10
      : null;
  const protPctDiff =
    typeof targetProt === 'number' && targetProt > 0
      ? Math.round(((avgProtein - targetProt) / targetProt) * 1000) / 10
      : null;

  // Determine exact feasibility status
  let feasibility: R18FeasibilityStatus = 'feasible_verified';
  if (violations.length > 0) {
    feasibility = 'infeasible_hard_constraints';
  } else if (compiled.missing_essential_authorizations.length > 0 || contract.r16_uncertainties.some(u => u.resolution_status === 'unresolved' && u.prevents_hard_constraint_verification)) {
    feasibility = 'insufficient_information';
  } else if (indeterminateCeilings.size > 0 || contract.r17_conflicts.some(c => c.resolution_status === 'unresolved_review_required')) {
    feasibility = 'conditional_review_required';
  } else if (contract.nutrient_priorities.some(p => p.priority_category === 'monitoring_required')) {
    feasibility = 'feasible_with_monitoring';
  }

  return {
    feasibility_status: feasibility,
    violations,
    indeterminate_ceilings: Array.from(indeterminateCeilings),
    calculated_exposure: {
      avg_daily_kcal: avgKcal,
      avg_daily_protein_g: avgProtein,
      avg_daily_carbs_g: avgCarbs,
      avg_daily_fat_g: avgFat,
      daily_potassium_measured_vs_estimated_mg: dailyK,
      daily_phosphorus_measured_vs_estimated_mg: dailyP,
      daily_sodium_measured_vs_estimated_mg: dailyNa,
    },
    estimated_weekly_cost_bdt: weeklyCostBdt,
    cost_provenance: costProvenance,
    missing_price_food_count: missingPriceCnt,
    target_deviations: {
      kcal_pct_diff: kcalPctDiff,
      protein_pct_diff: protPctDiff,
    },
  };
}
