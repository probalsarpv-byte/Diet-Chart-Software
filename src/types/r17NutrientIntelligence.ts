/**
 * SHUDDHO Phase R17 — Advanced Nutrient Intelligence (`U35–U39`)
 * Shared clinical reasoning layer types. Projection of canonical R5/R7/R8/R10/R16 contracts;
 * never a competing clinical source of truth.
 */

import type { PopulationGroup } from './index';
import type {
  ClinicalUncertaintyRecord,
  LivingEvidenceRecord,
  R16UncertaintyAssessment,
  R17ReadinessContract,
  R18TargetSpec,
} from './r16SafetyIntelligence';
import type { R10FuturePhaseHandoverContract } from './r10Longitudinal';

// ── U36: CLINICAL DEPENDENCY GRAPH ────────────────────────────────────────────

export type R17EntityCategory =
  | 'population_group'
  | 'functional_domain'
  | 'confirmed_condition'
  | 'suspected_condition'
  | 'symptom'
  | 'lab_observation'
  | 'medication'
  | 'supplement_exposure'
  | 'nutrient_requirement'
  | 'authorized_constraint'
  | 'food_characteristic'
  | 'meal_timing'
  | 'hydration'
  | 'fasting'
  | 'longitudinal_response'
  | 'clinical_intervention';

export type R17DependencyRelationType =
  | 'established_clinical_dependency'
  | 'conditional_relationship'
  | 'statistical_association'
  | 'biological_hypothesis'
  | 'unresolved_relationship';

export type R17ReassessmentTargetDomain =
  | 'nutrient_priorities'
  | 'clinical_conflicts'
  | 'meal_timing_and_cho'
  | 'renal_and_fluid_rx'
  | 'supplement_and_interactions'
  | 'food_eligibility_and_recipes'
  | 'fasting_and_pregnancy'
  | 'final_approval_gate';

export interface R17DependencyNode {
  node_id: string;
  category: R17EntityCategory;
  label_en: string;
  label_bn: string;
  status: 'active' | 'suspected' | 'missing_unknown' | 'historical';
  canonical_ref?: string;
}

export interface R17DependencyEdge {
  edge_id: string;
  source_id: string;
  destination_id: string;
  relationship_type: R17DependencyRelationType;
  applicability_condition_en: string;
  applicability_condition_bn: string;
  evidence_reference: string;
  verification_status: 'verified_clinical_rule' | 'conditional_guideline' | 'exploratory_hypothesis' | 'unverified_pending';
  clinical_impact: 'high_safety' | 'moderate_therapeutic' | 'advisory_contextual' | 'uncertain';
  relevant_uncertainty?: string;
  required_reassessment_action: R17ReassessmentTargetDomain[];
}

export interface R17TargetedReassessmentTrigger {
  trigger_id: string;
  changed_domain: 'medication_timing' | 'medication_content' | 'renal_lab' | 'supplement_dose' | 'food_allergy' | 'pregnancy_status' | 'longitudinal_observation';
  change_summary_en: string;
  change_summary_bn: string;
  affected_node_ids: string[];
  affected_reassessment_domains: R17ReassessmentTargetDomain[];
  auto_mutates_prescription: false;
  requires_clinician_review: boolean;
  detected_from_fingerprint: string;
}

export interface R17ClinicalSnapshotSignature {
  context_fingerprint: string;
  medications_digest: string;
  renal_labs_digest: string;
  supplements_digest: string;
  allergies_digest: string;
  pregnancy_digest: string;
  longitudinal_digest: string;
}

export interface R17DependencyGraphResult {
  patient_id: string;
  visit_id: string;
  nodes: R17DependencyNode[];
  edges: R17DependencyEdge[];
  snapshot_signature: R17ClinicalSnapshotSignature;
  reassessment_triggers: R17TargetedReassessmentTrigger[];
  cycle_prevented_count: number;
}

// ── U35: CLINICAL CONFLICT MAP ────────────────────────────────────────────────

export type R17ConflictClassification =
  | 'compatible'
  | 'complementary'
  | 'adjustable_tradeoff'
  | 'missing_information'
  | 'conflicting_authorized_constraints'
  | 'existing_non_overridable_restriction'
  | 'infeasible_combined_requirements';

