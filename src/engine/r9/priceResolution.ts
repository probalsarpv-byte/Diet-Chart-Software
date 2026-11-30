/**
 * SHUDDHO PHASE R9: CONTEXT-AWARE PRICE RESOLUTION & FRESHNESS ENGINE
 */

import {
  R9BaselineClassificationRecord,
  R9FoodPriceObservation,
  R9FreshnessThresholds,
  R9ManualPriceOverride,
  R9MarketProfile,
  R9PriceFreshnessStatus,
  R9PriceSnapshot,
  R9ResolvedPrice,
} from '../../types/r9Affordability';
import { classifyDynamicAffordability } from './affordabilityClassification';

export const DEFAULT_FRESHNESS_THRESHOLDS: R9FreshnessThresholds = {
  fresh_max_days: 3,
  recent_max_days: 7,
  stale_max_days: 30,
};

export function evaluatePriceFreshness(
  observationDateIso: string | undefined,
  referenceNowIso: string = new Date().toISOString(),
  thresholds: R9FreshnessThresholds = DEFAULT_FRESHNESS_THRESHOLDS
): R9PriceFreshnessStatus {
  if (!observationDateIso) return 'unpriced';
  const obsMs = Date.parse(observationDateIso);
  const nowMs = Date.parse(referenceNowIso);
  if (!Number.isFinite(obsMs) || !Number.isFinite(nowMs)) return 'unpriced';
  const ageDays = Math.max(0, Math.floor((nowMs - obsMs) / (1000 * 60 * 60 * 24)));
  if (ageDays <= thresholds.fresh_max_days) return 'fresh';
  if (ageDays <= thresholds.recent_max_days) return 'recent';
  if (ageDays <= thresholds.stale_max_days) return 'stale';
  return 'very_stale';
}

export function isOverrideActive(override: R9ManualPriceOverride, referenceDateIso: string = new Date().toISOString().slice(0, 10)): boolean {
  if (!override.is_active) return false;
  if (override.effective_from && referenceDateIso < override.effective_from.slice(0, 10)) return false;
  if (override.effective_until && referenceDateIso > override.effective_until.slice(0, 10)) return false;
  return true;
}

