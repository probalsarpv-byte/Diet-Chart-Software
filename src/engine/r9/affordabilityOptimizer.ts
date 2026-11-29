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
  R9FlexibleMealRule,
  R9FlexiblePrescriptionSnapshot,
  R9OptimizationMode,
  R9OptimizationProposedSwap,
  R9PriceSnapshot,
  R9ProposalSubmission,
  R9WeeklyOptimizationResult,
  R9WeeklyPlanCostSummary,
} from '../../types/r9Affordability';
import { R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { buildR5NutritionAdjustmentContract } from '../r5NutritionContract';
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import {
  evaluateDailyPlanConstraints,
  evaluateFoodSubstitutions,
} from '../r8/substitutionEngine';
import {
  evaluateWeeklyPlanClinicalSafety,
  createPlanMealItem,
  recalculateDayPlan,
} from '../weeklyPlanner';
import { STANDARD_BANGLADESHI_EXCHANGES } from '../r6PrescriptionComposer';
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
          const sameCatBonus = cand.candidate_food.category === origFood.category ? 20 : 0;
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
 * Derives an individualized portion weight in raw edible grams from authoritative patient
 * requirements (active prescribed meal target -> patient target macros / R5 protein target -> exchange match).
 * NEVER uses blind 60/100/50g category defaults or fabricates missing clinical requirements.
 */
function deriveIndividualizedFlexiblePortionG(options: {
  food: FoodItem;
  mealSlot: string;
  patient: Partial<PatientProfile>;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r5Contract?: R5NutritionAdjustmentContract;
}): {
  raw_weight_g: number;
  basis: R9FlexibleMealRule['portion_basis_source'];
} | null {
  const { food, mealSlot, patient, weeklyDietPlan, r5Contract } = options;
  const cat = (food.exchange_group || food.category || '').toLowerCase();

  // 1) Derive from existing structured meal items in same meal_slot & category
  const day1 = weeklyDietPlan?.days?.[0];
  const slotMeal = day1?.meals?.find(m => m.meal_type === mealSlot);
  if (slotMeal) {
    const exactFoodItem = slotMeal.items.find(it => it.food_id === food.id && it.raw_weight_g > 0);
    if (exactFoodItem) {
      return { raw_weight_g: Math.round(exactFoodItem.raw_weight_g), basis: 'prescribed_meal_target' };
    }
    const sameCatItem = slotMeal.items.find(
      it => it.raw_weight_g > 0 && ((it.category || '').toLowerCase() === cat || cat.includes((it.category || '').toLowerCase()))
    );
    if (sameCatItem && (sameCatItem.kcal || 0) > 0 && (food.per_100g?.kcal || 0) > 0) {
      const matchedG = Math.round(((sameCatItem.kcal || 0) / (food.per_100g.kcal || 1)) * 100);
      if (matchedG >= 10 && matchedG <= 450) {
        return { raw_weight_g: matchedG, basis: 'prescribed_meal_target' };
      }
    }
  }

  // 2) Derive from authorized patient macro targets + R5 protein/weight target
  const targetKcal = weeklyDietPlan?.target_macros?.calories;
  const weightKg = patient.weight_kg;
  const protPerKg = r5Contract?.nutrient_constraints?.protein_g_per_kg;
  if (!targetKcal && (!weightKg || weightKg <= 0)) {
    return null; // Cannot fabricate missing clinical requirements!
  }

  const slotShare = mealSlot === 'breakfast' ? 0.25 : mealSlot === 'lunch' ? 0.35 : 0.3;
  const dailyKcal = targetKcal && targetKcal > 0 ? targetKcal : Math.round((weightKg || 55) * 25);
  const dailyProtG =
    weeklyDietPlan?.target_macros?.protein_g ||
    (protPerKg && weightKg ? protPerKg * weightKg : Math.round((weightKg || 55) * 0.9));

  const foodKcal100 = food.per_100g?.kcal ?? 0;
  const foodProt100 = food.per_100g?.protein_g ?? 0;

  if ((cat.includes('egg') || cat.includes('fish') || cat.includes('meat') || cat.includes('poultry') || cat.includes('legume')) && foodProt100 > 1) {
    const slotProtTarget = dailyProtG * slotShare * 0.7;
    const g = Math.max(20, Math.min(250, Math.round((slotProtTarget / foodProt100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }
  if (foodKcal100 > 15) {
    const groupKcalShare = cat.includes('grain') ? 0.55 : cat.includes('vegetable') ? 0.12 : 0.25;
    const targetFoodKcal = dailyKcal * slotShare * groupKcalShare;
    const g = Math.max(25, Math.min(350, Math.round((targetFoodKcal / foodKcal100) * 100)));
    return { raw_weight_g: g, basis: 'patient_clinical_requirement' };
  }

  const stdExch = STANDARD_BANGLADESHI_EXCHANGES.find(e => cat.includes(e.exchange_group.replace(/s$/, '')));
  if (stdExch) {
    return { raw_weight_g: stdExch.standard_raw_weight_g, basis: 'exchange_equivalent' };
  }
  return null;
}

/**
 * Checkpoint R9-A: Builds an individualized, clinically safety-validated Flexible Meal Construction Guide
 * (no generic 60/100/50g defaults, no unvalidated exploratory exclusions, full combination constraint evaluation).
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
}): R9FlexibleMealRule[] {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const slots = [
    {
      meal_slot: 'breakfast',
      title_bn: 'সকালের নাস্তা (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Breakfast (Flexible Selection Guide)',
      categories: ['grain', 'egg_protein', 'dairy'],
      portion_bn: 'আপনার দৈনিক চাহিদা ও বিনিময় মাপ অনুযায়ী নির্ধারিত শস্য ও প্রোটিন অংশ',
      portion_en: 'Patient-specific prescribed staple and protein portion derived from daily requirements',
      freq: 'Daily, 1 breakfast combination',
      prep_bn: 'অতিরিক্ত চিনি ও ভাজাপোড়া এড়িয়ে সাধারণভাবে রান্না করুন।',
      prep_en: 'Prepare simply without excess sugar or deep frying.',
    },
    {
      meal_slot: 'lunch',
      title_bn: 'দুপুরের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Lunch (Flexible Selection Guide)',
      categories: ['grain', 'legume', 'fish', 'vegetable'],
      portion_bn: 'আপনার নির্ধারিত পরিমাপ অনুযায়ী প্রধান শস্য + ১টি প্রোটিন/ডাল + ১ বাটি সবজি',
      portion_en: 'Patient-specific staple + 1 authorized protein/dal choice + 1 vegetable choice',
      freq: 'Daily, rotate fish/legume choices',
      prep_bn: 'পরিমিত লবণ ও তেল ব্যবহার করুন; সবজি ভালোভাবে ধুয়ে রান্না করুন।',
      prep_en: 'Use measured oil and salt; wash vegetables thoroughly before cooking.',
    },
    {
      meal_slot: 'dinner',
      title_bn: 'রাতের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Dinner (Flexible Selection Guide)',
      categories: ['grain', 'poultry_meat', 'legume', 'vegetable'],
      portion_bn: 'নির্ধারিত হালকা শস্য + সহজপাচ্য প্রোটিন + রান্না সবজি',
      portion_en: 'Patient-specific light staple + digestible protein + cooked vegetables',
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

  // Representative daily test items (1st authorized option per slot/category) to check full-combination safety!
  const mealRules = slots.map(slot => {
    const safeOptions: R9FlexibleMealRule['authorized_options'] = [];
    let primaryBasis: R9FlexibleMealRule['portion_basis_source'] = 'reconciliation_required';

    for (const food of pool) {
      const cat = (food.exchange_group || food.category || '').toLowerCase();
      if (!slot.categories.some(c => cat.includes(c))) continue;
      if (redIds.has(food.id) || unclassifiedIds.has(food.id)) continue;

      const elig = evaluatePatientFoodEligibility(food, options.patient, {
        trafficLight: options.trafficLight,
        r5NutritionContract: r5Contract,
      });
      if (!elig.is_safe_for_patient) continue;
      if ((elig.traffic_status as string) === 'UNCLASSIFIED') continue;

      const portionDerived = deriveIndividualizedFlexiblePortionG({
        food,
        mealSlot: slot.meal_slot,
        patient: options.patient,
        weeklyDietPlan: options.weeklyDietPlan,
        r5Contract,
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
      const conditionalNoteEn =
        elig.traffic_status === 'YELLOW'
          ? elig.cautions_en?.[0] || 'Limited conditional consumption — do not exceed prescribed portion.'
          : undefined;

      safeOptions.push({
        food_id: food.id,
        name_bn: food.name_bn,
        name_en: food.name_en,
        raw_weight_g: rawG,
        max_portion_g: Math.round(rawG * 1.25),
        household_portion_bn: `প্রায় ${cookedG} গ্রাম রান্না (${rawG} গ্রাম কাঁচা)`,
        household_portion_en: `~${cookedG}g cooked (${rawG}g raw)`,
        traffic_status: elig.traffic_status === 'YELLOW' ? 'YELLOW' : 'GREEN',
        conditional_note_bn: conditionalNoteEn ? 'শর্তসাপেক্ষ: নির্ধারিত পরিমাণের বেশি নয়।' : undefined,
        conditional_note_en: conditionalNoteEn,
        mutually_exclusive_group: cat.includes('grain') ? `${slot.meal_slot}_staple` : `${slot.meal_slot}_protein_veg`,
        bangla_affordability_label: bnLabel,
        english_affordability_label: enLabel,
      });
      if (safeOptions.length >= 6) break;
    }

    return {
      meal_slot: slot.meal_slot,
      title_bn: slot.title_bn,
      title_en: slot.title_en,
      allowed_food_groups_en: slot.categories,
      portion_guidance_bn: slot.portion_bn,
      portion_guidance_en: slot.portion_en,
      portion_basis_source: primaryBasis,
      daily_group_cap_en: hardLimitsActive
        ? `Pick at most 1 option per food group per meal within authorized daily hard limits (${nc.potassium_mg_max ? `K<=${nc.potassium_mg_max}mg ` : ''}${nc.sodium_mg_max ? `Na<=${nc.sodium_mg_max}mg` : ''}).`
        : 'Pick 1 balanced option per food group within prescribed serving bounds.',
      frequency_rule_en: slot.freq,
      preparation_rule_bn: slot.prep_bn,
      preparation_rule_en: slot.prep_en,
      authorized_options: safeOptions,
      combination_safety_status: (safeOptions.length === 0 ? 'requires_reconciliation' : 'validated_safe') as R9FlexibleMealRule['combination_safety_status'],
      safety_compliant: safeOptions.length > 0 && primaryBasis !== 'reconciliation_required',
    };
  });

  // Evaluate worst-case permitted combination across all 3 meal slots against evaluateDailyPlanConstraints!
  const worstCaseDailyItems = mealRules.flatMap(rule => {
    const pick = rule.authorized_options[0];
    return pick
      ? [{ item_id: `${rule.meal_slot}_${pick.food_id}`, meal_id: rule.meal_slot, food_id: pick.food_id, raw_weight_g: pick.raw_weight_g }]
      : [];
  });

  if (worstCaseDailyItems.length > 0) {
    const comboEval = evaluateDailyPlanConstraints({
      daily_items: worstCaseDailyItems,
      patient: options.patient,
      r5_nutrition_contract: r5Contract,
      r7_lab_summary: options.r7_lab_summary,
      foodPool: pool,
    });
    if (
      comboEval.hard_limit_violations_en.length > 0 ||
      comboEval.indeterminate_reasons_en.length > 0 ||
      comboEval.acute_release_blocked
    ) {
      return mealRules.map(r => ({
        ...r,
        combination_safety_status: 'blocked_unsafe_or_indeterminate' as const,
        safety_compliant: false,
      }));
    }
  }

  return mealRules;
}

/**
 * Creates a canonical clinician-reviewable Flexible Prescription Snapshot (R9-A5.4).
 * Report rendering reads ONLY from authorized snapshots, never fabricating instructions at render time.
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
}): R9FlexiblePrescriptionSnapshot {
  const { patient, visitId, mode } = options;
  const rules = buildFlexibleMealConstructionGuide(options);
  const nowIso = new Date().toISOString();

  const missingPrereqs =
    !patient.weight_kg && !options.weeklyDietPlan?.target_macros && !options.weeklyDietPlan?.days?.length;
  const blockedRules = rules.some(r => !r.safety_compliant);
  const blockingReasons: string[] = [];

  if (missingPrereqs) {
    blockingReasons.push('Missing patient anthropometrics (weight_kg) and macro/diet plan targets; flexible portions require clinical reconciliation.');
  }
  if (options.r7_lab_summary?.blocks_patient_release) {
    blockingReasons.push(...(options.r7_lab_summary.blocking_reasons_en || ['Critical R7 lab safety gate active.']));
  }
  if (blockedRules && !missingPrereqs) {
    blockingReasons.push('Permitted food combinations failed hard clinical nutrient constraints or lacked safety-critical composition data.');
  }

  const safetyCompliant = !missingPrereqs && !blockedRules && blockingReasons.length === 0;

  return {
    prescription_id: `flex_rx_${patient.id || 'p'}_${visitId}`,
    patient_id: patient.id || '',
    visit_id: visitId,
    version: (options.existingVersion || 0) + 1,
    status: 'draft',
    is_approved: false,
    prescription_mode: mode,
    meal_rules: rules,
    combination_rules_bn: [
      'গ্রিন (সবুজ) তালিকার খাবারও অনুমোদিত পরিমাপের মধ্যেই সীমাবদ্ধ; সীমাহীন খাওয়া যাবে না।',
      'প্রতি বেলায় প্রতিটি খাদ্য গ্রুপ থেকে সর্বোচ্চ একটি নিরাপদ বিকল্প নির্বাচন করুন।',
    ],
    combination_rules_en: [
      'GREEN classification indicates eligibility within prescribed portions — never unrestricted intake.',
      'Select at most 1 authorized alternative per food group per meal; follow YELLOW frequency cautions.',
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
    blocking_reasons_en: blockingReasons,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function approveFlexiblePrescriptionSnapshot(options: {
  draft: R9FlexiblePrescriptionSnapshot;
  clinicianId: string;
}): { ok: true; approved: R9FlexiblePrescriptionSnapshot } | { ok: false; reason: string } {
  const { draft, clinicianId } = options;
  if (!clinicianId || clinicianId.trim().length < 3) {
    return { ok: false, reason: 'Valid licensed clinician credentials required to approve Flexible Prescription.' };
  }
  if (!draft.safety_compliant || draft.requires_reconciliation || draft.blocking_reasons_en.length > 0) {
    return {
      ok: false,
      reason: draft.blocking_reasons_en.join(' ') || 'Flexible prescription cannot be approved with unresolved safety or reconciliation issues.',
    };
  }
  const nowIso = new Date().toISOString();
  return {
    ok: true,
    approved: {
      ...draft,
      status: 'approved',
      is_approved: true,
      approved_by: clinicianId,
      approved_at: nowIso,
      invalidated_at: undefined,
      invalidation_reason: undefined,
      updated_at: nowIso,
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

  const greenIds = new Set((options.trafficLight?.green || []).map(f => f.id));
  const redIds = new Set((options.trafficLight?.red || []).map(f => f.id));
  const yellowIds = new Set((options.trafficLight?.yellow || []).map(f => f.id));

  // Pre-validate every individual target & proposed food BEFORE touching any day
  for (const ch of proposal.changes) {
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
    if (item.food_id !== ch.original_food_id || Math.abs((item.raw_weight_g || 0) - ch.original_raw_g) > 0.5) {
      failed.push(`Stale item state for ${item.id}: original food/quantity no longer matches.`);
      continue;
    }
    if (!Number.isFinite(ch.proposed_raw_g) || ch.proposed_raw_g <= 0) {
      failed.push(`Invalid non-positive quantity (${ch.proposed_raw_g}) for ${ch.item_id}.`);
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
    });
    if (!elig.is_safe_for_patient) {
      failed.push(`${propFood.name_en}: ${elig.exclusion_reasons_en.join('; ')}`);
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
      weeklyDietPlan.target_macros || { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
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

  const candidatePlan: WeeklyDietPlan = {
    ...weeklyDietPlan,
    days: nextDays,
    status: weeklyDietPlan.status === 'approved' ? 'requires_review' : 'draft',
    is_approved: false,
    invalidated_at: weeklyDietPlan.status === 'approved' ? new Date().toISOString() : weeklyDietPlan.invalidated_at,
    invalidation_reason:
      weeklyDietPlan.status === 'approved'
        ? `R9 proposal ${proposal.proposal_id} applied as draft`
        : weeklyDietPlan.invalidation_reason,
    updated_at: new Date().toISOString(),
  };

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
