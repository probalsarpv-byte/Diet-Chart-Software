/**
 * SHUDDHO PHASE R9: CANONICAL FOOD PRICE REGISTRY, OVERRIDES & ROLE GOVERNANCE
 */

import tiersSeed from '../../data/r9/foodAffordabilityTiers.json';
import mappingsSeed from '../../data/r9/commodityMappings.json';
import sourcesSeed from '../../data/r9/priceSourceRegistry.json';
import snapshotSeed from '../../data/r9/priceSnapshot.json';
import { ClinicianRole } from '../../lib/supabaseClient';
import {
  R9BaselineClassificationRecord,
  R9CommodityMappingEntry,
  R9FoodPriceObservation,
  R9ManualPriceOverride,
  R9PriceSnapshot,
  R9SyncSourceRecord,
} from '../../types/r9Affordability';
import { normalizePricePerUnit } from './priceNormalization';

export function getInitialR9PriceSnapshot(): R9PriceSnapshot {
  return {
    snapshot_version: (snapshotSeed as any).snapshot_version,
    published_at: (snapshotSeed as any).published_at,
    published_by: (snapshotSeed as any).published_by,
    observations: ((snapshotSeed as any).observations || []) as R9FoodPriceObservation[],
    historical_series: ((snapshotSeed as any).historical_series || []) as R9FoodPriceObservation[],
    baseline_tiers: (tiersSeed || []) as R9BaselineClassificationRecord[],
    commodity_mappings: (mappingsSeed || []) as R9CommodityMappingEntry[],
    manual_overrides: [],
    sync_sources: (sourcesSeed || []) as R9SyncSourceRecord[],
  };
}

export function canPublishCentralPriceChanges(role?: ClinicianRole | null): boolean {
  return role === 'CLINICAL_DIRECTOR';
}

export interface PriceObservationValidationResult {
  valid: boolean;
  reason?: string;
  normalized?: R9FoodPriceObservation;
}

export function validatePriceObservation(raw: Partial<R9FoodPriceObservation>): PriceObservationValidationResult {
  if (!raw.food_id || typeof raw.food_id !== 'string') {
    return { valid: false, reason: 'Missing canonical food_id.' };
  }
  if (!raw.division || typeof raw.division !== 'string') {
    return { valid: false, reason: 'Missing division provenance.' };
  }
  if (raw.price_type !== 'retail' && raw.price_type !== 'wholesale') {
    return { valid: false, reason: 'price_type must be retail or wholesale.' };
  }

  let refPrice = Number(raw.reference_price);
  let isMidpoint = Boolean(raw.is_midpoint_estimate);
  const pMin = raw.price_min !== undefined ? Number(raw.price_min) : undefined;
  const pMax = raw.price_max !== undefined ? Number(raw.price_max) : undefined;

  if (pMin !== undefined && (!Number.isFinite(pMin) || pMin <= 0)) {
    return { valid: false, reason: 'Invalid non-positive price_min.' };
  }
  if (pMax !== undefined && (!Number.isFinite(pMax) || pMax <= 0)) {
    return { valid: false, reason: 'Invalid non-positive price_max.' };
  }
  if (pMin !== undefined && pMax !== undefined && pMin > pMax) {
    return { valid: false, reason: 'price_min cannot exceed price_max.' };
  }
  if ((!Number.isFinite(refPrice) || refPrice <= 0) && pMin !== undefined && pMax !== undefined) {
    refPrice = Math.round(((pMin + pMax) / 2) * 100) / 100;
    isMidpoint = true;
  }
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    return { valid: false, reason: 'Invalid non-positive reference_price.' };
  }

  const unit = raw.purchase_unit || 'kg';
  const qty = Number(raw.purchase_quantity || 1);
  const norm = normalizePricePerUnit({
    reference_price: refPrice,
    purchase_unit: unit,
    purchase_quantity: qty,
    liquid_density_g_per_ml: raw.liquid_density_g_per_ml,
    known_unit_weight_g: raw.known_unit_weight_g,
  });

  if (!norm.ok && norm.bdt_per_base_unit === null) {
    return { valid: false, reason: norm.reason || 'Unit normalization failed.' };
  }

  const rawObsDate = raw.source_observation_date ? String(raw.source_observation_date).trim() : '';
  const obsDate = rawObsDate && rawObsDate.toLowerCase() !== 'unknown' ? rawObsDate : '';
  const idDateTag = obsDate || 'undated';
  const retrievedAt = raw.retrieved_at || new Date().toISOString();

  return {
    valid: true,
    normalized: {
      price_observation_id:
        raw.price_observation_id ||
        `obs_${raw.food_id}_${raw.division.toLowerCase()}_${idDateTag}_${raw.price_type}`,
      food_id: raw.food_id,
      source_commodity_id: raw.source_commodity_id || raw.food_id,
      source_commodity_name: raw.source_commodity_name || raw.food_id,
      source_commodity_variant: raw.source_commodity_variant,
      source_name: raw.source_name || 'Administrator Entry',
      source_url: raw.source_url,
      source_document_id: raw.source_document_id,
      source_document_hash: raw.source_document_hash,
      source_observation_date: obsDate,
      published_at: raw.published_at,
      retrieved_at: retrievedAt,
      effective_from: raw.effective_from || obsDate,
      effective_until: raw.effective_until,
      division: raw.division,
      district: raw.district,
      upazila: raw.upazila,
      market: raw.market,
      price_type: raw.price_type,
      currency: 'BDT',
      purchase_unit: unit,
      purchase_quantity: qty,
      price_min: pMin,
      price_max: pMax,
      reference_price: refPrice,
      normalized_price: norm.bdt_per_base_unit ?? refPrice,
      weight_basis: raw.weight_basis || 'as_purchased',
      verification_status: raw.verification_status || 'admin_reviewed',
      mapping_confidence: raw.mapping_confidence || 'exact',
      freshness_status: obsDate ? (raw.freshness_status || 'fresh') : 'unpriced',
      price_source_version: raw.price_source_version || 'manual-v1',
      created_by: raw.created_by || 'admin',
      reviewed_by: raw.reviewed_by,
      notes: raw.notes,
      is_midpoint_estimate: isMidpoint,
      liquid_density_g_per_ml: raw.liquid_density_g_per_ml,
      known_unit_weight_g: raw.known_unit_weight_g,
      market_profile: raw.market_profile,
      shop_name: raw.shop_name,
      is_promotional_price: raw.is_promotional_price,
      regular_price: raw.regular_price,
      promotional_price: raw.promotional_price,
    },
  };
}

