/**
 * SHUDDHO PHASE R9: U09 AFFORDABILITY OPTIMIZER & FLEXIBLE MEAL CONSTRUCTION ENGINE
 * Clinical safety (R5/R7/R8) ALWAYS overrides financial optimization.
 */

import { DayPlan, FoodItem, PatientProfile, TrafficLightResult, WeeklyDietPlan } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import {
  NutritionPrescriptionMode,
  R9BaselineAffordabilityTier,
  R9BudgetOptimizationRequest,
  R9BudgetOptimizationResult,
  R9FlexibleApprovalResult,
  R9FlexibleMealRule,
  R9FlexiblePrescriptionSnapshot,
  R9OptimizationMode,
  R9OptimizationProposedSwap,
  R9PriceSnapshot,
  R9ProposalSubmission,
  R9WeeklyOptimizationResult,
  R9WeeklyPlanCostSummary,
} from '../../types/r9Affordability';
import { R8_BASELINE_FOODS, extractFoodNutrientMeasurement, foodBelongsToCategory } from '../r8/foodFoundation';
import { buildR5NutritionAdjustmentContract } from '../r5NutritionContract';
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import {
  evaluateDailyPlanConstraints,
  evaluateFoodSubstitutions,
} from '../r8/substitutionEngine';
import {
  evaluateWeeklyPlanClinicalSafety,
  createPlanMealItem,
  invalidateWeeklyPlanApproval,
  recalculateDayPlan,
} from '../weeklyPlanner';
import { BANGLA_AFFORDABILITY_LABELS } from './affordabilityClassification';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';

const TIER_RANK: Record<R9BaselineAffordabilityTier, number> = {
  economy: 1,
  moderate: 2,
  premium: 3,
  luxury: 4,
  unclassified: 5,
};

export function calculateDayPlanMarketCost(options: {
  day: DayPlan;
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  foodPool?: FoodItem[];
  clinician_local_prices?: Record<string, number>;
}): {
  known_cost_bdt: number;
  cost_min_bdt: number;
  cost_max_bdt: number;
  unpriced_food_ids: string[];
  priced_item_count: number;
  total_item_count: number;
} {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  let knownCost = 0;
  let costMin = 0;
  let costMax = 0;
  const unpriced = new Set<string>();
  let pricedCount = 0;
  let totalCount = 0;

  for (const meal of options.day.meals || []) {
    for (const item of meal.items || []) {
      totalCount++;
      if (item.is_recipe_item && item.recipe_reference?.ingredients_snapshot) {
        const scale =
          (item.recipe_reference.prescribed_servings || 1) /
          Math.max(1, item.recipe_reference.recipe_servings_base || 1);
        let recipePriced = true;
        for (const ing of item.recipe_reference.ingredients_snapshot) {
          const ingFood = foodMap.get(ing.food_id);
          const resolved = resolveFoodMarketPrice({
            food_id: ing.food_id,
            comparison_group: ingFood?.exchange_group || ingFood?.category,
            division: options.division,
            district: options.district,
            snapshot: options.snapshot,
            clinician_local_prices: options.clinician_local_prices,
          });
          const sc = calculateServingCostFromPrice({
            food: ingFood,
            prescribed_edible_g: ing.raw_weight_g * scale,
            resolved_price: resolved,
          });
          if (sc.is_available && sc.serving_cost_bdt !== null) {
            knownCost += sc.serving_cost_bdt;
            costMin += sc.cost_min_bdt ?? sc.serving_cost_bdt;
            costMax += sc.cost_max_bdt ?? sc.serving_cost_bdt;
          } else {
            recipePriced = false;
            unpriced.add(ing.food_id);
          }
        }
        if (recipePriced) pricedCount++;
      } else {
        const food = foodMap.get(item.food_id);
        const resolved = resolveFoodMarketPrice({
          food_id: item.food_id,
          comparison_group: food?.exchange_group || food?.category,
          division: options.division,
          district: options.district,
          snapshot: options.snapshot,
          clinician_local_prices: options.clinician_local_prices,
        });
        const sc = calculateServingCostFromPrice({
          food,
          prescribed_edible_g: item.raw_weight_g,
          resolved_price: resolved,
        });
        if (sc.is_available && sc.serving_cost_bdt !== null) {
          knownCost += sc.serving_cost_bdt;
          costMin += sc.cost_min_bdt ?? sc.serving_cost_bdt;
          costMax += sc.cost_max_bdt ?? sc.serving_cost_bdt;
          pricedCount++;
        } else {
          unpriced.add(item.food_id);
        }
      }
    }
  }

  return {
    known_cost_bdt: Math.round(knownCost * 100) / 100,
    cost_min_bdt: Math.round(costMin * 100) / 100,
    cost_max_bdt: Math.round(costMax * 100) / 100,
    unpriced_food_ids: Array.from(unpriced),
    priced_item_count: pricedCount,
    total_item_count: totalCount,
  };
}

/**
 * Sums actual daily market costs across ALL prescribed days in the weekly plan (no Day 1 * 7 estimation).
 */
export function calculateWeeklyPlanMarketCost(options: {
  plan: WeeklyDietPlan;
  day_numbers?: number[];
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  foodPool?: FoodItem[];
  clinician_local_prices?: Record<string, number>;
}): R9WeeklyPlanCostSummary {
  const days = options.day_numbers?.length
    ? (options.plan.days || []).filter(d => options.day_numbers!.includes(d.day_number))
    : options.plan.days || [];

  const day_costs: R9WeeklyPlanCostSummary['day_costs'] = [];
  let totalKnown = 0;
  let totalMin = 0;
  let totalMax = 0;
  let pricedCount = 0;
  let totalCount = 0;
  const uniqueUnpriced = new Set<string>();

  for (const day of days) {
    const dc = calculateDayPlanMarketCost({
      day,
      division: options.division,
      district: options.district,
      snapshot: options.snapshot,
      foodPool: options.foodPool,
      clinician_local_prices: options.clinician_local_prices,
    });
    day_costs.push({ day_number: day.day_number, ...dc });
    totalKnown += dc.known_cost_bdt;
    totalMin += dc.cost_min_bdt;
    totalMax += dc.cost_max_bdt;
    pricedCount += dc.priced_item_count;
    totalCount += dc.total_item_count;
    for (const id of dc.unpriced_food_ids) uniqueUnpriced.add(id);
  }

  return {
    day_costs,
    total_weekly_known_cost_bdt: Math.round(totalKnown * 100) / 100,
    average_daily_known_cost_bdt:
      days.length > 0 ? Math.round((totalKnown / days.length) * 100) / 100 : 0,
    total_weekly_cost_min_bdt: Math.round(totalMin * 100) / 100,
    total_weekly_cost_max_bdt: Math.round(totalMax * 100) / 100,
    priced_item_count: pricedCount,
    total_item_count: totalCount,
    unique_unpriced_food_ids: Array.from(uniqueUnpriced),
  };
}

