/**
 * SHUDDHO Phase R18 — Stage A: Canonical Optimization Contract Builder
 * Consumes corrected R17 handover and canonical R16/R10/R9/R5/R7 contracts.
 * Never introduces a second competing clinical truth source.
 */

import foodsData from '../../data/foods.json';
import { appendR1920Context } from '../r1920/adaptiveIntelligence';
import { clinicalChangeFingerprint } from '../clinicalCorrection/ca0407Safety';
import type {
  FoodItem,
  PatientProfile,
  WeeklyDietPlan,
} from '../../types';
import type { ClinicalAuthoringMode, ClinicalDeliveryMode } from '../r91/authoringEngine';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { ExpandedClinicalPathwayId, R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R9PatientVisitConfig } from '../../types/r9Affordability';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type { EvidenceRevisionEntry, R16PersistedState, R16UncertaintyAssessment } from '../../types/r16SafetyIntelligence';
import type { R17IntegratedNutritionContract, R17PersistedDecisionsState } from '../../types/r17NutrientIntelligence';
import type {
  R18FutureR19R20InputContract,
  R18OptimizationContract,
  R18SoftObjectiveWeights,
} from '../../types/r18PrecisionOptimization';
import { resolveExplicitNutrientAuthorization } from '../ca01/clinicalEvidenceAuthority';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import {
  buildR17IntegratedNutritionContract,
  buildR17ToR18OptimizationHandover,
} from '../r17/r17IntegrationEngine';

export const DEFAULT_R18_SOFT_OBJECTIVES: R18SoftObjectiveWeights = {
  energy_proximity: 8,
  macro_balance: 7,
  micronutrient_adequacy: 8,
  r17_nutrient_priorities: 9,
  dietary_variety: 6,
  food_preferences: 6,
  affordability: 5,
  cooking_convenience: 5,
  cultural_suitability: 8,
  meal_repetition_reduction: 6,
  food_matrix_quality: 7,
  gi_tolerance: 7,
  practical_adherence: 7,
};

