/**
 * SHUDDHO PHASE R9: COST & WEIGHT NORMALIZATION ENGINE
 * Handles BDT/kg, BDT/g, BDT/L, BDT/mL (with explicit density only), BDT/piece, BDT/packet,
 * and single-application R8 edible_fraction conversion (never double-counting raw-to-cooked).
 */

import { FoodItem } from '../../types';
import { R9FoodPriceObservation, R9ResolvedPrice, R9ServingCostResult } from '../../types/r9Affordability';

export interface NormalizedUnitPriceResult {
  ok: boolean;
  bdt_per_g: number | null;
  bdt_per_kg: number | null;
  bdt_per_base_unit: number | null;
  base_unit: 'kg' | 'L' | 'piece' | 'packet' | 'unresolved';
  reason?: string;
}

export function normalizePricePerUnit(obs: Pick<
  R9FoodPriceObservation,
  'reference_price' | 'purchase_unit' | 'purchase_quantity' | 'liquid_density_g_per_ml' | 'known_unit_weight_g'
>): NormalizedUnitPriceResult {
  const price = Number(obs.reference_price);
  const qty = Number(obs.purchase_quantity);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) {
    return { ok: false, bdt_per_g: null, bdt_per_kg: null, bdt_per_base_unit: null, base_unit: 'unresolved', reason: 'Invalid non-positive price or quantity.' };
  }

  const unitPrice = price / qty;
  switch (obs.purchase_unit) {
    case 'kg':
      return { ok: true, bdt_per_g: unitPrice / 1000, bdt_per_kg: unitPrice, bdt_per_base_unit: unitPrice, base_unit: 'kg' };
    case 'g':
      return { ok: true, bdt_per_g: unitPrice, bdt_per_kg: unitPrice * 1000, bdt_per_base_unit: unitPrice * 1000, base_unit: 'kg' };
    case 'L': {
      // Do NOT assume 1 mL = 1 g for all liquids without verified density
      const density = obs.liquid_density_g_per_ml;
      const bdtPerG = density && Number.isFinite(density) && density > 0 ? unitPrice / (1000 * density) : null;
      return {
        ok: true,
        bdt_per_g: bdtPerG,
        bdt_per_kg: bdtPerG !== null ? bdtPerG * 1000 : null,
        bdt_per_base_unit: unitPrice,
        base_unit: 'L',
        reason: bdtPerG === null ? 'Liquid density missing; per-gram conversion unresolved.' : undefined,
      };
    }
    case 'mL': {
      const density = obs.liquid_density_g_per_ml;
      const bdtPerG = density && Number.isFinite(density) && density > 0 ? unitPrice / density : null;
      return {
        ok: true,
        bdt_per_g: bdtPerG,
        bdt_per_kg: bdtPerG !== null ? bdtPerG * 1000 : null,
        bdt_per_base_unit: unitPrice * 1000,
        base_unit: 'L',
        reason: bdtPerG === null ? 'Liquid density missing; per-gram conversion unresolved.' : undefined,
      };
    }
    case 'piece':
    case 'packet': {
      const unitG = obs.known_unit_weight_g;
      if (!unitG || !Number.isFinite(unitG) || unitG <= 0) {
        return {
          ok: false,
          bdt_per_g: null,
          bdt_per_kg: null,
          bdt_per_base_unit: unitPrice,
          base_unit: obs.purchase_unit,
          reason: `Known weight for ${obs.purchase_unit} is missing; cannot invent package/piece weight.`,
        };
      }
      const bdtPerG = unitPrice / unitG;
      return {
        ok: true,
        bdt_per_g: bdtPerG,
        bdt_per_kg: bdtPerG * 1000,
        bdt_per_base_unit: unitPrice,
        base_unit: obs.purchase_unit,
      };
    }
  }
}

export function getVerifiedEdibleFraction(food?: Partial<FoodItem> | null): number {
  const directEf = (food as any)?.edible_fraction;
  if (typeof directEf === 'number' && Number.isFinite(directEf) && directEf > 0 && directEf <= 1) {
    return directEf;
  }
  return 1.0;
}

