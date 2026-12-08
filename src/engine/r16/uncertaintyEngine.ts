/**
 * SHUDDHO Phase R16 — U33: Clinical Uncertainty & Robustness Engine
 * E01–E04 Hardened:
 * - Zero unauthorized universal CKD nutrient fallbacks (consumes canonical R5 constraints only)
 * - Separated provenance buckets (measured, documented zero, borrowed, calculated estimate, category estimate, unknown, invalid portion)
 * - Exact meal, administration-event, day & week compliance without weekly averaging masking daily/meal violations
 * - Full canonical content fingerprint (zero raw counts, zero wall-clock timestamps, zero random values)
 * - Refuses generic clinician acknowledgement bypass for unverifiable hard constraints
 */

import foodsData from '../../data/foods.json';
import databaseManifest from '../../data/food-composition/databaseManifest.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import type { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from '../../types/r9Affordability';
import type { R9PatientRecipeRecord } from '../../types/r9RecipeIntelligence';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  ClinicalUncertaintyRecord,
  ClinicianUncertaintyReconciliation,
  EvidenceRevisionEntry,
  FoodDatabaseMissingCounts,
  NutrientComplianceDetermination,
  NutrientExposureUncertaintySummary,
  R16UncertaintyAssessment,
} from '../../types/r16SafetyIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { buildR10FuturePhaseHandover } from '../r10/longitudinalFoundation';
import { computeFlexibleSnapshotContentFingerprint } from '../r9/affordabilityOptimizer';
import { deriveFoodMetadataExtension, extractFoodNutrientMeasurement } from '../r8/foodFoundation';
import { evaluateMenstrualCycleNutritionContext } from '../r91/menstrualCycleEngine';
import { calculateR7SupplementExposure, extractItemIngredients } from '../r7/supplementIntelligence';
import { loadLivingEvidenceRegistry } from './livingEvidenceEngine';

const ALL_FOODS_DEFAULT = foodsData as unknown as FoodItem[];

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r16u_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

const FOOD_POOL_DIGEST_CACHE = new WeakMap<FoodItem[], { len: number; digest: string }>();

export function computeFoodCompositionVersionDigest(foodPool: FoodItem[] = ALL_FOODS_DEFAULT): string {
  const cached = FOOD_POOL_DIGEST_CACHE.get(foodPool);
  if (cached && cached.len === foodPool.length) {
    return cached.digest;
  }
  const manifestPrefix =
    foodPool === ALL_FOODS_DEFAULT
      ? `manifest:${databaseManifest.databaseVersion}:${databaseManifest.sourceCommitSha}:${databaseManifest.runtimeFoodsSha256}||`
      : `custom_pool:${foodPool.length}||`;
  const serialized =
    manifestPrefix +
    foodPool
      .map(f =>
        [
          f.id,
          f.central_source_code || '',
          f.per_100g?.kcal ?? 'null',
          f.per_100g?.protein_g ?? 'null',
          f.per_100g?.carbs_g ?? 'null',
          f.per_100g?.fat_g ?? 'null',
          f.per_100g?.saturated_fat_g ?? 'null',
          f.micronutrients?.potassium_mg ?? 'null',
          f.micronutrients?.phosphorus_mg ?? 'null',
          f.micronutrients?.sodium_mg ?? 'null',
          f.micronutrients?.vitamin_k_mcg ?? 'null',
          f.micronutrients?.vitamin_b12_mcg ?? 'null',
          f.edible_portion_factor ?? 'null',
          f.raw_to_cooked_ratio ?? 'null',
          f.review_status || '',
          f.nutrient_provenance?.baseline_source || '',
          f.nutrient_provenance?.supplemented_source || '',
        ].join('|')
      )
      .sort()
      .join(';');
  const digest = stableHash(serialized);
  FOOD_POOL_DIGEST_CACHE.set(foodPool, { len: foodPool.length, digest });
  return digest;
}

export function computeFoodDatabaseMissingCounts(foodPool: FoodItem[] = ALL_FOODS_DEFAULT): FoodDatabaseMissingCounts {
  let vitamin_k_mcg_null = 0;
  let vitamin_b12_mcg_null = 0;
  let saturated_fat_g_null = 0;
  let phosphorus_mg_null = 0;
  let potassium_mg_null = 0;

  for (const f of foodPool) {
    if (f.micronutrients?.vitamin_k_mcg === null || f.micronutrients?.vitamin_k_mcg === undefined) vitamin_k_mcg_null++;
    if (f.micronutrients?.vitamin_b12_mcg === null || f.micronutrients?.vitamin_b12_mcg === undefined) vitamin_b12_mcg_null++;
    if (f.per_100g?.saturated_fat_g === null || f.per_100g?.saturated_fat_g === undefined) saturated_fat_g_null++;
    if (f.micronutrients?.phosphorus_mg === null || f.micronutrients?.phosphorus_mg === undefined) phosphorus_mg_null++;
    if (f.micronutrients?.potassium_mg === null || f.micronutrients?.potassium_mg === undefined) potassium_mg_null++;
  }

  return {
    total_foods: foodPool.length,
    vitamin_k_mcg_null,
    vitamin_b12_mcg_null,
    saturated_fat_g_null,
    phosphorus_mg_null,
    potassium_mg_null,
  };
}

/**
 * E01: Consume ONLY applicable, clinically authorized constraints from canonical R5 / patient prescription.
 * NEVER fabricates universal CKD potassium (2000 mg) or phosphorus (800 mg) fallbacks.
 */
export function getAuthorizedCeilingForNutrient(
  nutrientId: string,
  patient: PatientProfile,
  r5Contract?: R5NutritionAdjustmentContract | null
): {
  ceiling: number | null;
  direction: 'max' | 'min';
  constraint_source: 'clinician_authorized_contract' | 'patient_specific_prescription' | 'none';
} {
  const c = r5Contract?.nutrient_constraints;
  if (nutrientId === 'potassium') {
    const cap = c?.potassium_mg_max;
    if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) {
      return { ceiling: cap, direction: 'max', constraint_source: 'clinician_authorized_contract' };
    }
    return { ceiling: null, direction: 'max', constraint_source: 'none' };
  }
  if (nutrientId === 'phosphorus') {
    const cap = c?.phosphorus_mg_max;
    if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) {
      return { ceiling: cap, direction: 'max', constraint_source: 'clinician_authorized_contract' };
    }
    return { ceiling: null, direction: 'max', constraint_source: 'none' };
  }
  if (nutrientId === 'sodium') {
    const cap = c?.sodium_mg_max;
    if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) {
      return { ceiling: cap, direction: 'max', constraint_source: 'clinician_authorized_contract' };
    }
    return { ceiling: null, direction: 'max', constraint_source: 'none' };
  }
  if (nutrientId === 'available_carbohydrate') {
    // Only treat an explicit clinician-set carbohydrate_g_max differing from anthropometric dailyChoBase target as a hard cap
    const cap = c?.carbohydrate_g_max;
    const provenance = (c as (typeof c & { carbohydrate_g_max_provenance?: string }))?.carbohydrate_g_max_provenance;
    if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0 && (provenance === 'clinician_approved' || provenance === 'prescriber_documented')) {
      return { ceiling: cap, direction: 'max', constraint_source: 'clinician_authorized_contract' };
    }
    return { ceiling: null, direction: 'max', constraint_source: 'none' };
  }
  return { ceiling: null, direction: 'max', constraint_source: 'none' };
}

function getAuthorizedMealCeiling(
  nutrientId: string,
  mealType: string,
  patient: PatientProfile,
  r5Contract?: R5NutritionAdjustmentContract | null
): {
  ceiling: number | null;
  constraint_source: 'clinician_authorized_contract' | 'patient_specific_prescription' | 'none';
} {
  if (nutrientId !== 'available_carbohydrate') {
    return { ceiling: null, constraint_source: 'none' };
  }
  const normalizedMeal = mealType.toLowerCase();
  const slotKey =
    normalizedMeal.includes('breakfast')
      ? 'breakfast'
      : normalizedMeal.includes('lunch')
      ? 'lunch'
      : normalizedMeal.includes('evening') || normalizedMeal.includes('snack')
      ? 'evening_snack'
      : normalizedMeal.includes('dinner')
      ? 'dinner'
      : undefined;

  if (slotKey) {
    const contractSlot = r5Contract?.meal_carbohydrate_targets?.[slotKey];
    const contractCap = contractSlot?.max_carbs_g;
    if (typeof contractCap === 'number' && Number.isFinite(contractCap) && contractCap > 0 && (contractSlot?.provenance === 'clinician_approved' || contractSlot?.provenance === 'prescriber_documented')) {
      return { ceiling: contractCap, constraint_source: 'clinician_authorized_contract' };
    }
    const clinicianSlot = (patient.clinician_meal_carb_targets as Record<string, any> | undefined)?.[slotKey];
    const clinicianCap = (clinicianSlot?.provenance === 'clinician_approved' || clinicianSlot?.provenance === 'prescriber_documented') ? clinicianSlot.max_carbs_g : undefined;
    if (typeof clinicianCap === 'number' && Number.isFinite(clinicianCap) && clinicianCap > 0) {
      return { ceiling: clinicianCap, constraint_source: 'patient_specific_prescription' };
    }
  }
  return { ceiling: null, constraint_source: 'none' };
}

function determineNutrientCompliance(params: {
  ceiling: number | null;
  measured: number;
  estimated: number;
  hasAnyEstimateOrBorrowed: boolean;
  unknownCount: number;
  invalidPortionCount: number;
}): NutrientComplianceDetermination {
  const { ceiling, measured, estimated, hasAnyEstimateOrBorrowed, unknownCount, invalidPortionCount } = params;
  if (ceiling === null) return 'no_active_ceiling';

  // E02.2: Where measured exposure alone exceeds an applicable hard ceiling, preserve confirmed violation regardless of remaining unknown values.
  if (measured > ceiling) {
    return 'non_compliant_exceeded';
  }
  if (unknownCount > 0 || invalidPortionCount > 0) {
    if (measured + estimated > ceiling) {
      return 'possible_violation_requires_review';
    }
    return 'indeterminate_due_to_unknown_exposure';
  }
  if (hasAnyEstimateOrBorrowed || estimated > 0) {
    if (measured + estimated > ceiling) {
      return 'possible_violation_requires_review';
    }
    if (measured === 0) {
      return 'indeterminate_due_to_estimates';
    }
    return 'calculated_estimate_below_target';
  }
  return 'compliant_verified';
}