export function buildR18OptimizationContract(params: {
  patient: PatientProfile;
  visitId: string;
  workspaceId?: string;
  authoringMode?: ClinicalAuthoringMode;
  deliveryMode?: ClinicalDeliveryMode;
  pathwayIds?: ExpandedClinicalPathwayId[];
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r9Config?: R9PatientVisitConfig | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  r16UncertaintyAssessment?: R16UncertaintyAssessment | null;
  r16State?: R16PersistedState | null;
  sharedEvidenceOverrides?: Record<string, EvidenceRevisionEntry[]>;
  r17Contract?: R17IntegratedNutritionContract | null;
  r17DecisionsState?: R17PersistedDecisionsState | null;
  softObjectives?: Partial<R18SoftObjectiveWeights>;
  futureR19R20Inputs?: R18FutureR19R20InputContract;
  foods?: FoodItem[];
  explicitAuthorizedBounds?: Parameters<typeof buildR17IntegratedNutritionContract>[0]['explicitAuthorizedBounds'];
}): R18OptimizationContract {
  const {
    patient,
    visitId,
    workspaceId = 'ws_auto',
    authoringMode = 'automatic',
    deliveryMode = 'structured',
    pathwayIds = [],
    medications = [],
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    r9Config,
    longitudinalRecord,
    r16UncertaintyAssessment,
    r16State,
    sharedEvidenceOverrides,
    r17Contract,
    r17DecisionsState,
    softObjectives,
    futureR19R20Inputs,
    foods = foodsData as unknown as FoodItem[],
    explicitAuthorizedBounds,
  } = params;

  const effectiveR17 =
    r17Contract ||
    buildR17IntegratedNutritionContract({
      patient,
      visitId,
      workspaceId,
      pathwayIds,
      medications,
      r5Contract,
      r4Protocol,
      weeklyDietPlan,
      longitudinalRecord,
      r16UncertaintyAssessment,
      r16State,
      sharedEvidenceOverrides,
      decisionsState: r17DecisionsState,
      foods,
      explicitAuthorizedBounds,
    });

  const handover = buildR17ToR18OptimizationHandover({
    contract: effectiveR17,
    patient,
    weeklyDietPlan,
    medications,
    foods,
  });

  const suppExposure = calculateR7SupplementExposure({
    supplements: r4Protocol?.supplements || [],
    patient,
  });
  const ulExceeded = Object.entries(suppExposure.exposures_by_nutrient)
    .filter(([, b]) => b.exceeds_ul)
    .map(([k]) => k);
  const suppTotals: Record<string, number> = {};
  const suppUnits: Record<string, string> = {};
  for (const [k, b] of Object.entries(suppExposure.exposures_by_nutrient)) {
    suppTotals[k] = b.combined_daily;
    suppUnits[k] = b.unit;
  }

  const explicitFluid = resolveExplicitNutrientAuthorization({
    constraints: r5Contract?.nutrient_constraints,
    nutrient: 'fluid',
  });
  const fluidLimit = explicitFluid.is_explicit
    ? explicitFluid.value
    : null;

  const mealCarbConstraints: R18OptimizationContract['meal_carb_constraints'] = {};
  const r5MealTargets = r5Contract?.meal_carbohydrate_targets || (r5Contract as any)?.meal_carb_targets || (patient.clinician_meal_carb_targets as any);
  if (r5MealTargets) {
    for (const [slot, spec] of Object.entries<any>(r5MealTargets)) {
      if (!spec || !['clinician_approved','prescriber_documented'].includes(spec.provenance)) continue;
      mealCarbConstraints[slot] = {
        min_g: spec.min_g ?? spec.min_carbs_g ?? null,
        max_g: spec.max_g ?? spec.max_carbs_g ?? null,
        target_g: spec.target_g ?? spec.target_carbs_g ?? null,
        required_meal_occasion: spec.required_meal_occasion === true,
      };
    }
  }

  const lockedDays = (weeklyDietPlan?.days || []).filter(d => d.is_locked).map(d => d.day_number);
  const lockedMeals = (weeklyDietPlan?.days || []).flatMap(d =>
    d.meals.filter(m => m.is_locked).map(m => ({ day_number: d.day_number, meal_id: m.id }))
  );

  const prefs = [
    ...(patient.dietary_preferences?.preferred_oil ? [`preferred_oil:${patient.dietary_preferences.preferred_oil}`] : []),
    ...(patient.dietary_preferences?.meal_structure ? [`meal_structure:${patient.dietary_preferences.meal_structure}`] : []),
    ...(patient.dietary_preferences?.is_vegetarian ? ['vegetarian:true'] : []),
    ...(futureR19R20Inputs?.shared_decision_preferences || []),
  ];

  const validBudget = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const cfgAny = r9Config as any;

  const result: R18OptimizationContract = {
    contract_version: 'r18.v1',
    patient_id: patient.id,
    visit_id: visitId,
    workspace_id: workspaceId,
    authoring_mode: authoringMode,
    delivery_mode: deliveryMode,
    context_fingerprint: appendR1920Context(effectiveR17.context_fingerprint, futureR19R20Inputs),
    population_group: patient.population_group,
    selected_conditions: [...effectiveR17.selected_conditions],
    functional_nutrition_context: effectiveR17.functional_nutrition_context,
    non_overridable_safety_restrictions: [...effectiveR17.non_overridable_safety_restrictions],
    authorized_nutrient_ranges: handover.authorized_nutrient_ranges,
    proposed_objectives: effectiveR17.proposed_nutritional_objectives,
    nutrient_priorities: effectiveR17.nutrient_priorities.records,
    meal_carb_constraints: mealCarbConstraints,
    medication_administration_events: handover.meal_level_medication_constraints,
    applicable_interactions: handover.applicable_interaction_rules,
    food_matrix_considerations: handover.food_eligibility_and_matrix.matrix_considerations_by_food,
    supplement_exposure_summary: {
      ul_exceeded_nutrients: ulExceeded,
      incomplete_items_count: suppExposure.incomplete_items.length,
      supplemental_totals_by_nutrient: suppTotals,
      supplemental_units_by_nutrient: suppUnits,
    },
    fluid_limit_ml: validBudget(fluidLimit),
    eligible_food_ids: handover.food_eligibility_and_matrix.eligible_food_ids,
    excluded_food_ids: handover.food_eligibility_and_matrix.excluded_food_ids,
    food_preferences: prefs,
    budget_constraints: {
      daily_budget_bdt: validBudget(cfgAny?.budget_target_daily_bdt ?? cfgAny?.daily_budget_bdt),
      weekly_budget_bdt: validBudget(cfgAny?.budget_target_weekly_bdt ?? cfgAny?.weekly_budget_bdt),
      market_region: cfgAny?.market_profile,
    },
    recipe_constraints: {
      active_recipe_ids: [],
    },
    locked_components: {
      locked_days: lockedDays,
      locked_meals: lockedMeals,
      locked_items: handover.locked_prescription_components,
    },
    r16_uncertainties: effectiveR17.r16_uncertainty_records,
    r17_conflicts: effectiveR17.clinical_conflicts.conflicts,
    r10_longitudinal_context: effectiveR17.r10_longitudinal_context,
    adjustable_objectives: {
      ...DEFAULT_R18_SOFT_OBJECTIVES,
      ...(softObjectives || {}),
    },
    future_r19_r20_inputs: futureR19R20Inputs,
  };
  // Bind actual effective constraints and user choices, not just the R17 handover ID.
  return { ...result, context_fingerprint: clinicalChangeFingerprint({
    base: result.context_fingerprint,
    patient_id: result.patient_id, visit_id: result.visit_id, workspace_id: result.workspace_id,
    modes: [authoringMode, deliveryMode],
    ranges: result.authorized_nutrient_ranges, restrictions: result.non_overridable_safety_restrictions,
    meal_bounds: result.meal_carb_constraints, medication_events: result.medication_administration_events,
    supplements: result.supplement_exposure_summary, fluid: result.fluid_limit_ml,
    locks: result.locked_components, eligible: [...result.eligible_food_ids].sort(), excluded: [...result.excluded_food_ids].sort(),
    budget: result.budget_constraints, preferences: result.food_preferences, objectives: result.adjustable_objectives,
    baseline_days: (weeklyDietPlan?.days || []).map(d => ({ day: d.day_number, locked: d.is_locked, meals: d.meals.map(m => ({ id: m.id, locked: m.is_locked, type: m.meal_type, time: m.scheduled_time || m.target_time, items: m.items.map(i => ({ id: i.id, food_id: i.food_id, raw_weight_g: i.raw_weight_g, locked: i.is_locked, recipe: i.recipe_reference })) })) })),
    targets: patient.calculated, population: patient.population_group, feeding: patient.feeding_status,
    future: futureR19R20Inputs
  }) };
}
