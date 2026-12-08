/**
 * SHUDDHO Phase R16 — Clinical Safety, Living Evidence & Uncertainty Intelligence
 * Features: U31 (Sandbox), U32 (Living Evidence), U33 (Uncertainty Intelligence), U34 (Stress Testing)
 * Non-negotiable: Software suggests. Nutritionist decides. Clinical safety verifies. Patient receives.
 */

import type { FoodItem, PatientProfile, WeeklyDietPlan } from './index';
import type { ClinicalAuthoringMode, ClinicalDeliveryMode } from '../engine/r91/authoringEngine';
import type { R4ProtocolStudioData } from './r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from './r5Systems';
import type { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from './r9Affordability';
import type { R10FuturePhaseHandoverContract, LongitudinalPatientRecord } from './r10Longitudinal';
import type { CrossProtocolSafetyGateResult } from '../engine/r91/crossProtocolSafetyGate';

// ── U33: CANONICAL UNCERTAINTY INTELLIGENCE ───────────────────────────────────

export type UncertaintyVerificationStatus =
  | 'verified'
  | 'measured'
  | 'clinician_confirmed'
  | 'patient_reported'
  | 'borrowed'
  | 'calculated_estimate'
  | 'category_estimate'
  | 'conflicting'
  | 'unknown'
  | 'missing'
  | 'outdated'
  | 'clinically_unresolved'
  | 'not_applicable';

export type UncertaintyDomain =
  | 'food_composition'
  | 'nutrient_exposure'
  | 'laboratory'
  | 'anthropometry'
  | 'disease_status'
  | 'medication_identity'
  | 'medication_timing'
  | 'supplement_exposure'
  | 'food_allergy'
  | 'actual_food_intake'
  | 'feeding_route'
  | 'hydration_restriction'
  | 'reproductive_context'
  | 'patient_symptoms'
  | 'clinical_hypothesis'
  | 'longitudinal_response';

export type UncertaintyClinicalImpact =
  | 'informational_limitation'
  | 'additional_information_useful'
  | 'targeted_clinical_reassessment'
  | 'mandatory_clinical_review'
  | 'existing_hard_stop';

export type UncertaintyResolutionStatus =
  | 'unresolved'
  | 'deferred'
  | 'clinician_reconciled'
  | 'not_applicable';

export interface ClinicianUncertaintyReconciliation {
  reconciled_by: string;
  reconciled_at: string;
  decision: 'clinician_confirmed' | 'deferred' | 'require_reassessment';
  rationale: string;
  context_fingerprint: string;
}

export interface ClinicalUncertaintyRecord {
  uncertainty_id: string;
  entity_id: string;
  observation_id?: string;
  patient_id: string;
  visit_id: string;
  domain: UncertaintyDomain;
  label_en: string;
  label_bn: string;
  original_value?: string | number | null;
  original_unit?: string;
  normalized_value?: string | number | null;
  normalized_unit?: string;
  source: string;
  observation_date?: string;
  verification_status: UncertaintyVerificationStatus;
  temporal_classification?:
    | 'historical_verified'
    | 'current_verified'
    | 'new_patient_reported'
    | 'outdated'
    | 'conflicting'
    | 'unresolved_adverse_event'
    | 'not_applicable';
  evidence_reference_id?: string;
  clinical_relevance: UncertaintyClinicalImpact;
  affected_prescription_components: string[];
  prevents_hard_constraint_verification: boolean;
  requires_verified_clinical_data?: boolean;
  resolution_status: UncertaintyResolutionStatus;
  clinician_reconciliation?: ClinicianUncertaintyReconciliation;
  reconciliation_history: ClinicianUncertaintyReconciliation[];
  context_fingerprint: string;
  limitation_note_en: string;
  limitation_note_bn: string;
}

export type NutrientComplianceDetermination =
  | 'compliant_verified'
  | 'calculated_estimate_below_target'
  | 'indeterminate_due_to_estimates'
  | 'indeterminate_due_to_unknown_exposure'
  | 'indeterminate_due_to_estimated_only'
  | 'possible_violation_requires_review'
  | 'non_compliant_exceeded'
  | 'no_active_ceiling';

export interface NutrientExposureUncertaintySummary {
  scope: 'meal' | 'administration_event' | 'day' | 'week';
  scope_id: string;
  nutrient_id: string;
  label_en: string;
  unit: string;
  known_measured_subtotal: number;
  measured_subtotal?: number;
  documented_zero_count?: number;
  borrowed_contribution?: number;
  borrowed_food_ids?: string[];
  calculated_estimate_contribution?: number;
  calculated_estimate_food_ids?: string[];
  category_estimate_contribution?: number;
  category_estimate_food_ids?: string[];
  estimated_contribution: number;
  estimated_zero_count?: number;
  unknown_item_count: number;
  invalid_portion_count?: number;
  invalid_portion_food_ids?: string[];
  unknown_food_ids: string[];
  estimated_food_ids: string[];
  total_items_count: number;
  recipe_expanded_items_count?: number;
  fluid_and_supplement_contribution?: number;
  measurement_coverage_ratio: number;
  authorized_target_or_ceiling?: number | null;
  constraint_source?: 'clinician_authorized_contract' | 'patient_specific_prescription' | 'none';
  ceiling_direction?: 'max' | 'min';
  compliance_status: NutrientComplianceDetermination;
  explanation_en: string;
}

export interface FoodDatabaseMissingCounts {
  total_foods: number;
  vitamin_k_mcg_null: number;
  vitamin_b12_mcg_null: number;
  saturated_fat_g_null: number;
  phosphorus_mg_null: number;
  potassium_mg_null: number;
}

export interface R16UncertaintyAssessment {
  patient_id: string;
  visit_id: string;
  evaluated_at: string;
  context_fingerprint: string;
  food_db_missing_counts: FoodDatabaseMissingCounts;
  records: ClinicalUncertaintyRecord[];
  nutrient_exposure_summaries: NutrientExposureUncertaintySummary[];
  has_blocking_uncertainty: boolean;
  blocking_reasons_en: string[];
  blocking_reasons_bn: string[];
  mandatory_review_count: number;
  informational_count: number;
}

// ── U32: LIVING EVIDENCE INTELLIGENCE ─────────────────────────────────────────

export type EvidenceLifecycleStatus =
  | 'draft'
  | 'pending_review'
  | 'reviewed'
  | 'approved'
  | 'superseded'
  | 'disputed'
  | 'retired';

export interface EvidenceRevisionEntry {
  revision_id: string;
  version: string;
  status: EvidenceLifecycleStatus;
  changed_by: string;
  changed_at: string;
  rationale: string;
}

export interface LivingEvidenceRecord {
  evidence_id: string;
  clinical_rule_id: string;
  title: string;
  organization: string;
  publication_year: number | null;
  guideline_version: string;
  source_identifier: string | null;
  doi?: string | null;
  pmid?: string | null;
  specific_recommendation?: string | null;
  intervention_scope?: string | null;
  recommendation_strength?: string | null;
  certainty_of_evidence?: string | null;
  verification_date?: string | null;
  superseding_evidence_id?: string | null;
  known_limitations_en?: string | null;
  known_limitations_bn?: string | null;
  source_verified: boolean;
  applicable_population: string;
  recommendation_en: string;
  recommendation_bn: string;
  limitations_en: string;
  limitations_bn: string;
  assessment_method: string;
  review_status: EvidenceLifecycleStatus;
  reviewer_identity?: string;
  review_date?: string;
  superseded_version?: string;
  related_constraints: string[];
  incomplete_metadata_review_required: boolean;
  revision_history: EvidenceRevisionEntry[];
}

export interface R16FoodProvenanceDetail {
  food_id: string;
  food_name_en: string;
  original_food_source: string;
  exact_source_food_description: string;
  fdc_or_source_id?: string | null;
  raw_or_cooked_state: string;
  nutrient_specific_sources: Record<string, {
    source: string;
    original_value: number | null;
    original_unit: string;
    status: 'direct_measured' | 'borrowed_or_estimated' | 'unresolved_unknown' | 'insufficient_generic_source';
    mapping_limitation?: string;
  }>;
  has_insufficient_generic_provenance: boolean;
}

// ── U31: CLINICAL SAFETY DIGITAL SANDBOX ──────────────────────────────────────

export type SandboxResultClassification =
  | 'no_additional_issue_within_evaluated_constraints'
  | 'conditionally_acceptable'
  | 'clinical_review_required'
  | 'insufficient_information'
  | 'infeasible'
  | 'blocked_by_hard_constraint';

export type SandboxOperationType =
  | 'food_substitution'
  | 'portion_adjustment'
  | 'food_addition_or_removal'
  | 'meal_timing_adjustment'
  | 'meal_redistribution'
  | 'cooking_oil_substitution'
  | 'recipe_modification'
  | 'fasting_window_modification'
  | 'supplement_review'
  | 'hydration_adjustment'
  | 'flexible_prescription_modification'
  | 'combined_multi_intervention'
  | 'simulated_external_medication_change';

export interface SandboxOperation {
  operation_id: string;
  operation_type: SandboxOperationType;
  description_en: string;
  description_bn?: string;
  day_number?: number;
  meal_id?: string;
  target_item_id?: string;
  replacement_food_id?: string;
  new_raw_weight_g?: number;
  new_scheduled_time?: string;
  new_fasting_hours?: number;
  new_hydration_ml?: number;
  proposed_medication_note?: string;
  proposed_medications?: R5MedicationRecord[];
  proposed_r4_protocol?: R4ProtocolStudioData;
  proposed_flexible_rx?: R9FlexiblePrescriptionSnapshot;
  proposed_delivery_mode?: ClinicalDeliveryMode;
  addition_action?: 'add' | 'remove';
  source_meal_id?: string;
  target_meal_id?: string;
  recipe_id?: string;
  recipe_servings?: number;
  supplement_id?: string;
  supplement_dose_numeric?: number;
  supplement_approval_status?: 'draft' | 'clinician_approved' | 'rejected' | 'discontinued';
  supplement_timing?: string;
  sub_operations?: SandboxOperation[];
  unsupported_reason?: string;
}

export interface SandboxNutrientDelta {
  nutrient_id: string;
  label_en: string;
  unit: string;
  baseline_daily_avg: number;
  candidate_daily_avg: number;
  delta: number;
  candidate_has_unknown: boolean;
  candidate_has_estimated: boolean;
}

export interface SandboxComparisonReport {
  baseline_fingerprint: string;
  candidate_fingerprint: string;
  changed_foods: Array<{ day_number: number; meal_id: string; before: string; after: string }>;
  nutrient_deltas: SandboxNutrientDelta[];
  newly_introduced_issues: string[];
  existing_unresolved_issues: string[];
  evidence_references: string[];
  uncertainty_limitations: string[];
  clinical_implications_note_en: string;
  theoretical_mechanisms_note_en: string;
}

export interface SandboxSession {
  sandbox_id: string;
  schema_version: 1;
  patient_id: string;
  visit_id: string;
  source_workspace_id: string;
  source_authoring_mode: ClinicalAuthoringMode;
  source_delivery_mode: ClinicalDeliveryMode;
  source_prescription_revision: string;
  baseline_fingerprint: string;
  clinician_id: string;
  created_at: string;
  updated_at: string;
  is_stale: boolean;
  stale_reason?: string;
  operations: SandboxOperation[];
  baseline_plan: WeeklyDietPlan | null;
  candidate_plan: WeeklyDietPlan | null;
  candidate_r4_protocol?: R4ProtocolStudioData | null;
  candidate_flexible_rx?: R9FlexiblePrescriptionSnapshot | null;
  candidate_r9_config?: R9PatientVisitConfig | null;
  candidate_delivery_mode?: ClinicalDeliveryMode;
  candidate_recipe_associations?: Array<{ recipe_id: string; version: string; prescribed_servings: number; meal_id?: string; day_number?: number }>;
  is_standalone_flexible?: boolean;
  applied_operations_count?: number;
  unsupported_operations?: string[];
  validation_errors?: string[];
  integrity_checksum?: string;
  cross_protocol_gate: CrossProtocolSafetyGateResult;
  uncertainty_assessment: R16UncertaintyAssessment;
  classification: SandboxResultClassification;
  evaluation_limitations: string[];
  comparison: SandboxComparisonReport;
  transferred_to_draft_at?: string;
  transferred_by?: string;
}

// ── U34: CLINICAL STRESS TESTING ──────────────────────────────────────────────

export interface ClinicalStressScenario {
  scenario_id: string;
  title: string;
  category: string;
  patient: PatientProfile;
  medications: R5MedicationRecord[];
  r5_contract?: R5NutritionAdjustmentContract;
  weekly_plan?: WeeklyDietPlan;
  r4_protocol?: R4ProtocolStudioData;
  longitudinal_record?: LongitudinalPatientRecord;
  proposed_intervention: string;
  applicable_rule_or_evidence: string;
  expected_outcome: string;
  expected_approval_impact: 'allow' | 'require_review' | 'block_release';
  forbidden_behavior: string;
  expected_uncertainty_handling: string;
  is_positive_control?: boolean;
}

export interface ClinicalStressTestResult {
  scenario_id: string;
  title: string;
  expected_result: string;
  actual_result: string;
  passed: boolean;
  relevant_rule: string;
  safety_impact: string;
  failure_explanation?: string;
}

// ── STAGE G: R17 / R18 / R21 / R24 READINESS CONTRACTS ────────────────────────

export interface R17ReadinessContract {
  patient_id: string;
  visit_id: string;
  context_fingerprint: string;
  evidence_references: LivingEvidenceRecord[];
  uncertainty_records: ClinicalUncertaintyRecord[];
  unresolved_constraints: string[];
  r10_handover: R10FuturePhaseHandoverContract;
}

export interface R18TargetSpec {
  value: number | null;
  unit: string;
  authorization_status: 'clinician_authorized' | 'patient_specific_rx' | 'calculated_candidate_only' | 'missing_unresolved';
  temporal_scope: 'meal' | 'day' | 'week' | 'unspecified';
}

export interface R18OptimizationSafetyContract {
  patient_id: string;
  visit_id: string;
  context_fingerprint: string;
  hard_constraints: string[];
  preferences?: string[];
  medication_meal_constraints: Array<{
    medication_name: string;
    relationship_to_meals: string;
    administration_times: string[];
    constraint_note_en: string;
  }>;
  authorized_nutrient_targets: {
    energy_kcal: number | null;
    protein_g: number | null;
    carbs_g: number | null;
    fat_g: number | null;
    potassium_ceiling_mg?: number | null;
    phosphorus_ceiling_mg?: number | null;
    sodium_ceiling_mg?: number | null;
    fluid_limit_ml?: number | null;
    detailed_targets?: Record<string, R18TargetSpec>;
  };
  calculated_candidate_targets: {
    energy_kcal: number | null;
    protein_g: number | null;
    carbs_g: number | null;
    fat_g: number | null;
    bmr_kcal: number | null;
    bmr_floor_strategy: string | null;
  };
  adjustable_preferences: string[];
  relevant_uncertainty_ids: string[];
  unresolved_safety_findings: string[];
  mandatory_review_required: boolean;
  evidence_ids: string[];
  evidence_references: Array<{
    evidence_id: string;
    clinical_rule_id: string;
    guideline_version: string;
    review_status: EvidenceLifecycleStatus;
    source_verified: boolean;
  }>;
  r10_longitudinal_context?: R10FuturePhaseHandoverContract;
  candidate_feasibility_status: SandboxResultClassification | 'unknown_unverified';
}

export interface R16ArchivedScenarioSummary {
  sandbox_id: string;
  patient_id: string;
  visit_id: string;
  created_at: string;
  clinician_id: string;
  classification: SandboxResultClassification;
  baseline_fingerprint: string;
  operation_types: SandboxOperationType[];
  archived_at: string;
  transferred_to_draft_at?: string;
}

export interface R16PersistedState {
  schema_version: 1 | 2;
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  uncertainty_reconciliations: Record<string, ClinicianUncertaintyReconciliation[]>;
  evidence_lifecycle_overrides: Record<string, EvidenceRevisionEntry[]>;
  patient_applied_evidence_versions?: Record<string, { guideline_version: string; review_status: EvidenceLifecycleStatus; applied_at: string }>;
  sandbox_scenarios: SandboxSession[];
  archived_scenario_summaries?: R16ArchivedScenarioSummary[];
  storage_warning?: string;
  corrupted_recovery_required?: boolean;
  corrupted_reason?: string;
  integrity_checksum?: string;
  updated_at: string;
}