function getDailySupplementNutrientExposure(
  nutrientId: string,
  r4Protocol?: R4ProtocolStudioData | null
): { measured: number; unknownCount: number; unknownIds: string[] } {
  if (!r4Protocol || r4Protocol.reviewed_not_indicated) {
    return { measured: 0, unknownCount: 0, unknownIds: [] };
  }
  let measured = 0;
  let unknownCount = 0;
  const unknownIds: string[] = [];

  for (const sup of r4Protocol.supplements || []) {
    if (sup.approval_status === 'rejected' || sup.approval_status === 'discontinued') continue;
    const isActive =
      sup.approval_status === 'clinician_approved' ||
      sup.is_current_baseline_intake === true ||
      sup.source === 'patient_baseline_intake';
    if (!isActive) continue;

    const cid = ((sup as any).canonical_nutrient_id || sup.generic_nutrient || '').toLowerCase();
    const matches =
      (nutrientId === 'potassium' && cid.includes('potassium')) ||
      (nutrientId === 'phosphorus' && cid.includes('phosphor')) ||
      (nutrientId === 'sodium' && cid.includes('sodium')) ||
      (nutrientId === 'vitamin_k' && (cid.includes('vitamin_k') || cid.includes('phytonadione') || cid.includes('vitamin k'))) ||
      (nutrientId === 'vitamin_b12' && (cid.includes('vitamin_b12') || cid.includes('cobalamin') || cid.includes('b12')));

    if (!matches) continue;
    if (typeof sup.elemental_dose_numeric === 'number' && Number.isFinite(sup.elemental_dose_numeric) && sup.elemental_dose_numeric >= 0) {
      measured += sup.elemental_dose_numeric;
    } else {
      unknownCount++;
      unknownIds.push(sup.id);
    }
  }
  return { measured, unknownCount, unknownIds };
}

