/**
 * SHUDDHO PHASE R9: DUAL-LAYER & INFLATION-AWARE AFFORDABILITY CLASSIFICATION
 */

import {
  R9BaselineAffordabilityTier,
  R9DynamicAffordabilityTier,
  R9PriceSnapshot,
} from '../../types/r9Affordability';

export const BANGLA_AFFORDABILITY_LABELS: Record<R9BaselineAffordabilityTier, { bn: string; en: string }> = {
  economy: { bn: 'সাশ্রয়ী', en: 'Economy' },
  moderate: { bn: 'মাঝারি খরচ', en: 'Moderate' },
  premium: { bn: 'ব্যয়বহুল', en: 'Premium' },
  luxury: { bn: 'অত্যধিক ব্যয়বহুল', en: 'Luxury' },
  unclassified: { bn: 'মূল্যশ্রেণি অনির্ধারিত', en: 'Unclassified' },
};

export function computeMedian(values: number[]): number | null {
  const valid = values.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 !== 0 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

export function computeRelativePriceIndex(price: number, groupMedian: number | null): number | null {
  if (!Number.isFinite(price) || price <= 0 || !groupMedian || groupMedian <= 0) return null;
  return Math.round((price / groupMedian) * 1000) / 1000;
}

export function classifyDynamicAffordability(options: {
  food_id: string;
  comparison_group: string;
  current_price: number | null;
  baseline_tier: R9BaselineAffordabilityTier;
  snapshot: R9PriceSnapshot;
}): R9DynamicAffordabilityTier {
  const { food_id, comparison_group, current_price, baseline_tier, snapshot } = options;
  if (current_price === null || !Number.isFinite(current_price) || current_price <= 0) {
    return 'insufficient_price_data';
  }

  // Group median from comparable foods in same comparison_group
  const groupFoodIds = new Set(
    snapshot.baseline_tiers
      .filter(b => b.comparison_group === comparison_group)
      .map(b => b.food_id)
  );
  const groupPrices = snapshot.observations
    .filter(o => o.price_type === 'retail' && (groupFoodIds.has(o.food_id) || o.food_id === food_id))
    .map(o => o.normalized_price);
  const groupMedian = computeMedian(groupPrices);
  const rpi = computeRelativePriceIndex(current_price, groupMedian);

  // Historical median for this specific food to detect temporary spikes/dips
  const foodHistPrices = snapshot.historical_series
    .filter(h => h.food_id === food_id && h.price_type === 'retail')
    .map(h => h.normalized_price);
  const histMedian = computeMedian(foodHistPrices);
  if (histMedian && histMedian > 0) {
    const pctChange = (current_price - histMedian) / histMedian;
    if (pctChange >= 0.3) return 'temporarily_expensive';
    if (pctChange <= -0.25) return 'temporarily_inexpensive';
  }

  if (rpi !== null) {
    if (rpi <= 0.85) return 'current_economy';
    if (rpi <= 1.2) return 'current_moderate';
    if (rpi <= 1.7) return 'current_premium';
    return 'current_luxury';
  }

  // Fallback to baseline tier ordering when group median has <2 foods
  if (baseline_tier === 'economy') return 'current_economy';
  if (baseline_tier === 'moderate') return 'current_moderate';
  if (baseline_tier === 'premium') return 'current_premium';
  if (baseline_tier === 'luxury') return 'current_luxury';
  return 'current_moderate';
}

/**
 * Single abnormal price spike must NOT automatically alter baseline tier.
 * Generates an administrative reclassification suggestion only when >=3 historical observations
 * show persistent relative shift (>30% from group median tier boundary).
 */
export function evaluatePersistentReclassificationCandidates(
  snapshot: R9PriceSnapshot,
  minHistoryCount: number = 3
): Array<{
  food_id: string;
  current_baseline_tier: R9BaselineAffordabilityTier;
  suggested_tier: R9BaselineAffordabilityTier;
  reason_en: string;
}> {
  const suggestions: Array<{
    food_id: string;
    current_baseline_tier: R9BaselineAffordabilityTier;
    suggested_tier: R9BaselineAffordabilityTier;
    reason_en: string;
  }> = [];

  for (const base of snapshot.baseline_tiers) {
    if (base.baseline_tier === 'unclassified') continue;
    const hist = [...snapshot.historical_series, ...snapshot.observations].filter(
      o => o.food_id === base.food_id && o.price_type === 'retail'
    );
    if (hist.length < minHistoryCount) continue;

    const groupIds = new Set(
      snapshot.baseline_tiers.filter(b => b.comparison_group === base.comparison_group).map(b => b.food_id)
    );
    const groupPrices = snapshot.observations
      .filter(o => o.price_type === 'retail' && groupIds.has(o.food_id))
      .map(o => o.normalized_price);
    const groupMedian = computeMedian(groupPrices);
    const foodMedian = computeMedian(hist.map(h => h.normalized_price));
    if (!groupMedian || !foodMedian) continue;

    const rpi = foodMedian / groupMedian;
    let candidateTier: R9BaselineAffordabilityTier = base.baseline_tier;
    if (rpi <= 0.85) candidateTier = 'economy';
    else if (rpi <= 1.2) candidateTier = 'moderate';
    else if (rpi <= 1.7) candidateTier = 'premium';
    else candidateTier = 'luxury';

    if (candidateTier !== base.baseline_tier) {
      suggestions.push({
        food_id: base.food_id,
        current_baseline_tier: base.baseline_tier,
        suggested_tier: candidateTier,
        reason_en: `Persistent shift across ${hist.length} observations (RPI=${rpi.toFixed(2)} vs ${base.comparison_group} median). Admin review required.`,
      });
    }
  }

  return suggestions;
}
