/**
 * SHUDDHO Phase R18 — Stage B04 & Stage C: Full-Corpus Food Candidate Engine
 * Evaluates ALL canonical foods in foods.json dynamically (never an arbitrary subset),
 * preserves missing market prices as null (never 0), and separates clinical priority
 * from budget and adherence suitability.
 */

import foodsData from '../../data/foods.json';
import priceSnapshotData from '../../data/r9/priceSnapshot.json';
import type { FoodItem, PatientProfile } from '../../types';
import type { R9PatientVisitConfig, R9PriceSnapshot } from '../../types/r9Affordability';
import type {
  R18CompiledConstraints,
  R18OptimizationContract,
  R18ScoredFoodCandidate,
} from '../../types/r18PrecisionOptimization';
import { resolveConflicts } from '../conflictResolver';
import { extractFoodNutrientMeasurement } from '../r8/foodFoundation';
import { evaluateFoodMatrixProfile } from '../r17/foodMatrixEngine';

const ALL_CANONICAL_FOODS = foodsData as unknown as FoodItem[];
const PRICE_SNAPSHOT = priceSnapshotData as unknown as R9PriceSnapshot;

export function scoreAllFoodCandidates(params: {
  contract: R18OptimizationContract;
  compiled: R18CompiledConstraints;
  patient: PatientProfile;
  r9Config?: R9PatientVisitConfig | null;
  foods?: FoodItem[];
}): {
  total_corpus_evaluated: number;
  eligible_candidates: R18ScoredFoodCandidate[];
  excluded_count: number;
} {
  const { contract, compiled, patient, r9Config, foods = ALL_CANONICAL_FOODS } = params;

  const tl = resolveConflicts(
    foods,
    patient.selected_conditions || [],
    [],
    patient.confirmed_allergies || [],
    patient.clinician_disallowed_foods || [],
    [],
    patient.current_phase || 1,
    undefined,
    patient.labs
  );

  const tlMap = new Map<string, 'GREEN' | 'YELLOW' | 'RED'>();
  for (const f of tl.green) tlMap.set(f.id, 'GREEN');
  for (const f of tl.yellow) tlMap.set(f.id, 'YELLOW');
  for (const f of tl.red) tlMap.set(f.id, 'RED');

  // Price map from R9 snapshot + optional clinician local overrides (missing price remains null!)
  const priceByFood = new Map<string, { pricePer100g: number; provenance: 'verified_current' | 'estimated_baseline'; date?: string }>();
  const localOverrides = ((r9Config as any)?.clinician_local_prices || {}) as Record<string, number>;
  for (const obs of PRICE_SNAPSHOT.observations || []) {
    const unitPrice = (obs as any).normalized_price ?? (obs as any).reference_price ?? (obs as any).price_bdt;
    if (typeof unitPrice === 'number' && Number.isFinite(unitPrice) && unitPrice > 0) {
      const per100g = obs.purchase_unit === 'piece' ? Math.round((unitPrice / 6) * 100) / 100 : Math.round((unitPrice / 10) * 100) / 100;
      priceByFood.set(obs.food_id, {
        pricePer100g: per100g,
        provenance: obs.verification_status === 'govt_official_verified' ? 'verified_current' : 'estimated_baseline',
        date: obs.source_observation_date,
      });
    }
  }
  for (const [fid, overridePriceKg] of Object.entries(localOverrides)) {
    if (typeof overridePriceKg === 'number' && Number.isFinite(overridePriceKg) && overridePriceKg > 0) {
      priceByFood.set(fid, {
        pricePer100g: Math.round((overridePriceKg / 10) * 100) / 100,
        provenance: 'verified_current',
      });
    }
  }

  const hasIronDef = contract.nutrient_priorities.some(
    p => p.nutrient_id === 'iron' && (p.priority_category === 'confirmed_deficiency_priority' || p.deficiency_classification === 'confirmed_deficiency')
  );
  const hasKLimit = Boolean(compiled.daily_nutrient_max.potassium);
  const hasPLimit = Boolean(compiled.daily_nutrient_max.phosphorus);
  const isT2D = (patient.selected_conditions || []).some(c => /t2d|diabetes|pcos/i.test(c));
  const isDyslip = (patient.selected_conditions || []).some(c => /dyslipidemia|fatty_liver/i.test(c));
  const isVeg = Boolean(patient.dietary_preferences?.is_vegetarian);

  const eligible: R18ScoredFoodCandidate[] = [];
  let excludedCount = 0;

  for (const food of foods) {
    const status = tlMap.get(food.id) || 'RED';
    if (status === 'RED' || compiled.excluded_food_ids.has(food.id) || food.review_status === 'unreviewed_import' || food.review_status === 'flagged_for_review') {
      excludedCount += 1;
      continue;
    }
    if (isVeg && food.category === 'protein' && /fish|chicken|meat|beef|mutton|prawn|shrimp|duck|egg|rohu|hilsa/i.test(food.name_en)) {
      excludedCount += 1;
      continue;
    }

    const mp = evaluateFoodMatrixProfile(food);
    const kMeas = extractFoodNutrientMeasurement(food, 'potassium');
    const pMeas = extractFoodNutrientMeasurement(food, 'phosphorus');
    const feMeas = extractFoodNutrientMeasurement(food, 'iron');
    const vitKMeas = extractFoodNutrientMeasurement(food, 'vitamin_k');
    const satFatMeas = extractFoodNutrientMeasurement(food, 'saturated_fat');

    const hasUnknownSafety =
      (hasKLimit && kMeas.quality === 'missing_unknown') ||
      (hasPLimit && pMeas.quality === 'missing_unknown') ||
      vitKMeas.quality === 'missing_unknown';

    // Normalized clinical priority score (0..1)
    let clinicalScore = status === 'GREEN' ? 0.8 : 0.45;
    if (hasIronDef && feMeas.value !== null && feMeas.value >= 2.0) clinicalScore += 0.15;
    if (isT2D && food.glycemic_load === 'low') clinicalScore += 0.1;
    if (isDyslip && satFatMeas.value !== null && satFatMeas.value <= 2) clinicalScore += 0.08;
    if (hasKLimit && kMeas.value !== null && kMeas.value > 350) clinicalScore -= 0.35;
    if (hasPLimit && pMeas.value !== null && pMeas.value > 250) clinicalScore -= 0.3;
    clinicalScore = Math.max(0, Math.min(1, clinicalScore));

    // Normalized matrix score (0..1)
    let matrixScore = mp.whole_food_structure === 'whole_intact_food' ? 0.9 : mp.processing_level === 'culinary_prepared' ? 0.75 : 0.45;
    if (isT2D && mp.whole_food_structure === 'liquid_or_juice_extracted') matrixScore -= 0.3;
    matrixScore = Math.max(0, Math.min(1, matrixScore));

    // Price & budget score (missing price NEVER becomes 0 BDT!)
    const priceRec = priceByFood.get(food.id);
    const unitCost = priceRec ? priceRec.pricePer100g : null;
    let budgetScore = 0.5; // unknown price stays neutral-penalized vs cheap verified staples
    if (unitCost !== null) {
      budgetScore = Math.max(0.05, Math.min(1, 1 - unitCost / 120));
    }
    if (mp.cultural_suitability === 'imported_available' && unitCost !== null && unitCost > 40) {
      budgetScore *= 0.75; // Prefer local equivalent staples when cheaper
    }

    // Cultural adherence & prep score
    const adherenceScore =
      mp.cultural_suitability === 'bangladesh_staple'
        ? 0.95
        : mp.cultural_suitability === 'bangladesh_regional'
          ? 0.85
          : 0.55;

    eligible.push({
      food,
      traffic_status: status,
      unit_cost_per_100g_bdt: unitCost,
      price_provenance: priceRec ? priceRec.provenance : 'missing_price',
      price_snapshot_date: priceRec?.date,
      clinical_priority_score: Math.round(clinicalScore * 1000) / 1000,
      matrix_score: Math.round(matrixScore * 1000) / 1000,
      budget_score: Math.round(budgetScore * 1000) / 1000,
      adherence_score: Math.round(adherenceScore * 1000) / 1000,
      has_unknown_safety_nutrients: hasUnknownSafety,
    });
  }

  return {
    total_corpus_evaluated: foods.length,
    eligible_candidates: eligible,
    excluded_count: excludedCount,
  };
}