export function evaluateNutrientExposureUncertainty(params: {
  patient: PatientProfile;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r4Protocol?: R4ProtocolStudioData | null;
  r5Contract?: R5NutritionAdjustmentContract | null;
  foodPool?: FoodItem[];
}): NutrientExposureUncertaintySummary[] {
  const { patient, weeklyDietPlan, r4Protocol, r5Contract, foodPool = ALL_FOODS_DEFAULT } = params;
  if (!weeklyDietPlan || !Array.isArray(weeklyDietPlan.days) || weeklyDietPlan.days.length === 0) {
    return [];
  }

  const foodMap = new Map(foodPool.map(f => [f.id, f]));
  const trackedNutrients = [
    { id: 'potassium', label: 'Potassium', unit: 'mg' },
    { id: 'phosphorus', label: 'Phosphorus', unit: 'mg' },
    { id: 'sodium', label: 'Sodium', unit: 'mg' },
    { id: 'vitamin_k', label: 'Vitamin K', unit: 'mcg' },
    { id: 'vitamin_b12', label: 'Vitamin B12', unit: 'mcg' },
    { id: 'saturated_fat', label: 'Saturated Fat', unit: 'g' },
    { id: 'available_carbohydrate', label: 'Available Carbohydrate', unit: 'g' },
  ];

  const summaries: NutrientExposureUncertaintySummary[] = [];

  for (const nut of trackedNutrients) {
    const { ceiling, direction, constraint_source } = getAuthorizedCeilingForNutrient(nut.id, patient, r5Contract);
    const dailySuppExposure = getDailySupplementNutrientExposure(nut.id, r4Protocol);

    let weekMeasured = 0;
    let weekDocZero = 0;
    let weekBorrowed = 0;
    let weekCalcEst = 0;
    let weekCatEst = 0;
    let weekEstZero = 0;
    let weekUnknownCount = 0;
    let weekInvalidCount = 0;
    let weekRecipeExpandedCount = 0;
    let weekTotalItems = 0;
    let weekFluidAndSupp = 0;
    const weekUnknownIds = new Set<string>();
    const weekInvalidIds = new Set<string>();
    const weekBorrowedIds = new Set<string>();
    const weekCalcEstIds = new Set<string>();
    const weekCatEstIds = new Set<string>();
    const weekAllEstimatedIds = new Set<string>();

    for (const day of weeklyDietPlan.days) {
      let dayMeasured = dailySuppExposure.measured;
      let dayDocZero = 0;
      let dayBorrowed = 0;
      let dayCalcEst = 0;
      let dayCatEst = 0;
      let dayEstZero = 0;
      let dayUnknownCount = dailySuppExposure.unknownCount;
      let dayInvalidCount = 0;
      let dayRecipeExpandedCount = 0;
      let dayTotalItems = dailySuppExposure.unknownCount + (dailySuppExposure.measured > 0 ? 1 : 0);
      let dayFluidAndSupp = dailySuppExposure.measured;
      const dayUnknownIds = new Set<string>(dailySuppExposure.unknownIds);
      const dayInvalidIds = new Set<string>();
      const dayBorrowedIds = new Set<string>();
      const dayCalcEstIds = new Set<string>();
      const dayCatEstIds = new Set<string>();
      const dayAllEstimatedIds = new Set<string>();

      for (const meal of day.meals || []) {
        let mealMeasured = 0;
        let mealDocZero = 0;
        let mealBorrowed = 0;
        let mealCalcEst = 0;
        let mealCatEst = 0;
        let mealEstZero = 0;
        let mealUnknownCount = 0;
        let mealInvalidCount = 0;
        let mealRecipeExpanded = 0;
        let mealFluidContrib = 0;
        const mealUnknownIds = new Set<string>();
        const mealInvalidIds = new Set<string>();
        const mealBorrowedIds = new Set<string>();
        const mealCalcEstIds = new Set<string>();
        const mealCatEstIds = new Set<string>();
        const mealAllEstimatedIds = new Set<string>();

        const rawItems = meal.items || [];
        // Expand recipes & validate canonical portions (E02.4)
        const parts: Array<{ food?: FoodItem; rawEdibleG: number; invalidId?: string; isRecipePart?: boolean }> = [];

        for (const item of rawItems) {
          const isRecipe = Boolean(item.is_recipe_item || item.recipe_reference);
          if (isRecipe) {
            const ref = item.recipe_reference;
            if (
              !ref ||
              !ref.recipe_id ||
              !Array.isArray(ref.ingredients_snapshot) ||
              ref.ingredients_snapshot.length === 0 ||
              typeof ref.prescribed_servings !== 'number' ||
              !Number.isFinite(ref.prescribed_servings) ||
              ref.prescribed_servings <= 0
            ) {
              parts.push({ rawEdibleG: NaN, invalidId: ref?.recipe_id || item.food_id || 'invalid_recipe', isRecipePart: true });
              continue;
            }
            const baseServings =
              typeof ref.recipe_servings_base === 'number' && Number.isFinite(ref.recipe_servings_base) && ref.recipe_servings_base > 0
                ? ref.recipe_servings_base
                : 1;
            const ratio = ref.prescribed_servings / baseServings;
            for (const ing of ref.ingredients_snapshot) {
              mealRecipeExpanded++;
              const f = foodMap.get(ing.food_id);
              if (!f || typeof ing.raw_weight_g !== 'number' || !Number.isFinite(ing.raw_weight_g) || ing.raw_weight_g < 0) {
                parts.push({ rawEdibleG: NaN, invalidId: ing.food_id || 'invalid_recipe_ingredient', isRecipePart: true });
              } else {
                parts.push({ food: f, rawEdibleG: ing.raw_weight_g * ratio, isRecipePart: true });
              }
            }
          } else {
            const f = foodMap.get(item.food_id);
            const wt = item.raw_weight_g;
            if (!f || typeof wt !== 'number' || !Number.isFinite(wt) || wt < 0) {
              parts.push({ rawEdibleG: NaN, invalidId: item.food_id || item.id });
            } else {
              // Ensure cooked vs raw weight basis does not double-apply edible_portion_factor
              const meta = deriveFoodMetadataExtension(f);
              const isLiquid =
                f.category === 'beverage' ||
                /milk|water|juice|broth|soup|tea/i.test(`${f.name_en} ${item.food_name_en || ''}`);
              if (meta.food_state === 'cooked' && typeof item.cooked_weight_g === 'number' && Number.isFinite(item.cooked_weight_g) && item.cooked_weight_g > 0 && wt === 0) {
                parts.push({ food: f, rawEdibleG: item.cooked_weight_g });
              } else {
                parts.push({ food: f, rawEdibleG: wt });
              }
              if (isLiquid) {
                // Record liquid nutrient contribution after extraction
                void meta;
              }
            }
          }
        }

        for (const part of parts) {
          if (!part.food || !Number.isFinite(part.rawEdibleG) || part.rawEdibleG < 0) {
            mealInvalidCount++;
            mealInvalidIds.add(part.invalidId || 'invalid_portion');
            continue;
          }
          const m = extractFoodNutrientMeasurement(part.food, nut.id);
          if (m.value === null || m.provenance_tier === 'unknown') {
            mealUnknownCount++;
            mealUnknownIds.add(part.food.id);
            continue;
          }

          const amt = (m.value * part.rawEdibleG) / 100;
          if (part.food.category === 'beverage') {
            mealFluidContrib += amt;
          }

          if (m.quality === 'borrowed_matched') {
            mealBorrowed += amt;
            mealBorrowedIds.add(part.food.id);
            mealAllEstimatedIds.add(part.food.id);
            if (m.value === 0) mealEstZero++;
          } else if (m.quality === 'calculated_estimate') {
            mealCalcEst += amt;
            mealCalcEstIds.add(part.food.id);
            mealAllEstimatedIds.add(part.food.id);
            if (m.value === 0) mealEstZero++;
          } else if (m.provenance_tier === 'estimated' || m.quality === 'estimated_category') {
            mealCatEst += amt;
            mealCatEstIds.add(part.food.id);
            mealAllEstimatedIds.add(part.food.id);
            // E02.1: Estimated zero remains an estimate
            if (m.value === 0) mealEstZero++;
          } else {
            mealMeasured += amt;
            if (m.quality === 'measured_zero' || m.value === 0) {
              mealDocZero++;
            }
          }
        }

        dayMeasured += mealMeasured;
        dayDocZero += mealDocZero;
        dayBorrowed += mealBorrowed;
        dayCalcEst += mealCalcEst;
        dayCatEst += mealCatEst;
        dayEstZero += mealEstZero;
        dayUnknownCount += mealUnknownCount;
        dayInvalidCount += mealInvalidCount;
        dayRecipeExpandedCount += mealRecipeExpanded;
        dayFluidAndSupp += mealFluidContrib;
        dayTotalItems += parts.length;

        mealUnknownIds.forEach(id => dayUnknownIds.add(id));
        mealInvalidIds.forEach(id => dayInvalidIds.add(id));
        mealBorrowedIds.forEach(id => dayBorrowedIds.add(id));
        mealCalcEstIds.forEach(id => dayCalcEstIds.add(id));
        mealCatEstIds.forEach(id => dayCatEstIds.add(id));
        mealAllEstimatedIds.forEach(id => dayAllEstimatedIds.add(id));

        const mealCeilingInfo = getAuthorizedMealCeiling(nut.id, meal.meal_type || '', patient, r5Contract);
        const mealEstimatedTotal = mealBorrowed + mealCalcEst + mealCatEst;
        const mealCompliance = determineNutrientCompliance({
          ceiling: mealCeilingInfo.ceiling,
          measured: mealMeasured,
          estimated: mealEstimatedTotal,
          hasAnyEstimateOrBorrowed: mealAllEstimatedIds.size > 0,
          unknownCount: mealUnknownCount,
          invalidPortionCount: mealInvalidCount,
        });

        if (
          parts.length > 0 &&
          (mealCeilingInfo.ceiling !== null || mealUnknownCount > 0 || mealInvalidCount > 0 || mealAllEstimatedIds.size > 0)
        ) {
          const mealCoverage = parts.length > 0 ? Math.max(0, parts.length - mealUnknownCount - mealInvalidCount) / parts.length : 1;
          summaries.push({
            scope: 'meal',
            scope_id: `day_${day.day_number}_${meal.id}`,
            nutrient_id: nut.id,
            label_en: nut.label,
            unit: nut.unit,
            known_measured_subtotal: Math.round(mealMeasured * 100) / 100,
            measured_subtotal: Math.round(mealMeasured * 100) / 100,
            documented_zero_count: mealDocZero,
            borrowed_contribution: Math.round(mealBorrowed * 100) / 100,
            borrowed_food_ids: Array.from(mealBorrowedIds),
            calculated_estimate_contribution: Math.round(mealCalcEst * 100) / 100,
            calculated_estimate_food_ids: Array.from(mealCalcEstIds),
            category_estimate_contribution: Math.round(mealCatEst * 100) / 100,
            category_estimate_food_ids: Array.from(mealCatEstIds),
            estimated_contribution: Math.round(mealEstimatedTotal * 100) / 100,
            estimated_zero_count: mealEstZero,
            unknown_item_count: mealUnknownCount,
            invalid_portion_count: mealInvalidCount,
            invalid_portion_food_ids: Array.from(mealInvalidIds),
            unknown_food_ids: Array.from(mealUnknownIds),
            estimated_food_ids: Array.from(mealAllEstimatedIds),
            total_items_count: parts.length,
            recipe_expanded_items_count: mealRecipeExpanded,
            fluid_and_supplement_contribution: Math.round(mealFluidContrib * 100) / 100,
            measurement_coverage_ratio: Math.round(mealCoverage * 100) / 100,
            authorized_target_or_ceiling: mealCeilingInfo.ceiling,
            constraint_source: mealCeilingInfo.constraint_source,
            ceiling_direction: mealCeilingInfo.ceiling !== null ? 'max' : undefined,
            compliance_status: mealCompliance,
            explanation_en: `Day ${day.day_number} ${meal.title_en || meal.meal_type}: measured ${Math.round(mealMeasured * 10) / 10} ${nut.unit}, estimated ${Math.round(mealEstimatedTotal * 10) / 10} ${nut.unit}, ${mealUnknownCount} unknown, ${mealInvalidCount} invalid portion(s).`,
          });
        }
      }

      weekMeasured += dayMeasured;
      weekDocZero += dayDocZero;
      weekBorrowed += dayBorrowed;
      weekCalcEst += dayCalcEst;
      weekCatEst += dayCatEst;
      weekEstZero += dayEstZero;
      weekUnknownCount += dayUnknownCount;
      weekInvalidCount += dayInvalidCount;
      weekRecipeExpandedCount += dayRecipeExpandedCount;
      weekFluidAndSupp += dayFluidAndSupp;
      weekTotalItems += dayTotalItems;

      dayUnknownIds.forEach(id => weekUnknownIds.add(id));
      dayInvalidIds.forEach(id => weekInvalidIds.add(id));
      dayBorrowedIds.forEach(id => weekBorrowedIds.add(id));
      dayCalcEstIds.forEach(id => weekCalcEstIds.add(id));
      dayCatEstIds.forEach(id => weekCatEstIds.add(id));
      dayAllEstimatedIds.forEach(id => weekAllEstimatedIds.add(id));

      const dayEstimatedTotal = dayBorrowed + dayCalcEst + dayCatEst;
      const dayCompliance = determineNutrientCompliance({
        ceiling,
        measured: dayMeasured,
        estimated: dayEstimatedTotal,
        hasAnyEstimateOrBorrowed: dayAllEstimatedIds.size > 0,
        unknownCount: dayUnknownCount,
        invalidPortionCount: dayInvalidCount,
      });

      if (dayTotalItems > 0 && (ceiling !== null || dayUnknownCount > 0 || dayInvalidCount > 0 || dayAllEstimatedIds.size > 0)) {
        const dayCoverage = Math.max(0, dayTotalItems - dayUnknownCount - dayInvalidCount) / dayTotalItems;
        summaries.push({
          scope: 'day',
          scope_id: `day_${day.day_number}`,
          nutrient_id: nut.id,
          label_en: nut.label,
          unit: nut.unit,
          known_measured_subtotal: Math.round(dayMeasured * 100) / 100,
          measured_subtotal: Math.round(dayMeasured * 100) / 100,
          documented_zero_count: dayDocZero,
          borrowed_contribution: Math.round(dayBorrowed * 100) / 100,
          borrowed_food_ids: Array.from(dayBorrowedIds),
          calculated_estimate_contribution: Math.round(dayCalcEst * 100) / 100,
          calculated_estimate_food_ids: Array.from(dayCalcEstIds),
          category_estimate_contribution: Math.round(dayCatEst * 100) / 100,
          category_estimate_food_ids: Array.from(dayCatEstIds),
          estimated_contribution: Math.round(dayEstimatedTotal * 100) / 100,
          estimated_zero_count: dayEstZero,
          unknown_item_count: dayUnknownCount,
          invalid_portion_count: dayInvalidCount,
          invalid_portion_food_ids: Array.from(dayInvalidIds),
          unknown_food_ids: Array.from(dayUnknownIds),
          estimated_food_ids: Array.from(dayAllEstimatedIds),
          total_items_count: dayTotalItems,
          recipe_expanded_items_count: dayRecipeExpandedCount,
          fluid_and_supplement_contribution: Math.round(dayFluidAndSupp * 100) / 100,
          measurement_coverage_ratio: Math.round(dayCoverage * 100) / 100,
          authorized_target_or_ceiling: ceiling,
          constraint_source,
          ceiling_direction: direction,
          compliance_status: dayCompliance,
          explanation_en:
            dayCompliance === 'non_compliant_exceeded'
              ? `Day ${day.day_number} measured ${nut.label} (${Math.round(dayMeasured)} ${nut.unit}) exceeds authorized ceiling (${ceiling} ${nut.unit}) regardless of unknown items.`
              : dayCompliance === 'indeterminate_due_to_unknown_exposure'
              ? `Day ${day.day_number} ${nut.label} (${Math.round(dayMeasured)} measured + ${Math.round(dayEstimatedTotal)} estimated ${nut.unit}) is below ceiling (${ceiling} ${nut.unit}), but ${dayUnknownCount} unknown & ${dayInvalidCount} invalid item(s) prevent compliance verification.`
              : `Day ${day.day_number} ${nut.label}: measured ${Math.round(dayMeasured)} + estimated ${Math.round(dayEstimatedTotal)} ${nut.unit} (${dayCompliance}).`,
        });
      }
    }

    // E02.3: Weekly summary MUST NEVER conceal an individual day violation
    const weekEstimatedTotal = weekBorrowed + weekCalcEst + weekCatEst;
    const weeklyCeiling = ceiling !== null ? ceiling * weeklyDietPlan.days.length : null;
    const daySummariesForNutrient = summaries.filter(s => s.scope === 'day' && s.nutrient_id === nut.id);
    const anyDayExceeded = daySummariesForNutrient.some(d => d.compliance_status === 'non_compliant_exceeded');
    const anyDayPossibleViolation = daySummariesForNutrient.some(d => d.compliance_status === 'possible_violation_requires_review');
    const anyDayUnknownIndet = daySummariesForNutrient.some(d => d.compliance_status === 'indeterminate_due_to_unknown_exposure');
    const anyDayEstimateIndet = daySummariesForNutrient.some(
      d => d.compliance_status === 'indeterminate_due_to_estimates' || d.compliance_status === 'calculated_estimate_below_target'
    );

    let weekCompliance = determineNutrientCompliance({
      ceiling: weeklyCeiling,
      measured: weekMeasured,
      estimated: weekEstimatedTotal,
      hasAnyEstimateOrBorrowed: weekAllEstimatedIds.size > 0,
      unknownCount: weekUnknownCount,
      invalidPortionCount: weekInvalidCount,
    });
    if (weeklyCeiling !== null) {
      if (anyDayExceeded) {
        weekCompliance = 'non_compliant_exceeded';
      } else if (anyDayUnknownIndet && weekCompliance !== 'non_compliant_exceeded') {
        weekCompliance = 'indeterminate_due_to_unknown_exposure';
      } else if (anyDayPossibleViolation && weekCompliance !== 'non_compliant_exceeded' && weekCompliance !== 'indeterminate_due_to_unknown_exposure') {
        weekCompliance = 'possible_violation_requires_review';
      } else if (anyDayEstimateIndet && weekCompliance === 'compliant_verified') {
        weekCompliance = 'calculated_estimate_below_target';
      }
    }

    if (weekTotalItems > 0) {
      const weekCoverage = Math.max(0, weekTotalItems - weekUnknownCount - weekInvalidCount) / weekTotalItems;
      summaries.push({
        scope: 'week',
        scope_id: weeklyDietPlan.plan_id,
        nutrient_id: nut.id,
        label_en: nut.label,
        unit: nut.unit,
        known_measured_subtotal: Math.round(weekMeasured * 100) / 100,
        measured_subtotal: Math.round(weekMeasured * 100) / 100,
        documented_zero_count: weekDocZero,
        borrowed_contribution: Math.round(weekBorrowed * 100) / 100,
        borrowed_food_ids: Array.from(weekBorrowedIds),
        calculated_estimate_contribution: Math.round(weekCalcEst * 100) / 100,
        calculated_estimate_food_ids: Array.from(weekCalcEstIds),
        category_estimate_contribution: Math.round(weekCatEst * 100) / 100,
        category_estimate_food_ids: Array.from(weekCatEstIds),
        estimated_contribution: Math.round(weekEstimatedTotal * 100) / 100,
        estimated_zero_count: weekEstZero,
        unknown_item_count: weekUnknownCount,
        invalid_portion_count: weekInvalidCount,
        invalid_portion_food_ids: Array.from(weekInvalidIds),
        unknown_food_ids: Array.from(weekUnknownIds),
        estimated_food_ids: Array.from(weekAllEstimatedIds),
        total_items_count: weekTotalItems,
        recipe_expanded_items_count: weekRecipeExpandedCount,
        fluid_and_supplement_contribution: Math.round(weekFluidAndSupp * 100) / 100,
        measurement_coverage_ratio: Math.round(weekCoverage * 100) / 100,
        authorized_target_or_ceiling: weeklyCeiling,
        constraint_source,
        ceiling_direction: direction,
        compliance_status: weekCompliance,
        explanation_en:
          anyDayExceeded
            ? `Individual day violation detected for ${nut.label}; weekly total cannot mask single-day exceedance.`
            : weekCompliance === 'indeterminate_due_to_unknown_exposure'
            ? `Weekly ${nut.label} compliance cannot be verified: ${weekUnknownCount} unknown & ${weekInvalidCount} invalid item(s).`
            : `Weekly ${nut.label} coverage: ${Math.round(weekCoverage * 100)}% measured/known across ${weekTotalItems} items (${weekCompliance}).`,
      });
    }
  }

  return summaries;
}

