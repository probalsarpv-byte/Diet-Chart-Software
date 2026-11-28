/**
 * SHUDDHO PHASE R9: U13 NON-DESTRUCTIVE NUTRITION WHAT-IF SIMULATOR
 * Simulated prices NEVER mutate real price snapshots.
 * Revalidates patient/visit/plan context, clinical constraints & incomplete data before applying as draft.
 */

import { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import { R9PriceSnapshot, R9WhatIfResult, R9WhatIfScenario } from '../../types/r9Affordability';
import { aggregateMealItemsNutrients, R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { evaluateDailyPlanConstraints } from '../r8/substitutionEngine';
import { calculateDayPlanMarketCost } from './affordabilityOptimizer';

export function simulateWhatIfScenario(options: {
  scenario: R9WhatIfScenario;
  plan: WeeklyDietPlan;
  patient: Partial<PatientProfile>;
  visitId: string;
  snapshot: R9PriceSnapshot;
  division: string;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  foodPool?: FoodItem[];
}): R9WhatIfResult {
  const { scenario, plan, patient, visitId, snapshot, division, r5_contract, r7_lab_summary } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;

  // Validate exact patient, visit, plan_id & plan_version context
  if (!patient.id || scenario.patient_id !== patient.id || plan.patient_id !== patient.id) {
    return {
      scenario_id: scenario.scenario_id,
      is_valid_context: false,
      rejection_reason: 'Patient ID mismatch: scenario cannot cross patients.',
      baseline_cost_bdt: null,
      simulated_cost_bdt: null,
      cost_delta_bdt: null,
      nutrient_deltas: {},
      safety_compliant: false,
      safety_violations: ['Patient mismatch'],
      indeterminate_reasons: [],
      price_coverage_pct: 0,
    };
  }
  if (scenario.visit_id !== visitId || (plan.visit_id && plan.visit_id !== visitId)) {
    return {
      scenario_id: scenario.scenario_id,
      is_valid_context: false,
      rejection_reason: 'Visit ID mismatch: stale or cross-visit scenario rejected.',
      baseline_cost_bdt: null,
      simulated_cost_bdt: null,
      cost_delta_bdt: null,
      nutrient_deltas: {},
      safety_compliant: false,
      safety_violations: ['Visit mismatch'],
      indeterminate_reasons: [],
      price_coverage_pct: 0,
    };
  }
  if (scenario.plan_id !== plan.plan_id || scenario.plan_version !== plan.version) {
    return {
      scenario_id: scenario.scenario_id,
      is_valid_context: false,
      rejection_reason: 'Stale scenario: plan_id or plan_version has changed since scenario creation.',
      baseline_cost_bdt: null,
      simulated_cost_bdt: null,
      cost_delta_bdt: null,
      nutrient_deltas: {},
      safety_compliant: false,
      safety_violations: ['Stale plan version'],
      indeterminate_reasons: [],
      price_coverage_pct: 0,
    };
  }

  // Clone Day 1 cleanly (non-destructive)
  const baseDay = plan.days[0];
  if (!baseDay) {
    return {
      scenario_id: scenario.scenario_id,
      is_valid_context: false,
      rejection_reason: 'No Day 1 available in plan.',
      baseline_cost_bdt: null,
      simulated_cost_bdt: null,
      cost_delta_bdt: null,
      nutrient_deltas: {},
      safety_compliant: false,
      safety_violations: ['Empty plan'],
      indeterminate_reasons: [],
      price_coverage_pct: 0,
    };
  }

  const simulatedDay = {
    ...baseDay,
    meals: baseDay.meals.map(meal => ({
      ...meal,
      items: meal.items.map(item => {
        const swap = scenario.food_swaps?.find(s => s.meal_id === meal.id && s.item_id === item.id);
        const portion = scenario.portion_changes?.find(p => p.meal_id === meal.id && p.item_id === item.id);
        if (swap) {
          return {
            ...item,
            food_id: swap.new_food_id,
            raw_weight_g: swap.new_raw_g,
            is_recipe_item: false,
            recipe_reference: undefined,
          };
        }
        if (portion) {
          return { ...item, raw_weight_g: portion.new_raw_g };
        }
        return item;
      }),
    })),
  };

  // Simulated non-persistent snapshot copy for inflation / category price scenarios
  const inflationFactor = 1 + (scenario.price_inflation_pct || 0) / 100;
  const simulatedSnapshot: R9PriceSnapshot = {
    ...snapshot,
    observations: snapshot.observations.map(obs => {
      const cat = snapshot.baseline_tiers.find(b => b.food_id === obs.food_id)?.comparison_group;
      const catFactor = cat && scenario.category_price_adjustments_pct?.[cat] !== undefined
        ? 1 + scenario.category_price_adjustments_pct[cat] / 100
        : inflationFactor;
      return {
        ...obs,
        normalized_price: Math.round(obs.normalized_price * catFactor * 100) / 100,
      };
    }),
  };

  const baseCost = calculateDayPlanMarketCost({ day: baseDay, division, snapshot, foodPool: pool });
  const simCost = calculateDayPlanMarketCost({
    day: simulatedDay,
    division: scenario.override_division || division,
    snapshot: simulatedSnapshot,
    foodPool: pool,
  });

  const toResolvable = (d: typeof baseDay) =>
    d.meals.flatMap(m =>
      m.items.map(it => ({
        item_id: it.id,
        meal_id: m.id,
        food_id: it.food_id,
        raw_weight_g: it.raw_weight_g,
        is_recipe_item: it.is_recipe_item,
        recipe_reference: it.recipe_reference,
      }))
    );

  const baseNutr = aggregateMealItemsNutrients(toResolvable(baseDay), ['energy', 'protein', 'potassium', 'sodium'], pool);
  const simEval = evaluateDailyPlanConstraints({
    daily_items: toResolvable(simulatedDay),
    baseline_daily_totals: baseNutr,
    patient,
    r5_nutrition_contract: r5_contract,
    r7_lab_summary,
    foodPool: pool,
  });

  const nutrient_deltas: R9WhatIfResult['nutrient_deltas'] = {};
  for (const key of ['energy', 'protein', 'potassium', 'sodium']) {
    const bVal = baseNutr[key]?.known_total ?? 0;
    const sVal = simEval.daily_totals[key]?.known_total ?? 0;
    nutrient_deltas[key] = {
      baseline: Math.round(bVal * 10) / 10,
      simulated: Math.round(sVal * 10) / 10,
      delta: Math.round((sVal - bVal) * 10) / 10,
      unit: key === 'energy' ? 'kcal' : key === 'protein' ? 'g' : 'mg',
      is_incomplete: Boolean(simEval.daily_totals[key]?.is_incomplete),
    };
  }

  const safetyCompliant =
    simEval.hard_limit_violations_en.length === 0 &&
    simEval.indeterminate_reasons_en.length === 0 &&
    !simEval.acute_release_blocked;

  const coveragePct =
    simCost.total_item_count > 0
      ? Math.round((simCost.priced_item_count / simCost.total_item_count) * 100)
      : 0;

  return {
    scenario_id: scenario.scenario_id,
    is_valid_context: true,
    baseline_cost_bdt: baseCost.known_cost_bdt,
    simulated_cost_bdt: simCost.known_cost_bdt,
    cost_delta_bdt: Math.round((simCost.known_cost_bdt - baseCost.known_cost_bdt) * 100) / 100,
    nutrient_deltas,
    safety_compliant: safetyCompliant,
    safety_violations: simEval.hard_limit_violations_en,
    indeterminate_reasons: simEval.indeterminate_reasons_en,
    price_coverage_pct: coveragePct,
  };
}
