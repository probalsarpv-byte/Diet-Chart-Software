/**
 * SHUDDHO Phase R18 — Multiobjective Precision Diet Optimization (`U40–U42`)
 * Canonical optimization contract, feasibility validation, minimum effective intervention,
 * chronobiology, and R19/R20 readiness types.
 */

import type {
  FoodItem,
  PopulationGroup,
  WeeklyDietPlan,
} from './index';
import type { ClinicalAuthoringMode, ClinicalDeliveryMode } from '../engine/r91/authoringEngine';
import type { R4ProtocolStudioData } from './r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from './r5Systems';
import type { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from './r9Affordability';
import type { R10FuturePhaseHandoverContract } from './r10Longitudinal';
import type {
  ClinicalUncertaintyRecord,
  R18TargetSpec,
} from './r16SafetyIntelligence';
import type {
  R17ConflictRecord,
  R17IntegratedNutritionContract,
  R17NutrientPriorityRecord,
  R17StructuredConstraintSpec,
  R17ToR18OptimizationHandover,
} from './r17NutrientIntelligence';

// ── STAGE A: CANONICAL OPTIMIZATION CONTRACT ──────────────────────────────────

export interface R18SoftObjectiveWeights {
  energy_proximity: number; // 0..10
  macro_balance: number;
  micronutrient_adequacy: number;
  r17_nutrient_priorities: number;
  dietary_variety: number;
  food_preferences: number;
  affordability: number;
  cooking_convenience: number;
  cultural_suitability: number;
  meal_repetition_reduction: number;
  food_matrix_quality: number;
  gi_tolerance: number;
  practical_adherence: number;
}

export interface R18FutureR19R20InputContract {
  specialty_nutrient_requirements?: Array<{ nutrient_id: string; min?: number | null; max?: number | null; unit: string; source: string }>;
  disease_specific_observations?: string[];
  food_insecurity_risk?: 'none' | 'mild' | 'moderate' | 'severe' | 'unknown';
  adherence_barriers?: string[];
  cooking_facilities?: 'full_kitchen' | 'limited_stove' | 'shared_hostel' | 'no_kitchen' | 'unknown';
  work_environment?: string;
  household_food_availability_notes?: string;
  preparation_time_limit_minutes?: number | null;
  shared_decision_preferences?: string[];
  supplement_review_flags?: string[];
  registry_version?: 'r1920.v1';
  food_access_screen?: 'reported_barrier' | 'no_barrier_reported' | 'unknown';
  preferred_candidate_profile?: 'clinical_priority' | 'budget_priority' | 'adherence_priority';
  preferred_routine?: 'regular_daytime' | 'night_shift' | 'variable_schedule' | 'student' | 'older_adult';
  assessment_source_id?: string;
  active_specialties?: import('../engine/r1920/adaptiveIntelligence').SpecialtyId[];
  practical_review_notes?: string[];
  shared_decision_status?: 'yes' | 'no' | 'unknown' | 'declined';
}

export interface R18OptimizationContract {
  contract_version: 'r18.v1';
  patient_id: string;
  visit_id: string;
  workspace_id: string;
  authoring_mode: ClinicalAuthoringMode;
  delivery_mode: ClinicalDeliveryMode;
  context_fingerprint: string;
  population_group: PopulationGroup;
  selected_conditions: string[];
  functional_nutrition_context: R17IntegratedNutritionContract['functional_nutrition_context'];
  non_overridable_safety_restrictions: string[];
  authorized_nutrient_ranges: Record<string, R17StructuredConstraintSpec>;
  proposed_objectives: Record<string, R18TargetSpec>;
  nutrient_priorities: R17NutrientPriorityRecord[];
  meal_carb_constraints: Record<string, { min_g: number | null; max_g: number | null; target_g: number | null; required_meal_occasion?: boolean }>;
  medication_administration_events: Array<{
    medication_name: string;
    relationship_to_meals: string;
    administration_times: string[];
    constraint_note_en: string;
  }>;
  applicable_interactions: R17ToR18OptimizationHandover['applicable_interaction_rules'];
  food_matrix_considerations: R17ToR18OptimizationHandover['food_eligibility_and_matrix']['matrix_considerations_by_food'];
  supplement_exposure_summary: {
    ul_exceeded_nutrients: string[];
    incomplete_items_count: number;
    supplemental_totals_by_nutrient: Record<string, number>;
    supplemental_units_by_nutrient?: Record<string, string>;
  };
  fluid_limit_ml: number | null;
  eligible_food_ids: string[];
  excluded_food_ids: string[];
  food_preferences: string[];
  budget_constraints: {
    daily_budget_bdt: number | null;
    weekly_budget_bdt: number | null;
    market_region?: string;
  };
  recipe_constraints: {
    active_recipe_ids: string[];
  };
  locked_components: {
    locked_days: number[];
    locked_meals: Array<{ day_number: number; meal_id: string }>;
    locked_items: Array<{ day_number: number; meal_id: string; food_id: string; raw_weight_g: number }>;
  };
  r16_uncertainties: ClinicalUncertaintyRecord[];
  r17_conflicts: R17ConflictRecord[];
  r10_longitudinal_context: R10FuturePhaseHandoverContract;
  adjustable_objectives: R18SoftObjectiveWeights;
  future_r19_r20_inputs?: R18FutureR19R20InputContract;
}

// ── STAGE B & E: COMPILED CONSTRAINTS, CANDIDATES & FEASIBILITY ───────────────

export type R18FeasibilityStatus =
  | 'feasible_verified'
  | 'feasible_with_monitoring'
  | 'conditional_review_required'
  | 'insufficient_information'
  | 'infeasible_hard_constraints'
  | 'no_solution_found_within_search_limits'
  | 'optimization_cancelled'
  | 'optimization_engine_failure';

export interface R18HardConstraintViolation {
  code: string;
  scope: 'meal' | 'day' | 'week' | 'contract';
  scope_id: string;
  nutrient_or_rule: string;
  actual_value?: number | null;
  limit_value?: number | null;
  unit?: string;
  explanation_en: string;
  explanation_bn: string;
  suggested_clinician_action_en: string;
  suggested_clinician_action_bn: string;
}

export interface R18CompiledConstraints {
  patient_id: string;
  visit_id: string;
  excluded_food_ids: Set<string>;
  confirmed_allergies: string[];
  feeding_route_blocked: boolean;
  feeding_route_reason?: string;
  daily_nutrient_max: Record<string, { limit: number; source: string; unit: string }>;
  daily_nutrient_min: Record<string, { limit: number; source: string; unit: string }>;
  meal_carb_max_g: Record<string, number>;
  fluid_limit_ml: number | null;
  fasting_prohibited: boolean;
  fasting_max_hours: number | null;
  missing_essential_authorizations: string[];
  pre_search_infeasibilities: R18HardConstraintViolation[];
}

export interface R18ScoredFoodCandidate {
  food: FoodItem;
  traffic_status: 'GREEN' | 'YELLOW';
  unit_cost_per_100g_bdt: number | null;
  price_provenance: 'verified_current' | 'estimated_baseline' | 'missing_price';
  price_snapshot_date?: string;
  clinical_priority_score: number;
  matrix_score: number;
  budget_score: number;
  adherence_score: number;
  has_unknown_safety_nutrients: boolean;
}

export type R18CandidateProfileType = 'clinical_priority' | 'budget_priority' | 'adherence_priority';

export interface R18OptimizationCandidate {
  candidate_id: string;
  profile: R18CandidateProfileType;
  title_en: string;
  title_bn: string;
  weekly_plan: WeeklyDietPlan | null;
  flexible_combination_audit?: {
    total_combinations_checked: number;
    unsafe_combinations_found: number;
    unsafe_combination_notes: string[];
  };
  calculated_exposure: {
    avg_daily_kcal: number;
    avg_daily_protein_g: number;
    avg_daily_carbs_g: number;
    avg_daily_fat_g: number;
    daily_potassium_measured_vs_estimated_mg: Array<{ day: number; measured: number; estimated: number; unknown_count: number }>;
    daily_phosphorus_measured_vs_estimated_mg: Array<{ day: number; measured: number; estimated: number; unknown_count: number }>;
    daily_sodium_measured_vs_estimated_mg: Array<{ day: number; measured: number; estimated: number; unknown_count: number }>;
  };
  target_deviations: {
    kcal_pct_diff: number | null;
    protein_pct_diff: number | null;
  };
  estimated_weekly_cost_bdt: number | null;
  cost_provenance: 'verified_current' | 'estimated_mixed' | 'incomplete_missing_prices';
  missing_price_food_count: number;
  meal_variety_count: number;
  preparation_burden: 'low' | 'moderate' | 'high';
  uncertainties: string[];
  clinical_limitations: string[];
  constraint_verification: {
    passed_all_hard_constraints: boolean;
    violations: R18HardConstraintViolation[];
    indeterminate_ceilings: string[];
  };
  feasibility_status: R18FeasibilityStatus;
  trade_off_explanation_en: string;
  trade_off_explanation_bn: string;
  context_fingerprint: string;
  patient_id: string;
  visit_id: string;
  workspace_id: string;
}

// ── STAGE F: U41 MINIMUM EFFECTIVE INTERVENTION ───────────────────────────────

export interface R18InterventionItemAudit {
  item_id: string;
  category: 'dietary_restriction' | 'supplement' | 'meal_rule' | 'fasting_protocol' | 'food_exclusion' | 'monitoring_task';
  label_en: string;
  label_bn: string;
  retention_status: 'essential_retained' | 'consolidated_compatible' | 'review_for_simplification';
  rationale_en: string;
  rationale_bn: string;
  burden_level: 'low' | 'moderate' | 'high';
  autonomously_stopped: false;
}

export interface R18MinimumEffectiveSummary {
  total_active_interventions: number;
  essential_retained_count: number;
  simplification_candidates_count: number;
  items: R18InterventionItemAudit[];
  consolidated_guidance_en: string[];
  consolidated_guidance_bn: string[];
}

// ── STAGE G: U42 CHRONOBIOLOGY INTELLIGENCE ───────────────────────────────────

export type R18RoutineProfile =
  | 'regular_daytime'
  | 'night_shift'
  | 'variable_schedule'
  | 'student'
  | 'older_adult';

export interface R18ChronobiologyInput {
  routine_profile: R18RoutineProfile;
  wake_time_hhmm?: string;
  sleep_time_hhmm?: string;
  work_window?: string;
  exercise_time_hhmm?: string;
  chronotype?: 'morning' | 'intermediate' | 'evening' | 'unknown';
}

export interface R18MealScheduleSlot {
  meal_type: string;
  recommended_time_hhmm: string;
  carb_distribution_note_en: string;
  carb_distribution_note_bn: string;
  medication_coordination_notes: string[];
}

export interface R18ChronobiologyPlan {
  routine_profile: R18RoutineProfile;
  fasting_permitted: boolean;
  fasting_restriction_reason?: string;
  meal_slots: R18MealScheduleSlot[];
  advisory_notes_en: string[];
  advisory_notes_bn: string[];
  chronotype_note_en: string;
  autonomous_med_adjustment: false;
}

// ── FULL R18 OPTIMIZATION RESULT & BENCHMARK ──────────────────────────────────

export interface R18OptimizationBenchmark {
  runtime_ms: number;
  foods_evaluated_count: number;
  iterations_executed: number;
  max_iterations: number;
  candidates_generated: number;
  environment_note: string;
}

export interface R18OptimizationResult {
  result_id: string;
  patient_id: string;
  visit_id: string;
  workspace_id: string;
  context_fingerprint: string;
  authoring_mode: ClinicalAuthoringMode;
  delivery_mode: ClinicalDeliveryMode;
  overall_feasibility: R18FeasibilityStatus;
  compiled_constraints: R18CompiledConstraints;
  candidates: R18OptimizationCandidate[];
  minimum_effective_summary: R18MinimumEffectiveSummary;
  chronobiology_plan: R18ChronobiologyPlan;
  explanation_summary_en: string;
  explanation_summary_bn: string;
  suggested_clinician_actions_en: string[];
  suggested_clinician_actions_bn: string[];
  benchmark: R18OptimizationBenchmark;
  generated_at: string;
}

export interface R18OptimizationRunParams {
  contract: R18OptimizationContract;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  r5Contract?: R5NutritionAdjustmentContract | null;
  medications?: R5MedicationRecord[];
  r9Config?: R9PatientVisitConfig | null;
  chronobiologyInput?: R18ChronobiologyInput;
  foods?: FoodItem[];
  maxIterations?: number;
  maxDurationMs?: number;
  shouldCancel?: () => boolean;
  onProgress?: (pct: number, stageLabel: string) => void;
}