/**
 * E03: Complete Deterministic Canonical Content Fingerprint.
 * No raw counts, no unrelated wall-clock timestamps, no random values.
 */
export function computeR16CanonicalContextFingerprint(params: {
  patient: PatientProfile;
  visitId: string;
  workspaceId?: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary | null;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
  foodPool?: FoodItem[];
}): string {
  const {
    patient,
    visitId,
    workspaceId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory = [],
    longitudinalRecord,
    evidenceLifecycleOverrides = {},
    foodPool = ALL_FOODS_DEFAULT,
  } = params;

  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records,
  });

  const evidenceVersionSig = loadLivingEvidenceRegistry(evidenceLifecycleOverrides)
    .map(ev => `${ev.evidence_id}:${ev.guideline_version}:${ev.review_status}:${ev.source_verified}`)
    .sort();

  const payload = {
    identity: {
      patient_id: patient.id,
      visit_id: visitId,
      workspace_id: workspaceId || weeklyDietPlan?.workspace_id || r9Config?.workspace_id || null,
      authoring_mode: weeklyDietPlan?.authoring_mode || r9Config?.authoring_mode || null,
      delivery_mode: weeklyDietPlan?.delivery_mode || null,
    },
    patient_characteristics: {
      age: patient.age ?? null,
      gender: patient.gender ?? null,
      height_cm: patient.height_cm ?? null,
      weight_kg: patient.weight_kg ?? null,
      population_group: patient.population_group || null,
      trimester: patient.trimester ?? null,
      bmr_floor_strategy: patient.bmr_floor_strategy || null,
      custom_calorie_floor: patient.custom_calorie_floor ?? null,
      conditions: [...(patient.selected_conditions || [])].sort(),
      confirmed_conditions: [...(patient.confirmed_conditions || [])].sort(),
      allergy_status: patient.allergy_reconciliation_status || null,
      confirmed_allergies: [...(patient.confirmed_allergies || [])].sort(),
      clinician_disallowed_foods: [...(patient.clinician_disallowed_foods || [])].sort(),
      clinician_disallowed_tags: [...(patient.clinician_disallowed_tags || [])].sort(),
      feeding_status: patient.feeding_status || null,
      fluid_prescription: patient.fluid_prescription || null,
      clinical_fluid_restriction: patient.clinical_safety?.fluid_restriction || null,
      fasting_regimen: patient.fasting_regimen || null,
      menstrual_cycle_profile: patient.menstrual_cycle_profile || null,
      clinician_meal_carb_targets: patient.clinician_meal_carb_targets || null,
      medication_reconciliation_status: patient.medication_reconciliation_status || null,
      preferred_oil: patient.dietary_preferences?.preferred_oil || null,
    },
    medications: unifiedMeds.active_records
      .map(r => ({
        id: r.id || (r as any).record_id || '',
        generic_name: r.generic_name || '',
        formulation: r.formulation || '',
        product_strength: r.product_strength || '',
        prescribed_dose: r.prescribed_dose || '',
        dose_unit: r.dose_unit || '',
        route: r.route || '',
        administration_times: [...(r.administration_times || [])],
        is_timing_unknown: Boolean(r.is_timing_unknown),
        relationship_to_meals: r.relationship_to_meals || '',
        is_prn: Boolean(r.is_prn),
        status: r.status || 'active',
        verification_status: r.verification_status || '',
        rule_coverage: (r as any).rule_coverage || '',
        prescriber_instructions: r.prescriber_instructions || '',
      }))
      .sort((a, b) => `${a.generic_name}:${a.id}`.localeCompare(`${b.generic_name}:${b.id}`)),
    labs: {
      reported_egfr: r7LabSummary?.observations?.reported_egfr?.normalized_value ?? patient.labs?.reported_egfr ?? patient.labs?.egfr ?? null,
      egfr_date: r7LabSummary?.observations?.reported_egfr?.lab_report_id ?? null,
      egfr_verif: r7LabSummary?.observations?.reported_egfr?.verification_status ?? null,
      potassium: r7LabSummary?.observations?.potassium?.normalized_value ?? (patient.labs as any)?.potassium ?? (patient.labs as any)?.serum_potassium ?? null,
      phosphorus: r7LabSummary?.observations?.phosphorus?.normalized_value ?? (patient.labs as any)?.phosphorus ?? (patient.labs as any)?.serum_phosphorus ?? null,
      sodium: r7LabSummary?.observations?.sodium?.normalized_value ?? patient.labs?.sodium ?? null,
      creatinine: (patient.labs as any)?.creatinine ?? null,
      uric_acid: r7LabSummary?.observations?.uric_acid?.normalized_value ?? patient.labs?.uric_acid ?? null,
      tsh: r7LabSummary?.observations?.tsh?.normalized_value ?? patient.labs?.tsh ?? null,
      hba1c: r7LabSummary?.observations?.hba1c?.normalized_value ?? patient.labs?.hba1c ?? null,
      fasting_glucose: patient.labs?.fasting_glucose ?? null,
      ferritin: r7LabSummary?.observations?.ferritin?.normalized_value ?? null,
      flags: [...(patient.labs?.lab_flags || [])].sort(),
    },
    r5_constraints: {
      nutrient_constraints: r5Contract?.nutrient_constraints || null,
      meal_carbohydrate_targets: r5Contract?.meal_carbohydrate_targets || null,
      acute_escalation: r5Contract?.acute_escalation || null,
      timing_buffers: r5Contract?.meal_schedule_rules?.timing_buffers || [],
    },
    diet_plan: weeklyDietPlan
      ? {
          plan_id: weeklyDietPlan.plan_id,
          version: weeklyDietPlan.version,
          status: weeklyDietPlan.status,
          target_macros: weeklyDietPlan.target_macros || null,
          days: (weeklyDietPlan.days || []).map(d => ({
            day_number: d.day_number,
            calendar_date: d.calendar_date || null,
            fasting_schedule: d.fasting_schedule || null,
            meals: (d.meals || []).map(m => ({
              id: m.id,
              meal_type: m.meal_type,
              scheduled_time: m.scheduled_time || m.target_time || null,
              items: (m.items || []).map(it => ({
                id: it.id,
                food_id: it.food_id,
                raw_weight_g: it.raw_weight_g,
                cooked_weight_g: it.cooked_weight_g,
                is_recipe_item: Boolean(it.is_recipe_item),
                recipe_reference: it.recipe_reference
                  ? {
                      recipe_id: it.recipe_reference.recipe_id,
                      version: it.recipe_reference.version,
                      prescribed_servings: it.recipe_reference.prescribed_servings,
                      ingredients_snapshot: it.recipe_reference.ingredients_snapshot,
                    }
                  : null,
              })),
            })),
          })),
        }
      : null,
    flexible_rx: flexiblePrescription
      ? {
          prescription_id: flexiblePrescription.prescription_id,
          version: flexiblePrescription.version,
          status: flexiblePrescription.status,
          content_fp: computeFlexibleSnapshotContentFingerprint(flexiblePrescription),
        }
      : null,
    r4_protocol: r4Protocol
      ? {
          version: r4Protocol.version,
          status: r4Protocol.status,
          reviewed_not_indicated: Boolean(r4Protocol.reviewed_not_indicated),
          supplements: (r4Protocol.supplements || [])
            .map(s => `${s.id}:${s.generic_nutrient}:${(s as any).canonical_nutrient_id || ''}:${s.approval_status}:${s.elemental_dose_numeric ?? 'null'}:${s.total_compound_dose || ''}:${s.administration_time || ''}`)
            .sort(),
          hydration: r4Protocol.hydration
            ? {
                total_ml: r4Protocol.hydration.total_scheduled_ml,
                limit_ml: r4Protocol.hydration.clinician_fluid_limit_ml ?? null,
                restricted: Boolean(r4Protocol.hydration.is_restricted),
                baseline_ml: r4Protocol.hydration.baseline_fluid_target_ml ?? null,
                includes_dietary: Boolean(r4Protocol.hydration.includes_dietary_fluids),
              }
            : null,
          exercise: (r4Protocol.exercise?.items || [])
            .map(e => `${e.id}:${e.approval_status}:${e.intensity}:${e.duration_minutes}:${Boolean(e.hypoglycemia_rescue_precaution_verified)}`)
            .sort(),
          sleep: r4Protocol.sleep ? { wake: r4Protocol.sleep.wake_time, bed: r4Protocol.sleep.bed_time } : null,
        }
      : null,
    r9_config: r9Config
      ? {
          prescription_mode: r9Config.prescription_mode,
          selected_division: r9Config.selected_division,
          report_sections: r9Config.report_sections,
        }
      : null,
    approved_recipes: (patientRecipeHistory || [])
      .filter(r => r.patient_id === patient.id && r.visit_id === visitId && r.status === 'approved' && r.is_approved)
      .map(r => `${r.history_id}:${r.recipe_version}:${r.authorized_recipe_fingerprint || ''}`)
      .sort(),
    r10_longitudinal: longitudinalRecord
      ? {
          observations: [...(longitudinalRecord.observations || [])]
            .map(o => `${o.observation_id}|${o.visit_id}|${o.domain}|${o.metric_key}|${o.value_numeric ?? 'null'}|${o.original_value ?? ''}|${o.unit || ''}|${o.observation_date}|${o.verification_status}`)
            .sort(),
          reassessment_findings: [...(longitudinalRecord.reassessment_findings || [])]
            .map(f => `${f.trigger_id}|${f.visit_id}|${f.trigger_type}|${f.resolution_status}|${f.approval_impact}`)
            .sort(),
          episodes: [...(longitudinalRecord.therapeutic_episodes || [])]
            .map(ep => `${ep.episode_id}|${ep.current_phase}|${ep.historical_phases?.length || 0}`)
            .sort(),
          questionnaires: [...(longitudinalRecord.questionnaires || [])]
            .map(q => `${q.record_id}|${q.visit_id}|${q.status}|${q.correction_history?.length || 0}`)
            .sort(),
        }
      : null,
    evidence_version_sig: evidenceVersionSig,
    food_db_version_sig: computeFoodCompositionVersionDigest(foodPool),
  };

  return stableHash(JSON.stringify(payload));
}