export type R17ConflictAxis =
  | 'disease_nutrient_requirement'
  | 'population_requirement'
  | 'medication_compatibility'
  | 'adequacy_vs_restriction'
  | 'meal_timing_and_fasting'
  | 'supplement_cumulative_exposure'
  | 'fluid_requirement'
  | 'allergy_and_intolerance'
  | 'functional_intervention'
  | 'affordability_and_preference';

export interface R17ConflictRecord {
  conflict_id: string;
  axis: R17ConflictAxis;
  classification: R17ConflictClassification;
  affected_conditions: string[];
  affected_observations: string[];
  nutrient_or_intervention: string;
  applicable_constraints: string[];
  clinical_rationale_en: string;
  clinical_rationale_bn: string;
  evidence_references: string[];
  uncertainty_notes: string[];
  suggested_clinician_actions_en: string[];
  suggested_clinician_actions_bn: string[];
  resolution_status: 'unresolved_review_required' | 'compatible_no_action' | 'clinician_reconciled' | 'blocked_infeasible';
  provenance: 'r5_multimorbidity_engine' | 'r17_cross_domain_conflict_map';
  reconciled_by?: string;
  reconciled_at?: string;
  reconciliation_rationale?: string;
  reconciled_context_fingerprint?: string;
  stale_reconciliation_invalidated?: boolean;
  blocks_verified_feasibility: boolean;
}

export interface R17ClinicalConflictMap {
  patient_id: string;
  visit_id: string;
  selected_conditions: string[];
  conflicts: R17ConflictRecord[];
  has_unresolved_conflict: boolean;
  has_infeasible_conflict: boolean;
  compatible_pair_count: number;
}

// ── U37: NUTRIENT PRIORITY INTELLIGENCE ───────────────────────────────────────

export type R17NutrientPriorityCategory =
  | 'safety_critical_restriction'
  | 'safety_critical_adequacy'
  | 'confirmed_deficiency_priority'
  | 'therapeutic_target_priority'
  | 'routine_nutritional_adequacy'
  | 'supportive_nutrient_consideration'
  | 'monitoring_required'
  | 'insufficient_information';

export type R17DeficiencyClassification =
  | 'confirmed_deficiency'
  | 'possible_deficiency'
  | 'anemia_of_unresolved_cause'
  | 'monitoring_indication'
  | 'insufficient_information'
  | 'not_applicable';

export interface R17NutrientPriorityRecord {
  nutrient_id: string;
  nutrient_label_en: string;
  nutrient_label_bn: string;
  priority_category: R17NutrientPriorityCategory;
  deficiency_classification?: R17DeficiencyClassification;
  rationale_en: string;
  rationale_bn: string;
  applicable_minimum: number | null;
  applicable_target: number | null;
  applicable_maximum: number | null;
  unit: string;
  temporal_scope: 'meal' | 'day' | 'week' | 'unspecified';
  authorization_status: 'non_overridable_safety' | 'clinician_authorized' | 'calculated_candidate_only' | 'missing_unresolved';
  source_clinical_conditions: string[];
  evidence_reference: string;
  relevant_uncertainty?: string;
  current_estimated_intake: number | null;
  intake_provenance: 'measured_only' | 'mixed_or_estimated' | 'missing_unknown' | 'not_planned';
  applicable_supplement_contribution: number | null;
  conflicting_requirements: string[];
  adjustability: 'protected' | 'adjustable';
  clinician_override?: {
    overridden_category: R17NutrientPriorityCategory;
    rationale: string;
    clinician_id: string;
    updated_at: string;
  };
}

export interface R17NutrientPrioritySummary {
  patient_id: string;
  visit_id: string;
  records: R17NutrientPriorityRecord[];
  protected_count: number;
  insufficient_info_count: number;
}

// ── U38: NUTRIENT INTERACTION INTELLIGENCE ────────────────────────────────────

export type R17InteractionKind =
  | 'nutrient_nutrient'
  | 'drug_nutrient'
  | 'food_nutrient'
  | 'food_medication'
  | 'supplement_nutrient'
  | 'timing_dependent'
  | 'cumulative_exposure';

export type R17InteractionActionClass =
  | 'informational'
  | 'supportive_food_combination'
  | 'timing_consideration'
  | 'monitoring_consideration'
  | 'clinician_review_required'
  | 'existing_authorized_safety_restriction';

