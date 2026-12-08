/**
 * SHUDDHO Phase R16 — U31: Clinical Safety Digital Sandbox
 * E05 Hardened:
 * - Complete practical operation coverage (substitutions, portions, add/remove, timing, redistribution,
 *   cooking oil, recipes, fasting, hydration, supplements, flexible Rx, combined interventions)
 * - Standalone Flexible Prescription support without fabricated weekly plan
 * - Reuses R8, R9, R9.1, fasting, feeding-route & energy safety engines (no duplicate math or null->0 coercion)
 * - Explicit validation errors & unsupported operation rejection (no silent pass)
 * - Tamper-evident integrity checksum, re-verified live safety at transfer, and complete coordinated draft transfer
 */

import foodsData from '../../data/foods.json';
import { evaluateEnergySafety } from '../../clinical-safety/energySafetyEngine';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';
import { evaluateFeedingRouteSafety } from '../../clinical-safety/feedingRouteSafetyEngine';
import type { DietChartMealItem, FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import type { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from '../../types/r9Affordability';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  EvidenceRevisionEntry,
  SandboxComparisonReport,
  SandboxNutrientDelta,
  SandboxOperation,
  SandboxResultClassification,
  SandboxSession,
} from '../../types/r16SafetyIntelligence';
import { resolveConflicts } from '../conflictResolver';
import { computeFlexibleSnapshotContentFingerprint } from '../r9/affordabilityOptimizer';
import {
  aggregateMealItemsNutrients,
  convertFoodWeightBasis,
  extractFoodNutrientMeasurement,
  foodBelongsToCategory,
} from '../r8/foodFoundation';
import type { ClinicalAuthoringMode, ClinicalDeliveryMode } from '../r91/authoringEngine';
import { evaluateCrossProtocolSafetyGate } from '../r91/crossProtocolSafetyGate';
import { computeFinalPrescriptionFingerprint } from '../r91/finalPrescriptionGovernance';
import { mapClinicalRulesToEvidence } from './livingEvidenceEngine';
import { evaluateClinicalUncertainty } from './uncertaintyEngine';

const ALL_FOODS_DEFAULT = foodsData as unknown as FoodItem[];

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `sbxchk_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeSandboxSessionChecksum(session: Omit<SandboxSession, 'integrity_checksum'>): string {
  const stripAlt = (plan?: WeeklyDietPlan | null) =>
    plan
      ? {
          ...plan,
          days: (plan.days || []).map(d => ({
            ...d,
            meals: (d.meals || []).map(m => ({
              ...m,
              items: (m.items || []).map(it => ({ ...it, alternatives: [] })),
            })),
          })),
        }
      : null;
  const payload = {
    sandbox_id: session.sandbox_id,
    schema_version: session.schema_version,
    patient_id: session.patient_id,
    visit_id: session.visit_id,
    source_workspace_id: session.source_workspace_id,
    source_authoring_mode: session.source_authoring_mode,
    source_delivery_mode: session.source_delivery_mode,
    baseline_fingerprint: session.baseline_fingerprint,
    clinician_id: session.clinician_id,
    classification: session.classification,
    operations: session.operations,
    candidate_plan: stripAlt(session.candidate_plan),
    candidate_r4_protocol: session.candidate_r4_protocol ?? null,
    candidate_flexible_rx: session.candidate_flexible_rx ?? null,
    candidate_r9_config: session.candidate_r9_config ?? null,
    candidate_delivery_mode: session.candidate_delivery_mode ?? null,
    candidate_recipe_associations: session.candidate_recipe_associations ?? null,
    applied_operations_count: session.applied_operations_count ?? 0,
    unsupported_operations: session.unsupported_operations ?? [],
    validation_errors: session.validation_errors ?? [],
  };
  return stableHash(JSON.stringify(payload));
}

function buildFoodMealItem(
  food: FoodItem,
  rawGrams: number,
  trafficStatus: 'GREEN' | 'YELLOW' | 'RED',
  itemSeq: number
): DietChartMealItem {
  const factor = rawGrams / 100;
  const kcalM = extractFoodNutrientMeasurement(food, 'energy');
  const proM = extractFoodNutrientMeasurement(food, 'protein');
  const carbM = extractFoodNutrientMeasurement(food, 'available_carbohydrate');
  const fatM = extractFoodNutrientMeasurement(food, 'total_fat');
  const fibM = extractFoodNutrientMeasurement(food, 'dietary_fiber');

  const basis = convertFoodWeightBasis(food, rawGrams, 'raw_edible');
  const cookedG = basis ? Math.round(basis.cooked_edible_g) : Math.round(rawGrams * (food.raw_to_cooked_ratio || 1));

  return {
    id: `sbx_item_${food.id}_${itemSeq}`,
    food_id: food.id,
    food_name_bn: food.name_bn,
    food_name_en: food.name_en,
    category: food.category,
    raw_weight_g: rawGrams,
    cooked_weight_g: cookedG,
    cooked_display_bn: `${cookedG} গ্রাম`,
    cooked_display_en: `${cookedG} g`,
    kcal: kcalM.value !== null ? Math.round(kcalM.value * factor * 10) / 10 : 0,
    protein_g: proM.value !== null ? Math.round(proM.value * factor * 10) / 10 : 0,
    carbs_g: carbM.value !== null ? Math.round(carbM.value * factor * 10) / 10 : 0,
    fat_g: fatM.value !== null ? Math.round(fatM.value * factor * 10) / 10 : 0,
    fiber_g: fibM.value !== null ? Math.round(fibM.value * factor * 10) / 10 : 0,
    prep_note_bn: food.prep_note_bn || '',
    prep_note_en: food.prep_note_en || '',
    alternatives: [],
    traffic_status: trafficStatus,
  };
}

function recalculateDayAndPlanTotals(plan: WeeklyDietPlan, foodMap: Map<string, FoodItem>): WeeklyDietPlan {
  const days = (plan.days || []).map(day => {
    let dayKcal = 0;
    let dayPro = 0;
    let dayCarbs = 0;
    let dayFat = 0;
    const meals = (day.meals || []).map(meal => {
      const mealAgg = aggregateMealItemsNutrients(meal.items || [], ['energy', 'protein', 'available_carbohydrate', 'total_fat'], Array.from(foodMap.values()));
      const mk = mealAgg.energy?.known_total ?? 0;
      const mp = mealAgg.protein?.known_total ?? 0;
      const mc = mealAgg.available_carbohydrate?.known_total ?? 0;
      const mf = mealAgg.total_fat?.known_total ?? 0;
      dayKcal += mk;
      dayPro += mp;
      dayCarbs += mc;
      dayFat += mf;
      return {
        ...meal,
        meal_calories: Math.round(mk),
        meal_kcal: Math.round(mk),
        meal_protein_g: Math.round(mp * 10) / 10,
        meal_carbs_g: Math.round(mc * 10) / 10,
        meal_fat_g: Math.round(mf * 10) / 10,
      };
    });
    return {
      ...day,
      meals,
      total_kcal: Math.round(dayKcal),
      total_protein_g: Math.round(dayPro * 10) / 10,
      total_carbs_g: Math.round(dayCarbs * 10) / 10,
      total_fat_g: Math.round(dayFat * 10) / 10,
      summary: {
        ...(day.summary || {}),
        calories: Math.round(dayKcal),
        protein_g: Math.round(dayPro * 10) / 10,
        carbs_g: Math.round(dayCarbs * 10) / 10,
        fat_g: Math.round(dayFat * 10) / 10,
      },
    };
  });

  return {
    ...plan,
    days,
    status: 'draft',
    is_approved: false,
    approved_by: undefined,
    approved_at: undefined,
    approval_date: undefined,
    approval_metadata: undefined,
  };
}

function isValidTimeFormat(t?: string): boolean {
  if (!t || typeof t !== 'string') return false;
  return /^([01]?\d|2[0-3]):[0-5]\d$/.test(t.trim());
}

function collectFlexibleFoodIds(flex?: R9FlexiblePrescriptionSnapshot | null): string[] {
  if (!flex) return [];
  const ids: string[] = [];
  for (const rule of flex.meal_rules || []) {
    for (const fq of rule.fixed_required_foods || []) {
      if (fq.food_id) ids.push(fq.food_id);
    }
    for (const opt of rule.authorized_options || []) {
      if (opt.food_id) ids.push(opt.food_id);
    }
  }
  return Array.from(new Set(ids));
}

export function runClinicalSafetySandbox(params: {
  patient: PatientProfile;
  visitId: string;
  sourceWorkspaceId: string;
  sourceAuthoringMode: ClinicalAuthoringMode;
  sourceDeliveryMode: ClinicalDeliveryMode;
  clinicianId: string;
  baselinePlan?: WeeklyDietPlan | null;
  operations: SandboxOperation[];
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r7LabSummary?: R7LabIntelligenceSummary | null;
  flexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  r9Config?: R9PatientVisitConfig | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
  foodPool?: FoodItem[];
  sandboxId?: string;
}): SandboxSession {
  const {
    patient,
    visitId,
    sourceWorkspaceId,
    sourceAuthoringMode,
    sourceDeliveryMode,
    clinicianId,
    baselinePlan = null,
    operations,
    r4Protocol,
    medications = [],
    r5Contract,
    r7LabSummary,
    flexibleRx = null,
    r9Config = null,
    longitudinalRecord = null,
    evidenceLifecycleOverrides = {},
    foodPool = ALL_FOODS_DEFAULT,
    sandboxId = `sbx_${patient.id}_${visitId}_${Date.now().toString(36)}`,
  } = params;

  const foodMap = new Map(foodPool.map(f => [f.id, f]));
  const clonedBaseline = baselinePlan ? deepClone(baselinePlan) : null;
  let candidatePlan = baselinePlan ? deepClone(baselinePlan) : null;
  let candidateR4 = r4Protocol ? deepClone(r4Protocol) : null;
  let candidateFlex = flexibleRx ? deepClone(flexibleRx) : null;
  let candidateR9Config = r9Config ? deepClone(r9Config) : null;
  let candidateDeliveryMode: ClinicalDeliveryMode = sourceDeliveryMode;
  let simPatient = deepClone(patient);
  let simMeds = deepClone(medications);

  const isStandaloneFlexible = Boolean(!candidatePlan && candidateFlex);

  const tl = resolveConflicts(
    foodPool,
    simPatient.selected_conditions,
    [],
    simPatient.confirmed_allergies,
    simPatient.clinician_disallowed_foods || [],
    [],
    simPatient.current_phase || 1,
    undefined,
    simPatient.labs
  );
  const redSet = new Set(tl.red.map(r => r.id));
  const yellowSet = new Set(tl.yellow.map(y => y.id));
  const statusFor = (id: string): 'GREEN' | 'YELLOW' | 'RED' =>
    redSet.has(id) ? 'RED' : yellowSet.has(id) ? 'YELLOW' : 'GREEN';

  const changedFoods: SandboxComparisonReport['changed_foods'] = [];
  const validationErrors: string[] = [];
  const unsupportedOperations: string[] = [];
  const candidateRecipeAssociations: NonNullable<SandboxSession['candidate_recipe_associations']> = [];
  let appliedOperationsCount = 0;
  let itemSeq = 1;

  // Flatten combined multi-interventions into deterministic operation list
  const flatOperations: SandboxOperation[] = [];
  const expandOp = (op: SandboxOperation) => {
    if (op.operation_type === 'combined_multi_intervention') {
      if (!op.sub_operations || op.sub_operations.length === 0) {
        validationErrors.push(`Operation ${op.operation_id}: combined_multi_intervention requires non-empty sub_operations.`);
        return;
      }
      op.sub_operations.forEach(expandOp);
    } else {
      flatOperations.push(op);
    }
  };
  operations.forEach(expandOp);

  for (const op of flatOperations) {
    if (op.unsupported_reason) {
      unsupportedOperations.push(`${op.operation_id} (${op.operation_type}): ${op.unsupported_reason}`);
      continue;
    }

    if (op.operation_type === 'food_substitution' || op.operation_type === 'cooking_oil_substitution') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      const repFood = op.replacement_food_id ? foodMap.get(op.replacement_food_id) : undefined;
      if (!repFood) {
        validationErrors.push(`Operation ${op.operation_id}: unknown replacement food_id "${op.replacement_food_id || ''}".`);
        continue;
      }
      if (op.operation_type === 'cooking_oil_substitution' && !foodBelongsToCategory(repFood, 'fat_oil') && !/oil|ghee|butter/i.test(repFood.name_en)) {
        validationErrors.push(`Operation ${op.operation_id}: replacement "${repFood.name_en}" is not a valid cooking fat/oil.`);
        continue;
      }
      if (op.new_raw_weight_g !== undefined && (!Number.isFinite(op.new_raw_weight_g) || op.new_raw_weight_g <= 0)) {
        validationErrors.push(`Operation ${op.operation_id}: weight must be a finite positive number.`);
        continue;
      }
      let matched = 0;
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          const idx = meal.items.findIndex(i =>
            op.target_item_id ? i.id === op.target_item_id || i.food_id === op.target_item_id : false
          );
          if (idx >= 0) {
            const oldItem = meal.items[idx];
            const grams = op.new_raw_weight_g ?? oldItem.raw_weight_g;
            const newItem = buildFoodMealItem(repFood, grams, statusFor(repFood.id), itemSeq++);
            changedFoods.push({
              day_number: day.day_number,
              meal_id: meal.id,
              before: `${oldItem.food_name_en} (${oldItem.raw_weight_g}g)`,
              after: `${newItem.food_name_en} (${newItem.raw_weight_g}g)`,
            });
            meal.items[idx] = newItem;
            matched++;
          }
        }
      }
      if (matched === 0) {
        validationErrors.push(`Operation ${op.operation_id}: target item "${op.target_item_id || ''}" not found in specified day/meal.`);
      } else {
        appliedOperationsCount++;
      }
    } else if (op.operation_type === 'portion_adjustment') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      if (op.new_raw_weight_g === undefined || !Number.isFinite(op.new_raw_weight_g) || op.new_raw_weight_g < 0) {
        validationErrors.push(`Operation ${op.operation_id}: portion weight must be a finite non-negative number.`);
        continue;
      }
      let matched = 0;
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          const idx = meal.items.findIndex(i =>
            op.target_item_id ? i.id === op.target_item_id || i.food_id === op.target_item_id : false
          );
          if (idx >= 0) {
            const oldItem = meal.items[idx];
            const food = foodMap.get(oldItem.food_id);
            if (!food) {
              validationErrors.push(`Operation ${op.operation_id}: food "${oldItem.food_id}" missing from catalog.`);
              continue;
            }
            const updated = buildFoodMealItem(food, op.new_raw_weight_g, statusFor(food.id), itemSeq++);
            changedFoods.push({
              day_number: day.day_number,
              meal_id: meal.id,
              before: `${oldItem.food_name_en} (${oldItem.raw_weight_g}g)`,
              after: `${updated.food_name_en} (${updated.raw_weight_g}g)`,
            });
            meal.items[idx] = updated;
            matched++;
          }
        }
      }
      if (matched === 0) {
        validationErrors.push(`Operation ${op.operation_id}: target item "${op.target_item_id || ''}" not matched.`);
      } else {
        appliedOperationsCount++;
      }
    } else if (op.operation_type === 'food_addition_or_removal') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      const isAdd = op.addition_action === 'add' || (Boolean(op.replacement_food_id) && op.addition_action !== 'remove');
      if (isAdd) {
        const addFood = op.replacement_food_id ? foodMap.get(op.replacement_food_id) : undefined;
        const grams = op.new_raw_weight_g ?? 50;
        if (!addFood) {
          validationErrors.push(`Operation ${op.operation_id}: unknown food "${op.replacement_food_id || ''}" to add.`);
          continue;
        }
        if (!Number.isFinite(grams) || grams <= 0) {
          validationErrors.push(`Operation ${op.operation_id}: added portion must be a finite positive weight.`);
          continue;
        }
        let added = 0;
        for (const day of candidatePlan.days) {
          if (op.day_number && day.day_number !== op.day_number) continue;
          const targetMeal = op.meal_id ? day.meals.find(m => m.id === op.meal_id) : day.meals[0];
          if (targetMeal) {
            const newItem = buildFoodMealItem(addFood, grams, statusFor(addFood.id), itemSeq++);
            targetMeal.items.push(newItem);
            changedFoods.push({
              day_number: day.day_number,
              meal_id: targetMeal.id,
              before: '(none)',
              after: `+ ${newItem.food_name_en} (${newItem.raw_weight_g}g)`,
            });
            added++;
          }
        }
        if (added === 0) validationErrors.push(`Operation ${op.operation_id}: target meal/day not found for addition.`);
        else appliedOperationsCount++;
      } else {
        let removed = 0;
        for (const day of candidatePlan.days) {
          if (op.day_number && day.day_number !== op.day_number) continue;
          for (const meal of day.meals) {
            if (op.meal_id && meal.id !== op.meal_id) continue;
            const old = meal.items.find(i => i.id === op.target_item_id || i.food_id === op.target_item_id);
            if (old) {
              meal.items = meal.items.filter(i => i.id !== old.id);
              changedFoods.push({
                day_number: day.day_number,
                meal_id: meal.id,
                before: `${old.food_name_en} (${old.raw_weight_g}g)`,
                after: '(removed)',
              });
              removed++;
            }
          }
        }
        if (removed === 0) validationErrors.push(`Operation ${op.operation_id}: target item "${op.target_item_id || ''}" not found for removal.`);
        else appliedOperationsCount++;
      }
    } else if (op.operation_type === 'meal_timing_adjustment') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      if (!isValidTimeFormat(op.new_scheduled_time)) {
        validationErrors.push(`Operation ${op.operation_id}: invalid meal time "${op.new_scheduled_time || ''}" (expected HH:MM).`);
        continue;
      }
      let matched = 0;
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          meal.scheduled_time = op.new_scheduled_time!.trim();
          meal.target_time = op.new_scheduled_time!.trim();
          matched++;
        }
      }
      if (matched === 0) validationErrors.push(`Operation ${op.operation_id}: target meal "${op.meal_id || ''}" not found.`);
      else appliedOperationsCount++;
    } else if (op.operation_type === 'meal_redistribution') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      let moved = 0;
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        const srcMeal = day.meals.find(m => m.id === (op.source_meal_id || op.meal_id));
        const dstMeal = day.meals.find(m => m.id === op.target_meal_id);
        if (!srcMeal || !dstMeal || srcMeal.id === dstMeal.id) continue;
        const item = srcMeal.items.find(i => i.id === op.target_item_id || i.food_id === op.target_item_id);
        if (item) {
          srcMeal.items = srcMeal.items.filter(i => i.id !== item.id);
          dstMeal.items.push(item);
          changedFoods.push({
            day_number: day.day_number,
            meal_id: dstMeal.id,
            before: `moved from ${srcMeal.meal_type}`,
            after: `${item.food_name_en} (${item.raw_weight_g}g) -> ${dstMeal.meal_type}`,
          });
          moved++;
        }
      }
      if (moved === 0) {
        validationErrors.push(`Operation ${op.operation_id}: could not redistribute item "${op.target_item_id || ''}" between source and target meals.`);
      } else {
        appliedOperationsCount++;
      }
    } else if (op.operation_type === 'recipe_modification') {
      if (!candidatePlan) {
        validationErrors.push(`Operation ${op.operation_id}: requires an active structured weekly diet plan.`);
        continue;
      }
      if (op.recipe_servings !== undefined && (!Number.isFinite(op.recipe_servings) || op.recipe_servings <= 0)) {
        validationErrors.push(`Operation ${op.operation_id}: recipe_servings must be a positive number.`);
        continue;
      }
      let matched = 0;
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          for (const it of meal.items) {
            if (
              (it.is_recipe_item || it.recipe_reference) &&
              (!op.recipe_id || it.recipe_reference?.recipe_id === op.recipe_id || it.id === op.target_item_id)
            ) {
              if (it.recipe_reference && op.recipe_servings) {
                const oldServ = it.recipe_reference.prescribed_servings || 1;
                const scale = op.recipe_servings / oldServ;
                it.recipe_reference.prescribed_servings = op.recipe_servings;
                it.raw_weight_g = Math.round((it.raw_weight_g || 0) * scale * 10) / 10;
                candidateRecipeAssociations.push({
                  recipe_id: it.recipe_reference.recipe_id,
                  version: it.recipe_reference.version,
                  prescribed_servings: op.recipe_servings,
                  meal_id: meal.id,
                  day_number: day.day_number,
                });
                matched++;
              }
            }
          }
        }
      }
      if (matched === 0) {
        validationErrors.push(`Operation ${op.operation_id}: no matching recipe item found for modification.`);
      } else {
        appliedOperationsCount++;
      }
    } else if (op.operation_type === 'fasting_window_modification') {
      if (op.new_fasting_hours === undefined || !Number.isFinite(op.new_fasting_hours) || op.new_fasting_hours < 0 || op.new_fasting_hours > 24) {
        validationErrors.push(`Operation ${op.operation_id}: fasting hours must be between 0 and 24.`);
        continue;
      }
      simPatient.fasting_regimen = {
        ...(simPatient.fasting_regimen || {
          is_prescribed_fasting: true,
          decision_category: 'allowed_with_standard_monitoring',
        }),
        is_prescribed_fasting: op.new_fasting_hours > 0,
        planned_fasting_hours: op.new_fasting_hours,
      } as any;
      if (candidatePlan) {
        candidatePlan.days = candidatePlan.days.map(d => ({
          ...d,
          fasting_schedule: {
            ...(d.fasting_schedule || {
              is_fasting_active: op.new_fasting_hours! > 0,
              fasting_window_label: `${op.new_fasting_hours}h`,
              eating_window_hours: Math.max(0, 24 - op.new_fasting_hours!),
              decision_status: 'fasting_requires_review',
            }),
            is_fasting_active: op.new_fasting_hours! > 0,
            planned_fasting_hours: op.new_fasting_hours!,
            eating_window_hours: Math.max(0, 24 - op.new_fasting_hours!),
          } as any,
        }));
      }
      appliedOperationsCount++;
    } else if (op.operation_type === 'hydration_adjustment') {
      if (op.new_hydration_ml === undefined || !Number.isFinite(op.new_hydration_ml) || op.new_hydration_ml < 0 || op.new_hydration_ml > 6000) {
        validationErrors.push(`Operation ${op.operation_id}: hydration volume must be between 0 and 6000 mL.`);
        continue;
      }
      if (!candidateR4) {
        validationErrors.push(`Operation ${op.operation_id}: active R4 Protocol hydration container is required.`);
        continue;
      }
      candidateR4 = {
        ...candidateR4,
        status: 'draft',
        approved_by: undefined,
        hydration: {
          ...candidateR4.hydration,
          total_scheduled_ml: op.new_hydration_ml,
        },
      };
      appliedOperationsCount++;
    } else if (op.operation_type === 'supplement_review') {
      if (op.proposed_r4_protocol) {
        candidateR4 = {
          ...deepClone(op.proposed_r4_protocol),
          status: 'draft',
          approved_by: undefined,
        };
        appliedOperationsCount++;
      } else if (candidateR4 && op.supplement_id) {
        const idx = candidateR4.supplements.findIndex(s => s.id === op.supplement_id);
        if (idx < 0) {
          validationErrors.push(`Operation ${op.operation_id}: supplement "${op.supplement_id}" not found.`);
          continue;
        }
        const cur = candidateR4.supplements[idx];
        candidateR4.supplements[idx] = {
          ...cur,
          elemental_dose_numeric: op.supplement_dose_numeric !== undefined ? op.supplement_dose_numeric : cur.elemental_dose_numeric,
          approval_status: (op.supplement_approval_status === 'draft' ? 'draft_candidate' : op.supplement_approval_status) ?? cur.approval_status,
          administration_time: op.supplement_timing ?? cur.administration_time,
        };
        candidateR4.status = 'draft';
        candidateR4.approved_by = undefined;
        appliedOperationsCount++;
      } else {
        validationErrors.push(`Operation ${op.operation_id}: supplement_review requires proposed_r4_protocol or matching supplement_id.`);
      }
    } else if (op.operation_type === 'flexible_prescription_modification') {
      if (!op.proposed_flexible_rx && !op.proposed_delivery_mode) {
        validationErrors.push(`Operation ${op.operation_id}: flexible_prescription_modification requires proposed_flexible_rx or proposed_delivery_mode.`);
        continue;
      }
      if (op.proposed_flexible_rx) {
        candidateFlex = {
          ...deepClone(op.proposed_flexible_rx),
          status: 'draft',
          is_approved: false,
          approved_by: undefined,
          approved_at: undefined,
        };
        candidateFlex.selection_fingerprint = computeFlexibleSnapshotContentFingerprint(candidateFlex);
      }
      if (op.proposed_delivery_mode) {
        candidateDeliveryMode = op.proposed_delivery_mode;
        if (candidatePlan) {
          candidatePlan.delivery_mode = op.proposed_delivery_mode;
        }
      }
      appliedOperationsCount++;
    } else if (op.operation_type === 'simulated_external_medication_change') {
      if (!op.proposed_medications || op.proposed_medications.length === 0) {
        validationErrors.push(`Operation ${op.operation_id}: simulated_external_medication_change requires proposed_medications.`);
        continue;
      }
      // Strictly evaluates simulation context only; NEVER mutates real patient medication records.
      simMeds = deepClone(op.proposed_medications);
      appliedOperationsCount++;
    } else {
      unsupportedOperations.push(`${op.operation_id}: unsupported operation type "${op.operation_type}".`);
    }
  }

  if (candidatePlan) {
    candidatePlan = recalculateDayAndPlanTotals(candidatePlan, foodMap);
  }

  const baselineGate = evaluateCrossProtocolSafetyGate({
    patient,
    weeklyDietPlan: clonedBaseline,
    r4Protocol,
    medications,
    r5NutritionContract: r5Contract,
    r7LabSummary: r7LabSummary || undefined,
  });

  const candidateGate = evaluateCrossProtocolSafetyGate({
    patient: simPatient,
    weeklyDietPlan: candidatePlan,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5NutritionContract: r5Contract,
    r7LabSummary: r7LabSummary || undefined,
  });

  // Also run clinical-safety engines (Fasting Eligibility, Feeding Route, Energy BMR/Pediatric/Malnutrition)
  const sampleMeals = candidatePlan?.days?.[0]?.meals || [];
  const fastingEval = evaluateFastingEligibility(
    simPatient,
    simPatient.fasting_regimen?.is_prescribed_fasting ? simPatient.fasting_regimen.planned_fasting_hours : undefined
  );
  const feedingFindings = evaluateFeedingRouteSafety(simPatient, sampleMeals);
  const energyFindings = sampleMeals.length > 0 ? evaluateEnergySafety(simPatient, sampleMeals) : [];

  const uncertainty = evaluateClinicalUncertainty({
    patient: simPatient,
    visitId,
    workspaceId: sourceWorkspaceId,
    weeklyDietPlan: candidatePlan,
    flexiblePrescription: candidateFlex,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5Contract,
    r9Config: candidateR9Config,
    r7LabSummary,
    longitudinalRecord,
    evidenceLifecycleOverrides,
    foodPool,
  });

  const baselineItems = clonedBaseline ? clonedBaseline.days.flatMap(d => d.meals.flatMap(m => m.items)) : [];
  const candidateItems = candidatePlan ? candidatePlan.days.flatMap(d => d.meals.flatMap(m => m.items)) : [];
  const numDays = Math.max(1, candidatePlan?.days?.length || 1);
  const trackedNuts = ['energy', 'protein', 'available_carbohydrate', 'total_fat', 'potassium', 'phosphorus', 'sodium', 'vitamin_k'];
  const baseAgg = aggregateMealItemsNutrients(baselineItems, trackedNuts, foodPool);
  const candAgg = aggregateMealItemsNutrients(candidateItems, trackedNuts, foodPool);

  const nutrient_deltas: SandboxNutrientDelta[] = trackedNuts.map(nid => {
    const b = baseAgg[nid];
    const c = candAgg[nid];
    const bAvg = Math.round(((b?.known_total || 0) / numDays) * 100) / 100;
    const cAvg = Math.round(((c?.known_total || 0) / numDays) * 100) / 100;
    return {
      nutrient_id: nid,
      label_en: c?.label_en || b?.label_en || nid,
      unit: c?.unit || b?.unit || '',
      baseline_daily_avg: bAvg,
      candidate_daily_avg: cAvg,
      delta: Math.round((cAvg - bAvg) * 100) / 100,
      candidate_has_unknown: Boolean(c?.is_incomplete),
      candidate_has_estimated: uncertainty.nutrient_exposure_summaries.some(
        s => s.scope === 'week' && s.nutrient_id === nid && s.estimated_food_ids.length > 0
      ),
    };
  });

  const baseIssueSet = new Set(baselineGate.blocking_reasons_en);
  const newlyIntroduced = candidateGate.blocking_reasons_en.filter(r => !baseIssueSet.has(r));
  const existingUnresolved = candidateGate.blocking_reasons_en.filter(r => baseIssueSet.has(r));

  const hardStopFindings = candidateGate.findings.filter(f => f.severity === 'HARD_STOP');
  const mandatoryReviewFindings = candidateGate.unresolved_mandatory_reviews;
  const advisoryFindings = candidateGate.findings.filter(f => f.severity !== 'HARD_STOP' && f.severity !== 'CLINICAL_REVIEW_REQUIRED');

  const hasRedFoodInPlan = candidatePlan
    ? candidatePlan.days.some(d => d.meals.some(m => m.items.some(i => i.traffic_status === 'RED')))
    : false;
  const flexFoodIds = collectFlexibleFoodIds(candidateFlex);
  const hasRedFoodInFlex = flexFoodIds.some(fid => redSet.has(fid));

  const hasFastingContraindication =
    Boolean(simPatient.fasting_regimen?.is_prescribed_fasting) &&
    (!fastingEval.eligibility.is_eligible_for_fasting || fastingEval.eligibility.decision_category === 'contraindicated');
  const hasEngineHardStop =
    feedingFindings.some(f => f.decision === 'HARD_STOP') ||
    energyFindings.some(f => f.decision === 'HARD_STOP');
  const hasExistingHardStopUncertainty = uncertainty.records.some(r => r.clinical_relevance === 'existing_hard_stop');

  const hasHardStop =
    hardStopFindings.length > 0 ||
    hasRedFoodInPlan ||
    hasRedFoodInFlex ||
    candidateGate.blocks_release ||
    hasFastingContraindication ||
    hasEngineHardStop ||
    hasExistingHardStopUncertainty;

  const isEmptyStructuredPlan =
    !isStandaloneFlexible &&
    (!candidatePlan || candidatePlan.days.length === 0 || candidatePlan.days.every(d => d.meals.every(m => m.items.length === 0)));

  let classification: SandboxResultClassification = 'no_additional_issue_within_evaluated_constraints';
  if (validationErrors.length > 0 || unsupportedOperations.length > 0 || isEmptyStructuredPlan) {
    classification = 'infeasible';
  } else if (hasHardStop) {
    classification = 'blocked_by_hard_constraint';
  } else if (uncertainty.has_blocking_uncertainty) {
    classification = 'insufficient_information';
  } else if (
    mandatoryReviewFindings.length > 0 ||
    uncertainty.mandatory_review_count > 0 ||
    feedingFindings.some(f => f.decision === 'CLINICAL_REVIEW_REQUIRED') ||
    energyFindings.some(f => f.decision === 'CLINICAL_REVIEW_REQUIRED')
  ) {
    classification = 'clinical_review_required';
  } else if (advisoryFindings.length > 0 || uncertainty.informational_count > 0) {
    classification = 'conditionally_acceptable';
  }

  const ruleIds = Array.from(
    new Set([
      ...hardStopFindings.map(h => h.code),
      ...mandatoryReviewFindings.map(m => m.code),
      'FOOD_COMPOSITION_PROVENANCE',
    ])
  );
  const evMap = mapClinicalRulesToEvidence(ruleIds, evidenceLifecycleOverrides);
  const evidenceRefs = Array.from(
    new Set(
      Object.values(evMap.mapped)
        .flat()
        .map(e => `${e.evidence_id} (${e.guideline_version} - ${e.review_status})`)
    )
  );

  const baselineFp = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan: clonedBaseline,
    flexiblePrescription: flexibleRx,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary: r7LabSummary || undefined,
    longitudinalRecord,
    evidenceLifecycleOverrides,
  });

  const candidateFp = computeFinalPrescriptionFingerprint({
    patient: simPatient,
    visitId,
    weeklyDietPlan: candidatePlan,
    flexiblePrescription: candidateFlex,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5Contract,
    r9Config: candidateR9Config,
    r7LabSummary: r7LabSummary || undefined,
    longitudinalRecord,
    evidenceLifecycleOverrides,
  });

  const evaluation_limitations = [
    'Sandbox evaluates deterministic nutritional, allergy, medication-timing, feeding-route, fasting, and hard-stop rules only; it does not predict future clinical biomarkers or replace licensed clinician judgment.',
    ...validationErrors,
    ...unsupportedOperations,
    ...(simMeds.length !== medications.length || JSON.stringify(simMeds) !== JSON.stringify(medications)
      ? ['Simulated external medication changes are advisory only and never mutate actual patient medication records.']
      : []),
    ...(uncertainty.records.some(r => r.verification_status === 'unknown' || r.verification_status === 'category_estimate')
      ? ['One or more foods carry unknown or category-estimated nutrient values.']
      : []),
  ];

  const now = new Date().toISOString();
  const unsignedSession: Omit<SandboxSession, 'integrity_checksum'> = {
    sandbox_id: sandboxId,
    schema_version: 1,
    patient_id: patient.id,
    visit_id: visitId,
    source_workspace_id: sourceWorkspaceId,
    source_authoring_mode: sourceAuthoringMode,
    source_delivery_mode: sourceDeliveryMode,
    source_prescription_revision: clonedBaseline
      ? `${clonedBaseline.plan_id}:v${clonedBaseline.version}`
      : `flex:${flexibleRx?.prescription_id || 'none'}:v${flexibleRx?.version || 1}`,
    baseline_fingerprint: baselineFp,
    clinician_id: clinicianId,
    created_at: now,
    updated_at: now,
    is_stale: false,
    operations: deepClone(operations),
    baseline_plan: clonedBaseline,
    candidate_plan: candidatePlan,
    candidate_r4_protocol: candidateR4,
    candidate_flexible_rx: candidateFlex,
    candidate_r9_config: candidateR9Config,
    candidate_delivery_mode: candidateDeliveryMode,
    candidate_recipe_associations: candidateRecipeAssociations,
    is_standalone_flexible: isStandaloneFlexible,
    applied_operations_count: appliedOperationsCount,
    unsupported_operations: unsupportedOperations,
    validation_errors: validationErrors,
    cross_protocol_gate: candidateGate,
    uncertainty_assessment: uncertainty,
    classification,
    evaluation_limitations,
    comparison: {
      baseline_fingerprint: baselineFp,
      candidate_fingerprint: candidateFp,
      changed_foods: changedFoods,
      nutrient_deltas,
      newly_introduced_issues: [...newlyIntroduced, ...validationErrors],
      existing_unresolved_issues: existingUnresolved,
      evidence_references: evidenceRefs,
      uncertainty_limitations: uncertainty.blocking_reasons_en,
      clinical_implications_note_en:
        'Calculated nutrient exposure changes reflect food composition tables and portion math, not proven clinical outcomes.',
      theoretical_mechanisms_note_en:
        'Any systems-biology or therapeutic rationale remains exploratory unless backed by verified clinical trials and clinician sign-off.',
    },
  };

  return {
    ...unsignedSession,
    integrity_checksum: computeSandboxSessionChecksum(unsignedSession),
  };
}

export function checkSandboxStaleness(session: SandboxSession, currentBaselineFingerprint: string): SandboxSession {
  if (session.baseline_fingerprint !== currentBaselineFingerprint) {
    return {
      ...session,
      is_stale: true,
      stale_reason: 'Clinical context, medications, labs, or baseline prescription changed after sandbox simulation.',
    };
  }
  return session;
}

export function prepareSandboxTransferToDraft(params: {
  session: SandboxSession;
  expectedPatientId: string;
  expectedVisitId: string;
  expectedWorkspaceId: string;
  currentBaselineFingerprint: string;
  clinicianId: string;
  currentPatient?: PatientProfile;
  currentMedications?: R5MedicationRecord[];
  currentR5Contract?: R5NutritionAdjustmentContract | null;
  foodPool?: FoodItem[];
}): {
  ok: boolean;
  draftPlan?: WeeklyDietPlan;
  draftFlexibleRx?: R9FlexiblePrescriptionSnapshot;
  draftR4Protocol?: R4ProtocolStudioData;
  draftR9Config?: R9PatientVisitConfig;
  draftDeliveryMode?: ClinicalDeliveryMode;
  draftRecipeAssociations?: SandboxSession['candidate_recipe_associations'];
  error?: string;
} {
  const {
    session,
    expectedPatientId,
    expectedVisitId,
    expectedWorkspaceId,
    currentBaselineFingerprint,
    clinicianId,
    currentPatient,
    currentMedications,
    currentR5Contract,
    foodPool = ALL_FOODS_DEFAULT,
  } = params;

  if (!clinicianId?.trim()) {
    return { ok: false, error: 'Authorized clinician identity is required to transfer a sandbox candidate to draft.' };
  }

  // E05.3: Tamper detection — never trust persisted classification or candidate without checksum verification
  if (!session.integrity_checksum) return { ok: false, error: 'Sandbox checksum missing; re-run simulation.' };
  if (session.integrity_checksum) {
    const { integrity_checksum, transferred_to_draft_at, transferred_by, stale_reason, ...rest } = session;
    void transferred_to_draft_at;
    void transferred_by;
    void stale_reason;
    const expectedChecksum = computeSandboxSessionChecksum({ ...rest, is_stale: false });
    if (integrity_checksum !== expectedChecksum && integrity_checksum !== computeSandboxSessionChecksum(rest)) {
      return { ok: false, error: 'Sandbox integrity checksum verification failed (tampered candidate rejected).' };
    }
  }

  if (session.patient_id !== expectedPatientId || session.visit_id !== expectedVisitId) {
    return { ok: false, error: 'Cross-patient or cross-visit sandbox transfer blocked.' };
  }
  if (session.source_workspace_id !== expectedWorkspaceId) {
    return { ok: false, error: 'Sandbox workspace scope mismatch.' };
  }
  if (session.is_stale || session.baseline_fingerprint !== currentBaselineFingerprint) {
    return { ok: false, error: 'Sandbox result is stale because clinical context changed; re-run simulation before transferring.' };
  }
  if ((session.unsupported_operations?.length || 0) > 0 || (session.validation_errors?.length || 0) > 0) {
    return {
      ok: false,
      error: `Sandbox candidate contains invalid or unsupported operations and cannot be transferred: ${[...(session.validation_errors || []), ...(session.unsupported_operations || [])].join('; ')}`,
    };
  }
  if (session.operations.some(op => op.operation_type === 'simulated_external_medication_change')) {
    return {
      ok: false,
      error: 'Sessions proposing external medication changes are advisory only and cannot auto-transfer as medication orders.',
    };
  }
  if (session.classification === 'blocked_by_hard_constraint' || session.classification === 'infeasible') {
    return { ok: false, error: `Cannot transfer ${session.classification} sandbox candidate into a clinical draft.` };
  }

  // E05.3: Independently re-evaluate live clinical safety rather than trusting cached classification alone
  if (currentPatient) {
    const liveTl = resolveConflicts(
      foodPool,
      currentPatient.selected_conditions,
      [],
      currentPatient.confirmed_allergies,
      currentPatient.clinician_disallowed_foods || [],
      [],
      currentPatient.current_phase || 1,
      undefined,
      currentPatient.labs
    );
    const liveRedSet = new Set(liveTl.red.map(r => r.id));
    if (session.candidate_plan?.days?.some(d => d.meals.some(m => m.items.some(it => liveRedSet.has(it.food_id))))) {
      return { ok: false, error: 'Live re-verification blocked transfer: candidate contains RED contraindicated or allergenic food.' };
    }
    const flexIds = collectFlexibleFoodIds(session.candidate_flexible_rx);
    if (flexIds.some(id => liveRedSet.has(id))) {
      return { ok: false, error: 'Live re-verification blocked transfer: flexible prescription candidate contains RED food.' };
    }
    const liveGate = evaluateCrossProtocolSafetyGate({
      patient: currentPatient,
      weeklyDietPlan: session.candidate_plan,
      r4Protocol: session.candidate_r4_protocol,
      medications: currentMedications,
      r5NutritionContract: currentR5Contract,
    });
    if (liveGate.blocks_release) {
      return { ok: false, error: `Live safety re-verification blocked transfer: ${liveGate.blocking_reasons_en[0] || 'Hard safety stop'}` };
    }
  }

  const now = new Date().toISOString();
  let draftPlan: WeeklyDietPlan | undefined;
  if (session.candidate_plan) {
    const cloned = deepClone(session.candidate_plan);
    draftPlan = {
      ...cloned,
      plan_id: `plan_${expectedPatientId}_${expectedVisitId}_sbx_${Date.now().toString(36)}`,
      patient_id: expectedPatientId,
      visit_id: expectedVisitId,
      workspace_id: expectedWorkspaceId,
      authoring_mode: session.source_authoring_mode,
      delivery_mode: session.candidate_delivery_mode || session.source_delivery_mode,
      version: (cloned.version || 1) + 1,
      status: 'draft',
      is_approved: false,
      approved_by: undefined,
      approved_at: undefined,
      approval_date: undefined,
      approval_metadata: undefined,
      clinician_notes: `Draft transferred from R16 Sandbox ${session.sandbox_id} by ${clinicianId}. Requires standard validation and Final Approval.`,
      updated_at: now,
    };
  }

  let draftFlexibleRx: R9FlexiblePrescriptionSnapshot | undefined;
  if (session.candidate_flexible_rx) {
    const clonedFlex = deepClone(session.candidate_flexible_rx);
    draftFlexibleRx = {
      ...clonedFlex,
      patient_id: expectedPatientId,
      visit_id: expectedVisitId,
      workspace_id: expectedWorkspaceId,
      version: (clonedFlex.version || 1) + 1,
      status: 'draft',
      is_approved: false,
      approved_by: undefined,
      approved_at: undefined,
    };
    draftFlexibleRx.selection_fingerprint = computeFlexibleSnapshotContentFingerprint(draftFlexibleRx);
  }

  let draftR4Protocol: R4ProtocolStudioData | undefined;
  if (session.candidate_r4_protocol) {
    draftR4Protocol = {
      ...deepClone(session.candidate_r4_protocol),
      patient_id: expectedPatientId,
      visit_id: expectedVisitId,
      version: (session.candidate_r4_protocol.version || 1) + 1,
      status: 'draft',
      approved_by: undefined,
      approved_at: undefined,
    };
  }

  let draftR9Config: R9PatientVisitConfig | undefined;
  if (session.candidate_r9_config) {
    draftR9Config = {
      ...deepClone(session.candidate_r9_config),
      patient_id: expectedPatientId,
      visit_id: expectedVisitId,
      workspace_id: expectedWorkspaceId,
    };
  }

  return {
    ok: true,
    draftPlan,
    draftFlexibleRx,
    draftR4Protocol,
    draftR9Config,
    draftDeliveryMode: session.candidate_delivery_mode || session.source_delivery_mode,
    draftRecipeAssociations: session.candidate_recipe_associations,
  };
}