export function optimizeDietAffordability(options: {
  request: R9BudgetOptimizationRequest;
  patient: Partial<PatientProfile>;
  snapshot: R9PriceSnapshot;
  trafficLight?: TrafficLightResult;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  foodPool?: FoodItem[];
  clinician_local_prices?: Record<string, number>;
}): R9BudgetOptimizationResult {
  const { request, patient, snapshot, trafficLight, r5_contract, r7_lab_summary } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  const targetDayNum = request.day_number || 1;
  const nowIso = new Date().toISOString();
  const proposalBaseMeta = {
    proposal_id: `prop_r9_${request.plan.plan_id}_v${request.plan.version}_d${targetDayNum}_${Date.now()}`,
    patient_id: patient.id || request.plan.patient_id,
    visit_id: patient.current_visit_id || request.plan.visit_id || '',
    baseline_plan_id: request.plan.plan_id,
    baseline_plan_version: request.plan.version,
    price_snapshot_version: snapshot.snapshot_version,
    created_at: nowIso,
  };
  const day = request.plan.days.find(d => d.day_number === targetDayNum) || request.plan.days[0];
  if (!day) {
    return {
      ...proposalBaseMeta,
      mode: request.mode,
      is_qualitative_only: request.mode === 'relative_economy',
      baseline_daily_cost_bdt: null,
      optimized_daily_cost_bdt: null,
      estimated_daily_savings_bdt: null,
      unpriced_food_ids: [],
      strict_budget_satisfied: false,
      conflict_message_en: 'No day plan available to optimize.',
      proposed_swaps: [],
      rejected_cheaper_candidates: [],
      safety_compliant: false,
    };
  }

  const lockedIds = new Set(request.locked_item_ids || []);
  const baselineCostInfo = calculateDayPlanMarketCost({
    day,
    division: request.division,
    district: request.district,
    snapshot,
    foodPool: pool,
    clinician_local_prices: options.clinician_local_prices,
  });

  const isQualitative = request.mode === 'relative_economy';
  const currentDailyItems = (day.meals || []).flatMap(m =>
    (m.items || []).map(it => ({
      item_id: it.id,
      meal_id: m.id,
      food_id: it.food_id,
      raw_weight_g: it.raw_weight_g,
      is_recipe_item: it.is_recipe_item,
      recipe_reference: it.recipe_reference,
    }))
  );

  // Baseline safety evaluation
  const baselineSafety = evaluateDailyPlanConstraints({
    daily_items: currentDailyItems,
    patient,
    r5_nutrition_contract: r5_contract,
    r7_lab_summary,
    foodPool: pool,
  });
  if (
    baselineSafety.acute_release_blocked ||
    baselineSafety.indeterminate_reasons_en.length > 0 ||
    baselineSafety.hard_limit_violations_en.length > 0
  ) {
    return {
      ...proposalBaseMeta,
      mode: request.mode,
      is_qualitative_only: isQualitative,
      baseline_daily_cost_bdt: isQualitative ? null : baselineCostInfo.known_cost_bdt,
      optimized_daily_cost_bdt: isQualitative ? null : baselineCostInfo.known_cost_bdt,
      estimated_daily_savings_bdt: null,
      unpriced_food_ids: baselineCostInfo.unpriced_food_ids,
      strict_budget_satisfied: false,
      conflict_message_en:
        baselineSafety.hard_limit_violations_en[0] ||
        baselineSafety.indeterminate_reasons_en[0] ||
        'Clinical safety gate prevents optimization until unresolved issues are addressed.',
      proposed_swaps: [],
      rejected_cheaper_candidates: [],
      safety_compliant: false,
    };
  }

  const proposedSwaps: R9OptimizationProposedSwap[] = [];
  const rejectedCheaper: Array<{ food_id: string; food_name_en: string; reason: string }> = [];
  let workingDailyItems = [...currentDailyItems];
  let runningCost = baselineCostInfo.known_cost_bdt;
  let runningMin = baselineCostInfo.cost_min_bdt;
  let runningMax = baselineCostInfo.cost_max_bdt;

  const maxSwaps = request.mode === 'minimal_change' ? 2 : 6;

  for (const meal of day.meals || []) {
    if (proposedSwaps.length >= maxSwaps) break;
    for (const item of meal.items || []) {
      if (proposedSwaps.length >= maxSwaps) break;
      if (lockedIds.has(item.id) || item.is_locked || item.is_recipe_item || item.recipe_reference) continue;

      const origFood = foodMap.get(item.food_id);
      if (!origFood) continue;

      const origResolved = resolveFoodMarketPrice({
        food_id: origFood.id,
        comparison_group: origFood.exchange_group || origFood.category,
        division: request.division,
        district: request.district,
        snapshot,
        clinician_local_prices: options.clinician_local_prices,
      });
      const origServing = calculateServingCostFromPrice({
        food: origFood,
        prescribed_edible_g: item.raw_weight_g,
        resolved_price: origResolved,
      });

      const subRes = evaluateFoodSubstitutions(
        {
          original_food_id: origFood.id,
          original_raw_grams: item.raw_weight_g,
          mode: 'energy_matched',
          patient: patient as PatientProfile,
          target_item_id: item.id,
          meal_id: meal.id,
          current_daily_items: workingDailyItems,
          traffic_light: trafficLight,
          r5_nutrition_contract: r5_contract,
          r7_lab_summary,
        },
        pool
      );

      // Collect & score cheaper candidates distinctly per optimization mode
      const scoredCandidates = subRes.ranked_candidates
        .slice(0, 10)
        .map(cand => {
          const candResolved = resolveFoodMarketPrice({
            food_id: cand.candidate_food.id,
            comparison_group: cand.candidate_food.exchange_group || cand.candidate_food.category,
            division: request.division,
            district: request.district,
            snapshot,
            clinician_local_prices: options.clinician_local_prices,
          });
          const candServing = calculateServingCostFromPrice({
            food: cand.candidate_food,
            prescribed_edible_g: cand.proposed_raw_grams,
            resolved_price: candResolved,
          });

          const isCheaperNumerically =
            !isQualitative &&
            origServing.serving_cost_bdt !== null &&
            candServing.serving_cost_bdt !== null &&
            candServing.serving_cost_bdt < origServing.serving_cost_bdt - 0.1;

          const isCheaperTier =
            TIER_RANK[candResolved.baseline_tier] < TIER_RANK[origResolved.baseline_tier];

          const savings =
            origServing.serving_cost_bdt !== null && candServing.serving_cost_bdt !== null
              ? origServing.serving_cost_bdt - candServing.serving_cost_bdt
              : 0;
          const sameCatBonus = foodBelongsToCategory(cand.candidate_food, origFood.category) ? 20 : 0;
          const nutritionScore = cand.nutritional_similarity_score ?? 50;
          const spread = Math.max(
            0,
            (candServing.cost_max_bdt ?? candServing.serving_cost_bdt ?? 999) -
              (candServing.cost_min_bdt ?? candServing.serving_cost_bdt ?? 0)
          );
          const maxCost = candServing.cost_max_bdt ?? candServing.serving_cost_bdt ?? 999;

          let modeScore = savings;
          if (request.mode === 'relative_economy') {
            modeScore = (TIER_RANK[origResolved.baseline_tier] - TIER_RANK[candResolved.baseline_tier]) * 50 + nutritionScore * 0.5;
          } else if (request.mode === 'balanced') {
            modeScore = savings * 1.5 + nutritionScore * 0.4 + sameCatBonus;
          } else if (request.mode === 'minimal_change') {
            modeScore = sameCatBonus * 2 + nutritionScore + savings * 0.3;
          } else if (request.mode === 'price_resilience') {
            modeScore = -maxCost - spread * 1.5 + savings * 0.5;
          }

          return { cand, candResolved, candServing, isCheaperNumerically, isCheaperTier, modeScore };
        })
        .filter(x => x.isCheaperNumerically || (isQualitative && x.isCheaperTier))
        .sort((a, b) => b.modeScore - a.modeScore);

      for (const { cand, candResolved, candServing } of scoredCandidates) {

        // Clinical safety check BEFORE accepting cheaper candidate
        if (
          cand.match_status === 'clinically_contraindicated' ||
          cand.impact?.acute_release_blocked ||
          (cand.impact?.constraint_evaluations || []).some(
            (c: any) =>
              c.category === 'clinician_authorized_hard_limit' &&
              c.status !== 'compliant'
          )
        ) {
          rejectedCheaper.push({
            food_id: cand.candidate_food.id,
            food_name_en: cand.candidate_food.name_en,
            reason:
              cand.impact?.constraint_evaluations?.find((c: any) => c.status !== 'compliant')?.message_en ||
              'Cheaper candidate violated clinical safety, allergy, or indeterminate hard nutrient limit.',
          });
          continue;
        }

        const nextDailyItems = workingDailyItems.map(di =>
          di.item_id === item.id && di.meal_id === meal.id
            ? { ...di, food_id: cand.candidate_food.id, raw_weight_g: cand.proposed_raw_grams }
            : di
        );
        const recheck = evaluateDailyPlanConstraints({
          daily_items: nextDailyItems,
          patient,
          r5_nutrition_contract: r5_contract,
          r7_lab_summary,
          foodPool: pool,
        });
        if (
          recheck.hard_limit_violations_en.length > 0 ||
          recheck.indeterminate_reasons_en.length > 0 ||
          recheck.acute_release_blocked
        ) {
          rejectedCheaper.push({
            food_id: cand.candidate_food.id,
            food_name_en: cand.candidate_food.name_en,
            reason: recheck.hard_limit_violations_en[0] || recheck.indeterminate_reasons_en[0] || 'Daily constraint violation.',
          });
          continue;
        }

        workingDailyItems = nextDailyItems;
        const deltaCost =
          origServing.serving_cost_bdt !== null && candServing.serving_cost_bdt !== null
            ? Math.round((origServing.serving_cost_bdt - candServing.serving_cost_bdt) * 100) / 100
            : null;
        if (deltaCost !== null) {
          runningCost = Math.round((runningCost - deltaCost) * 100) / 100;
          const origMin = origServing.cost_min_bdt ?? origServing.serving_cost_bdt ?? 0;
          const origMax = origServing.cost_max_bdt ?? origServing.serving_cost_bdt ?? 0;
          const candMin = candServing.cost_min_bdt ?? candServing.serving_cost_bdt ?? 0;
          const candMax = candServing.cost_max_bdt ?? candServing.serving_cost_bdt ?? 0;
          runningMin = Math.round((runningMin - origMin + candMin) * 100) / 100;
          runningMax = Math.round((runningMax - origMax + candMax) * 100) / 100;
        }

        proposedSwaps.push({
          day_number: day.day_number,
          meal_id: meal.id,
          item_id: item.id,
          original_food_id: origFood.id,
          original_food_name_en: origFood.name_en,
          original_raw_g: item.raw_weight_g,
          original_cost_bdt: isQualitative ? null : origServing.serving_cost_bdt,
          proposed_food_id: cand.candidate_food.id,
          proposed_food_name_en: cand.candidate_food.name_en,
          proposed_food_name_bn: cand.candidate_food.name_bn,
          proposed_raw_g: cand.proposed_raw_grams,
          proposed_cost_bdt: isQualitative ? null : candServing.serving_cost_bdt,
          baseline_tier: candResolved.baseline_tier,
          dynamic_tier: candResolved.dynamic_tier,
          savings_bdt: isQualitative ? null : deltaCost,
          rationale_en: isQualitative
            ? `Qualitative economy upgrade (${origResolved.baseline_tier} -> ${candResolved.baseline_tier}); exact savings not claimed.`
            : `Clinically safe energy-matched swap saving ${deltaCost?.toFixed(2)} BDT/serving.`,
        });
        break;
      }
    }
  }

  const budget = request.daily_budget_bdt ?? (request.weekly_budget_bdt ? request.weekly_budget_bdt / 7 : undefined);
  let strictBudgetSatisfied: boolean | null = null;
  let conflictMsg: string | undefined;

  if (isQualitative) {
    strictBudgetSatisfied = null;
  } else if (baselineCostInfo.unpriced_food_ids.length > 0 && budget !== undefined) {
    strictBudgetSatisfied = false;
    conflictMsg = `Incomplete pricing: ${baselineCostInfo.unpriced_food_ids.length} item(s) lack verified prices; strict budget feasibility cannot be proven.`;
  } else if (budget !== undefined) {
    strictBudgetSatisfied = runningCost <= budget;
    if (!strictBudgetSatisfied) {
      conflictMsg = `Best clinically safe plan (${runningCost.toFixed(2)} BDT/day) still exceeds target budget (${budget.toFixed(2)} BDT/day).`;
    }
  }

  return {
    ...proposalBaseMeta,
    mode: request.mode,
    is_qualitative_only: isQualitative,
    baseline_daily_cost_bdt: isQualitative ? null : baselineCostInfo.known_cost_bdt,
    optimized_daily_cost_bdt: isQualitative ? null : runningCost,
    estimated_daily_savings_bdt: isQualitative
      ? null
      : Math.round((baselineCostInfo.known_cost_bdt - runningCost) * 100) / 100,
    unpriced_food_ids: baselineCostInfo.unpriced_food_ids,
    strict_budget_satisfied: strictBudgetSatisfied,
    conflict_message_en: conflictMsg,
    resilience_min_cost_bdt: request.mode === 'price_resilience' ? runningMin : undefined,
    resilience_max_cost_bdt: request.mode === 'price_resilience' ? runningMax : undefined,
    proposed_swaps: proposedSwaps,
    rejected_cheaper_candidates: rejectedCheaper,
    safety_compliant: true,
  };
}

export function buildProposalSubmissionFromOptResult(
  result: R9BudgetOptimizationResult,
  overrideLabel?: string
): R9ProposalSubmission {
  return {
    proposal_id: result.proposal_id,
    patient_id: result.patient_id,
    visit_id: result.visit_id,
    baseline_plan_id: result.baseline_plan_id,
    baseline_plan_version: result.baseline_plan_version,
    price_snapshot_version: result.price_snapshot_version,
    created_at: result.created_at,
    label_en: overrideLabel || `R9 ${result.mode} optimization`,
    changes: result.proposed_swaps.map(s => ({
      day_number: s.day_number,
      meal_id: s.meal_id,
      item_id: s.item_id,
      original_food_id: s.original_food_id,
      original_raw_g: s.original_raw_g,
      proposed_food_id: s.proposed_food_id,
      proposed_raw_g: s.proposed_raw_g,
    })),
  };
}

/**
 * Multi-day & 7-day weekly optimization aggregator across all selected days.
 */