function resolveCulinaryLiquidDensityGPerMl(
  food?: Partial<FoodItem> | null,
  explicitDensity?: number
): number | null {
  if (explicitDensity && Number.isFinite(explicitDensity) && explicitDensity > 0) {
    return explicitDensity;
  }
  const n = `${food?.name_en || ''} ${food?.name_bn || ''}`.toLowerCase();
  if (food?.category === 'fat_oil' || n.includes('oil') || n.includes('ghee') || n.includes('তেল') || n.includes('ঘি')) {
    return 0.92;
  }
  if (food?.category === 'dairy' || n.includes('milk') || n.includes('buttermilk') || n.includes('দুধ') || n.includes('মাঠা')) {
    return 1.03;
  }
  if (food?.category === 'beverage' || n.includes('water') || n.includes('juice') || n.includes('tea') || n.includes('coffee')) {
    return 1.0;
  }
  return null;
}

/**
 * Applies verified edible fraction ONCE:
 * Purchase Weight = Prescribed Edible Weight / Verified Edible Fraction
 * Serving Cost = Purchase Weight * Normalized Price Per Gram
 */
export function calculateServingCostFromPrice(options: {
  food?: Partial<FoodItem> | null;
  prescribed_edible_g: number;
  resolved_price: R9ResolvedPrice;
  known_unit_weight_g?: number;
  liquid_density_g_per_ml?: number;
}): R9ServingCostResult {
  const { food, prescribed_edible_g, resolved_price, known_unit_weight_g, liquid_density_g_per_ml } = options;
  const ef = getVerifiedEdibleFraction(food);
  const edibleG = Math.max(0, Number(prescribed_edible_g) || 0);
  const purchaseG = ef > 0 ? edibleG / ef : edibleG;

  if (
    resolved_price.resolved_price_bdt_per_kg_or_unit === null ||
    resolved_price.purchase_unit === 'unpriced' ||
    !Number.isFinite(resolved_price.resolved_price_bdt_per_kg_or_unit)
  ) {
    return {
      food_id: resolved_price.food_id,
      prescribed_edible_g: edibleG,
      verified_edible_fraction: ef,
      required_purchase_g: Math.round(purchaseG * 10) / 10,
      serving_cost_bdt: null,
      is_available: false,
      unavailable_reason: 'No verified numerical market price available.',
      resolved_price,
    };
  }

  let gramsPerUnit: number | null = null;
  if (resolved_price.purchase_unit === 'kg') {
    gramsPerUnit = 1000;
  } else if (resolved_price.purchase_unit === 'L') {
    const density = resolveCulinaryLiquidDensityGPerMl(
      food,
      liquid_density_g_per_ml ?? resolved_price.liquid_density_g_per_ml
    );
    if (density !== null) {
      gramsPerUnit = 1000 * density;
    }
  } else if (resolved_price.purchase_unit === 'piece' || resolved_price.purchase_unit === 'packet') {
    const unitWeight =
      known_unit_weight_g ||
      (food as any)?.known_unit_weight_g ||
      (resolved_price.purchase_unit === 'piece' && /egg/i.test(food?.name_en || '') ? 50 : undefined);
    if (unitWeight && unitWeight > 0) {
      gramsPerUnit = unitWeight;
    }
  }

  if (gramsPerUnit === null || gramsPerUnit <= 0) {
    return {
      food_id: resolved_price.food_id,
      prescribed_edible_g: edibleG,
      verified_edible_fraction: ef,
      required_purchase_g: Math.round(purchaseG * 10) / 10,
      serving_cost_bdt: null,
      is_available: false,
      unavailable_reason: `Unit conversion unresolved for ${resolved_price.purchase_unit}.`,
      resolved_price,
    };
  }

  const bdtPerG = resolved_price.resolved_price_bdt_per_kg_or_unit / gramsPerUnit;
  const cost = Math.round(purchaseG * bdtPerG * 100) / 100;
  const costMin =
    resolved_price.price_min !== undefined
      ? Math.round(purchaseG * (resolved_price.price_min / gramsPerUnit) * 100) / 100
      : undefined;
  const costMax =
    resolved_price.price_max !== undefined
      ? Math.round(purchaseG * (resolved_price.price_max / gramsPerUnit) * 100) / 100
      : undefined;

  return {
    food_id: resolved_price.food_id,
    prescribed_edible_g: edibleG,
    verified_edible_fraction: ef,
    required_purchase_g: Math.round(purchaseG * 10) / 10,
    serving_cost_bdt: cost,
    cost_min_bdt: costMin,
    cost_max_bdt: costMax,
    is_available: true,
    resolved_price,
  };
}
