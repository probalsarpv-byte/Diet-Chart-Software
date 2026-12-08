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
import { aggregateMealItemsNutrients } from '../r8/foodFoundation';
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

  const dailyK: R18OptimizationCandidate['calculated_exposure']['daily_potassium_measured_vs_estimated_mg'] = [];
  const dailyP: R18OptimizationCandidate['calculated_exposure']['daily_phosphorus_measured_vs_estimated_mg'] = [];
  const dailyNa: R18OptimizationCandidate['calculated_exposure']['daily_sodium_measured_vs_estimated_mg'] = [];

  for (const day of candidatePlan.days || []) {
    const allDayItems = day.meals.flatMap(m => m.items);

    // 1. Food exclusion & allergy check
    for (const meal of day.meals) {
      for (const item of meal.items) {
        const canonical = canonicalFoodMap.get(item.food_id);
        if (!item.is_recipe_item && !item.recipe_reference && (!canonical || canonical.review_status === 'unreviewed_import' || canonical.review_status === 'flagged_for_review')) indeterminateCeilings.add(`food_review:${item.food_id}`);
        if (compiled.excluded_food_ids.has(item.food_id)) {
          violations.push({
            code: 'EXCLUDED_FOOD_IN_CANDIDATE',
            scope: 'meal',
            scope_id: `day_${day.day_number}_${meal.meal_type}`,
            nutrient_or_rule: item.food_id,
            explanation_en: `Excluded/allergic food ${item.food_name_en} appeared in day ${day.day_number} ${meal.title_en}.`,
            explanation_bn: `নিষিদ্ধ/অ্যালার্জিক খাবার ${item.food_name_bn} দিন ${day.day_number}-এ রয়েছে।`,
            suggested_clinician_action_en: 'Remove or unlock the excluded item.',
            suggested_clinician_action_bn: 'নিষিদ্ধ খাবারটি সরিয়ে ফেলুন।',
          });
        }
      }

      // 2. Meal-level carbohydrate ceiling check
      const mealCarbCap = compiled.meal_carb_max_g[meal.meal_type];
      if (mealCarbCap !== undefined) {
        const carb = aggregateMealItemsNutrients(meal.items, ['available_carbohydrate'], foods).available_carbohydrate;
        const mealCarbActual = carb?.known_total ?? 0;
        if (!carb || carb.is_incomplete || (carb.estimated_food_ids?.length || 0) > 0) indeterminateCeilings.add(`meal_carbs:${day.day_number}:${meal.meal_type}`);
        if (mealCarbActual > mealCarbCap) {
          violations.push({
            code: 'MEAL_CARB_CEILING_EXCEEDED',
            scope: 'meal',
            scope_id: `day_${day.day_number}_${meal.meal_type}`,
            nutrient_or_rule: 'carbohydrates_g',
            actual_value: Math.round(mealCarbActual * 10) / 10,
            limit_value: mealCarbCap,
            unit: 'g',
            explanation_en: `Day ${day.day_number} ${meal.title_en} carbs (${Math.round(mealCarbActual * 10) / 10}g) exceed authorized meal ceiling (${mealCarbCap}g).`,
            explanation_bn: `দিন ${day.day_number} ${meal.title_bn}-এ শর্করা (${Math.round(mealCarbActual)} গ্রাম) নির্ধারিত সীমার (${mealCarbCap} গ্রাম) চেয়ে বেশি।`,
            suggested_clinician_action_en: 'Reduce staple carbohydrate portion in this meal.',
            suggested_clinician_action_bn: 'এই বেলার শর্করার পরিমাণ কমান।',
          });
        }
      }
    }

    // 3. Daily nutrient ceiling checks (using R8 aggregateMealItemsNutrients on actual rounded weights + recipes)
    const dayAgg = aggregateMealItemsNutrients(allDayItems, ['potassium', 'phosphorus', 'sodium'], foods);
    const checkDailyMax = (nutrientKey: string, limitSpec: { limit: number; unit: string } | undefined) => {
      const bucket = dayAgg[nutrientKey];
      const measured = bucket?.known_total ?? 0;
      const estimated = contract.supplement_exposure_summary.supplemental_totals_by_nutrient[nutrientKey] ?? 0;
      const unknownCnt = bucket?.missing_food_ids?.length ?? 0;
      const totalKnownPlusEst = measured + estimated;

      if (nutrientKey === 'potassium') dailyK.push({ day: day.day_number, measured, estimated, unknown_count: unknownCnt });
      if (nutrientKey === 'phosphorus') dailyP.push({ day: day.day_number, measured, estimated, unknown_count: unknownCnt });
      if (nutrientKey === 'sodium') dailyNa.push({ day: day.day_number, measured, estimated, unknown_count: unknownCnt });

      if (!limitSpec) return;

      if (totalKnownPlusEst > limitSpec.limit) {
        violations.push({
          code: `DAILY_${nutrientKey.toUpperCase()}_EXCEEDED`,
          scope: 'day',
          scope_id: `day_${day.day_number}`,
          nutrient_or_rule: nutrientKey,
          actual_value: Math.round(totalKnownPlusEst * 10) / 10,
          limit_value: limitSpec.limit,
          unit: limitSpec.unit,
          explanation_en: `Day ${day.day_number} ${nutrientKey} (${Math.round(totalKnownPlusEst)} ${limitSpec.unit}) exceeds authorized daily ceiling (${limitSpec.limit} ${limitSpec.unit}).`,
          explanation_bn: `দিন ${day.day_number}-এ ${nutrientKey} অনুমোদিত দৈনিক সীমা (${limitSpec.limit}) অতিক্রম করেছে।`,
          suggested_clinician_action_en: `Reduce high-${nutrientKey} foods or revise authorized limit.`,
          suggested_clinician_action_bn: `উচ্চ-${nutrientKey} যুক্ত খাবার কমান।`,
        });
      } else if (unknownCnt > 0 || estimated > 0 || (bucket?.estimated_food_ids?.length || 0) > 0) {
        indeterminateCeilings.add(`${nutrientKey}:day_${day.day_number}`);
      }
    };

    checkDailyMax('potassium', compiled.daily_nutrient_max.potassium);
    checkDailyMax('phosphorus', compiled.daily_nutrient_max.phosphorus);
    checkDailyMax('sodium', compiled.daily_nutrient_max.sodium);

    // 4. Daily energy BMR floor check
    const energyMin = compiled.daily_nutrient_min.energy_kcal;
    const energy = aggregateMealItemsNutrients(allDayItems, ['energy'], foods).energy;
    const dayCal = energy?.known_total ?? 0;
    if (energyMin && (!energy || energy.is_incomplete)) indeterminateCeilings.add(`energy:day_${day.day_number}`);
    if (energyMin && dayCal < energyMin.limit) {
      violations.push({
        code: 'DAILY_ENERGY_BELOW_BMR_FLOOR',
        scope: 'day',
        scope_id: `day_${day.day_number}`,
        nutrient_or_rule: 'energy_kcal',
        actual_value: dayCal,
        limit_value: energyMin.limit,
        unit: 'kcal',
        explanation_en: `Day ${day.day_number} calories (${dayCal} kcal) fall below protected energy floor (${energyMin.limit} kcal).`,
        explanation_bn: `দিন ${day.day_number}-এর ক্যালোরি (${dayCal}) ন্যূনতম বিএমআর সীমার (${energyMin.limit}) নিচে।`,
        suggested_clinician_action_en: 'Increase balanced meal portions or review BMR floor strategy.',
        suggested_clinician_action_bn: 'খাবারের পরিমাণ বাড়িয়ে ন্যূনতম ক্যালোরি নিশ্চিত করুন।',
      });
    }

    // 5. Daily protein max check (when renal ceiling is authorized)
    const protMax = compiled.daily_nutrient_max.protein;
    const protein = aggregateMealItemsNutrients(allDayItems, ['protein'], foods).protein;
    const dayProt = protein?.known_total ?? 0;
    if (protMax && (!protein || protein.is_incomplete)) indeterminateCeilings.add(`protein:day_${day.day_number}`);
    if (protMax && dayProt > protMax.limit) {
      violations.push({
        code: 'DAILY_PROTEIN_CEILING_EXCEEDED',
        scope: 'day',
        scope_id: `day_${day.day_number}`,
        nutrient_or_rule: 'protein',
        actual_value: dayProt,
        limit_value: protMax.limit,
        unit: 'g',
        explanation_en: `Day ${day.day_number} protein (${dayProt}g) exceeds authorized renal protein ceiling (${protMax.limit}g).`,
        explanation_bn: `দিন ${day.day_number}-এ প্রোটিন (${dayProt} গ্রাম) অনুমোদিত রেনাল সীমার (${protMax.limit} গ্রাম) চেয়ে বেশি।`,
        suggested_clinician_action_en: 'Reduce protein serving sizes on this day.',
        suggested_clinician_action_bn: 'প্রোটিনযুক্ত খাবারের পরিমাণ কমান।',
      });
    }
  }

  if (compiled.fluid_limit_ml != null) indeterminateCeilings.add('fluid_exposure_requires_independent_verification');
  // Weekly averages (NEVER hide daily/meal violations checked above!)
  const numDays = Math.max(1, candidatePlan.days?.length || 1);
  const avgKcal = Math.round(candidatePlan.days.reduce((s, d) => s + (d.summary?.calories || 0), 0) / numDays);
  const avgProtein = Math.round((candidatePlan.days.reduce((s, d) => s + (d.summary?.protein_g || 0), 0) / numDays) * 10) / 10;
  const avgCarbs = Math.round((candidatePlan.days.reduce((s, d) => s + (d.summary?.carbs_g || 0), 0) / numDays) * 10) / 10;
  const avgFat = Math.round((candidatePlan.days.reduce((s, d) => s + (d.summary?.fat_g || 0), 0) / numDays) * 10) / 10;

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
