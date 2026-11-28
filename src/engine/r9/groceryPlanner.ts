/**
 * SHUDDHO PHASE R9: U12 SMART GROCERY & MEAL PREPARATION PLANNER
 * Aggregates 7-day individual plans & Family Kitchen snapshots:
 * - Counts shared recipe ingredients ONCE (via recipe_reference snapshot * prescribed_servings)
 * - Excludes unselected hypothetical food alternatives
 * - Applies verified edible_fraction ONCE for as-purchased quantities
 * - Deducts pantry stock & computes package rounding
 */

import { FoodItem, WeeklyDietPlan } from '../../types';
import { R9GroceryItem, R9GroceryPlan, R9PriceSnapshot } from '../../types/r9Affordability';
import { R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { getVerifiedEdibleFraction } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';

export function buildSmartGroceryPlan(options: {
  plans: WeeklyDietPlan[];
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  pantry_stock_g?: Record<string, number>;
  package_sizes_g?: Record<string, number>;
  foodPool?: FoodItem[];
}): R9GroceryPlan {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  const rawTotals = new Map<string, number>();

  for (const plan of options.plans) {
    for (const day of plan.days || []) {
      for (const meal of day.meals || []) {
        for (const item of meal.items || []) {
          // NOTE: Do NOT include unselected item.alternatives in mandatory grocery purchases!
          if (item.is_recipe_item && item.recipe_reference?.ingredients_snapshot) {
            const scale =
              (item.recipe_reference.prescribed_servings || 1) /
              Math.max(1, item.recipe_reference.recipe_servings_base || 1);
            for (const ing of item.recipe_reference.ingredients_snapshot) {
              rawTotals.set(ing.food_id, (rawTotals.get(ing.food_id) || 0) + ing.raw_weight_g * scale);
            }
          } else {
            rawTotals.set(item.food_id, (rawTotals.get(item.food_id) || 0) + (Number(item.raw_weight_g) || 0));
          }
        }
      }
    }
  }

  const items: R9GroceryItem[] = [];
  let knownSubtotal = 0;
  const unpricedNames: string[] = [];

  for (const [foodId, rawEdibleG] of Array.from(rawTotals.entries())) {
    const food = foodMap.get(foodId);
    const ef = getVerifiedEdibleFraction(food);
    const asPurchasedG = Math.round((rawEdibleG / ef) * 10) / 10;
    const pantryG = Math.max(0, options.pantry_stock_g?.[foodId] || 0);
    const remainingG = Math.max(0, Math.round((asPurchasedG - pantryG) * 10) / 10);
    const pkgSize = options.package_sizes_g?.[foodId];
    const roundedPackages = pkgSize && pkgSize > 0 ? Math.ceil(remainingG / pkgSize) : undefined;
    const roundedPurchaseG =
      roundedPackages !== undefined && pkgSize ? roundedPackages * pkgSize : remainingG;

    const resolved = resolveFoodMarketPrice({
      food_id: foodId,
      comparison_group: food?.exchange_group || food?.category,
      division: options.division,
      district: options.district,
      snapshot: options.snapshot,
    });

    let estCost: number | null = null;
    let costMin: number | undefined;
    let costMax: number | undefined;
    if (resolved.resolved_price_bdt_per_kg_or_unit !== null && resolved.purchase_unit === 'kg') {
      estCost = Math.round((roundedPurchaseG / 1000) * resolved.resolved_price_bdt_per_kg_or_unit * 100) / 100;
      knownSubtotal += estCost;
      if (resolved.price_min !== undefined) {
        costMin = Math.round((roundedPurchaseG / 1000) * resolved.price_min * 100) / 100;
      }
      if (resolved.price_max !== undefined) {
        costMax = Math.round((roundedPurchaseG / 1000) * resolved.price_max * 100) / 100;
      }
    } else {
      unpricedNames.push(food?.name_en || foodId);
    }

    items.push({
      food_id: foodId,
      food_name_en: food?.name_en || foodId,
      food_name_bn: food?.name_bn || foodId,
      raw_edible_required_g: Math.round(rawEdibleG * 10) / 10,
      verified_edible_fraction: ef,
      as_purchased_required_g: asPurchasedG,
      pantry_stock_g: pantryG,
      remaining_to_purchase_g: remainingG,
      package_size_g: pkgSize,
      rounded_purchase_packages: roundedPackages,
      rounded_purchase_g: roundedPurchaseG,
      estimated_cost_bdt: estCost,
      cost_min_bdt: costMin,
      cost_max_bdt: costMax,
      price_source: `${resolved.source_name} (${resolved.effective_scope})`,
      is_unpriced: estCost === null,
    });
  }

  return {
    is_draft_derived: options.plans.some(p => p.status !== 'approved' || !p.is_approved),
    division: options.division,
    items: items.sort((a, b) => a.food_name_en.localeCompare(b.food_name_en)),
    known_subtotal_bdt: Math.round(knownSubtotal * 100) / 100,
    unpriced_count: unpricedNames.length,
    unpriced_food_names_en: unpricedNames,
  };
}

export function exportGroceryPlanCsv(grocery: R9GroceryPlan): string {
  const header = [
    'food_id',
    'food_name_en',
    'raw_edible_g',
    'edible_fraction',
    'as_purchased_g',
    'pantry_stock_g',
    'remaining_to_purchase_g',
    'rounded_purchase_g',
    'estimated_cost_bdt',
    'price_source',
    'draft_status',
  ].join(',');
  const rows = grocery.items.map(it =>
    [
      it.food_id,
      `"${it.food_name_en.replace(/"/g, '""')}"`,
      it.raw_edible_required_g,
      it.verified_edible_fraction,
      it.as_purchased_required_g,
      it.pantry_stock_g,
      it.remaining_to_purchase_g,
      it.rounded_purchase_g,
      it.estimated_cost_bdt ?? 'UNPRICED',
      `"${it.price_source.replace(/"/g, '""')}"`,
      grocery.is_draft_derived ? 'DRAFT_DERIVED' : 'APPROVED_PLAN',
    ].join(',')
  );
  return [header, ...rows].join('\n');
}
