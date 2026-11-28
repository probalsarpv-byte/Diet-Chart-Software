/**
 * SHUDDHO PHASE R9: U10 FAMILY KITCHEN OPTIMIZER
 * Preserves independent member clinical evaluations, allergy cross-contact protection,
 * and strict separation between household logistics and individual clinical authorization.
 */

import { FoodItem } from '../../types';
import { R8Recipe } from '../../types/r8FoodKnowledge';
import {
  R9Household,
  R9HouseholdMealAllocation,
  R9HouseholdPrepMode,
  R9PriceSnapshot,
} from '../../types/r9Affordability';
import { R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { computeRecipeAnalysis } from '../r8/recipeEngine';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';

export function planHouseholdSharedRecipe(options: {
  household: R9Household;
  recipe: R8Recipe;
  snapshot: R9PriceSnapshot;
  foodPool?: FoodItem[];
}): R9HouseholdMealAllocation {
  const { household, recipe, snapshot } = options;
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const foodMap = new Map(pool.map(f => [f.id, f]));

  const analysis = computeRecipeAnalysis(recipe, { foods: pool });
  const perServingRawG = analysis.total_raw_ingredient_g / Math.max(1, recipe.servings);
  const perServingKcal = analysis.nutrients['energy']?.per_serving ?? null;
  const perServingProt = analysis.nutrients['protein']?.per_serving ?? null;

  // Compute cost per serving
  let totalRecipeCost: number | null = 0;
  for (const ing of recipe.ingredients) {
    const f = foodMap.get(ing.food_id);
    const res = resolveFoodMarketPrice({
      food_id: ing.food_id,
      comparison_group: f?.exchange_group || f?.category,
      division: household.division,
      district: household.district,
      snapshot,
    });
    const sc = calculateServingCostFromPrice({
      food: f,
      prescribed_edible_g: ing.raw_weight_g,
      resolved_price: res,
    });
    if (sc.is_available && sc.serving_cost_bdt !== null) {
      totalRecipeCost = (totalRecipeCost ?? 0) + sc.serving_cost_bdt;
    } else {
      totalRecipeCost = null;
      break;
    }
  }
  const costPerServing =
    totalRecipeCost !== null ? Math.round((totalRecipeCost / Math.max(1, recipe.servings)) * 100) / 100 : null;

  let anyAllergyConflict = false;
  let anyConstraintConflict = false;
  let totalBatchServings = 0;

  const memberAllocations = household.members.map(member => {
    totalBatchServings += member.portion_servings;
    const ingNames = recipe.ingredients.map((i: any) => {
      const f = foodMap.get(i.food_id);
      return `${f?.name_en || ''} ${f?.name_bn || ''} ${i.food_id}`.toLowerCase();
    });

    const allergyHit = member.confirmed_allergies.find(a =>
      ingNames.some((n: string) => n.includes(a.toLowerCase()))
    );
    const kPerServing = analysis.nutrients['potassium']?.per_serving ?? 0;
    const kConflict =
      member.potassium_limit_mg !== undefined && kPerServing * member.portion_servings > member.potassium_limit_mg * 0.5;

    if (allergyHit) anyAllergyConflict = true;
    if (kConflict) anyConstraintConflict = true;

    let status: 'authorized' | 'review_required' | 'separate_prep_required' = 'authorized';
    let note: string | undefined;

    if (allergyHit) {
      status = 'separate_prep_required';
      note = `Confirmed allergen (${allergyHit}) in recipe: prepare completely separate allergen-free meal for ${member.name}.`;
    } else if (member.clinical_needs_unknown || !member.is_clinically_authorized) {
      status = 'review_required';
      note = member.is_pediatric
        ? 'Pediatric/individual clinical requirements require separate verification (never fixed adult fraction).'
        : 'Individual clinical authorization required before releasing.';
    } else if (kConflict) {
      status = 'separate_prep_required';
      note = `Potassium load exceeds individual threshold; use separate low-K preparation or reduced portion.`;
    }

    return {
      member_id: member.member_id,
      member_name: member.name,
      servings: member.portion_servings,
      edible_portion_g: Math.round(perServingRawG * member.portion_servings * 10) / 10,
      estimated_kcal: perServingKcal !== null ? Math.round(perServingKcal * member.portion_servings) : null,
      estimated_protein_g: perServingProt !== null ? Math.round(perServingProt * member.portion_servings * 10) / 10 : null,
      allocated_cost_bdt: costPerServing !== null ? Math.round(costPerServing * member.portion_servings * 100) / 100 : null,
      clinical_status: status,
      note_en: note,
    };
  });

  let prepMode: R9HouseholdPrepMode = 'fully_shared';
  let crossContactWarning: string | undefined;
  if (anyAllergyConflict) {
    prepMode = 'separate_meal';
    crossContactWarning =
      'ALLERGY CROSS-CONTACT PROTECTION: Prepare allergen-containing dish in separate cookware; never serve from shared pot to allergic member.';
  } else if (anyConstraintConflict) {
    prepMode = 'shared_base_separate_finishing';
    crossContactWarning =
      'Prepare unseasoned/low-potassium base together; portion restricted member before adding salt/high-K finishing.';
  }

  return {
    recipe_id: recipe.recipe_id,
    recipe_name_en: recipe.name_en,
    recipe_name_bn: recipe.name_bn,
    prep_mode: prepMode,
    cross_contact_warning_en: crossContactWarning,
    total_batch_raw_g: Math.round(perServingRawG * totalBatchServings * 10) / 10,
    total_batch_cost_bdt: costPerServing !== null ? Math.round(costPerServing * totalBatchServings * 100) / 100 : null,
    member_allocations: memberAllocations,
  };
}