export function resolveFoodMarketPrice(options: {
  food_id: string;
  comparison_group?: string;
  division: string;
  district?: string;
  market?: string;
  price_type?: 'retail' | 'wholesale';
  preferred_market_profile?: R9MarketProfile | 'all';
  snapshot: R9PriceSnapshot;
  clinician_local_prices?: Record<string, number>;
  patient_reported_prices?: Record<string, number>;
  reference_now_iso?: string;
  thresholds?: R9FreshnessThresholds;
}): R9ResolvedPrice {
  const {
    food_id,
    comparison_group,
    division,
    district,
    market,
    price_type = 'retail',
    preferred_market_profile = 'all',
    snapshot,
    clinician_local_prices,
    patient_reported_prices,
    reference_now_iso = '2026-11-28T12:00:00Z',
    thresholds = DEFAULT_FRESHNESS_THRESHOLDS,
  } = options;

  const refDate = reference_now_iso.slice(0, 10);
  const baselineRec: R9BaselineClassificationRecord | undefined = snapshot.baseline_tiers.find(b => b.food_id === food_id);
  const baselineTier = baselineRec?.baseline_tier || 'unclassified';

  // Filter out wholesale observations when retail household optimization is requested, exclude rejected/staged,
  // and optionally honor explicit market_profile filtering so supermarket prices are kept distinct from local wet markets.
  const eligibleObs = snapshot.observations.filter(
    o =>
      o.food_id === food_id &&
      o.price_type === price_type &&
      o.verification_status !== 'rejected' &&
      o.verification_status !== 'staged_pending_review' &&
      (preferred_market_profile === 'all' || !o.market_profile || o.market_profile === preferred_market_profile)
  );

  // 1. Active applicable administrator override
  const activeOverride = snapshot.manual_overrides.find(
    o =>
      isOverrideActive(o, refDate) &&
      o.food_id === food_id &&
      o.division.toLowerCase() === division.toLowerCase() &&
      (!o.district || !district || o.district.toLowerCase() === district.toLowerCase()) &&
      (!o.market || !market || o.market.toLowerCase() === market.toLowerCase())
  );

  if (activeOverride) {
    const unitNorm = activeOverride.purchase_unit === 'piece' || activeOverride.purchase_unit === 'packet' ? activeOverride.purchase_unit : activeOverride.purchase_unit === 'L' || activeOverride.purchase_unit === 'mL' ? 'L' : 'kg';
    const normVal =
      activeOverride.purchase_unit === 'g' || activeOverride.purchase_unit === 'mL'
        ? (activeOverride.override_value_bdt / Math.max(1, activeOverride.purchase_quantity)) * 1000
        : activeOverride.override_value_bdt / Math.max(1, activeOverride.purchase_quantity);

    return {
      food_id,
      resolved_price_bdt_per_kg_or_unit: normVal,
      purchase_unit: unitNorm,
      is_midpoint_estimate: false,
      resolution_tier: 'active_admin_override',
      freshness_status: 'fresh',
      baseline_tier: baselineTier,
      dynamic_tier: classifyDynamicAffordability({
        food_id,
        comparison_group: comparison_group || baselineRec?.comparison_group || 'other',
        current_price: normVal,
        baseline_tier: baselineTier,
        snapshot,
      }),
      source_name: `Admin Override (${activeOverride.source})`,
      source_observation_date: activeOverride.effective_from,
      retrieved_at: activeOverride.created_at,
      effective_scope: `${activeOverride.division}${activeOverride.district ? ` / ${activeOverride.district}` : ''}${activeOverride.market ? ` / ${activeOverride.market}` : ''}`,
      discrepancy_warning: activeOverride.discrepancy_flagged
        ? `Official price (${activeOverride.official_conflicting_price_bdt} BDT) differs from override.`
        : undefined,
      notes: activeOverride.reason,
    };
  }

  // 2. Explicit clinician-confirmed local planning price
  const clinicianLocal = clinician_local_prices?.[food_id];
  if (clinicianLocal !== undefined && Number.isFinite(clinicianLocal) && clinicianLocal > 0) {
    return {
      food_id,
      resolved_price_bdt_per_kg_or_unit: clinicianLocal,
      purchase_unit: 'kg',
      is_midpoint_estimate: false,
      resolution_tier: 'clinician_local_price',
      freshness_status: 'fresh',
      baseline_tier: baselineTier,
      dynamic_tier: classifyDynamicAffordability({
        food_id,
        comparison_group: comparison_group || baselineRec?.comparison_group || 'other',
        current_price: clinicianLocal,
        baseline_tier: baselineTier,
        snapshot,
      }),
      source_name: 'Clinician Local Planning Price',
      source_observation_date: refDate,
      effective_scope: `${division} (Patient-specific local)`,
    };
  }

  // Score matching observations by geographical specificity + freshness
  const scored = eligibleObs
    .map(obs => {
      const freshness = evaluatePriceFreshness(obs.source_observation_date, reference_now_iso, thresholds);
      const isFreshOrRecent = freshness === 'fresh' || freshness === 'recent';
      const sameMarket = market && obs.market && obs.market.toLowerCase() === market.toLowerCase();
      const sameDistrict = district && obs.district && obs.district.toLowerCase() === district.toLowerCase();
      const sameDivision = obs.division.toLowerCase() === division.toLowerCase();
      let priority = 0;
      if (freshness === 'unpriced') priority = 5;
      else if (sameMarket && isFreshOrRecent) priority = 90;
      else if (sameDistrict && isFreshOrRecent) priority = 80;
      else if (sameDivision && isFreshOrRecent) priority = 70;
      else if (isFreshOrRecent) priority = 50; // wider regional / national reference
      else if (sameDivision) priority = 30; // stale local
      else priority = 10; // stale national
      return { obs, freshness, priority };
    })
    .sort((a, b) => b.priority - a.priority || b.obs.source_observation_date.localeCompare(a.obs.source_observation_date));

  if (scored.length > 0) {
    const best = scored[0];
    const obs = best.obs;
    const isStale = best.freshness === 'stale' || best.freshness === 'very_stale' || best.freshness === 'unpriced';
    const sameDivision = obs.division.toLowerCase() === division.toLowerCase();
    const resolution_tier = isStale
      ? 'stale_verified_reference'
      : best.priority >= 90
      ? 'verified_local_retail'
      : sameDivision
      ? 'verified_district_division'
      : 'verified_national_reference';

    const unitNorm: R9ResolvedPrice['purchase_unit'] =
      obs.purchase_unit === 'piece' || obs.purchase_unit === 'packet'
        ? obs.purchase_unit
        : obs.purchase_unit === 'L' || obs.purchase_unit === 'mL'
        ? 'L'
        : 'kg';

    return {
      food_id,
      resolved_price_bdt_per_kg_or_unit: obs.normalized_price,
      purchase_unit: unitNorm,
      price_min: obs.price_min,
      price_max: obs.price_max,
      is_midpoint_estimate: Boolean(obs.is_midpoint_estimate),
      resolution_tier,
      freshness_status: best.freshness,
      baseline_tier: baselineTier,
      dynamic_tier: classifyDynamicAffordability({
        food_id,
        comparison_group: comparison_group || baselineRec?.comparison_group || 'other',
        current_price: obs.normalized_price,
        baseline_tier: baselineTier,
        snapshot,
      }),
      source_name: obs.source_name,
      source_observation_date: obs.source_observation_date,
      retrieved_at: obs.retrieved_at,
      market_profile: obs.market_profile || 'mixed_market',
      shop_name: obs.shop_name,
      effective_scope: sameDivision
        ? `${obs.division}${obs.district ? ` / ${obs.district}` : ''}${obs.market ? ` / ${obs.market}` : ''}`
        : `Reference (${obs.division} — non-local)`,
      notes: obs.notes,
    };
  }

  // Patient-reported local price (explicitly labeled, NEVER promoted centrally)
  const patientPrice = patient_reported_prices?.[food_id];
  if (patientPrice !== undefined && Number.isFinite(patientPrice) && patientPrice > 0) {
    return {
      food_id,
      resolved_price_bdt_per_kg_or_unit: patientPrice,
      purchase_unit: 'kg',
      is_midpoint_estimate: false,
      resolution_tier: 'patient_reported_local',
      freshness_status: 'estimated',
      baseline_tier: baselineTier,
      dynamic_tier: 'insufficient_price_data',
      source_name: 'Patient-Reported Local Estimate',
      effective_scope: `${division} (Unverified patient report)`,
    };
  }

  return {
    food_id,
    resolved_price_bdt_per_kg_or_unit: null,
    purchase_unit: 'unpriced',
    is_midpoint_estimate: false,
    resolution_tier: baselineTier !== 'unclassified' ? 'baseline_tier_only' : 'unpriced',
    freshness_status: 'unpriced',
    baseline_tier: baselineTier,
    dynamic_tier: 'insufficient_price_data',
    source_name: baselineTier !== 'unclassified' ? 'Baseline Tier Only (No Observed BDT)' : 'Unpriced',
    effective_scope: 'Unavailable',
  };
}
