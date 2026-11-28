/**
 * SHUDDHO PHASE R9: HISTORICAL MARKET INTELLIGENCE & GROUP INDICES
 */

import { R9FoodPriceObservation, R9PriceSnapshot } from '../../types/r9Affordability';
import { computeMedian } from './affordabilityClassification';

export interface R9FoodHistoricalSummary {
  food_id: string;
  observation_count: number;
  median_7d_bdt: number | null;
  median_30d_bdt: number | null;
  median_90d_bdt: number | null;
  min_bdt: number | null;
  max_bdt: number | null;
  latest_bdt: number | null;
  movement_flag: 'normal' | 'unusually_high' | 'unusually_low' | 'insufficient_history';
}

export function computeFoodHistoricalSummary(
  foodId: string,
  snapshot: R9PriceSnapshot,
  referenceNowIso: string = '2026-11-28T12:00:00Z'
): R9FoodHistoricalSummary {
  const nowMs = Date.parse(referenceNowIso);
  const all = [...snapshot.historical_series, ...snapshot.observations]
    .filter(o => o.food_id === foodId && o.price_type === 'retail' && o.verification_status !== 'rejected')
    .sort((a, b) => b.source_observation_date.localeCompare(a.source_observation_date));

  if (all.length === 0) {
    return {
      food_id: foodId,
      observation_count: 0,
      median_7d_bdt: null,
      median_30d_bdt: null,
      median_90d_bdt: null,
      min_bdt: null,
      max_bdt: null,
      latest_bdt: null,
      movement_flag: 'insufficient_history',
    };
  }

  const withinDays = (days: number) =>
    all
      .filter(o => {
        const ms = Date.parse(o.source_observation_date);
        return Number.isFinite(ms) && (nowMs - ms) / (1000 * 60 * 60 * 24) <= days;
      })
      .map(o => o.normalized_price);

  const pricesAll = all.map(o => o.normalized_price);
  const latest = all[0].normalized_price;
  const median30 = computeMedian(withinDays(30));

  let movement_flag: R9FoodHistoricalSummary['movement_flag'] = 'normal';
  if (all.length < 2) {
    movement_flag = 'insufficient_history';
  } else if (median30 && latest > median30 * 1.3) {
    movement_flag = 'unusually_high';
  } else if (median30 && latest < median30 * 0.75) {
    movement_flag = 'unusually_low';
  }

  return {
    food_id: foodId,
    observation_count: all.length,
    median_7d_bdt: computeMedian(withinDays(7)),
    median_30d_bdt: median30,
    median_90d_bdt: computeMedian(withinDays(90)),
    min_bdt: Math.min(...pricesAll),
    max_bdt: Math.max(...pricesAll),
    latest_bdt: latest,
    movement_flag,
  };
}

export function computeGroupPlanningPriceIndices(snapshot: R9PriceSnapshot): Array<{
  comparison_group: string;
  median_price_bdt: number;
  food_count: number;
  note_en: string;
}> {
  const groups = new Map<string, number[]>();
  for (const base of snapshot.baseline_tiers) {
    const obs = snapshot.observations.find(o => o.food_id === base.food_id && o.price_type === 'retail');
    if (!obs) continue;
    const arr = groups.get(base.comparison_group) || [];
    arr.push(obs.normalized_price);
    groups.set(base.comparison_group, arr);
  }

  return Array.from(groups.entries()).map(([group, prices]) => ({
    comparison_group: group,
    median_price_bdt: Math.round((computeMedian(prices) || 0) * 100) / 100,
    food_count: prices.length,
    note_en: 'SHUDDHO internal planning index (not an official national CPI).',
  }));
}
