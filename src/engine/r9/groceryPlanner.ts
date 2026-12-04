/**
 * SHUDDHO PHASE R9: U12 SMART GROCERY & MEAL PREPARATION PLANNER
 * Aggregates 7-day individual plans & Family Kitchen snapshots:
 * - Counts shared recipe ingredients ONCE (via recipe_reference snapshot * prescribed_servings)
 * - Excludes unselected hypothetical food alternatives
 * - Applies verified edible_fraction ONCE for as-purchased quantities
 * - Deducts pantry stock & computes package rounding
 */

import { FoodItem, WeeklyDietPlan } from '../../types';
import { R8Recipe } from '../../types/r8FoodKnowledge';
import {
  R9BatchPrepScheduleItem,
  R9GroceryItem,
  R9GroceryPlan,
  R9Household,
  R9HouseholdMealAllocation,
  R9PriceSnapshot,
} from '../../types/r9Affordability';
import { foodBelongsToCategory, R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { getVerifiedEdibleFraction } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';

export function buildMealPrepSchedule(options: {
  plans: WeeklyDietPlan[];
  day_numbers?: number[];
  foodPool?: FoodItem[];
  household_allocations?: R9HouseholdMealAllocation[];
}): R9BatchPrepScheduleItem[] {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  const rawTotals = new Map<string, number>();

  for (const plan of options.plans) {
    for (const day of plan.days || []) {
      if (options.day_numbers?.length && !options.day_numbers.includes(day.day_number)) continue;
      for (const meal of day.meals || []) {
        for (const item of meal.items || []) {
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

  const buckets: Record<
    'staples' | 'protein_dal' | 'vegetables' | 'oils_condiments',
    Array<{ food_id: string; food_name_en: string; food_name_bn: string; total_raw_g: number; total_as_purchased_g: number }>
  > = {
    staples: [],
    protein_dal: [],
    vegetables: [],
    oils_condiments: [],
  };

  for (const [foodId, rawG] of Array.from(rawTotals.entries())) {
    const f = foodMap.get(foodId);
    const ef = getVerifiedEdibleFraction(f);
    const entry = {
      food_id: foodId,
      food_name_en: f?.name_en || foodId,
      food_name_bn: f?.name_bn || foodId,
      total_raw_g: Math.round(rawG * 10) / 10,
      total_as_purchased_g: Math.round((rawG / ef) * 10) / 10,
    };
    const cat = (f?.category || f?.exchange_group || '').toLowerCase();
    const isGrain = f ? foodBelongsToCategory(f, 'grain') || cat.includes('cereal') || cat.includes('grain') || cat.includes('rice') : false;
    const isProteinOrDal = f
      ? foodBelongsToCategory(f, 'protein') ||
        foodBelongsToCategory(f, 'dairy') ||
        cat.includes('protein') ||
        cat.includes('legume') ||
        cat.includes('dal') ||
        cat.includes('fish') ||
        cat.includes('meat') ||
        cat.includes('egg')
      : false;
    const isOilOrSpice = f
      ? foodBelongsToCategory(f, 'fat_oil') ||
        foodBelongsToCategory(f, 'spice_herb') ||
        foodBelongsToCategory(f, 'condiment') ||
        foodBelongsToCategory(f, 'sweetener') ||
        cat.includes('oil') ||
        cat.includes('fat') ||
        cat.includes('spice')
      : false;
    if (isGrain) {
      buckets.staples.push(entry);
    } else if (isProteinOrDal) {
      buckets.protein_dal.push(entry);
    } else if (isOilOrSpice) {
      buckets.oils_condiments.push(entry);
    } else {
      buckets.vegetables.push(entry);
    }
  }

  const separateMembers = (options.household_allocations || [])
    .flatMap(a => a.member_allocations.filter(m => m.clinical_status === 'separate_prep_required').map(m => m.member_name));

  const schedule: R9BatchPrepScheduleItem[] = [];
  if (buckets.staples.length > 0) {
    schedule.push({
      category_en: 'Grains & Staples Prep',
      category_bn: 'চাল, আটা ও শস্যদানা প্রস্তুতি',
      prep_task_en: 'Pre-measure dry staples per meal slot; rinse rice cleanly before cooking without discarding fortified/parboiled excess unnecessarily.',
      prep_task_bn: 'প্রতি বেলার চাল/আটা শুকনো অবস্থায় মেপে আলাদা করে রাখুন; রান্নার আগে পরিষ্কার পানিতে ধুয়ে নিন।',
      foods: buckets.staples,
    });
  }
  if (buckets.protein_dal.length > 0) {
    schedule.push({
      category_en: 'Dal, Fish & Protein Portioning',
      category_bn: 'ডাল, মাছ ও প্রোটিন অংশীকরণ',
      prep_task_en: 'Pre-soak pulses 30–60 min; freeze clean raw fish/meat into individual daily portions to prevent cross-contact and portion drift.',
      prep_task_bn: 'ডাল ৩০–৬০ মিনিট ভিজিয়ে রাখুন; মাছ/মাংস প্রতিদিনের নির্দিষ্ট ওজনে আলাদা প্যাকেটে ভাগ করে সংরক্ষণ করুন।',
      foods: buckets.protein_dal,
      separate_prep_members: separateMembers.length > 0 ? Array.from(new Set(separateMembers)) : undefined,
    });
  }
  if (buckets.vegetables.length > 0) {
    schedule.push({
      category_en: 'Vegetables & Produce Batch Prep',
      category_bn: 'শাকসবজি ধোয়া ও কাটার প্রস্তুতি',
      prep_task_en: 'Wash whole leaves/vegetables before cutting to reduce micronutrient loss; soak & drain only if potassium leaching is prescribed.',
      prep_task_bn: 'শাকসবজি কাটার আগে ধুয়ে নিন; শুধুমাত্র চিকিৎসকের পটাশিয়াম কমানোর নির্দেশ থাকলে ভিজিয়ে পানি ফেলে দিন।',
      foods: buckets.vegetables,
    });
  }
  if (buckets.oils_condiments.length > 0) {
    schedule.push({
      category_en: 'Measured Cooking Oil & Condiments',
      category_bn: 'পরিমিত তেল ও মশলার হিসাব',
      prep_task_en: 'Measure daily cooking oil allocation with teaspoon/tablespoon upfront to avoid excess hidden calories and fat.',
      prep_task_bn: 'প্রতিদিন রান্নার তেল চা চামচ দিয়ে মেপে নিন, অতিরিক্ত তেল ব্যবহার এড়িয়ে চলুন।',
      foods: buckets.oils_condiments,
    });
  }

  return schedule;
}

export function buildSmartGroceryPlan(options: {
  plans: WeeklyDietPlan[];
  day_numbers?: number[];
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  pantry_stock_g?: Record<string, number>;
  package_sizes_g?: Record<string, number>;
  household?: R9Household | null;
  household_recipe_batches?: Array<{ recipe: R8Recipe; total_servings: number }>;
  household_allocations?: R9HouseholdMealAllocation[];
  foodPool?: FoodItem[];
}): R9GroceryPlan {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));
  const rawTotals = new Map<string, number>();

  for (const plan of options.plans) {
    for (const day of plan.days || []) {
      if (options.day_numbers?.length && !options.day_numbers.includes(day.day_number)) continue;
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

  // Optional household shared recipe batches (counted ONCE per batch, never per-member duplicate!)
  for (const batch of options.household_recipe_batches || []) {
    const scale = Math.max(0, batch.total_servings) / Math.max(1, batch.recipe.servings || 1);
    for (const ing of batch.recipe.ingredients) {
      rawTotals.set(ing.food_id, (rawTotals.get(ing.food_id) || 0) + ing.raw_weight_g * scale);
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

  const meal_prep_schedule = buildMealPrepSchedule({
    plans: options.plans,
    day_numbers: options.day_numbers,
    foodPool: pool,
    household_allocations: options.household_allocations,
  });

  return {
    is_draft_derived: options.plans.some(p => p.status !== 'approved' || !p.is_approved),
    division: options.division,
    day_numbers: options.day_numbers,
    included_household_name: options.household?.household_name,
    items: items.sort((a, b) => a.food_name_en.localeCompare(b.food_name_en)),
    known_subtotal_bdt: Math.round(knownSubtotal * 100) / 100,
    unpriced_count: unpricedNames.length,
    unpriced_food_names_en: unpricedNames,
    meal_prep_schedule,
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