export interface R17InteractionRegistryEntry {
  interaction_id: string;
  kind: R17InteractionKind;
  entity_a: string;
  entity_b: string;
  mechanism_en: string;
  mechanism_bn: string;
  direction_of_effect: 'enhances_absorption' | 'reduces_absorption' | 'antagonizes_efficacy' | 'increases_toxicity_or_ul' | 'depletes_status' | 'requires_consistency';
  dose_timing_applicability_en: string;
  dose_timing_applicability_bn: string;
  relevant_population_en: string;
  clinical_significance: 'high' | 'moderate' | 'low';
  evidence_source: string;
  evidence_verified: boolean;
  uncertainty_note_en: string;
  action_classification: R17InteractionActionClass;
  applies_to_source: 'diet_only' | 'concentrated_supplement' | 'both_distinct';
  causes_food_exclusion: false;
}

export interface R17DetectedInteraction extends R17InteractionRegistryEntry {
  triggered_by_patient_entities: string[];
  meal_slot_context?: string[];
  exposure_context_note_en: string;
  exposure_context_note_bn: string;
}

// ── U39: FOOD MATRIX INTELLIGENCE ─────────────────────────────────────────────

export type R17FoodFormClassification =
  | 'whole_intact_food'
  | 'minimally_processed_cooked'
  | 'finely_milled_or_refined'
  | 'liquid_or_juice_extracted'
  | 'fermented_or_cultured'
  | 'concentrated_fat_or_oil'
  | 'mixed_recipe_dish'
  | 'unknown_form';

export interface R17FoodMatrixProfile {
  food_id: string;
  food_name_en: string;
  food_name_bn: string;
  whole_food_structure: R17FoodFormClassification;
  raw_vs_cooked_identity: 'raw_edible' | 'cooked_required' | 'either' | 'unknown';
  processing_level: 'unprocessed_whole' | 'culinary_prepared' | 'refined_milled' | 'ultra_processed_or_extracted' | 'unknown';
  particle_size: 'intact_coarse' | 'medium_chopped' | 'fine_milled_liquid' | 'unknown';
  physical_state: 'solid' | 'semi_solid' | 'liquid';
  fiber_characteristics: 'intact_soluble_insoluble' | 'moderate_matrix' | 'depleted_or_removed' | 'none_applicable' | 'unknown';
  preparation_notes_en: string[];
  preparation_notes_bn: string[];
  edible_portion_ratio: number | null;
  relevant_antinutrient_qualifiers: string[];
  bioavailability_context_en: string;
  bioavailability_context_bn: string;
  gi_tolerance_flags: string[];
  cultural_suitability: 'bangladesh_staple' | 'bangladesh_regional' | 'imported_available' | 'clinical_specialty';
  matrix_data_status: 'qualitative_verified' | 'partial_metadata' | 'missing_matrix_metadata';
  source_provenance: string;
}

export interface R17MealMatrixEvaluation {
  day_number: number;
  meal_id: string;
  meal_slot: string;
  item_profiles: Array<{
    item_id: string;
    food_id: string;
    raw_weight_g: number;
    profile: R17FoodMatrixProfile;
  }>;
  combination_observations_en: string[];
  combination_observations_bn: string[];
  gi_tolerance_alerts_en: string[];
  gi_tolerance_alerts_bn: string[];
}

// ── STAGE F & I: INTEGRATED NUTRITION CONTRACT & HANDOVERS ────────────────────

export type R17ConstraintAuthorizationKind =
  | 'non_overridable_safety_restriction'
  | 'explicitly_authorized_therapeutic_minimum'
  | 'explicitly_authorized_therapeutic_maximum'
  | 'authorized_target_or_range'
  | 'calculated_candidate_target'
  | 'population_reference_requirement'
  | 'adjustable_optimization_objective'
  | 'missing_or_unresolved_requirement';

export interface R17StructuredConstraintSpec {
  nutrient_id: string;
  authorization_kind: R17ConstraintAuthorizationKind;
  min: number | null;
  target: number | null;
  max: number | null;
  unit: string;
  scope: 'meal' | 'day' | 'week' | 'unspecified';
  clinical_applicability: string[];
  source: string;
  authorization_status: 'non_overridable_safety' | 'clinician_authorized' | 'calculated_candidate_only' | 'missing_unresolved';
  evidence_reference: string;
}

export type R17ContractFeasibilityStatus =
  | 'constraints_ready_for_optimization'
  | 'feasible_with_monitoring'
  | 'unresolved_review_required'
  | 'infeasible_hard_conflict'
  | 'unknown_unverified';