export function optimizeWeeklyDietAffordability(options: {
  plan: WeeklyDietPlan;
  day_numbers?: number[];
  mode: R9OptimizationMode;
  daily_budget_bdt?: number;
  weekly_budget_bdt?: number;
  division: string;
  district?: string;
  locked_item_ids?: string[];
  patient: Partial<PatientProfile>;
  snapshot: R9PriceSnapshot;
  trafficLight?: TrafficLightResult;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  foodPool?: FoodItem[];
  clinician_local_prices?: Record<string, number>;
}): R9WeeklyOptimizationResult {
  const { plan } = options;
  const targetDays = options.day_numbers?.length
    ? (plan.days || []).filter(d => options.day_numbers!.includes(d.day_number))
    : plan.days || [];

  const perDayBudget =
    options.daily_budget_bdt ??
    (options.weekly_budget_bdt && targetDays.length > 0 ? options.weekly_budget_bdt / targetDays.length : undefined);

  const per_day_results: R9WeeklyOptimizationResult['per_day_results'] = [];
  const allSwaps: R9OptimizationProposedSwap[] = [];
  const rejectedAll: Array<{ food_id: string; food_name_en: string; reason: string }> = [];

  let baseTotal = 0;
  let optTotal = 0;
  let anySafe = true;
  let firstConflict: string | undefined;

  for (const day of targetDays) {
    const res = optimizeDietAffordability({
      request: {
        plan,
        day_number: day.day_number,
        mode: options.mode,
        daily_budget_bdt: perDayBudget,
        division: options.division,
        district: options.district,
        locked_item_ids: options.locked_item_ids,
      },
      patient: options.patient,
      snapshot: options.snapshot,
      trafficLight: options.trafficLight,
      r5_contract: options.r5_contract,
      r7_lab_summary: options.r7_lab_summary,
      foodPool: options.foodPool,
      clinician_local_prices: options.clinician_local_prices,
    });
    per_day_results.push({ day_number: day.day_number, result: res });
    if (res.baseline_daily_cost_bdt !== null) baseTotal += res.baseline_daily_cost_bdt;
    if (res.optimized_daily_cost_bdt !== null) optTotal += res.optimized_daily_cost_bdt;
    allSwaps.push(...res.proposed_swaps);
    rejectedAll.push(...res.rejected_cheaper_candidates);
    if (!res.safety_compliant) anySafe = false;
    if (!firstConflict && res.conflict_message_en) firstConflict = res.conflict_message_en;
  }

  const isQualitative = options.mode === 'relative_economy';
  return {
    proposal_id: `prop_r9_wk_${plan.plan_id}_v${plan.version}_${Date.now()}`,
    patient_id: options.patient.id || plan.patient_id,
    visit_id: plan.visit_id || options.patient.current_visit_id || 'default_visit',
    baseline_plan_id: plan.plan_id,
    baseline_plan_version: plan.version,
    price_snapshot_version: options.snapshot.snapshot_version,
    created_at: new Date().toISOString(),
    mode: options.mode,
    is_qualitative_only: isQualitative,
    evaluated_day_numbers: targetDays.map(d => d.day_number),
    per_day_results,
    baseline_weekly_cost_bdt: isQualitative ? null : Math.round(baseTotal * 100) / 100,
    optimized_weekly_cost_bdt: isQualitative ? null : Math.round(optTotal * 100) / 100,
    estimated_weekly_savings_bdt: isQualitative ? null : Math.round((baseTotal - optTotal) * 100) / 100,
    proposed_swaps: allSwaps,
    rejected_cheaper_candidates: rejectedAll,
    conflict_message_en: firstConflict,
    safety_compliant: anySafe,
  };
}

export function buildProposalSubmissionFromWeeklyOptResult(
  result: R9WeeklyOptimizationResult,
  overrideLabel?: string
): R9ProposalSubmission {
  return {
    proposal_id: result.proposal_id,
    patient_id: result.patient_id,
    visit_id: result.visit_id,
    baseline_plan_id: result.baseline_plan_id,
    baseline_plan_version: result.baseline_plan_version,
    price_snapshot_version: result.price_snapshot_version,
    created_at: result.created_at,
    label_en: overrideLabel || `R9 ${result.mode} weekly optimization (${result.evaluated_day_numbers.length}d)`,
    changes: result.proposed_swaps.map(s => ({
      day_number: s.day_number,
      meal_id: s.meal_id,
      item_id: s.item_id,
      original_food_id: s.original_food_id,
      original_raw_g: s.original_raw_g,
      proposed_food_id: s.proposed_food_id,
      proposed_raw_g: s.proposed_raw_g,
    })),
  };
}

/**
 * Deterministic signature binding patient identity, allergies, exclusions, conditions,
 * medications, R5 contract, R7 lab status, assessed macro targets, and source plan version.
 */
export function computeFlexibleClinicalContextSignature(options: {
  patient: Partial<PatientProfile>;
  visitId?: string;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  weeklyDietPlan?: WeeklyDietPlan | null;
}): string {
  const { patient, visitId, r5_contract, r7_lab_summary, weeklyDietPlan } = options;
  const r5Nc = r5_contract?.nutrient_constraints;
  const payload = {
    pid: patient.id || '',
    vid: visitId || patient.current_visit_id || '',
    wt: patient.weight_kg || null,
    calcKcal: patient.calculated?.target_calories || null,
    calcProt: patient.calculated?.target_protein_g || null,
    allergies: [...(patient.confirmed_allergies || [])].sort(),
    disallowed: [...(patient.clinician_disallowed_foods || [])].sort(),
    conditions: [...(patient.selected_conditions || [])].sort(),
    preferredOil: patient.dietary_preferences?.preferred_oil || null,
    meds: [...(patient.active_medications || [])].sort(),
    r5K: r5Nc?.potassium_mg_max ?? null,
    r5Na: r5Nc?.sodium_mg_max ?? null,
    r5P: r5Nc?.phosphorus_mg_max ?? null,
    r5ProtKg: r5Nc?.protein_g_per_kg ?? null,
    r5Flags: (r5_contract?.clinical_review_flags || []).map(f => `${f.parameter}:${f.flag}`).sort(),
    r7Block: Boolean(r7_lab_summary?.blocks_patient_release),
    r7Reasons: [...(r7_lab_summary?.blocking_reasons_en || [])].sort(),
    planId: weeklyDietPlan?.plan_id || null,
    planVer: weeklyDietPlan?.version || null,
    planMacros: weeklyDietPlan?.target_macros || null,
  };
  return JSON.stringify(payload);
}

function classifyFlexibleFoodGroupKey(food: FoodItem): 'staple' | 'protein' | 'vegetable' | 'dairy' {
  const cat = (food.exchange_group || food.category || '').toLowerCase();
  if (cat.includes('dairy') || cat.includes('milk')) return 'dairy';
  if (cat.includes('vegetable') || cat.includes('leafy') || cat.includes('gourd')) return 'vegetable';
  if (
    cat.includes('egg') ||
    cat.includes('fish') ||
    cat.includes('meat') ||
    cat.includes('poultry') ||
    cat.includes('legume') ||
    cat.includes('dal') ||
    cat.includes('protein')
  ) {
    return 'protein';
  }
  return 'staple';
}

/**
 * Derives an individualized portion weight in raw edible grams STRICTLY from authoritative patient
 * requirements (active prescribed meal target OR clinician-assessed macro/R5 protein requirements).
 * NEVER uses 55 kg, 25 kcal/kg, 0.9 g/kg, or generic fixed exchange defaults when clinical targets are missing.
 */
