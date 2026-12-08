/**
 * SHUDDHO PHASE R9: NUTRIENT AFFORDABILITY ENGINE
 * Computes Cost per 100 kcal, 10g/20g protein, 10g fiber, 100mg calcium, 1mg iron, etc.
 * Enforces divide-by-zero guards, missing-nutrient unavailability, and clinical eligibility checks.
 */

import { FoodItem, PatientProfile } from '../../types';
import { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R9NutrientCostMetric, R9PriceSnapshot } from '../../types/r9Affordability';
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import { extractFoodNutrientMeasurement, R8_BASELINE_FOODS } from '../r8/foodFoundation';
import { calculateServingCostFromPrice } from './priceNormalization';
import { resolveFoodMarketPrice } from './priceResolution';

export function computeNutrientAffordabilityForFood(options: {
  food: FoodItem;
  nutrient_key: string;
  target_amount: number;
  target_unit: string;
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  patient?: Partial<PatientProfile>;
  r5_contract?: R5NutritionAdjustmentContract;
}): R9NutrientCostMetric {
  const { food, nutrient_key, target_amount, target_unit, division, district, snapshot, patient, r5_contract } = options;

  const resolved = resolveFoodMarketPrice({
    food_id: food.id,
    comparison_group: food.exchange_group || food.category,
    division,
    district,
    snapshot,
  });

  const elig = patient
    ? evaluatePatientFoodEligibility(food, patient, { r5NutritionContract: r5_contract })
    : { is_safe_for_patient: true, exclusion_reasons_en: [] as string[] };

  const measurement = extractFoodNutrientMeasurement(food, nutrient_key);
  const densityPer100g = measurement.value;

  if (
    !['measured_numeric', 'estimated_category', 'calculated_estimate', 'trace_amount'].includes(measurement.quality as any) ||
    densityPer100g === null ||
    !Number.isFinite(densityPer100g) ||
    densityPer100g <= 0.0001
  ) {
    return {
      food_id: food.id,
      food_name_en: food.name_en,
      food_name_bn: food.name_bn,
      nutrient_key,
      target_amount,
      target_unit,
      required_edible_g: null,
      required_purchase_g: null,
      cost_for_target_bdt: null,
      is_available: false,
      unavailable_reason: `Nutrient concentration (${nutrient_key}) is missing or zero.`,
      is_clinically_eligible: elig.is_safe_for_patient,
      clinical_exclusion_reason: !elig.is_safe_for_patient ? elig.exclusion_reasons_en.join('; ') : undefined,
      baseline_tier: resolved.baseline_tier,
      dynamic_tier: resolved.dynamic_tier,
      freshness_status: resolved.freshness_status,
      source_provenance: `${resolved.source_name} (${resolved.effective_scope})`,
    };
  }

  const requiredEdibleG = (target_amount / densityPer100g) * 100;
  const servingCost = calculateServingCostFromPrice({
    food,
    prescribed_edible_g: requiredEdibleG,
    resolved_price: resolved,
  });

  return {
    food_id: food.id,
    food_name_en: food.name_en,
    food_name_bn: food.name_bn,
    nutrient_key,
    target_amount,
    target_unit,
    required_edible_g: Math.round(requiredEdibleG * 10) / 10,
    required_purchase_g: servingCost.required_purchase_g,
    cost_for_target_bdt: servingCost.serving_cost_bdt,
    is_available: servingCost.is_available,
    unavailable_reason: servingCost.unavailable_reason,
    is_clinically_eligible: elig.is_safe_for_patient,
    clinical_exclusion_reason: !elig.is_safe_for_patient ? elig.exclusion_reasons_en.join('; ') : undefined,
    baseline_tier: resolved.baseline_tier,
    dynamic_tier: resolved.dynamic_tier,
    freshness_status: resolved.freshness_status,
    source_provenance: `${resolved.source_name} (${resolved.effective_scope})`,
  };
}

export function rankFoodsByNutrientAffordability(options: {
  nutrient_key: string;
  target_amount: number;
  target_unit: string;
  division: string;
  district?: string;
  snapshot: R9PriceSnapshot;
  patient?: Partial<PatientProfile>;
  r5_contract?: R5NutritionAdjustmentContract;
  foodPool?: FoodItem[];
  only_clinically_eligible?: boolean;
}): R9NutrientCostMetric[] {
  const pool = options.foodPool || R8_BASELINE_FOODS;
  const metrics = pool.map(food =>
    computeNutrientAffordabilityForFood({
      food,
      nutrient_key: options.nutrient_key,
      target_amount: options.target_amount,
      target_unit: options.target_unit,
      division: options.division,
      district: options.district,
      snapshot: options.snapshot,
      patient: options.patient,
      r5_contract: options.r5_contract,
    })
  );

  return metrics
    .filter(m => !options.only_clinically_eligible || m.is_clinically_eligible)
    .sort((a, b) => {
      if (a.cost_for_target_bdt !== null && b.cost_for_target_bdt !== null) {
        return a.cost_for_target_bdt - b.cost_for_target_bdt;
      }
      if (a.cost_for_target_bdt !== null) return -1;
      if (b.cost_for_target_bdt !== null) return 1;
      return a.food_name_en.localeCompare(b.food_name_en);
    });
}
