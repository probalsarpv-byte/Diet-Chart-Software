/**
 * SHUDDHO PHASE R9: U13 NON-DESTRUCTIVE NUTRITION WHAT-IF SIMULATOR
 * Simulated prices NEVER mutate real price snapshots.
 * Revalidates patient/visit/plan context, clinical constraints & incomplete data before applying as draft.
 */

import { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import { R8Recipe } from '../../types/r8FoodKnowledge';
import { R9PriceSnapshot, R9ProposalSubmission, R9WhatIfResult, R9WhatIfScenario } from '../../types/r9Affordability';
import { R8_REPRESENTATIVE_RECIPES } from '../../data/r8RecipesData';
import { aggregateMealItemsNutrients, R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { evaluateDailyPlanConstraints } from '../r8/substitutionEngine';
import { calculateDayPlanMarketCost } from './affordabilityOptimizer';
import { resolveFoodMarketPrice } from './priceResolution';

export function simulateWhatIfScenario(options: {
  scenario: R9WhatIfScenario;
  plan: WeeklyDietPlan;
  patient: Partial<PatientProfile>;
  visitId: string;
  snapshot: R9PriceSnapshot;
  division: string;
  r5_contract?: R5NutritionAdjustmentContract;
  r7_lab_summary?: R7LabIntelligenceSummary;
  recipes?: R8Recipe[];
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

  const targetDayNum = scenario.day_number || plan.days[0]?.day_number || 1;
  const baseDay = plan.days.find(d => d.day_number === targetDayNum) || plan.days[0];
  if (!baseDay) {
    return {
      scenario_id: scenario.scenario_id,
      is_valid_context: false,
      rejection_reason: 'No Day available in plan.',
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

  const recipePool = options.recipes || R8_REPRESENTATIVE_RECIPES;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  const simulatedDay = {
    ...baseDay,
    meals: baseDay.meals.map(meal => {
      const removedIds = new Set(
        (scenario.item_removals || [])
          .filter(r => (!r.day_number || r.day_number === baseDay.day_number) && r.meal_id === meal.id)
          .map(r => r.item_id)
      );

      const transformedItems = meal.items
        .filter(item => !removedIds.has(item.id))
        .map(item => {
          const rSwap = scenario.recipe_swaps?.find(
            rs => (!rs.day_number || rs.day_number === baseDay.day_number) && rs.meal_id === meal.id && rs.item_id === item.id
          );
          if (rSwap) {
            const rec = recipePool.find(r => r.recipe_id === rSwap.new_recipe_id);
            if (rec) {
              return {
                ...item,
                food_id: rec.recipe_id,
                food_name_en: rec.name_en,
                food_name_bn: rec.name_bn,
                is_recipe_item: true,
                recipe_reference: {
                  recipe_id: rec.recipe_id,
                  version: rec.version || '1.0',
                  name_en: rec.name_en,
                  name_bn: rec.name_bn,
                  recipe_servings_base: rec.servings,
                  prescribed_servings: rSwap.servings || 1,
                  ingredients_snapshot: rec.ingredients.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g })),
                },
              };
            }
          }

          const swap = scenario.food_swaps?.find(
            s => (!s.day_number || s.day_number === baseDay.day_number) && s.meal_id === meal.id && s.item_id === item.id
          );
          const portion = scenario.portion_changes?.find(
            p => (!p.day_number || p.day_number === baseDay.day_number) && p.meal_id === meal.id && p.item_id === item.id
          );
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
        });

      const addedItems = (scenario.item_additions || [])
        .filter(a => (!a.day_number || a.day_number === baseDay.day_number) && a.meal_id === meal.id)
        .map((a, idx) => {
          const f = foodMap.get(a.food_id);
          return {
            id: `sim_add_${meal.id}_${idx}`,
            food_id: a.food_id,
            food_name_en: f?.name_en || a.food_id,
            food_name_bn: f?.name_bn || a.food_id,
            category: (f?.category || 'vegetables_other') as FoodItem['category'],
            raw_weight_g: a.raw_weight_g,
            cooked_weight_g: a.raw_weight_g,
            cooked_display_bn: `${a.raw_weight_g} গ্রাম`,
            cooked_display_en: `${a.raw_weight_g}g`,
            kcal: 0,
            protein_g: 0,
            carbs_g: 0,
            fat_g: 0,
            fiber_g: 0,
            prep_note_bn: '',
            prep_note_en: '',
            traffic_status: 'GREEN' as const,
            is_locked: false,
            alternatives: [],
          };
        });

      return {
        ...meal,
        items: [...transformedItems, ...addedItems],
      };
    }),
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

  let pantrySavingsBdt = 0;
  if (scenario.pantry_adjustments_g) {
    for (const [fid, grams] of Object.entries(scenario.pantry_adjustments_g)) {
      if (grams <= 0) continue;
      const f = foodMap.get(fid);
      const rp = resolveFoodMarketPrice({
        food_id: fid,
        comparison_group: f?.exchange_group || f?.category,
        division: scenario.override_division || division,
        snapshot: simulatedSnapshot,
      });
      if (rp.resolved_price_bdt_per_kg_or_unit !== null && rp.purchase_unit === 'kg') {
        pantrySavingsBdt += (grams / 1000) * rp.resolved_price_bdt_per_kg_or_unit;
      }
    }
  }

  const budgetTarget = scenario.new_budget_bdt ?? null;
  const budgetVariance =
    budgetTarget !== null ? Math.round((simCost.known_cost_bdt - budgetTarget) * 100) / 100 : null;

  return {
    scenario_id: scenario.scenario_id,
    is_valid_context: true,
    baseline_cost_bdt: baseCost.known_cost_bdt,
    simulated_cost_bdt: simCost.known_cost_bdt,
    cost_delta_bdt: Math.round((simCost.known_cost_bdt - baseCost.known_cost_bdt) * 100) / 100,
    budget_target_bdt: budgetTarget,
    budget_variance_bdt: budgetVariance,
    pantry_adjusted_grocery_savings_bdt:
      pantrySavingsBdt > 0 ? Math.round(pantrySavingsBdt * 100) / 100 : null,
    nutrient_deltas,
    safety_compliant: safetyCompliant,
    safety_violations: simEval.hard_limit_violations_en,
    indeterminate_reasons: simEval.indeterminate_reasons_en,
    price_coverage_pct: coveragePct,
  };
}

export function buildProposalSubmissionFromWhatIf(
  scenario: R9WhatIfScenario,
  plan: WeeklyDietPlan
): R9ProposalSubmission | null {
  const changes: R9ProposalSubmission['changes'] = [];
  for (const sw of scenario.food_swaps || []) {
    const day = plan.days.find(d => d.day_number === (sw.day_number || scenario.day_number || 1));
    const meal = day?.meals.find(m => m.id === sw.meal_id);
    const item = meal?.items.find(i => i.id === sw.item_id);
    if (!day || !meal || !item) continue;
    changes.push({
      day_number: day.day_number,
      meal_id: meal.id,
      item_id: item.id,
      original_food_id: item.food_id,
      original_raw_g: item.raw_weight_g,
      proposed_food_id: sw.new_food_id,
      proposed_raw_g: sw.new_raw_g,
    });
  }
  for (const pc of scenario.portion_changes || []) {
    const day = plan.days.find(d => d.day_number === (pc.day_number || scenario.day_number || 1));
    const meal = day?.meals.find(m => m.id === pc.meal_id);
    const item = meal?.items.find(i => i.id === pc.item_id);
    if (!day || !meal || !item) continue;
    changes.push({
      day_number: day.day_number,
      meal_id: meal.id,
      item_id: item.id,
      original_food_id: item.food_id,
      original_raw_g: item.raw_weight_g,
      proposed_food_id: item.food_id,
      proposed_raw_g: pc.new_raw_g,
    });
  }
  if (changes.length === 0) return null;
  return {
    proposal_id: `prop_sim_${scenario.scenario_id}_${Date.now()}`,
    patient_id: scenario.patient_id,
    visit_id: scenario.visit_id,
    baseline_plan_id: plan.plan_id,
    baseline_plan_version: plan.version,
    price_snapshot_version: scenario.price_snapshot_version,
    created_at: new Date().toISOString(),
    label_en: `What-If Scenario: ${scenario.label_en}`,
    changes,
  };
}