export function mergeObservationsIdempotently(
  existing: R9FoodPriceObservation[],
  incoming: R9FoodPriceObservation[],
  activeOverrides: R9ManualPriceOverride[] = []
): {
  merged: R9FoodPriceObservation[];
  added: number;
  updated: number;
  conflicts: string[];
} {
  const map = new Map<string, R9FoodPriceObservation>();
  for (const obs of existing) {
    map.set(obs.price_observation_id, obs);
  }

  let added = 0;
  let updated = 0;
  const conflicts: string[] = [];

  for (const rawObs of incoming) {
    const check = validatePriceObservation(rawObs);
    if (!check.valid || !check.normalized) continue;
    const obs = check.normalized;

    // Check active override discrepancy without overwriting override or destroying official obs
    const matchingOverride = activeOverrides.find(
      o =>
        o.is_active &&
        o.food_id === obs.food_id &&
        o.division.toLowerCase() === obs.division.toLowerCase() &&
        (!o.effective_until || o.effective_until >= obs.source_observation_date)
    );
    if (matchingOverride) {
      const pctDiff = Math.abs(obs.normalized_price - matchingOverride.override_value_bdt) / matchingOverride.override_value_bdt;
      if (pctDiff > 0.2) {
        conflicts.push(
          `Official ${obs.source_name} price (${obs.normalized_price} BDT) differs >20% from active admin override (${matchingOverride.override_value_bdt} BDT) for ${obs.food_id}. Both preserved.`
        );
      }
    }

    const prev = map.get(obs.price_observation_id);
    if (!prev) {
      map.set(obs.price_observation_id, obs);
      added++;
    } else if (
      prev.normalized_price !== obs.normalized_price ||
      prev.verification_status !== obs.verification_status
    ) {
      map.set(obs.price_observation_id, obs);
      updated++;
    }
  }

  return { merged: Array.from(map.values()), added, updated, conflicts };
}

export function publishCentralPriceSnapshot(options: {
  snapshot: R9PriceSnapshot;
  role?: ClinicianRole | null;
  clinicianId: string;
}): { ok: true; snapshot: R9PriceSnapshot } | { ok: false; reason: string } {
  if (!canPublishCentralPriceChanges(options.role)) {
    return {
      ok: false,
      reason: 'Unauthorized: Only CLINICAL_DIRECTOR may publish central food price snapshots.',
    };
  }
  const version = `r9-pub-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  return {
    ok: true,
    snapshot: {
      ...options.snapshot,
      snapshot_version: version,
      published_at: new Date().toISOString(),
      published_by: options.clinicianId,
    },
  };
}

export function exportPriceSnapshotCsv(snapshot: R9PriceSnapshot): string {
  const header = [
    'food_id',
    'commodity',
    'division',
    'district',
    'market',
    'market_profile',
    'shop_name',
    'price_type',
    'unit',
    'quantity',
    'price_min',
    'price_max',
    'reference_price',
    'regular_price',
    'promotional_price',
    'observation_date',
    'source_name',
    'verification_status',
  ].join(',');
  const rows = snapshot.observations.map(o =>
    [
      o.food_id,
      `"${(o.source_commodity_name || o.food_id).replace(/"/g, '""')}"`,
      o.division,
      o.district || '',
      `"${(o.market || '').replace(/"/g, '""')}"`,
      o.market_profile || 'mixed_market',
      `"${(o.shop_name || '').replace(/"/g, '""')}"`,
      o.price_type,
      o.purchase_unit,
      o.purchase_quantity,
      o.price_min ?? '',
      o.price_max ?? '',
      o.reference_price,
      o.regular_price ?? '',
      o.promotional_price ?? '',
      o.source_observation_date,
      `"${o.source_name.replace(/"/g, '""')}"`,
      o.verification_status,
    ].join(',')
  );
  return [header, ...rows].join('\n');
}