export interface R17IntegratedNutritionContract {
  contract_version: 'r17.v1';
  patient_id: string;
  visit_id: string;
  workspace_id: string;
  context_fingerprint: string;
  population_group: PopulationGroup;
  selected_conditions: string[];
  functional_nutrition_context: {
    active_domains: string[];
    symptom_signals: string[];
    note_en: string;
  };
  // Strictly separated 5 layers
  non_overridable_safety_restrictions: string[];
  explicitly_authorized_constraints: Record<string, R18TargetSpec>;
  proposed_nutritional_objectives: Record<string, R18TargetSpec>;
  adjustable_preferences: string[];
  unresolved_clinical_requirements: string[];
  // Intelligence projections
  nutrient_priorities: R17NutrientPrioritySummary;
  clinical_conflicts: R17ClinicalConflictMap;
  dependency_graph: R17DependencyGraphResult;
  applicable_interactions: R17DetectedInteraction[];
  food_matrix_profiles: R17FoodMatrixProfile[];
  meal_matrix_evaluations: R17MealMatrixEvaluation[];
  // Linked upstream & evidence context
  r16_uncertainty_records: ClinicalUncertaintyRecord[];
  evidence_references: LivingEvidenceRecord[];
  r10_longitudinal_context: R10FuturePhaseHandoverContract;
  r16_readiness_source: R17ReadinessContract;
  feasibility_status: R17ContractFeasibilityStatus;
  clinician_review_history: Array<{
    action: string;
    target_id: string;
    clinician_id: string;
    rationale: string;
    timestamp: string;
  }>;
}

export interface R17ToR18OptimizationHandover {
  handover_version: 'r17_to_r18.v1';
  patient_id: string;
  visit_id: string;
  workspace_id: string;
  context_fingerprint: string;
  protected_hard_constraints: string[];
  authorized_nutrient_ranges: Record<string, R17StructuredConstraintSpec>;
  adjustable_optimization_objectives: Array<{ nutrient_id: string; priority_category: R17NutrientPriorityCategory; weight_hint: 'high' | 'moderate' | 'low' }>;
  nutrient_priorities: R17NutrientPriorityRecord[];
  food_eligibility_and_matrix: {
    eligible_food_ids: string[];
    excluded_food_ids: string[];
    matrix_considerations_by_food: Record<string, Pick<R17FoodMatrixProfile, 'whole_food_structure' | 'processing_level' | 'matrix_data_status' | 'gi_tolerance_flags'>>;
  };
  meal_level_medication_constraints: Array<{
    medication_name: string;
    relationship_to_meals: string;
    administration_times: string[];
    constraint_note_en: string;
  }>;
  applicable_interaction_rules: Array<{ interaction_id: string; action_classification: R17InteractionActionClass; entities: [string, string] }>;
  clinical_conflicts: R17ConflictRecord[];
  uncertainty_and_evidence_limitations: string[];
  locked_prescription_components: Array<{ day_number: number; meal_id: string; food_id: string; raw_weight_g: number }>;
  feasibility_status: R17ContractFeasibilityStatus;
}

export interface R17ToR19AssessmentReadiness {
  patient_id: string;
  visit_id: string;
  population_group: PopulationGroup;
  selected_conditions: string[];
  active_functional_domains: string[];
  activated_dependency_node_ids: string[];
  candidate_question_activation_domains: string[];
  missing_clinical_inputs: string[];
}

export interface R17TemporalHandoverReference {
  patient_id: string;
  visit_id: string;
  context_fingerprint: string;
  priority_snapshot_ids: string[];
  reassessment_trigger_ids: string[];
  evidence_version_map: Record<string, string>;
  uncertainty_ids: string[];
  causal_inference_prohibited: true;
}

export interface R17PersistedDecisionsState {
  schema_version: 1;
  patient_id: string;
  visit_id: string;
  priority_overrides: Record<string, NonNullable<R17NutrientPriorityRecord['clinician_override']>>;
  conflict_resolutions: Record<string, {
    clinician_id: string;
    rationale: string;
    resolved_at: string;
    status: 'clinician_reconciled';
    patient_id?: string;
    visit_id?: string;
    workspace_id?: string;
    context_fingerprint?: string;
    supporting_clinical_data_attached?: boolean;
  }>;
  acknowledged_reassessment_ids: string[];
  review_history: R17IntegratedNutritionContract['clinician_review_history'];
  integrity_checksum?: string;
  updated_at: string;
}