function deriveIndividualizedFlexiblePortionG(options: {
  food: FoodItem;
  mealSlot: string;
  patient: Partial<PatientProfile>;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r5Contract?: R5NutritionAdjustmentContract;
  foodPool?: FoodItem[];
}): {
  raw_weight_g: number;
  basis: R9FlexibleMealRule['portion_basis_source'];
} | null {
  const { food, mealSlot, patient, weeklyDietPlan, r5Contract } = options;
  const foodGroupKey = classifyFlexibleFoodGroupKey(food);
  const foodPoolMap = new Map((options.foodPool || R8_BASELINE_FOODS).map(f => [f.id, f]));

  // 1) Derive from existing structured meal items in same meal_slot & food_group_key
  const day1 = weeklyDietPlan?.days?.[0];
  const slotMeal = day1?.meals?.find(m => m.meal_type === mealSlot);
  if (slotMeal) {
    const exactFoodItem = slotMeal.items.find(it => it.food_id === food.id && it.raw_weight_g > 0);
    if (exactFoodItem) {
      return { raw_weight_g: Math.round(exactFoodItem.raw_weight_g), basis: 'prescribed_meal_target' };
    }
    const sameGroupItem = slotMeal.items.find(it => {
      if (it.raw_weight_g <= 0) return false;
      const itFood = foodPoolMap.get(it.food_id);
      if (itFood) return classifyFlexibleFoodGroupKey(itFood) === foodGroupKey;
      const ic = (it.category || '').toLowerCase();
      if (foodGroupKey === 'protein') return ic.includes('protein') || ic.includes('egg') || ic.includes('fish') || ic.includes('legume') || ic.includes('meat');
      if (foodGroupKey === 'vegetable') return ic.includes('vegetable') || ic.includes('leafy');
      if (foodGroupKey === 'dairy') return ic.includes('dairy');
      return ic.includes('grain') || ic.includes('cereal');
    });

    if (sameGroupItem) {
      if (foodGroupKey === 'protein') {
        const refProt = sameGroupItem.protein_g || 0;
        const candProt100 = food.per_100g?.protein_g || 0;
        const candKcal100 = food.per_100g?.kcal || 0;
        if (refProt > 0 && candProt100 > 1 && candKcal100 > 0) {
          // Match protein equivalence primarily while verifying energy remains bounded
          const matchedG = Math.round((refProt / candProt100) * 100);
          if (matchedG >= 20 && matchedG <= 250) {
            return { raw_weight_g: matchedG, basis: 'prescribed_meal_target' };
          }
        }
      } else if (foodGroupKey === 'staple') {
        const refCarbs = sameGroupItem.carbs_g || 0;
        const candCarbs100 = food.per_100g?.carbs_g || 0;
        const candKcal100 = food.per_100g?.kcal || 0;
        if (refCarbs > 0 && candCarbs100 > 2 && candKcal100 > 0) {
          const matchedG = Math.round((refCarbs / candCarbs100) * 100);
          if (matchedG >= 20 && matchedG <= 300) {
            return { raw_weight_g: matchedG, basis: 'prescribed_meal_target' };
          }
        }
      } else if ((sameGroupItem.kcal || 0) > 0 && (food.per_100g?.kcal || 0) > 0) {
        const matchedG = Math.round(((sameGroupItem.kcal || 0) / (food.per_100g.kcal || 1)) * 100);
        if (matchedG >= 25 && matchedG <= 350) {
          return { raw_weight_g: matchedG, basis: 'prescribed_meal_target' };
        }
      }
    }
  }

  // 2) Derive from genuine clinician-confirmed patient assessment / R5 contract targets (NO 55kg / 25kcal / 0.9g fallbacks!)
  const calc = patient.calculated;
  const hasGenuineCalc = Boolean(calc && !calc.is_unmeasured && calc.target_calories > 0 && calc.target_protein_g > 0);
  const dailyKcal = weeklyDietPlan?.target_macros?.calories && weeklyDietPlan.target_macros.calories > 0
    ? weeklyDietPlan.target_macros.calories
    : hasGenuineCalc
    ? calc!.target_calories
    : null;

  const weightKg = patient.weight_kg && patient.weight_kg > 0 ? patient.weight_kg : null;
  const r5ProtKg = r5Contract?.nutrient_constraints?.protein_g_per_kg;
  const dailyProtG = weeklyDietPlan?.target_macros?.protein_g && weeklyDietPlan.target_macros.protein_g > 0
    ? weeklyDietPlan.target_macros.protein_g
    : r5ProtKg && weightKg
    ? r5ProtKg * weightKg
    : hasGenuineCalc
    ? calc!.target_protein_g
    : null;

  if (!dailyKcal || !dailyProtG || dailyKcal <= 0 || dailyProtG <= 0) {
    return null; // Fail closed -> triggers reconciliation_required
  }

  // Distribute equally across 3 structured eating windows only when authoritative daily targets are confirmed
  const mealFactor = 1 / 3;
  const foodKcal100 = food.per_100g?.kcal ?? 0;
  const foodProt100 = food.per_100g?.protein_g ?? 0;
  const foodCarb100 = food.per_100g?.carbs_g ?? 0;

  if (foodGroupKey === 'protein') {
    if (foodProt100 <= 1) return null;
    const targetProt = dailyProtG * mealFactor * 0.7;
    const g = Math.max(20, Math.min(220, Math.round((targetProt / foodProt100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }
  if (foodGroupKey === 'staple') {
    const dailyCarbsG =
      weeklyDietPlan?.target_macros?.carbs_g ||
      (calc && calc.target_carbs_g > 0 ? calc.target_carbs_g : null);
    if (!dailyCarbsG || foodCarb100 <= 2) return null;
    const targetCarbs = dailyCarbsG * mealFactor * 0.75;
    const g = Math.max(25, Math.min(250, Math.round((targetCarbs / foodCarb100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }
  if (foodGroupKey === 'dairy') {
    if (foodProt100 <= 1) return null;
    const targetDairyProt = dailyProtG * 0.15;
    const g = Math.max(80, Math.min(220, Math.round((targetDairyProt / foodProt100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }
  if (foodGroupKey === 'vegetable') {
    // Low-energy vegetable allocation derived cleanly from patient's assessed energy budget (never unbounded)
    if (foodKcal100 <= 5) return null;
    const vegKcalTarget = Math.min(60, dailyKcal * mealFactor * 0.1);
    const g = Math.max(50, Math.min(180, Math.round((vegKcalTarget / foodKcal100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }

  return null;
}

function buildYellowConditionDetails(
  food: FoodItem,
  elig: ReturnType<typeof evaluatePatientFoodEligibility>,
  trafficLight?: TrafficLightResult
): {
  note_en?: string;
  note_bn?: string;
  prep_en?: string;
  prep_bn?: string;
  freq_en?: string;
  freq_bn?: string;
} {
  if (elig.traffic_status !== 'YELLOW') return {};
  const ym = trafficLight?.yellow?.find(y => y.id === food.id) as any;
  const reasonsEn = [
    ...(ym?.reasons || []).map((r: any) => r.message_en || r.reason || (typeof r === 'string' ? r : '')).filter(Boolean),
    ...(elig.cautions_en || []),
    ...(elig.drug_interactions_en || []),
  ];
  const reasonsBn = [
    ...(ym?.reasons || []).map((r: any) => r.message_bn || '').filter(Boolean),
    ...(elig.cautions_bn || []),
  ];
  const prepEn = elig.preparation_requirements_en?.length ? elig.preparation_requirements_en.join('; ') : undefined;
  const joinedEn = Array.from(new Set(reasonsEn)).join(' | ') || 'Traffic Light YELLOW: clinical caution applies.';

  const bnFragments: string[] = Array.from(new Set(reasonsBn.filter(Boolean)));
  if (joinedEn.toLowerCase().includes('potassium') && !bnFragments.some(b => b.includes('পটাশিয়াম'))) {
    bnFragments.push('উচ্চ পটাশিয়াম: কেটে ভিজিয়ে ও সিদ্ধ পানি ফেলে ব্যবহার করুন এবং সীমার মধ্যে থাকুন।');
  }
  if (joinedEn.toLowerCase().includes('warfarin') && !bnFragments.some(b => b.includes('ওয়ারফারিন'))) {
    bnFragments.push('ওয়ারফারিন সতর্কতা: দৈনিক ভিটামিন-কে গ্রহণ স্থিতিশীল রাখুন, হঠাৎ পরিমাণ বাড়াবেন না।');
  }
  if ((joinedEn.toLowerCase().includes('purine') || joinedEn.toLowerCase().includes('uric')) && !bnFragments.some(b => b.includes('ইউরিক'))) {
    bnFragments.push('ইউরিক অ্যাসিড/পিউরিন সতর্কতা: সপ্তাহে সীমিত বার গ্রহণ করুন।');
  }
  if ((joinedEn.toLowerCase().includes('oxalate') || joinedEn.toLowerCase().includes('stone')) && !bnFragments.some(b => b.includes('অক্সালেট'))) {
    bnFragments.push('অক্সালেট সতর্কতা: ভালোভাবে সিদ্ধ করে পানি ফেলে ও পর্যাপ্ত পানির সাথে গ্রহণ করুন।');
  }
  if ((joinedEn.toLowerCase().includes('glycemic') || joinedEn.toLowerCase().includes('sugar')) && !bnFragments.some(b => b.includes('শর্করা'))) {
    bnFragments.push('রক্তের শর্করা সতর্কতা: কেবল নির্ধারিত পরিমাণে ও ফাইবারের সাথে গ্রহণ করুন।');
  }
  const prepBn = prepEn ? 'প্রস্তুতি শর্ত: সবজি কেটে ভিজিয়ে/সিদ্ধ করে পানি ঝরিয়ে রান্না করুন।' : undefined;
  const noteBn = bnFragments.length > 0 ? bnFragments.join(' | ') : 'শর্তসাপেক্ষ হলুদ খাদ্য: নির্দিষ্ট ক্লিনিক্যাল সতর্কতা মেনে গ্রহণ করুন।';

  return {
    note_en: joinedEn,
    note_bn: noteBn,
    prep_en: prepEn,
    prep_bn: prepBn,
    freq_en: joinedEn.toLowerCase().includes('purine') || joinedEn.toLowerCase().includes('oxalate') ? 'Max 1-2 servings/week' : undefined,
    freq_bn: joinedEn.toLowerCase().includes('purine') || joinedEn.toLowerCase().includes('oxalate') ? 'সপ্তাহে সর্বোচ্চ ১-২ বার' : undefined,
  };
}

export function computeFlexibleRulesFingerprint(mealRules: R9FlexibleMealRule[]): string {
  const canonical = (mealRules || []).map(rule => ({
    slot: rule.meal_slot,
    req: [...(rule.required_food_groups_en || [])].sort(),
    opt: [...(rule.optional_food_groups_en || [])].sort(),
    minSel: rule.min_selections_per_group ?? 1,
    maxSel: rule.max_selections_per_group ?? 1,
    fixed: (rule.fixed_required_foods || [])
      .map(f => ({ id: f.food_id, g: f.raw_weight_g }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    freq: rule.frequency_rule_en || '',
    prep: rule.preparation_rule_en || '',
    opts: (rule.authorized_options || [])
      .map(o => ({
        id: o.food_id,
        gk: o.food_group_key,
        grp: o.mutually_exclusive_group,
        g: o.raw_weight_g,
        maxG: o.max_portion_g,
        st: o.traffic_status,
        cond: o.conditional_note_en || '',
        prep: o.preparation_condition_en || '',
        freq: o.frequency_restriction_en || '',
      }))
      .sort((a, b) => `${a.grp}:${a.id}`.localeCompare(`${b.grp}:${b.id}`)),
  }));
  return JSON.stringify(canonical);
}

export function computeFlexibleSnapshotContentFingerprint(
  snapshot: Pick<
    R9FlexiblePrescriptionSnapshot,
    | 'patient_id'
    | 'visit_id'
    | 'prescription_id'
    | 'version'
    | 'clinical_context_signature'
    | 'prescription_mode'
    | 'meal_rules'
    | 'combination_rules_en'
  >
): string {
  return JSON.stringify({
    pid: snapshot.patient_id,
    vid: snapshot.visit_id,
    rxId: snapshot.prescription_id,
    ver: snapshot.version,
    ctx: snapshot.clinical_context_signature,
    mode: snapshot.prescription_mode,
    comboRules: [...(snapshot.combination_rules_en || [])],
    rules: computeFlexibleRulesFingerprint(snapshot.meal_rules),
  });
}

/**
 * Evaluates the COMPLETE permitted selection space across all meal groups:
 * - When allowNarrowing=true (draft construction): may iteratively narrow high-load offending options until all permitted combinations verify SAFE.
 * - When allowNarrowing=false (exact approval & release validation): NEVER narrows, trims, or alters options or portions; rejects with requiresClinicianReauthorization=true if ANY option/combination fails!
 */
export function validateFlexibleSelectionSpace(options: {
  mealRules: R9FlexibleMealRule[];
  patient: Partial<PatientProfile>;
  r5Contract: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
  foodPool?: FoodItem[];
  allowNarrowing?: boolean;
}): {
  mealRules: R9FlexibleMealRule[];
  safetyCompliant: boolean;
  requiresClinicianReauthorization: boolean;
  validationMode: R9FlexiblePrescriptionSnapshot['combination_validation_mode'];
  evaluatedCombinationsCount: number;
  narrowedExcludedFoods: Array<{ food_id: string; name_en: string; reason: string }>;
  blockingReasons: string[];
} {
  const allowNarrowing = options.allowNarrowing !== false;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  let workingRules: R9FlexibleMealRule[] = options.mealRules.map(r => ({
    ...r,
    authorized_options: [...r.authorized_options],
  }));
  const narrowedExcludedFoods: Array<{ food_id: string; name_en: string; reason: string }> = [];
  let totalEvaluated = 0;
  let usedEnvelopeFallback = false;

  if (options.r5Contract?.acute_escalation?.block_release || options.r7LabSummary?.blocks_patient_release) {
    return {
      mealRules: workingRules.map(r => ({
        ...r,
        combination_safety_status: 'blocked_unsafe_or_indeterminate',
        safety_compliant: false,
      })),
      safetyCompliant: false,
      requiresClinicianReauthorization: !allowNarrowing,
      validationMode: 'blocked_or_reconciliation_required',
      evaluatedCombinationsCount: 0,
      narrowedExcludedFoods,
      blockingReasons: [
        options.r7LabSummary?.blocking_reasons_en?.[0] ||
          options.r5Contract?.acute_escalation?.message_en ||
          'Acute clinical or R7 lab release block active.',
      ],
    };
  }

  // Exact option-level clinical eligibility recheck BEFORE combinations (no allergen/disallowed/clinical leakage)
  for (const rule of workingRules) {
    const keptOptions: R9FlexibleMealRule['authorized_options'] = [];
    for (const opt of rule.authorized_options) {
      if (!Number.isFinite(opt.raw_weight_g) || opt.raw_weight_g <= 0 || !Number.isFinite(opt.max_portion_g) || opt.max_portion_g <= 0) {
        if (!allowNarrowing) {
          return {
            mealRules: workingRules.map(r => ({ ...r, combination_safety_status: 'blocked_unsafe_or_indeterminate', safety_compliant: false })),
            safetyCompliant: false,
            requiresClinicianReauthorization: true,
            validationMode: 'blocked_or_reconciliation_required',
            evaluatedCombinationsCount: 0,
            narrowedExcludedFoods,
            blockingReasons: [`requires_clinician_reauthorization: Option "${opt.name_en}" has invalid non-positive portion.`],
          };
        }
        narrowedExcludedFoods.push({ food_id: opt.food_id, name_en: opt.name_en, reason: 'Invalid portion weight.' });
        continue;
      }
      const foodObj = foodMap.get(opt.food_id);
      if (!foodObj) {
        if (!allowNarrowing) {
          return {
            mealRules: workingRules.map(r => ({ ...r, combination_safety_status: 'blocked_unsafe_or_indeterminate', safety_compliant: false })),
            safetyCompliant: false,
            requiresClinicianReauthorization: true,
            validationMode: 'blocked_or_reconciliation_required',
            evaluatedCombinationsCount: 0,
            narrowedExcludedFoods,
            blockingReasons: [`requires_clinician_reauthorization: Option "${opt.food_id}" not found in canonical FCTB catalog.`],
          };
        }
        narrowedExcludedFoods.push({ food_id: opt.food_id, name_en: opt.name_en, reason: 'Unrecognized FCTB food.' });
        continue;
      }
      const elig = evaluatePatientFoodEligibility(foodObj, options.patient, {
        r5NutritionContract: options.r5Contract,
        labSummary: options.r7LabSummary,
      });
      if (!elig.is_safe_for_patient) {
        const msg = elig.exclusion_reasons_en[0] || `Option "${opt.name_en}" is clinically ineligible.`;
        if (!allowNarrowing) {
          return {
            mealRules: workingRules.map(r => ({ ...r, combination_safety_status: 'blocked_unsafe_or_indeterminate', safety_compliant: false })),
            safetyCompliant: false,
            requiresClinicianReauthorization: true,
            validationMode: 'blocked_or_reconciliation_required',
            evaluatedCombinationsCount: 0,
            narrowedExcludedFoods,
            blockingReasons: [`requires_clinician_reauthorization: ${msg}`],
          };
        }
        narrowedExcludedFoods.push({ food_id: opt.food_id, name_en: opt.name_en, reason: msg });
        continue;
      }
      keptOptions.push(opt);
    }
    rule.authorized_options = keptOptions;
  }

  for (let pass = 0; pass < 12; pass++) {
    // Build group buckets: every populated mutually_exclusive_group across all slots
    const groupBuckets: Array<{
      meal_slot: string;
      groupKey: string;
      options: R9FlexibleMealRule['authorized_options'];
    }> = [];

    for (const rule of workingRules) {
      const byGroup = new Map<string, R9FlexibleMealRule['authorized_options']>();
      for (const opt of rule.authorized_options) {
        const list = byGroup.get(opt.mutually_exclusive_group) || [];
        list.push(opt);
        byGroup.set(opt.mutually_exclusive_group, list);
      }
      for (const [groupKey, opts] of Array.from(byGroup.entries())) {
        if (opts.length > 0) {
          groupBuckets.push({ meal_slot: rule.meal_slot, groupKey, options: opts });
        }
      }
    }

    if (groupBuckets.length === 0) {
      return {
        mealRules: workingRules.map(r => ({
          ...r,
          combination_safety_status: 'requires_reconciliation',
          safety_compliant: false,
        })),
        safetyCompliant: false,
        requiresClinicianReauthorization: !allowNarrowing,
        validationMode: 'blocked_or_reconciliation_required',
        evaluatedCombinationsCount: totalEvaluated,
        narrowedExcludedFoods,
        blockingReasons: ['No safe authorized options remain across meal slots after clinical filtering.'],
      };
    }

    // Check required groups remain populated per rule
    const missingRequiredGroup = workingRules.find(r =>
      r.required_food_groups_en.some(
        reqG => !r.authorized_options.some(o => o.food_group_key === reqG)
      )
    );
    if (missingRequiredGroup) {
      return {
        mealRules: workingRules.map(r => ({
          ...r,
          combination_safety_status: 'blocked_unsafe_or_indeterminate',
          safety_compliant: false,
        })),
        safetyCompliant: false,
        requiresClinicianReauthorization: !allowNarrowing,
        validationMode: 'blocked_or_reconciliation_required',
        evaluatedCombinationsCount: totalEvaluated,
        narrowedExcludedFoods,
        blockingReasons: [
          `Meal slot "${missingRequiredGroup.title_en}" lacks safe options for required food group after clinical exclusions.`,
        ],
      };
    }

    // Compute total cartesian product size; if > 800, draft mode may trim conservatively, exact mode NEVER silently trims!
    const product = groupBuckets.reduce((acc, b) => acc * b.options.length, 1);
    if (product > 800) {
      if (!allowNarrowing) {
        return {
          mealRules: workingRules.map(r => ({
            ...r,
            combination_safety_status: 'blocked_unsafe_or_indeterminate',
            safety_compliant: false,
          })),
          safetyCompliant: false,
          requiresClinicianReauthorization: true,
          validationMode: 'blocked_or_reconciliation_required',
          evaluatedCombinationsCount: totalEvaluated,
          narrowedExcludedFoods,
          blockingReasons: [
            `requires_clinician_reauthorization: Selection space (${product} combinations) exceeds exact bounded verification ceiling; regenerate a narrower clinician-reviewed draft.`,
          ],
        };
      }
      usedEnvelopeFallback = true;
      for (const rule of workingRules) {
        const byG = new Map<string, R9FlexibleMealRule['authorized_options']>();
        for (const o of rule.authorized_options) {
          const l = byG.get(o.mutually_exclusive_group) || [];
          l.push(o);
          byG.set(o.mutually_exclusive_group, l);
        }
        const trimmed: R9FlexibleMealRule['authorized_options'] = [];
        for (const list of Array.from(byG.values())) {
          trimmed.push(...list.slice(0, 2));
        }
        rule.authorized_options = trimmed;
      }
      continue;
    }

    // Generate EVERY permitted combination (using exact max_portion_g per option!)
    let combinations: Array<Array<{ meal_slot: string; opt: R9FlexibleMealRule['authorized_options'][number] }>> = [[]];
    for (const bucket of groupBuckets) {
      const nextCombos: typeof combinations = [];
      for (const combo of combinations) {
        for (const opt of bucket.options) {
          nextCombos.push([...combo, { meal_slot: bucket.meal_slot, opt }]);
        }
      }
      combinations = nextCombos;
    }

    let firstFailure: {
      combo: typeof combinations[number];
      reasons: string[];
      violatedParam?: string;
    } | null = null;

    const carbConsistency = Boolean(options.r5Contract?.nutrient_constraints?.carbohydrate_consistency_required);

    for (const combo of combinations) {
      totalEvaluated++;
      const dailyItems = combo.map(entry => ({
        item_id: `${entry.meal_slot}_${entry.opt.food_id}`,
        meal_id: entry.meal_slot,
        food_id: entry.opt.food_id,
        raw_weight_g: entry.opt.max_portion_g, // evaluate worst-case permitted portion!
      }));
      const evalRes = evaluateDailyPlanConstraints({
        daily_items: dailyItems,
        patient: options.patient,
        r5_nutrition_contract: options.r5Contract,
        r7_lab_summary: options.r7LabSummary,
        foodPool: pool,
      });
      if (
        evalRes.hard_limit_violations_en.length > 0 ||
        evalRes.indeterminate_reasons_en.length > 0 ||
        evalRes.acute_release_blocked
      ) {
        const failedConstraint = evalRes.constraint_evaluations.find(c => c.status !== 'compliant');
        firstFailure = {
          combo,
          reasons: [...evalRes.hard_limit_violations_en, ...evalRes.indeterminate_reasons_en],
          violatedParam: failedConstraint?.parameter,
        };
        break;
      }

      // Check per-meal carbohydrate bolus/consistency if diabetes/insulin consistency is active
      if (carbConsistency) {
        const mealCarbs = new Map<string, number>();
        let missingCarbFood: string | null = null;
        for (const entry of combo) {
          const fObj = foodMap.get(entry.opt.food_id);
          if (!fObj) continue;
          const cMeas = extractFoodNutrientMeasurement(fObj, 'available_carbohydrate');
          if (cMeas.value === null) {
            missingCarbFood = entry.opt.name_en;
            break;
          }
          const gCarb = (cMeas.value * entry.opt.max_portion_g) / 100;
          mealCarbs.set(entry.meal_slot, (mealCarbs.get(entry.meal_slot) || 0) + gCarb);
        }
        if (missingCarbFood) {
          firstFailure = {
            combo,
            reasons: [`Carbohydrate consistency check indeterminate: "${missingCarbFood}" lacks measured carbohydrate data.`],
            violatedParam: 'carb',
          };
          break;
        }
        const highCarbSlot = Array.from(mealCarbs.entries()).find(([, c]) => c > 120);
        if (highCarbSlot) {
          firstFailure = {
            combo,
            reasons: [`Carbohydrate distribution exceedance in ${highCarbSlot[0]} (${Math.round(highCarbSlot[1])}g > 120g consistent meal limit).`],
            violatedParam: 'carb',
          };
          break;
        }
      }
    }

    if (!firstFailure) {
      // ALL permitted combinations verified safe!
      const status: R9FlexibleMealRule['combination_safety_status'] =
        narrowedExcludedFoods.length > 0 ? 'restricted_combinations' : 'validated_safe';
      return {
        mealRules: workingRules.map(r => ({
          ...r,
          combination_safety_status: status,
          safety_compliant: true,
        })),
        safetyCompliant: true,
        requiresClinicianReauthorization: false,
        validationMode: usedEnvelopeFallback || narrowedExcludedFoods.length > 0
          ? 'conservative_envelope_and_narrowed'
          : 'complete_bounded_enumeration',
        evaluatedCombinationsCount: totalEvaluated,
        narrowedExcludedFoods,
        blockingReasons: [],
      };
    }

    // In exact verification mode (allowNarrowing === false), NEVER silently drop/narrow offending combinations!
    if (!allowNarrowing) {
      return {
        mealRules: workingRules.map(r => ({
          ...r,
          combination_safety_status: 'blocked_unsafe_or_indeterminate',
          safety_compliant: false,
        })),
        safetyCompliant: false,
        requiresClinicianReauthorization: true,
        validationMode: 'blocked_or_reconciliation_required',
        evaluatedCombinationsCount: totalEvaluated,
        narrowedExcludedFoods,
        blockingReasons: firstFailure.reasons.length
          ? firstFailure.reasons.map(r => `requires_clinician_reauthorization: ${r}`)
          : ['requires_clinician_reauthorization: Authorized flexible selection space failed live combination safety validation.'],
      };
    }

    // Narrow offending option from failing combination if its group still has >1 alternative (or narrow highest-load contributor)
    const param = (firstFailure.violatedParam || 'potassium').toLowerCase();
    const removableCandidates = firstFailure.combo
      .map(entry => {
        const grp = groupBuckets.find(
          b => b.meal_slot === entry.meal_slot && b.groupKey === entry.opt.mutually_exclusive_group
        );
        const fObj = foodMap.get(entry.opt.food_id);
        let load = 0;
        if (fObj) {
          const nk =
            param.includes('sodium')
              ? 'sodium'
              : param.includes('phosphorus')
              ? 'phosphorus'
              : param.includes('protein')
              ? 'protein'
              : param.includes('carb')
              ? 'available_carbohydrate'
              : 'potassium';
          const meas = extractFoodNutrientMeasurement(fObj, nk);
          load = meas.value !== null ? (meas.value * entry.opt.max_portion_g) / 100 : 99999;
        }
        return { entry, groupLen: grp?.options.length || 1, load };
      })
      .filter(x => x.groupLen > 1)
      .sort((a, b) => b.load - a.load);

    if (removableCandidates.length === 0) {
      // Even singleton options violate active constraints -> fail closed!
      return {
        mealRules: workingRules.map(r => ({
          ...r,
          combination_safety_status: 'blocked_unsafe_or_indeterminate',
          safety_compliant: false,
        })),
        safetyCompliant: false,
        requiresClinicianReauthorization: false,
        validationMode: 'blocked_or_reconciliation_required',
        evaluatedCombinationsCount: totalEvaluated,
        narrowedExcludedFoods,
        blockingReasons: firstFailure.reasons.length
          ? firstFailure.reasons
          : ['Permitted food combination violates active clinical hard nutrient limit.'],
      };
    }

    const toDrop = removableCandidates[0].entry;
    narrowedExcludedFoods.push({
      food_id: toDrop.opt.food_id,
      name_en: toDrop.opt.name_en,
      reason: firstFailure.reasons[0] || `Removed from flexible options to keep all daily combinations within ${param} limits.`,
    });
    workingRules = workingRules.map(r =>
      r.meal_slot !== toDrop.meal_slot
        ? r
        : {
            ...r,
            authorized_options: r.authorized_options.filter(
              o => !(o.food_id === toDrop.opt.food_id && o.mutually_exclusive_group === toDrop.opt.mutually_exclusive_group)
            ),
          }
    );
  }

  return {
    mealRules: workingRules.map(r => ({
      ...r,
      combination_safety_status: 'blocked_unsafe_or_indeterminate',
      safety_compliant: false,
    })),
    safetyCompliant: false,
    requiresClinicianReauthorization: !allowNarrowing,
    validationMode: 'blocked_or_reconciliation_required',
    evaluatedCombinationsCount: totalEvaluated,
    narrowedExcludedFoods,
    blockingReasons: ['Flexible selection combination space could not be bounded safely within clinical limits.'],
  };
}

/**
 * Checkpoint R9-A + R9-I: Builds an individualized, completely verified Flexible Meal Construction Guide.
 * - Distinct required food groups per slot (never lumps protein + vegetables into one mutually exclusive bucket)
 * - Exact max_portion_g equal to evaluated safe weight (no blind +25% expansion)
 * - No fabricated weight/calorie/protein defaults when clinical assessment targets are missing
 * - Complete bounded combination validation across all permitted combinations
 */
export function buildFlexibleMealConstructionGuide(options: {
  patient: Partial<PatientProfile>;
  weeklyDietPlan?: WeeklyDietPlan | null;
  trafficLight?: TrafficLightResult;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  snapshot?: R9PriceSnapshot;
  division?: string;
  include_affordability_labels?: boolean;
  foodPool?: FoodItem[];
  skipSpaceValidation?: boolean;
}): R9FlexibleMealRule[] {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const slots: Array<{
    meal_slot: string;
    title_bn: string;
    title_en: string;
    required_groups: Array<'staple' | 'protein' | 'vegetable' | 'dairy'>;
    optional_groups: Array<'staple' | 'protein' | 'vegetable' | 'dairy'>;
    categories: string[];
    portion_bn: string;
    portion_en: string;
    freq: string;
    prep_bn: string;
    prep_en: string;
  }> = [
    {
      meal_slot: 'breakfast',
      title_bn: 'সকালের নাস্তা (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Breakfast (Flexible Selection Guide)',
      required_groups: ['staple', 'protein'],
      optional_groups: ['dairy'],
      categories: ['grain', 'protein', 'lean_protein', 'dairy'],
      portion_bn: 'নির্ধারিত শস্য (১টি) + নির্ধারিত প্রোটিন (১টি); প্রয়োজনে ১টি দুগ্ধ বিকল্প',
      portion_en: 'Select 1 authorized staple + 1 authorized protein choice (and 1 dairy if included)',
      freq: 'Daily, 1 breakfast combination',
      prep_bn: 'অতিরিক্ত চিনি ও ভাজাপোড়া এড়িয়ে সাধারণভাবে রান্না করুন।',
      prep_en: 'Prepare simply without excess sugar or deep frying.',
    },
    {
      meal_slot: 'lunch',
      title_bn: 'দুপুরের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Lunch (Flexible Selection Guide)',
      required_groups: ['staple', 'protein', 'vegetable'],
      optional_groups: [],
      categories: ['grain', 'protein', 'lean_protein', 'fatty_protein', 'vegetable'],
      portion_bn: '১টি অনুমোদিত শস্য + ১টি প্রোটিন/ডাল + ১টি সবজি (পৃথক গ্রুপ থেকে ১টি করে)',
      portion_en: 'Select 1 staple + 1 protein/dal + 1 vegetable (1 per distinct food group)',
      freq: 'Daily, rotate fish/legume choices within authorized group limits',
      prep_bn: 'পরিমিত লবণ ও তেল ব্যবহার করুন; সবজি ভালোভাবে ধুয়ে রান্না করুন।',
      prep_en: 'Use measured oil and salt; wash vegetables thoroughly before cooking.',
    },
    {
      meal_slot: 'dinner',
      title_bn: 'রাতের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Dinner (Flexible Selection Guide)',
      required_groups: ['staple', 'protein', 'vegetable'],
      optional_groups: [],
      categories: ['grain', 'protein', 'lean_protein', 'vegetable'],
      portion_bn: '১টি হালকা শস্য + ১টি সহজপাচ্য প্রোটিন + ১টি রান্না সবজি (পৃথক গ্রুপ)',
      portion_en: 'Select 1 light staple + 1 digestible protein + 1 vegetable (distinct groups)',
      freq: 'Daily, finish >= 2h before sleep',
      prep_bn: 'হালকা মসলায় কম তেলে রান্না করুন।',
      prep_en: 'Cook lightly with minimal oil and gentle spices.',
    },
  ];

  const redIds = new Set((options.trafficLight?.red || []).map(r => r.id));
  const unclassifiedIds = new Set(((options.trafficLight as any)?.unclassified || []).map((u: any) => u.id));
  const r5Contract =
    options.r5_contract ||
    buildR5NutritionAdjustmentContract({ patient: options.patient as PatientProfile });
  const nc = r5Contract.nutrient_constraints;
  const hardLimitsActive = Boolean(nc.potassium_mg_max || nc.sodium_mg_max || nc.phosphorus_mg_max);

  const initialRules: R9FlexibleMealRule[] = slots.map(slot => {
    const safeOptions: R9FlexibleMealRule['authorized_options'] = [];
    const groupCounts: Record<'staple' | 'protein' | 'vegetable' | 'dairy', number> = {
      staple: 0,
      protein: 0,
      vegetable: 0,
      dairy: 0,
    };
    let primaryBasis: R9FlexibleMealRule['portion_basis_source'] = 'reconciliation_required';

    for (const food of pool) {
      const cat = (food.exchange_group || food.category || '').toLowerCase();
      const rawCat = (food.category || '').toLowerCase();
      if (!slot.categories.some(c => cat.includes(c) || rawCat === c)) continue;
      const gKey = classifyFlexibleFoodGroupKey(food);
      if (!slot.required_groups.includes(gKey) && !slot.optional_groups.includes(gKey)) continue;
      if (groupCounts[gKey] >= 3) continue; // cap per food group to 3 safe alternatives for bounded verification
      if (redIds.has(food.id) || unclassifiedIds.has(food.id)) continue;

      const elig = evaluatePatientFoodEligibility(food, options.patient, {
        trafficLight: options.trafficLight,
        r5NutritionContract: r5Contract,
        labSummary: options.r7_lab_summary,
      });
      if (!elig.is_safe_for_patient) continue;
      if ((elig.traffic_status as string) === 'UNCLASSIFIED') continue;

      const portionDerived = deriveIndividualizedFlexiblePortionG({
        food,
        mealSlot: slot.meal_slot,
        patient: options.patient,
        weeklyDietPlan: options.weeklyDietPlan,
        r5Contract,
        foodPool: pool,
      });
      if (!portionDerived) continue;
      if (primaryBasis === 'reconciliation_required') primaryBasis = portionDerived.basis;

      // Reject incomplete food under active hard nutrient limits
      const potassiumMissing = food.micronutrients?.potassium_mg === null || food.micronutrients?.potassium_mg === undefined;
      const sodiumMissing = food.micronutrients?.sodium_mg === null || food.micronutrients?.sodium_mg === undefined;
      const phosMissing = food.micronutrients?.phosphorus_mg === null || food.micronutrients?.phosphorus_mg === undefined;
      if (
        (nc.potassium_mg_max && potassiumMissing) ||
        (nc.sodium_mg_max && sodiumMissing) ||
        (nc.phosphorus_mg_max && phosMissing)
      ) {
        continue;
      }

      let bnLabel: string | undefined;
      let enLabel: string | undefined;
      if (options.include_affordability_labels && options.snapshot) {
        const res = resolveFoodMarketPrice({
          food_id: food.id,
          comparison_group: cat,
          division: options.division || 'Dhaka',
          snapshot: options.snapshot,
        });
        bnLabel = BANGLA_AFFORDABILITY_LABELS[res.baseline_tier].bn;
        enLabel = BANGLA_AFFORDABILITY_LABELS[res.baseline_tier].en;
      }

      const rawG = portionDerived.raw_weight_g;
      const ratio = food.raw_to_cooked_ratio || 1;
      const cookedG = Math.round(rawG * ratio);
      const yNotes = buildYellowConditionDetails(food, elig, options.trafficLight);

      groupCounts[gKey]++;
      safeOptions.push({
        food_id: food.id,
        name_bn: food.name_bn,
        name_en: food.name_en,
        food_group_key: gKey,
        raw_weight_g: rawG,
        max_portion_g: rawG, // R9-I 4.3: Authorized maximum strictly equals evaluated safe portion (NO blind +25% inflation!)
        household_portion_bn: `প্রায় ${cookedG} গ্রাম রান্না (${rawG} গ্রাম কাঁচা)`,
        household_portion_en: `~${cookedG}g cooked (${rawG}g raw)`,
        traffic_status: elig.traffic_status === 'YELLOW' ? 'YELLOW' : 'GREEN',
        conditional_note_bn: yNotes.note_bn,
        conditional_note_en: yNotes.note_en,
        preparation_condition_en: yNotes.prep_en,
        preparation_condition_bn: yNotes.prep_bn,
        frequency_restriction_en: yNotes.freq_en,
        frequency_restriction_bn: yNotes.freq_bn,
        mutually_exclusive_group: `${slot.meal_slot}_${gKey}`, // Separate mutually exclusive choices per distinct group!
        bangla_affordability_label: bnLabel,
        english_affordability_label: enLabel,
      });
    }

    return {
      meal_slot: slot.meal_slot,
      title_bn: slot.title_bn,
      title_en: slot.title_en,
      allowed_food_groups_en: slot.categories,
      required_food_groups_en: slot.required_groups,
      optional_food_groups_en: slot.optional_groups,
      min_selections_per_group: 1,
      max_selections_per_group: 1,
      portion_guidance_bn: slot.portion_bn,
      portion_guidance_en: slot.portion_en,
      portion_basis_source: primaryBasis,
      daily_group_cap_en: hardLimitsActive
        ? `Pick 1 option from each required group within verified daily hard limits (${nc.potassium_mg_max ? `K<=${nc.potassium_mg_max}mg ` : ''}${nc.sodium_mg_max ? `Na<=${nc.sodium_mg_max}mg ` : ''}${nc.phosphorus_mg_max ? `P<=${nc.phosphorus_mg_max}mg` : ''}).`
        : 'Pick 1 balanced option from each required food group within exact maximum prescribed weight.',
      frequency_rule_en: slot.freq,
      preparation_rule_bn: slot.prep_bn,
      preparation_rule_en: slot.prep_en,
      authorized_options: safeOptions,
      combination_safety_status: (safeOptions.length === 0 ? 'requires_reconciliation' : 'validated_safe') as R9FlexibleMealRule['combination_safety_status'],
      safety_compliant: safeOptions.length > 0 && primaryBasis !== 'reconciliation_required',
    };
  });

  if (options.skipSpaceValidation) {
    return initialRules;
  }

  const validated = validateFlexibleSelectionSpace({
    mealRules: initialRules,
    patient: options.patient,
    r5Contract,
    r7LabSummary: options.r7_lab_summary,
    foodPool: pool,
    allowNarrowing: true,
  });

  return validated.mealRules;
}

/**
 * Creates a canonical clinician-reviewable Flexible Prescription Snapshot (R9-A + R9-I + Finding VI).
 */
export function buildFlexiblePrescriptionDraft(options: {
  patient: Partial<PatientProfile>;
  visitId: string;
  mode: NutritionPrescriptionMode;
  weeklyDietPlan?: WeeklyDietPlan | null;
  trafficLight?: TrafficLightResult;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  snapshot?: R9PriceSnapshot;
  division?: string;
  include_affordability_labels?: boolean;
  existingVersion?: number;
  foodPool?: FoodItem[];
  overrideMealRules?: R9FlexibleMealRule[];
  allowNarrowing?: boolean;
}): R9FlexiblePrescriptionSnapshot {
  const { patient, visitId, mode } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const r5Contract =
    options.r5_contract ||
    buildR5NutritionAdjustmentContract({ patient: options.patient as PatientProfile });
  const initialRules =
    options.overrideMealRules ||
    buildFlexibleMealConstructionGuide({ ...options, r5_contract: r5Contract, skipSpaceValidation: true });
  const validated = validateFlexibleSelectionSpace({
    mealRules: initialRules,
    patient: options.patient,
    r5Contract,
    r7LabSummary: options.r7_lab_summary,
    foodPool: pool,
    allowNarrowing: options.allowNarrowing !== false,
  });

  const rules = validated.mealRules;
  const nowIso = new Date().toISOString();

  const hasPlanTargets = Boolean(
    options.weeklyDietPlan?.days?.length ||
      (options.weeklyDietPlan?.target_macros?.calories && options.weeklyDietPlan.target_macros.protein_g) ||
      (patient.calculated && !patient.calculated.is_unmeasured && patient.calculated.target_calories > 0 && patient.calculated.target_protein_g > 0)
  );
  const missingPrereqs = !hasPlanTargets;
  const blockedRules = rules.some(r => !r.safety_compliant) || !validated.safetyCompliant;
  const blockingReasons: string[] = [];

  if (!patient.id || !visitId) {
    blockingReasons.push('Missing patient or clinical consultation visit identity.');
  }
  if (missingPrereqs) {
    blockingReasons.push('Missing clinician-assessed nutrition requirements (energy/protein/meal targets); flexible portions require reconciliation (zero fabricated defaults).');
  }
  if (options.r7_lab_summary?.blocks_patient_release) {
    blockingReasons.push(...(options.r7_lab_summary.blocking_reasons_en || ['Critical R7 lab safety gate active.']));
  }
  if (blockedRules && !missingPrereqs) {
    blockingReasons.push(
      ...(validated.blockingReasons.length
        ? validated.blockingReasons
        : ['Permitted food combinations failed hard clinical nutrient constraints or lacked safety-critical composition data.'])
    );
  }

  const safetyCompliant = !missingPrereqs && !blockedRules && blockingReasons.length === 0;
  const contextSig = computeFlexibleClinicalContextSignature({
    patient,
    visitId,
    r5_contract: r5Contract,
    r7_lab_summary: options.r7_lab_summary,
    weeklyDietPlan: options.weeklyDietPlan,
  });

  const draftBase: R9FlexiblePrescriptionSnapshot = {
    prescription_id: `flex_rx_${patient.id || 'p'}_${visitId}`,
    patient_id: patient.id || '',
    visit_id: visitId,
    version: (options.existingVersion || 0) + 1,
    status: 'draft',
    is_approved: false,
    clinical_context_signature: contextSig,
    source_plan_id: options.weeklyDietPlan?.plan_id,
    source_plan_version: options.weeklyDietPlan?.version,
    combination_validation_mode: safetyCompliant
      ? validated.validationMode
      : 'blocked_or_reconciliation_required',
    evaluated_combinations_count: validated.evaluatedCombinationsCount,
    narrowed_excluded_foods: validated.narrowedExcludedFoods.length ? validated.narrowedExcludedFoods : undefined,
    prescription_mode: mode,
    meal_rules: rules,
    combination_rules_bn: [
      'গ্রিন (সবুজ) তালিকার খাবারও অনুমোদিত সর্বোচ্চ পরিমাণের মধ্যেই সীমাবদ্ধ; সীমাহীন খাওয়া যাবে না।',
      'প্রতি বেলায় প্রতিটি নির্ধারিত খাদ্য গ্রুপ (শস্য, প্রোটিন, সবজি) থেকে ১টি করে নিরাপদ বিকল্প নির্বাচন করুন।',
    ],
    combination_rules_en: [
      'GREEN classification indicates eligibility strictly within prescribed maximum weights — never unrestricted intake.',
      'Select exactly 1 authorized alternative per distinct required food group per meal; follow YELLOW frequency & preparation conditions.',
    ],
    food_sensitivity_summary: {
      confirmed_allergies: patient.confirmed_allergies || [],
      clinically_established_intolerances: (patient as any).clinically_established_intolerances || [],
      patient_reported_responses: (patient as any).patient_reported_food_responses || [],
      clinician_disallowed_foods: patient.clinician_disallowed_foods || [],
      exploratory_notes_unrestricted: (patient as any).exploratory_sensitivity_notes || [],
    },
    safety_compliant: safetyCompliant,
    requires_reconciliation: missingPrereqs || rules.some(r => r.portion_basis_source === 'reconciliation_required'),
    requires_structured_fallback: blockedRules && !missingPrereqs,
    blocking_reasons_en: Array.from(new Set(blockingReasons)),
    created_at: nowIso,
    updated_at: nowIso,
  };
  return {
    ...draftBase,
    selection_fingerprint: computeFlexibleSnapshotContentFingerprint(draftBase),
  };
}

export function approveFlexiblePrescriptionSnapshot(options: {
  draft: R9FlexiblePrescriptionSnapshot;
  clinicianId: string;
  clinicianRole?: string;
  patient?: Partial<PatientProfile>;
  visitId?: string;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  weeklyDietPlan?: WeeklyDietPlan | null;
  foodPool?: FoodItem[];
}): R9FlexibleApprovalResult {
  const { draft, clinicianId, clinicianRole } = options;
  if (!clinicianId || clinicianId.trim().length < 3) {
    return {
      ok: false,
      code: 'validation_failed',
      reason: 'Valid licensed clinician credentials required to approve Flexible Prescription.',
    };
  }
  if (clinicianRole === 'ASSISTANT_DIETITIAN') {
    return {
      ok: false,
      code: 'validation_failed',
      reason: 'Assistant Dietitians are not authorized to sign off Flexible Prescriptions.',
    };
  }
  if (!draft.patient_id || !draft.visit_id || !draft.prescription_id || !Number.isFinite(draft.version) || draft.version < 1) {
    return {
      ok: false,
      code: 'requires_clinician_reauthorization',
      requires_clinician_reauthorization: true,
      reason: 'requires_clinician_reauthorization: Flexible Prescription is missing mandatory patient/visit/prescription/version identity.',
    };
  }
  if (options.patient && options.patient.id && draft.patient_id !== options.patient.id) {
    return {
      ok: false,
      code: 'validation_failed',
      reason: 'Patient identity mismatch: cannot approve foreign flexible prescription.',
    };
  }
  if (options.visitId && draft.visit_id !== options.visitId) {
    return {
      ok: false,
      code: 'validation_failed',
      reason: 'Visit identity mismatch: cannot approve stale-visit flexible prescription.',
    };
  }

  // Finding VI: Bind exact selection identity & verify unmodified draft content BEFORE approval
  const expectedFingerprint = computeFlexibleSnapshotContentFingerprint(draft);
  if (!draft.selection_fingerprint || draft.selection_fingerprint !== expectedFingerprint) {
    const regenerated =
      options.patient && options.patient.id
        ? buildFlexiblePrescriptionDraft({
            patient: options.patient,
            visitId: options.visitId || draft.visit_id,
            mode: draft.prescription_mode,
            weeklyDietPlan: options.weeklyDietPlan,
            r5_contract: options.r5_contract,
            r7_lab_summary: options.r7_lab_summary,
            existingVersion: draft.version,
            foodPool: options.foodPool,
          })
        : undefined;
    return {
      ok: false,
      code: 'requires_clinician_reauthorization',
      requires_clinician_reauthorization: true,
      reason: 'requires_clinician_reauthorization: Selection fingerprint missing or modified after draft generation; review and reauthorize updated selection space.',
      corrected_draft: regenerated,
    };
  }

  // Exact re-verification WITHOUT silent narrowing/truncation (never mutate or approve an unvalidated draft!)
  if (options.patient) {
    const liveSig = computeFlexibleClinicalContextSignature({
      patient: options.patient,
      visitId: options.visitId || draft.visit_id,
      r5_contract: options.r5_contract,
      r7_lab_summary: options.r7_lab_summary,
      weeklyDietPlan: options.weeklyDietPlan,
    });
    if (draft.clinical_context_signature !== liveSig) {
      const corrected = buildFlexiblePrescriptionDraft({
        patient: options.patient,
        visitId: options.visitId || draft.visit_id,
        mode: draft.prescription_mode,
        weeklyDietPlan: options.weeklyDietPlan,
        r5_contract: options.r5_contract,
        r7_lab_summary: options.r7_lab_summary,
        existingVersion: draft.version,
        foodPool: options.foodPool,
      });
      return {
        ok: false,
        code: 'requires_clinician_reauthorization',
        requires_clinician_reauthorization: true,
        reason: 'requires_clinician_reauthorization: Clinical context (labs, allergies, R5 limits, or plan version) changed; review and authorize the updated draft.',
        corrected_draft: corrected,
      };
    }

    const r5c =
      options.r5_contract ||
      buildR5NutritionAdjustmentContract({ patient: options.patient as PatientProfile });
    const draftRulesSig = computeFlexibleRulesFingerprint(draft.meal_rules);
    const exactCheck = validateFlexibleSelectionSpace({
      mealRules: draft.meal_rules,
      patient: options.patient,
      r5Contract: r5c,
      r7LabSummary: options.r7_lab_summary,
      foodPool: options.foodPool,
      allowNarrowing: false,
    });
    const exactRulesSig = computeFlexibleRulesFingerprint(exactCheck.mealRules);

    if (
      !exactCheck.safetyCompliant ||
      exactCheck.requiresClinicianReauthorization ||
      exactCheck.narrowedExcludedFoods.length > 0 ||
      exactRulesSig !== draftRulesSig
    ) {
      const narrowedSuggestion = buildFlexiblePrescriptionDraft({
        patient: options.patient,
        visitId: options.visitId || draft.visit_id,
        mode: draft.prescription_mode,
        weeklyDietPlan: options.weeklyDietPlan,
        r5_contract: r5c,
        r7_lab_summary: options.r7_lab_summary,
        existingVersion: draft.version,
        foodPool: options.foodPool,
        overrideMealRules: draft.meal_rules,
        allowNarrowing: true,
      });
      return {
        ok: false,
        code: 'requires_clinician_reauthorization',
        requires_clinician_reauthorization: true,
        reason:
          exactCheck.blockingReasons[0] ||
          'requires_clinician_reauthorization: Live verification requires narrowing or modifying the reviewed selection space.',
        corrected_draft: narrowedSuggestion,
      };
    }
  }

  if (!draft.safety_compliant || draft.requires_reconciliation || draft.blocking_reasons_en.length > 0) {
    return {
      ok: false,
      code: 'validation_failed',
      reason: draft.blocking_reasons_en.join(' ') || 'Flexible prescription cannot be approved with unresolved safety or reconciliation issues.',
    };
  }
  const nowIso = new Date().toISOString();
  const approvedBase: R9FlexiblePrescriptionSnapshot = {
    ...draft,
    status: 'approved',
    is_approved: true,
    approved_by: clinicianId,
    approval_role: clinicianRole,
    approved_at: nowIso,
    invalidated_at: undefined,
    invalidation_reason: undefined,
    updated_at: nowIso,
  };
  return {
    ok: true,
    approved: {
      ...approvedBase,
      selection_fingerprint: computeFlexibleSnapshotContentFingerprint(approvedBase),
    },
  };
}

/**
 * Checkpoint R9-B: Atomic, fail-closed mutation boundary validator for R9 proposals.
 * Rejects stale, foreign, incomplete, locked, recipe-derived, nonexistent, or unsafe targets
 * BEFORE committing any state mutation or invalidating approval.
 */
export function validateAndApplyProposalToWeeklyPlan(options: {
  proposal: R9ProposalSubmission;
  weeklyDietPlan: WeeklyDietPlan | null | undefined;
  patient: Partial<PatientProfile>;
  activeVisitId: string;
  allFoods?: FoodItem[];
  trafficLight?: TrafficLightResult;
  r5Contract?: R5NutritionAdjustmentContract;
  r7LabSummary?: R7LabIntelligenceSummary;
}):
  | { ok: true; updatedPlan: WeeklyDietPlan; applied_count: number }
  | { ok: false; reason: string; failed_checks: string[] } {
  const { proposal, weeklyDietPlan, patient, activeVisitId } = options;
  const pool = options.allFoods || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  const failed: string[] = [];

  if (!proposal || !proposal.proposal_id) {
    return { ok: false, reason: 'Missing proposal_id metadata.', failed_checks: ['Missing proposal_id'] };
  }
  if (!proposal.created_at || !Number.isFinite(Date.parse(proposal.created_at))) {
    return { ok: false, reason: 'Missing or malformed proposal.created_at timestamp.', failed_checks: ['Missing created_at'] };
  }
  if (!weeklyDietPlan) {
    return { ok: false, reason: 'No active WeeklyDietPlan exists.', failed_checks: ['Missing WeeklyDietPlan'] };
  }
  if (!patient.id || proposal.patient_id !== patient.id || weeklyDietPlan.patient_id !== patient.id) {
    return { ok: false, reason: 'Patient identity mismatch on proposal.', failed_checks: ['Patient mismatch'] };
  }
  if (!activeVisitId || proposal.visit_id !== activeVisitId || (weeklyDietPlan.visit_id && weeklyDietPlan.visit_id !== activeVisitId)) {
    return { ok: false, reason: 'Visit identity mismatch on proposal.', failed_checks: ['Visit mismatch'] };
  }
  if (proposal.baseline_plan_id !== weeklyDietPlan.plan_id || proposal.baseline_plan_version !== weeklyDietPlan.version) {
    return {
      ok: false,
      reason: `Stale proposal: expected plan ${weeklyDietPlan.plan_id} v${weeklyDietPlan.version}, got ${proposal.baseline_plan_id} v${proposal.baseline_plan_version}.`,
      failed_checks: ['Stale plan baseline'],
    };
  }
  if (!Array.isArray(proposal.changes) || proposal.changes.length === 0) {
    return { ok: false, reason: 'No proposal changes to apply (no-op rejected).', failed_checks: ['Empty changes'] };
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
      reason: 'Missing authoritative weeklyDietPlan.target_macros or clinician-assessed patient targets; reconciliation required.',
      failed_checks: ['Missing macro targets'],
    };
  }

  const greenIds = new Set((options.trafficLight?.green || []).map(f => f.id));
  const redIds = new Set((options.trafficLight?.red || []).map(f => f.id));
  const yellowIds = new Set((options.trafficLight?.yellow || []).map(f => f.id));
  const seenTargets = new Set<string>();

  // Pre-validate every individual target & proposed food BEFORE touching any day
  for (const ch of proposal.changes) {
    const targetKey = `${ch.day_number}:${ch.meal_id}:${ch.item_id}`;
    if (seenTargets.has(targetKey)) {
      failed.push(`Duplicate proposal change targeting (${targetKey}).`);
      continue;
    }
    seenTargets.add(targetKey);

    const day = weeklyDietPlan.days.find(d => d.day_number === ch.day_number);
    const meal = day?.meals.find(m => m.id === ch.meal_id);
    const item = meal?.items.find(i => i.id === ch.item_id);
    if (!day || !meal || !item) {
      failed.push(`Target item (${ch.day_number}/${ch.meal_id}/${ch.item_id}) does not exist.`);
      continue;
    }
    if (item.is_locked || meal.is_locked || day.is_locked) {
      failed.push(`Target item ${item.food_name_en} is locked and cannot be modified.`);
      continue;
    }
    if (item.is_recipe_item || item.recipe_reference) {
      failed.push(`Target item ${item.food_name_en} is recipe-derived; use Recipe Studio rather than single-food swap.`);
      continue;
    }
    if (!Number.isFinite(ch.original_raw_g) || ch.original_raw_g <= 0) {
      failed.push(`Malformed original_raw_g (${ch.original_raw_g}) for ${ch.item_id}.`);
      continue;
    }
    if (item.food_id !== ch.original_food_id || Math.abs((item.raw_weight_g || 0) - ch.original_raw_g) > 0.5) {
      failed.push(`Stale item state for ${item.id}: original food/quantity no longer matches.`);
      continue;
    }
    if (!Number.isFinite(ch.proposed_raw_g) || ch.proposed_raw_g <= 0) {
      failed.push(`Invalid non-positive quantity (${ch.proposed_raw_g}) for ${ch.item_id}.`);
      continue;
    }
    if (ch.proposed_food_id === item.food_id && Math.abs(ch.proposed_raw_g - (item.raw_weight_g || 0)) < 0.01) {
      failed.push(`No-op proposal change for ${item.id} (${item.food_name_en} at ${ch.proposed_raw_g}g unchanged).`);
      continue;
    }
    const propFood = foodMap.get(ch.proposed_food_id);
    if (!propFood) {
      failed.push(`Unknown proposed food ID "${ch.proposed_food_id}".`);
      continue;
    }
    if (redIds.has(propFood.id)) {
      failed.push(`Proposed food ${propFood.name_en} is RED contraindicated.`);
      continue;
    }
    const elig = evaluatePatientFoodEligibility(propFood, patient, {
      trafficLight: options.trafficLight,
      r5NutritionContract: options.r5Contract,
      labSummary: options.r7LabSummary,
    });
    if (!elig.is_safe_for_patient || (options.trafficLight && (elig.traffic_status as string) === 'UNCLASSIFIED')) {
      failed.push(
        elig.exclusion_reasons_en.length
          ? `${propFood.name_en}: ${elig.exclusion_reasons_en.join('; ')}`
          : `Proposed food "${propFood.name_en}" is unclassified or ineligible for patient.`
      );
    }
  }

  if (failed.length > 0) {
    return { ok: false, reason: failed[0], failed_checks: failed };
  }

  // Reconstruct full days cleanly
  const nextDays = weeklyDietPlan.days.map(day => {
    const dayChanges = proposal.changes.filter(c => c.day_number === day.day_number);
    if (dayChanges.length === 0) return day;

    const nextMeals = day.meals.map(meal => ({
      ...meal,
      items: meal.items.map(item => {
        const ch = dayChanges.find(c => c.meal_id === meal.id && c.item_id === item.id);
        if (!ch) return item;
        const propFood = foodMap.get(ch.proposed_food_id)!;
        const tStatus: 'GREEN' | 'YELLOW' = yellowIds.has(propFood.id) ? 'YELLOW' : 'GREEN';
        const rebuilt = createPlanMealItem(propFood, ch.proposed_raw_g, pool, greenIds, redIds, yellowIds, tStatus);
        return { ...rebuilt, id: item.id };
      }),
    }));

    return recalculateDayPlan(
      { ...day, meals: nextMeals },
      authoritativeMacros,
      patient as PatientProfile,
      pool
    );
  });

  // Full-day & weekly safety revalidation
  for (const day of nextDays) {
    const dailyEval = evaluateDailyPlanConstraints({
      daily_items: day.meals.flatMap(m =>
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
      r5_nutrition_contract: options.r5Contract,
      r7_lab_summary: options.r7LabSummary,
      foodPool: pool,
    });
    if (dailyEval.hard_limit_violations_en.length > 0 || dailyEval.indeterminate_reasons_en.length > 0 || dailyEval.acute_release_blocked) {
      const msgs = [...dailyEval.hard_limit_violations_en, ...dailyEval.indeterminate_reasons_en];
      return {
        ok: false,
        reason: `Day ${day.day_number} clinical constraint check failed: ${msgs[0] || 'Release blocked'}`,
        failed_checks: msgs,
      };
    }
  }

  const candidatePlan: WeeklyDietPlan = invalidateWeeklyPlanApproval(
    {
      ...weeklyDietPlan,
      days: nextDays,
      updated_at: new Date().toISOString(),
    },
    `R9 proposal ${proposal.proposal_id} applied as draft`
  );

  const weeklySafety = evaluateWeeklyPlanClinicalSafety(
    patient as PatientProfile,
    candidatePlan,
    pool,
    undefined,
    options.r5Contract
  );
  if (!weeklySafety.is_eligible_for_approval || weeklySafety.overall_decision === 'HARD_STOP') {
    return {
      ok: false,
      reason: weeklySafety.unresolved_hard_stops[0] || 'Weekly plan clinical safety validation failed.',
      failed_checks: weeklySafety.unresolved_hard_stops,
    };
  }

  return {
    ok: true,
    updatedPlan: candidatePlan,
    applied_count: proposal.changes.length,
  };
}
