/**
 * SHUDDHO PHASE R9: U09 AFFORDABILITY OPTIMIZER & FLEXIBLE MEAL CONSTRUCTION ENGINE
 * Clinical safety (R5/R7/R8) ALWAYS overrides financial optimization.
 */

import { DayPlan, FoodItem, PatientProfile, TrafficLightResult } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import {
  R9BaselineAffordabilityTier,
  R9BudgetOptimizationRequest,
  R9BudgetOptimizationResult,
  R9FlexibleMealRule,
  R9OptimizationProposedSwap,
  R9PriceSnapshot,
} from '../../types/r9Affordability';
import { R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import {
  evaluateDailyPlanConstraints,
  evaluateFoodSubstitutions,
} from '../r8/substitutionEngine';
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
  const day = request.plan.days.find(d => d.day_number === targetDayNum) || request.plan.days[0];
  if (!day) {
    return {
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

      for (const cand of subRes.ranked_candidates.slice(0, 8)) {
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

        if (!isCheaperNumerically && !(isQualitative && isCheaperTier)) {
          continue;
        }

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

/**
 * Addendum Sections 52 & 57: Builds Flexible Meal Construction Guidance (Mode B / Mode C)
 * without forcing a fixed 7-day menu, while respecting clinical exclusions & hard constraints.
 */
export function buildFlexibleMealConstructionGuide(options: {
  patient: Partial<PatientProfile>;
  trafficLight?: TrafficLightResult;
  r5_contract?: R5NutritionAdjustmentContract;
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
      portion_bn: '১ বাটি শস্য + ১টি নিরাপদ প্রোটিন অংশ',
      portion_en: '1 prescribed grain portion + 1 safe protein portion',
      freq: 'Daily, 1 breakfast combination',
      prep_bn: 'অতিরিক্ত চিনি ও ভাজাপোড়া এড়িয়ে সাধারণভাবে রান্না করুন।',
      prep_en: 'Prepare simply without excess sugar or deep frying.',
    },
    {
      meal_slot: 'lunch',
      title_bn: 'দুপুরের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Lunch (Flexible Selection Guide)',
      categories: ['grain', 'legume', 'fish', 'vegetable'],
      portion_bn: 'নির্ধারিত ভাত/রুটি + ১ বাটি ডাল বা মাছ + ১ বাটি সবজি',
      portion_en: 'Prescribed staple grain + 1 protein/dal portion + 1 vegetable portion',
      freq: 'Daily, rotate fish/legume choices',
      prep_bn: 'পরিমিত লবণ ও তেল ব্যবহার করুন; সবজি ভালোভাবে ধুয়ে রান্না করুন।',
      prep_en: 'Use measured oil and salt; wash vegetables thoroughly before cooking.',
    },
    {
      meal_slot: 'dinner',
      title_bn: 'রাতের খাবার (নমনীয় বিকল্প নির্দেশিকা)',
      title_en: 'Dinner (Flexible Selection Guide)',
      categories: ['grain', 'poultry_meat', 'legume', 'vegetable'],
      portion_bn: 'হালকা শস্য + সহজপাচ্য প্রোটিন + সবজি',
      portion_en: 'Light staple + digestible protein + cooked vegetables',
      freq: 'Daily, finish >= 2h before sleep',
      prep_bn: 'হালকা মসলায় কম তেলে রান্না করুন।',
      prep_en: 'Cook lightly with minimal oil and gentle spices.',
    },
  ];

  const redIds = new Set((options.trafficLight?.red || []).map(r => r.id));

  return slots.map(slot => {
    const safeOptions: R9FlexibleMealRule['authorized_options'] = [];
    for (const food of pool) {
      const cat = (food.exchange_group || food.category || '').toLowerCase();
      if (!slot.categories.some(c => cat.includes(c))) continue;
      if (redIds.has(food.id)) continue;

      const elig = evaluatePatientFoodEligibility(food, options.patient, {
        trafficLight: options.trafficLight,
        r5NutritionContract: options.r5_contract,
      });
      if (!elig.is_safe_for_patient) continue;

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

      safeOptions.push({
        food_id: food.id,
        name_bn: food.name_bn,
        name_en: food.name_en,
        raw_weight_g: cat.includes('grain') ? 60 : cat.includes('vegetable') ? 100 : 50,
        traffic_status: elig.traffic_status === 'YELLOW' ? 'YELLOW' : 'GREEN',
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
      frequency_rule_en: slot.freq,
      preparation_rule_bn: slot.prep_bn,
      preparation_rule_en: slot.prep_en,
      authorized_options: safeOptions,
      safety_compliant: true,
    };
  });
}