export function evaluateClinicalUncertainty(params: {
  patient: PatientProfile;
  visitId: string;
  workspaceId?: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary | null;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  savedReconciliations?: Record<string, ClinicianUncertaintyReconciliation[]>;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
  foodPool?: FoodItem[];
  referenceDate?: string;
}): R16UncertaintyAssessment {
  const {
    patient,
    visitId,
    workspaceId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    longitudinalRecord,
    savedReconciliations = {},
    evidenceLifecycleOverrides = {},
    foodPool = ALL_FOODS_DEFAULT,
    referenceDate = new Date().toISOString().slice(0, 10),
  } = params;

  const missingCounts = computeFoodDatabaseMissingCounts(foodPool);
  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records,
  });

  const contextFingerprint = computeR16CanonicalContextFingerprint({
    patient,
    visitId,
    workspaceId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    longitudinalRecord,
    evidenceLifecycleOverrides,
    foodPool,
  });

  const records: ClinicalUncertaintyRecord[] = [];
  const pushRec = (
    partial: Omit<
      ClinicalUncertaintyRecord,
      'patient_id' | 'visit_id' | 'context_fingerprint' | 'resolution_status' | 'reconciliation_history'
    >
  ) => {
    const history = savedReconciliations[partial.uncertainty_id] || [];
    const latest = history[history.length - 1];
    const isCurrentReconciliation = Boolean(latest && latest.context_fingerprint === contextFingerprint);
    let resolutionStatus: ClinicalUncertaintyRecord['resolution_status'] = 'unresolved';
    if (isCurrentReconciliation && latest) {
      if (latest.decision === 'clinician_confirmed') {
        // E04: Hard stops and records requiring verified clinical data cannot be cleared via generic rationale
        resolutionStatus =
          partial.clinical_relevance === 'existing_hard_stop' || partial.requires_verified_clinical_data
            ? 'unresolved'
            : 'clinician_reconciled';
      } else if (latest.decision === 'deferred') {
        resolutionStatus = 'deferred';
      } else {
        resolutionStatus = 'unresolved';
      }
    }
    records.push({
      ...partial,
      patient_id: patient.id,
      visit_id: visitId,
      context_fingerprint: contextFingerprint,
      resolution_status: resolutionStatus,
      clinician_reconciliation: isCurrentReconciliation ? latest : undefined,
      reconciliation_history: history,
    });
  };

  // 1. Feeding route unknown (B02 / B04)
  if (patient.feeding_status?.route === 'unknown') {
    pushRec({
      uncertainty_id: `unc_feeding_route_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'feeding_route',
      label_en: 'Feeding route is marked unknown',
      label_bn: 'খাদ্য গ্রহণের পথ (Feeding Route) অজানা',
      original_value: 'unknown',
      normalized_value: 'unknown',
      source: 'patient_intake',
      verification_status: 'unknown',
      clinical_relevance: 'existing_hard_stop',
      affected_prescription_components: ['diet_chart', 'patient_report'],
      prevents_hard_constraint_verification: true,
      requires_verified_clinical_data: true,
      limitation_note_en: 'Oral diet safety cannot be assumed while feeding route is unknown.',
      limitation_note_bn: 'খাদ্য গ্রহণের পথ অজানা থাকায় মৌখিক ডায়েট নিরাপদ ধরে নেওয়া যাবে না।',
    });
  }

  // 2. Allergy reconciliation incomplete
  if (
    patient.allergy_reconciliation_status === 'unknown' ||
    patient.allergy_reconciliation_status === 'not_assessed' ||
    (!patient.allergy_reconciliation_status && (!patient.confirmed_allergies || patient.confirmed_allergies.length === 0))
  ) {
    pushRec({
      uncertainty_id: `unc_allergy_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'food_allergy',
      label_en: 'Food allergy status not explicitly reconciled',
      label_bn: 'খাদ্য অ্যালার্জির তথ্য যাচাই সম্পন্ন হয়নি',
      original_value: patient.allergy_reconciliation_status || 'missing',
      normalized_value: 'unreconciled',
      source: 'patient_intake',
      verification_status: patient.allergy_reconciliation_status ? 'unknown' : 'missing',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['diet_chart', 'recipes', 'food_exchange'],
      prevents_hard_constraint_verification: true,
      requires_verified_clinical_data: true,
      limitation_note_en: 'Absence of confirmed allergies cannot be assumed without clinician reconciliation.',
      limitation_note_bn: 'চিকিৎসক যাচাই ছাড়া অ্যালার্জি নেই বলে ধরে নেওয়া যাবে না।',
    });
  }

  // 3. Medication reconciliation & timing uncertainty
  if (
    patient.medication_reconciliation_status !== 'fully_reconciled' &&
    (unifiedMeds.unverified_count > 0 || unifiedMeds.legacy_fallback_used)
  ) {
    pushRec({
      uncertainty_id: `unc_med_reconcile_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'medication_identity',
      label_en: 'Medication reconciliation status is unverified',
      label_bn: 'ওষুধের তালিকা যাচাই অসম্পূর্ণ',
      original_value: patient.medication_reconciliation_status || 'unknown',
      normalized_value: 'unknown',
      source: 'medication_reconciliation',
      verification_status: 'unknown',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['diet_chart', 'fasting', 'supplements', 'patient_report'],
      prevents_hard_constraint_verification: true,
      requires_verified_clinical_data: true,
      limitation_note_en: 'Drug-nutrient and hypoglycemia risks cannot be verified without medication reconciliation.',
      limitation_note_bn: 'ওষুধ যাচাই ছাড়া ড্রাগ-নিউট্রিয়েন্ট ও হাইপোগ্লাইসেমিয়া ঝুঁকি যাচাই সম্ভব নয়।',
    });
  }

  for (const med of unifiedMeds.active_records) {
    const isInsulinOrSecretagogue =
      /insulin/i.test(med.generic_name) || /glimepiride|gliclazide|glipizide|glibenclamide/i.test(med.generic_name);
    if (isInsulinOrSecretagogue && (med.is_timing_unknown || !med.administration_times || med.administration_times.length === 0)) {
      pushRec({
        uncertainty_id: `unc_med_timing_${med.id}`,
        entity_id: med.id,
        domain: 'medication_timing',
        label_en: `${med.generic_name} administration timing is unknown`,
        label_bn: `${med.generic_name} গ্রহণের সময় অজানা`,
        original_value: 'missing',
        normalized_value: 'unknown',
        source: med.source || 'medication_record',
        verification_status: 'missing',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['meal_schedule', 'fasting', 'carbohydrate_distribution'],
        prevents_hard_constraint_verification: true,
        requires_verified_clinical_data: true,
        limitation_note_en: 'Meal-to-insulin/secretagogue spacing cannot be verified without administration timestamps.',
        limitation_note_bn: 'ওষুধ গ্রহণের সময় ছাড়া খাবারের সময়সূচি নিরাপদ কি না যাচাই করা যায় না।',
      });
    }
    if ((med as any).interaction_audit?.coverage_status === 'incomplete_rule_coverage') {
      pushRec({
        uncertainty_id: `unc_med_dni_${med.id}`,
        entity_id: med.id,
        domain: 'medication_identity',
        label_en: `Incomplete drug-nutrient rule coverage for ${med.generic_name}`,
        label_bn: `${med.generic_name}-এর জন্য সম্পূর্ণ ড্রাগ-নিউট্রিয়েন্ট নিয়ম নেই`,
        original_value: med.generic_name,
        normalized_value: 'incomplete_rule_coverage',
        source: 'medinutrition_corpus',
        verification_status: 'clinically_unresolved',
        clinical_relevance: 'targeted_clinical_reassessment',
        affected_prescription_components: ['supplements', 'diet_chart'],
        prevents_hard_constraint_verification: false,
        limitation_note_en: 'No known interaction rule found in local corpus; clinician verification required.',
        limitation_note_bn: 'স্থানীয় ডেটাবেসে সম্পূর্ণ তথ্য নেই; চিকিৎসক যাচাই প্রয়োজন।',
      });
    }
  }

  // 4. Laboratory & Renal Authorization Uncertainty (E01)
  const hasCkd = patient.selected_conditions.some(c => c.includes('ckd'));
  const hasStage45Ckd = patient.selected_conditions.some(c => c.includes('stage_4') || c.includes('stage_5') || c.includes('dialysis'));
  const hasT2d = patient.selected_conditions.some(c => c.includes('t2d'));
  const hasThyroid = patient.selected_conditions.some(c => c.includes('hypothyroid') || c.includes('hyperthyroid'));

  const egfrVal = r7LabSummary?.observations?.reported_egfr?.normalized_value ?? patient.labs?.reported_egfr ?? patient.labs?.egfr ?? null;
  const kVal = r7LabSummary?.observations?.potassium?.normalized_value ?? (patient.labs as any)?.potassium ?? (patient.labs as any)?.serum_potassium ?? null;
  const pVal = r7LabSummary?.observations?.phosphorus?.normalized_value ?? (patient.labs as any)?.phosphorus ?? (patient.labs as any)?.serum_phosphorus ?? null;
  const hasHighKLab = Boolean(
    patient.labs?.lab_flags?.some(f => /potassium/i.test(typeof f === 'string' ? f : `${f.marker || ''} ${f.status || ''}`)) ||
      (typeof kVal === 'number' && kVal > 5.0)
  );
  const hasHighPLab = Boolean(
    patient.labs?.lab_flags?.some(f => /phosphorus/i.test(typeof f === 'string' ? f : `${f.marker || ''} ${f.status || ''}`)) ||
      (typeof pVal === 'number' && pVal > 4.5)
  );

  if (hasCkd && egfrVal == null) {
    pushRec({
      uncertainty_id: `unc_lab_egfr_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'CKD selected without eGFR laboratory observation',
      label_bn: 'CKD নির্বাচিত কিন্তু eGFR ল্যাব মান অনুপস্থিত',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['protein_ceiling', 'potassium_ceiling', 'phosphorus_ceiling'],
      prevents_hard_constraint_verification: true,
      requires_verified_clinical_data: true,
      limitation_note_en: 'Renal protein and electrolyte thresholds depend on verified eGFR/potassium.',
      limitation_note_bn: 'কিডনি রোগের প্রোটিন ও ইলেকট্রোলাইট সীমা নির্ধারণে eGFR প্রয়োজন।',
    });
  }

  // E01: CKD diagnosis alone never fabricates 2000mg K+ or 800mg P; surface missing individualized authorization transparently
  if (hasCkd && (r5Contract?.nutrient_constraints?.potassium_mg_max == null)) {
    const isCriticalKMissing = hasHighKLab || hasStage45Ckd || (typeof egfrVal === 'number' && egfrVal < 30);
    pushRec({
      uncertainty_id: `unc_missing_auth_potassium_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'nutrient_exposure',
      label_en: 'CKD active without clinician-authorized individualized potassium ceiling',
      label_bn: 'CKD নির্বাচিত কিন্তু ব্যক্তিগতকৃত পটাশিয়াম সীমা নির্ধারিত নেই',
      original_value: null,
      normalized_value: null,
      source: 'r5_nutrition_contract',
      verification_status: 'missing',
      clinical_relevance: isCriticalKMissing ? 'mandatory_clinical_review' : 'targeted_clinical_reassessment',
      affected_prescription_components: ['potassium_ceiling', 'diet_chart'],
      prevents_hard_constraint_verification: isCriticalKMissing,
      requires_verified_clinical_data: isCriticalKMissing,
      limitation_note_en:
        'CKD diagnosis alone does not authorize a universal 2000 mg/day potassium limit; authorize an individualized R5 potassium constraint based on labs and medications.',
      limitation_note_bn:
        'শুধুমাত্র CKD রোগ নির্ণয়ে সর্বজনীন ২০০০ মি.গ্রা. পটাশিয়াম সীমা ধরে নেওয়া হয় না; ল্যাব অনুযায়ী ব্যক্তিগতকৃত সীমা নির্ধারণ করুন।',
    });
  }
  if (hasCkd && (r5Contract?.nutrient_constraints?.phosphorus_mg_max == null)) {
    const isCriticalPMissing = hasHighPLab || hasStage45Ckd || (typeof egfrVal === 'number' && egfrVal < 30);
    pushRec({
      uncertainty_id: `unc_missing_auth_phosphorus_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'nutrient_exposure',
      label_en: 'CKD active without clinician-authorized individualized phosphorus ceiling',
      label_bn: 'CKD নির্বাচিত কিন্তু ব্যক্তিগতকৃত ফসফরাস সীমা নির্ধারিত নেই',
      original_value: null,
      normalized_value: null,
      source: 'r5_nutrition_contract',
      verification_status: 'missing',
      clinical_relevance: isCriticalPMissing ? 'mandatory_clinical_review' : 'targeted_clinical_reassessment',
      affected_prescription_components: ['phosphorus_ceiling', 'diet_chart'],
      prevents_hard_constraint_verification: isCriticalPMissing,
      requires_verified_clinical_data: isCriticalPMissing,
      limitation_note_en:
        'CKD diagnosis alone does not authorize a universal 800 mg/day phosphorus limit; authorize an individualized R5 phosphorus constraint if clinically indicated.',
      limitation_note_bn:
        'শুধুমাত্র CKD রোগ নির্ণয়ে সর্বজনীন ৮০০ মি.গ্রা. ফসফরাস সীমা ধরে নেওয়া হয় না; প্রয়োজন অনুযায়ী ব্যক্তিগতকৃত সীমা নির্ধারণ করুন।',
    });
  }

  if (hasT2d && patient.labs?.hba1c == null && patient.labs?.fasting_glucose == null) {
    pushRec({
      uncertainty_id: `unc_lab_glycemic_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'Diabetes selected without baseline HbA1c or fasting glucose',
      label_bn: 'ডায়াবেটিস নির্বাচিত কিন্তু HbA1c বা ফাস্টিং গ্লুকোজ নেই',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'additional_information_useful',
      affected_prescription_components: ['carbohydrate_distribution'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'Glycemic staging relies on history until lab values are recorded.',
      limitation_note_bn: 'ল্যাব রিপোর্ট না থাকায় গ্লাইসেমিক মাত্রা অসম্পূর্ণ।',
    });
  }
  if (hasThyroid && patient.labs?.tsh == null) {
    pushRec({
      uncertainty_id: `unc_lab_tsh_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'Thyroid condition selected without TSH measurement',
      label_bn: 'থাইরয়েড অবস্থার জন্য TSH মান অনুপস্থিত',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'additional_information_useful',
      affected_prescription_components: ['supplements', 'diet_chart'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'TSH missing; monitor clinical euthyroid vs hypothyroid status.',
      limitation_note_bn: 'TSH মান অনুপস্থিত; ক্লিনিক্যাল মূল্যায়ন প্রয়োজন।',
    });
  }

  // 5. Reproductive & menstrual cycle uncertainty
  const cycleEval = evaluateMenstrualCycleNutritionContext(patient);
  if (cycleEval.is_applicable && cycleEval.uncertainty_state !== 'observed_regular') {
    pushRec({
      uncertainty_id: `unc_repro_cycle_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'reproductive_context',
      label_en: `Menstrual/reproductive context: ${cycleEval.uncertainty_state}`,
      label_bn: 'মাসিক/প্রজনন স্বাস্থ্য সংক্রান্ত তথ্য অসম্পূর্ণ',
      original_value: cycleEval.uncertainty_state,
      normalized_value: cycleEval.uncertainty_state,
      source: 'reproductive_profile',
      verification_status: cycleEval.uncertainty_state === 'insufficient_cycle_data' ? 'missing' : 'unknown',
      clinical_relevance: patient.menstrual_cycle_profile?.cycle_status === 'amenorrhea_absent' ? 'mandatory_clinical_review' : 'informational_limitation',
      affected_prescription_components: ['fasting', 'iron_folate_guidance'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'No 28-day or Day-14 ovulation assumption is applied.',
      limitation_note_bn: 'কোনো আনুমানিক ২৮-দিনের চক্র ধরে নেওয়া হয়নি।',
    });
  }

  // 6. Supplement elemental dose / cumulative exposure uncertainty (reusing R7 supplement intelligence)
  const supplementsNotIndicated = Boolean(r4Protocol?.reviewed_not_indicated);
  if (!supplementsNotIndicated) {
    for (const sup of r4Protocol?.supplements || []) {
      if (sup.approval_status === 'discontinued' || sup.approval_status === 'rejected') continue;
      const isActiveExposure =
        sup.approval_status === 'clinician_approved' ||
        sup.is_current_baseline_intake === true ||
        sup.source === 'patient_baseline_intake';
      const r7Single = calculateR7SupplementExposure({
        supplements: [sup],
        patient,
        labSummary: r7LabSummary || undefined,
      });
      const ings = extractItemIngredients(sup);
      const hasIncompleteIng =
        r7Single.incomplete_items.length > 0 ||
        Boolean(sup.is_dose_unknown) ||
        (ings.length > 0 && ings.some(i => !i.is_elemental_known)) ||
        (ings.length === 0 && sup.elemental_dose_numeric == null);

      if (hasIncompleteIng) {
        pushRec({
          uncertainty_id: `unc_supp_dose_${sup.id}`,
          entity_id: sup.id,
          domain: 'supplement_exposure',
          label_en: `Supplement ${sup.generic_nutrient} has unknown elemental dose`,
          label_bn: `${sup.generic_nutrient} সাপ্লিমেন্টের মৌলিক ডোজ অজানা`,
          original_value: sup.total_compound_dose || 'unknown',
          normalized_value: null,
          source: 'protocol_studio',
          verification_status: 'unknown',
          clinical_relevance: isActiveExposure ? 'mandatory_clinical_review' : 'additional_information_useful',
          affected_prescription_components: ['supplements', 'upper_limit_safety'],
          prevents_hard_constraint_verification: isActiveExposure,
          requires_verified_clinical_data: isActiveExposure,
          limitation_note_en: 'Cumulative upper limit safety cannot be verified without elemental dose.',
          limitation_note_bn: 'মৌলিক ডোজ ছাড়া নিরাপদ সর্বোচ্চ সীমা যাচাই সম্ভব নয়।',
        });
      }
    }
  }

  // 7. Nutrient exposure uncertainty across MEAL, DAY, and WEEK scopes (E02)
  const nutrientSummaries = evaluateNutrientExposureUncertainty({
    patient,
    weeklyDietPlan,
    r4Protocol,
    r5Contract,
    foodPool,
  });

  const isOnWarfarin = unifiedMeds.active_records.some(m => /warfarin/i.test(m.generic_name));

  // E02.3: Check meal and day violations/indeterminacy FIRST so weekly averages never conceal them
  for (const sum of nutrientSummaries) {
    if (sum.scope === 'meal' || sum.scope === 'day') {
      if ((sum.invalid_portion_count ?? 0) > 0) {
        pushRec({
          uncertainty_id: `unc_portion_invalid_${sum.scope}_${sum.scope_id}_${sum.nutrient_id}`,
          entity_id: sum.scope_id,
          domain: 'nutrient_exposure',
          label_en: `Invalid or negative portion quantity in ${sum.scope_id} (${sum.invalid_portion_food_ids?.join(', ')})`,
          label_bn: `${sum.scope_id}-এ অবৈধ বা নেতিবাচক খাবারের পরিমাণ পাওয়া গেছে`,
          original_value: sum.invalid_portion_count,
          normalized_value: null,
          source: 'portion_validation',
          verification_status: 'unknown',
          clinical_relevance: 'mandatory_clinical_review',
          affected_prescription_components: ['diet_chart', 'patient_report'],
          prevents_hard_constraint_verification: true,
          requires_verified_clinical_data: true,
          limitation_note_en: 'Invalid, negative, non-finite, or unmapped food portions cannot be coerced to zero.',
          limitation_note_bn: 'অবৈধ খাবারের পরিমাণ শূন্য ধরে নেওয়া যায় না।',
        });
      }

      if (sum.authorized_target_or_ceiling != null) {
        if (sum.compliance_status === 'non_compliant_exceeded') {
          pushRec({
            uncertainty_id: `unc_nut_exceed_${sum.scope}_${sum.scope_id}_${sum.nutrient_id}`,
            entity_id: sum.scope_id,
            domain: 'nutrient_exposure',
            label_en: `${sum.scope_id} ${sum.label_en} (${sum.known_measured_subtotal} ${sum.unit}) exceeds authorized ceiling (${sum.authorized_target_or_ceiling} ${sum.unit})`,
            label_bn: `${sum.scope_id} ${sum.label_en} অনুমোদিত সীমা অতিক্রম করেছে`,
            original_value: sum.known_measured_subtotal,
            original_unit: sum.unit,
            normalized_value: sum.known_measured_subtotal,
            normalized_unit: sum.unit,
            source: 'food_composition_r8',
            verification_status: 'measured',
            clinical_relevance: 'existing_hard_stop',
            affected_prescription_components: ['diet_chart', 'patient_report'],
            prevents_hard_constraint_verification: true,
            requires_verified_clinical_data: true,
            limitation_note_en: sum.explanation_en,
            limitation_note_bn: 'অনুমোদিত নিরাপত্তা সীমা অতিক্রম হওয়ায় প্রেসক্রিপশন প্রকাশ বন্ধ।',
          });
        } else if (
          sum.compliance_status === 'possible_violation_requires_review' ||
          sum.compliance_status === 'indeterminate_due_to_unknown_exposure' ||
          sum.compliance_status === 'indeterminate_due_to_estimates' ||
          sum.compliance_status === 'calculated_estimate_below_target'
        ) {
          pushRec({
            uncertainty_id: `unc_nut_scope_indet_${sum.scope}_${sum.scope_id}_${sum.nutrient_id}`,
            entity_id: sum.scope_id,
            domain: 'nutrient_exposure',
            label_en: `${sum.scope_id} ${sum.label_en} compliance cannot be verified (${sum.compliance_status})`,
            label_bn: `${sum.scope_id} ${sum.label_en} সীমা যাচাই অসম্পূর্ণ (${sum.compliance_status})`,
            original_value: sum.known_measured_subtotal,
            original_unit: sum.unit,
            normalized_value: sum.known_measured_subtotal,
            normalized_unit: sum.unit,
            source: 'food_composition_r8',
            verification_status: sum.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
            clinical_relevance: 'mandatory_clinical_review',
            affected_prescription_components: ['diet_chart', 'patient_report'],
            prevents_hard_constraint_verification: true,
            requires_verified_clinical_data: true,
            limitation_note_en: sum.explanation_en,
            limitation_note_bn: 'অজানা বা আনুমানিক মানের কারণে নিরাপত্তা সীমা যাচাই সম্ভব নয়।',
          });
        }
      }
    }
  }

  const weekNutrients = nutrientSummaries.filter(s => s.scope === 'week');
  for (const wn of weekNutrients) {
    if (wn.compliance_status === 'non_compliant_exceeded') {
      pushRec({
        uncertainty_id: `unc_nut_week_exceed_${wn.nutrient_id}_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'nutrient_exposure',
        label_en: `${wn.label_en} confirmed hard-ceiling violation (${wn.explanation_en})`,
        label_bn: `${wn.label_en} অনুমোদিত সীমা লঙ্ঘন`,
        original_value: wn.known_measured_subtotal,
        original_unit: wn.unit,
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: wn.unit,
        source: 'food_composition_r8',
        verification_status: 'measured',
        clinical_relevance: 'existing_hard_stop',
        affected_prescription_components: ['diet_chart', 'patient_report'],
        prevents_hard_constraint_verification: true,
        requires_verified_clinical_data: true,
        limitation_note_en: wn.explanation_en,
        limitation_note_bn: 'অনুমোদিত নিরাপত্তা সীমা অতিক্রম হওয়ায় প্রেসক্রিপশন প্রকাশ বন্ধ।',
      });
    } else if (
      wn.compliance_status === 'indeterminate_due_to_unknown_exposure' ||
      wn.compliance_status === 'indeterminate_due_to_estimates' ||
      wn.compliance_status === 'calculated_estimate_below_target' ||
      wn.compliance_status === 'possible_violation_requires_review'
    ) {
      pushRec({
        uncertainty_id: `unc_nut_indet_${wn.nutrient_id}_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'nutrient_exposure',
        label_en: `${wn.label_en} hard ceiling compliance cannot be verified (${wn.compliance_status})`,
        label_bn: `${wn.label_en} সীমা যাচাই সম্ভব হয়নি`,
        original_value: wn.known_measured_subtotal,
        original_unit: wn.unit,
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: wn.unit,
        source: 'food_composition_r8',
        verification_status: wn.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'patient_report'],
        prevents_hard_constraint_verification: true,
        requires_verified_clinical_data: true,
        limitation_note_en: wn.explanation_en,
        limitation_note_bn: 'অজানা বা আনুমানিক পুষ্টি মানের কারণে নিরাপত্তা সীমা নিশ্চিত করা যায়নি।',
      });
    } else if (wn.nutrient_id === 'vitamin_k' && isOnWarfarin && (wn.unknown_item_count > 0 || wn.estimated_food_ids.length > 0)) {
      pushRec({
        uncertainty_id: `unc_warfarin_vitk_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'nutrient_exposure',
        label_en: `Warfarin active with ${wn.unknown_item_count} unknown & ${wn.estimated_food_ids.length} estimated Vitamin K foods`,
        label_bn: `ওয়ারফারিন সক্রিয় কিন্তু ভিটামিন কে-এর মান অজানা বা আনুমানিক`,
        original_value: wn.known_measured_subtotal,
        original_unit: 'mcg',
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: 'mcg',
        source: 'food_composition_r8',
        verification_status: wn.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'medication_compatibility'],
        prevents_hard_constraint_verification: true,
        requires_verified_clinical_data: true,
        limitation_note_en: 'Vitamin K consistency on Warfarin cannot be verified across unknown/estimated foods.',
        limitation_note_bn: 'ওয়ারফারিন রোগীর জন্য ভিটামিন কে-এর ধারাবাহিকতা যাচাই অসম্পূর্ণ।',
      });
    } else if (wn.unknown_item_count > 0 || wn.estimated_food_ids.length > 0 || (wn.invalid_portion_count ?? 0) > 0) {
      pushRec({
        uncertainty_id: `unc_nut_info_${wn.nutrient_id}_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'food_composition',
        label_en: `${wn.label_en}: ${wn.unknown_item_count} unknown & ${wn.estimated_food_ids.length} estimated food items`,
        label_bn: `${wn.label_en}: ${wn.unknown_item_count}টি অজানা ও ${wn.estimated_food_ids.length}টি আনুমানিক মান`,
        original_value: wn.known_measured_subtotal,
        original_unit: wn.unit,
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: wn.unit,
        source: 'food_composition_r8',
        verification_status: wn.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
        clinical_relevance: 'informational_limitation',
        affected_prescription_components: ['diet_chart'],
        prevents_hard_constraint_verification: false,
        limitation_note_en: wn.explanation_en,
        limitation_note_bn: 'কিছু খাবারের পুষ্টি তথ্য অজানা বা আনুমানিক; অপ্রাসঙ্গিক সীমা ব্লক করা হয়নি।',
      });
    }
  }

  // 8. Longitudinal & B05 Uncertainty (historical vs current, outdated, conflicting, unresolved adverse events)
  if (longitudinalRecord) {
    const handover = buildR10FuturePhaseHandover(patient, longitudinalRecord);
    for (const advDesc of handover.r16_safety_uncertainty.historical_adverse_events) {
      pushRec({
        uncertainty_id: `unc_adv_${stableHash(advDesc)}`,
        entity_id: patient.id,
        domain: 'patient_symptoms',
        label_en: `Longitudinal adverse symptom/event: ${advDesc}`,
        label_bn: `অমীমাংসিত পার্শ্বপ্রতিক্রিয়া: ${advDesc}`,
        original_value: advDesc,
        normalized_value: advDesc,
        source: 'r10_longitudinal',
        verification_status: 'clinically_unresolved',
        temporal_classification: 'unresolved_adverse_event',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'supplements', 'therapeutic_phase'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: 'Adverse symptom/event remains unresolved and requires clinician review.',
        limitation_note_bn: 'পার্শ্বপ্রতিক্রিয়াটি এখনো অমীমাংসিত রয়েছে।',
      });
    }
    for (const finding of longitudinalRecord.reassessment_findings || []) {
      if (
        finding.trigger_type === 'adverse_symptom_escalation' &&
        (finding.resolution_status === 'unresolved' || finding.resolution_status === 'deferred')
      ) {
        const descEn = finding.clinical_explanation_en || (finding as unknown as { title_en?: string }).title_en || finding.trigger_id;
        const descBn = finding.clinical_explanation_bn || (finding as unknown as { title_bn?: string }).title_bn || descEn;
        pushRec({
          uncertainty_id: `unc_adv_finding_${finding.trigger_id}`,
          entity_id: finding.trigger_id,
          domain: 'patient_symptoms',
          label_en: `Longitudinal adverse symptom escalation: ${descEn}`,
          label_bn: `অমীমাংসিত পার্শ্বপ্রতিক্রিয়া: ${descBn}`,
          original_value: descEn,
          normalized_value: descEn,
          source: 'r10_longitudinal',
          verification_status: 'clinically_unresolved',
          temporal_classification: 'unresolved_adverse_event',
          clinical_relevance: 'mandatory_clinical_review',
          affected_prescription_components: ['diet_chart', 'supplements', 'therapeutic_phase'],
          prevents_hard_constraint_verification: true,
          limitation_note_en: 'Adverse symptom escalation remains unresolved and blocks prescription release until reviewed.',
          limitation_note_bn: 'পার্শ্বপ্রতিক্রিয়াটি এখনো অমীমাংসিত রয়েছে।',
        });
      }
    }

    const refMs = Date.parse(`${referenceDate}T00:00:00Z`);
    const latestObsByMetric = new Map<string, (typeof longitudinalRecord.observations)[number]>();
    for (const obs of longitudinalRecord.observations) {
      const prev = latestObsByMetric.get(obs.metric_key);
      if (!prev || obs.observation_date > prev.observation_date) {
        latestObsByMetric.set(obs.metric_key, obs);
      }
      const isLabMetric = obs.source === 'laboratory_reported' || /egfr|hba1c|glucose|potassium|phosphorus|tsh|creatinine/i.test(obs.metric_key);
      if (isLabMetric && obs.observation_date) {
        const obsMs = Date.parse(`${obs.observation_date.slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(refMs) && Number.isFinite(obsMs)) {
          const ageDays = (refMs - obsMs) / 86400000;
          if (ageDays > 90 && obs.visit_id !== visitId) {
            pushRec({
              uncertainty_id: `unc_outdated_obs_${obs.observation_id}`,
              entity_id: obs.observation_id,
              observation_id: obs.observation_id,
              domain: 'longitudinal_response',
              label_en: `Historical lab ${obs.label_en} (${obs.observation_date}) is >90 days old`,
              label_bn: `পূর্ববর্তী ল্যাব ${obs.label_bn || obs.label_en} ৯০ দিনের বেশি পুরোনো`,
              original_value: obs.original_value ?? obs.value_numeric,
              original_unit: obs.original_unit || obs.unit,
              normalized_value: obs.value_numeric,
              normalized_unit: obs.unit,
              source: obs.source,
              observation_date: obs.observation_date,
              verification_status: 'outdated',
              temporal_classification: 'outdated',
              clinical_relevance: 'targeted_clinical_reassessment',
              affected_prescription_components: ['laboratory', 'diet_chart'],
              prevents_hard_constraint_verification: false,
              limitation_note_en: 'Historical normal or baseline lab results are never assumed automatically valid for the current visit.',
              limitation_note_bn: 'পুরোনো ল্যাব রিপোর্ট বর্তমান ভিজিটের জন্য স্বয়ংক্রিয়ভাবে বৈধ ধরা হয় না।',
            });
          }
        }
      }
    }

    const histEgfr = latestObsByMetric.get('egfr') || latestObsByMetric.get('reported_egfr');
    const curEgfr = egfrVal;
    if (
      histEgfr &&
      histEgfr.value_numeric !== undefined &&
      histEgfr.value_numeric !== null &&
      curEgfr !== undefined &&
      curEgfr !== null &&
      Math.abs(histEgfr.value_numeric - curEgfr) >= 15
    ) {
      pushRec({
        uncertainty_id: `unc_conflict_egfr_${visitId}`,
        entity_id: patient.id,
        observation_id: histEgfr.observation_id,
        domain: 'laboratory',
        label_en: `Conflicting eGFR values: current=${curEgfr} vs longitudinal=${histEgfr.value_numeric} (${histEgfr.observation_date})`,
        label_bn: `eGFR মানে অসঙ্গতি: বর্তমান=${curEgfr} বনাম পূর্ববর্তী=${histEgfr.value_numeric}`,
        original_value: histEgfr.value_numeric,
        original_unit: 'mL/min/1.73m2',
        normalized_value: curEgfr,
        normalized_unit: 'mL/min/1.73m2',
        source: 'longitudinal_vs_current',
        observation_date: histEgfr.observation_date,
        verification_status: 'conflicting',
        temporal_classification: 'conflicting',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['protein_ceiling', 'potassium_ceiling', 'diet_chart'],
        prevents_hard_constraint_verification: true,
        requires_verified_clinical_data: true,
        limitation_note_en: 'Conflicting renal observations require explicit clinician reconciliation.',
        limitation_note_bn: 'কিডনি ফাংশন মানে অসঙ্গতি থাকায় চিকিৎসক যাচাই প্রয়োজন।',
      });
    }
  }

  const blockingRecords = records.filter(
    r =>
      r.prevents_hard_constraint_verification &&
      r.resolution_status !== 'clinician_reconciled' &&
      r.clinical_relevance !== 'informational_limitation'
  );
  const mandatoryCount = records.filter(
    r =>
      (r.clinical_relevance === 'mandatory_clinical_review' || r.clinical_relevance === 'existing_hard_stop') &&
      r.resolution_status !== 'clinician_reconciled'
  ).length;
  const infoCount = records.filter(
    r => r.clinical_relevance === 'informational_limitation' || r.clinical_relevance === 'additional_information_useful'
  ).length;

  return {
    patient_id: patient.id,
    visit_id: visitId,
    evaluated_at: new Date().toISOString(),
    context_fingerprint: contextFingerprint,
    food_db_missing_counts: missingCounts,
    records,
    nutrient_exposure_summaries: nutrientSummaries,
    has_blocking_uncertainty: blockingRecords.length > 0,
    blocking_reasons_en: blockingRecords.map(r => r.limitation_note_en),
    blocking_reasons_bn: blockingRecords.map(r => r.limitation_note_bn),
    mandatory_review_count: mandatoryCount,
    informational_count: infoCount,
  };
}

export function reconcileUncertaintyRecord(params: {
  record: ClinicalUncertaintyRecord;
  clinicianId: string;
  decision: 'clinician_confirmed' | 'deferred' | 'require_reassessment';
  rationale: string;
  verifiedClinicalEvidenceAttached?: boolean;
}): { ok: boolean; record: ClinicalUncertaintyRecord; error?: string } {
  const { record, clinicianId, decision, rationale, verifiedClinicalEvidenceAttached = false } = params;
  if (!clinicianId?.trim()) {
    return { ok: false, record, error: 'Licensed clinician identity is required to reconcile uncertainty.' };
  }
  if (!rationale?.trim()) {
    return { ok: false, record, error: 'Explicit clinical rationale is required to reconcile uncertainty.' };
  }
  if (record.clinical_relevance === 'existing_hard_stop' && decision === 'clinician_confirmed') {
    return { ok: false, record, error: 'Existing hard safety stop cannot be bypassed via uncertainty reconciliation.' };
  }
  if (record.requires_verified_clinical_data && decision === 'clinician_confirmed' && !verifiedClinicalEvidenceAttached) {
    return {
      ok: false,
      record,
      error:
        'Generic clinician confirmation cannot override missing or unverified clinical data blocking hard-constraint verification; supply verified lab/food/medication data or defer for reassessment.',
    };
  }

  const entry: ClinicianUncertaintyReconciliation = {
    reconciled_by: clinicianId.trim(),
    reconciled_at: new Date().toISOString(),
    decision,
    rationale: rationale.trim(),
    context_fingerprint: record.context_fingerprint,
  };
  const nextStatus: ClinicalUncertaintyRecord['resolution_status'] =
    decision === 'clinician_confirmed'
      ? 'clinician_reconciled'
      : decision === 'deferred'
      ? 'deferred'
      : 'unresolved';

  return {
    ok: true,
    record: {
      ...record,
      resolution_status: nextStatus,
      clinician_reconciliation: entry,
      reconciliation_history: [...record.reconciliation_history, entry],
    },
  };
}
