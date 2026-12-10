/**
 * SHUDDHO R10 — Longitudinal Nutrition Intelligence & Adaptive Follow-up Contracts
 * Unified contracts for U15 (Nutrition Response Tracker), U16 (Therapeutic Phase Manager),
 * U17 (Smart Reassessment Trigger), and U22 (Adaptive Follow-up Questionnaire).
 */

import {
  ClinicalConditionId,
  DietChartMeal,
  PatientProfile,
  WeeklyDietPlan,
} from './index';
import { R4ProtocolStudioData } from './r4Protocol';
import { R5MedicationRecord } from './r5Systems';
import { R9FlexiblePrescriptionSnapshot } from './r9Affordability';
import { R9PatientRecipeRecord } from './r9RecipeIntelligence';

// ─── Stage A: Observation Provenance, Timeline & Historical Prescription Links ──

export type ObservationProvenanceSource =
  | 'clinician_measured'
  | 'laboratory_reported'
  | 'patient_reported'
  | 'imported'
  | 'calculated'
  | 'estimated'
  | 'unknown'
  | 'missing'
  | 'conflicting';

export type VerificationState =
  | 'verified'
  | 'pending_review'
  | 'unverified'
  | 'disputed';

export type ClinicalTimelineEventType =
  | 'patient_registration'
  | 'initial_consultation'
  | 'assessment'
  | 'clinical_observation'
  | 'laboratory_finding'
  | 'medication_reconciliation'
  | 'nutrition_prescription'
  | 'therapeutic_protocol'
  | 'final_prescription_revision'
  | 'followup_visit'
  | 'patient_reported_outcome'
  | 'adverse_event'
  | 'clinical_reassessment'
  | 'intervention_modification'
  | 'phase_transition';

export interface HistoricalPrescriptionLink {
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  prescription_id?: string;
  revision_id?: string;
  approved_at?: string;
  content_fingerprint?: string;
  applicable_from?: string;
  applicable_to?: string;
  is_incomplete_legacy?: boolean;
}

export interface ClinicalTimelineEvent {
  event_id: string;
  patient_id: string;
  visit_id?: string;
  prescription_link?: HistoricalPrescriptionLink;
  event_type: ClinicalTimelineEventType;
  observation_date: string; // ISO date/datetime when clinical event occurred
  recorded_at: string; // ISO datetime when entered into system
  source: ObservationProvenanceSource;
  verification_status: VerificationState;
  title_en: string;
  title_bn: string;
  summary_en: string;
  summary_bn: string;
  clinical_context?: Record<string, unknown>;
  author_identity: string;
  uncertainty_note_en?: string;
  uncertainty_note_bn?: string;
  related_domain_ids?: number[];
}

export type ResponseTrackingDomain =
  | 'anthropometry'
  | 'metabolic_glycemic'
  | 'gastrointestinal'
  | 'functional_lifestyle'
  | 'womens_health'
  | 'nutritional_therapeutic';

export interface LongitudinalObservation {
  observation_id: string;
  patient_id: string;
  visit_id: string;
  domain: ResponseTrackingDomain;
  metric_key: string; // e.g., 'weight_kg', 'fasting_glucose', 'bloating_severity'
  label_en: string;
  label_bn: string;
  value_numeric?: number | null;
  value_text?: string | null;
  unit?: string;
  original_value?: number | string | null;
  original_unit?: string;
  observation_date: string;
  recorded_at: string;
  source: ObservationProvenanceSource;
  verification_status: VerificationState;
  author_identity: string;
  measurement_context?: string; // e.g., 'fasting_8h', 'postprandial_2h', 'edema_present'
  uncertainty_note?: string;
  prescription_link?: HistoricalPrescriptionLink;
  clinical_domain_id?: number; // 1..14 functional assessment domain
}

export interface NutritionInterventionExposure {
  exposure_id: string;
  patient_id: string;
  visit_id: string;
  period_start?: string;
  period_end: string;
  prescription_link?: HistoricalPrescriptionLink;
  // Prescribed vs Actual strictly separated (B04)
  prescribed_diet_summary?: string;
  actual_reported_food_intake?: string;
  diet_adherence_pct?: number | null;
  meal_completion_pct?: number | null;
  prescribed_medications: Array<{ generic_name: string; prescribed_dose?: string; frequency?: string }>;
  actual_reported_medication_use?: string;
  medication_adherence_pct?: number | null;
  prescribed_supplements: Array<{ generic_nutrient: string; dose?: string }>;
  actual_reported_supplement_use?: string;
  supplement_adherence_pct?: number | null;
  prescribed_fasting_hours?: number | null;
  actual_completed_fasting_hours?: number | null;
  hydration_adherence_pct?: number | null;
  prescribed_exercise_summary?: string;
  actual_completed_exercise_summary?: string;
  exercise_adherence_pct?: number | null;
  food_substitutions_reported?: string[];
  adverse_effects_reported?: string[];
  practical_barriers?: string[];
  missing_reporting_fields?: string[];
  source: ObservationProvenanceSource;
  recorded_at: string;
}

// ─── Stage B: U15 N-of-1 Nutrition Response Tracker ──────────────────────────

export type LongitudinalResponseClassification =
  | 'improving'
  | 'stable'
  | 'worsening'
  | 'mixed_response'
  | 'insufficient_information'
  | 'not_comparable'
  | 'requires_clinical_reassessment';

export type ChangeDirection = 'increased' | 'decreased' | 'unchanged' | 'not_comparable';

export interface ClinicianDefinedGoal {
  metric_key: string;
  target_direction: 'increase' | 'decrease' | 'maintain_range';
  target_min?: number;
  target_max?: number;
  clinician_id: string;
  authorized_at: string;
  rationale?: string;
}

export interface NutritionResponseComparison {
  metric_key: string;
  label_en: string;
  label_bn: string;
  domain: ResponseTrackingDomain;
  unit: string;
  reference_visit_id: string;
  reference_date: string;
  current_visit_id: string;
  current_date: string;
  reference_value: number | null;
  current_value: number | null;
  absolute_change: number | null;
  percentage_change: number | null;
  elapsed_days: number | null;
  rate_per_week: number | null;
  direction: ChangeDirection;
  classification: LongitudinalResponseClassification;
  interpretation_note_en: string;
  interpretation_note_bn: string;
  threshold_source?: string;
  is_fluid_confounded?: boolean;
}

export interface InterventionResponseAssociation {
  association_id: string;
  intervention_label_en: string;
  intervention_label_bn: string;
  observed_metric_key: string;
  temporal_window_days: number | null;
  observed_pattern_en: string;
  observed_pattern_bn: string;
  possible_confounders: string[];
  evidence_tier: 'temporal_association_only';
  causality_disclaimer_en: string;
  causality_disclaimer_bn: string;
}

export interface NutritionResponseRecord {
  record_id: string;
  patient_id: string;
  visit_id: string;
  comparison_mode: 'baseline' | 'previous_followup' | 'selected_historical';
  reference_visit_id?: string;
  comparisons: NutritionResponseComparison[];
  associations: InterventionResponseAssociation[];
  overall_classification: LongitudinalResponseClassification;
  missing_observations: string[];
  generated_at: string;
}

// ─── Stage C: U22 Adaptive Follow-up Questionnaire ──────────────────────────

export type FollowUpQuestionnaireMode = 'quick' | 'standard' | 'comprehensive';

export type AdaptiveQuestionAnswerType =
  | 'yes_no'
  | 'multiple_choice'
  | 'numerical'
  | 'frequency'
  | 'severity'
  | 'date'
  | 'free_text'
  | 'unknown'
  | 'not_applicable';

export type FollowUpSectionId =
  | 'general_health'
  | 'anthropometry_labs'
  | 'medications_supplements'
  | 'diet_adherence_intake'
  | 'gi_functional_response'
  | 'fasting_hydration_activity'
  | 'condition_specific'
  | 'practical_barriers'
  | 'safety_screening'
  | 'clinician_summary';

export interface AdaptiveFollowUpQuestion {
  question_id: string;
  section: FollowUpSectionId;
  prompt_en: string;
  prompt_bn: string;
  answer_type: AdaptiveQuestionAnswerType;
  options?: Array<{ value: string; label_en: string; label_bn: string }>;
  unit?: string;
  selection_reason: string;
  source_observation?: string;
  clinical_condition_or_intervention?: string;
  safety_relevance: 'critical' | 'moderate' | 'informational';
  required: boolean;
  skip_logic?: { depends_on_question_id: string; show_when_values: string[] };
  previous_answer?: string | number | boolean | null;
  clinical_domain_id?: number; // 1..14
  manually_added?: boolean;
}

export interface AdaptiveQuestionAnswer {
  question_id: string;
  value: string | number | boolean | null;
  answer_status: 'answered' | 'unknown' | 'not_applicable' | 'skipped';
  answered_at: string;
  answered_by: string;
  note?: string;
}

export interface QuestionnaireCorrectionEntry {
  correction_id: string;
  question_id: string;
  previous_value: string | number | boolean | null;
  new_value: string | number | boolean | null;
  reason: string;
  corrected_by: string;
  corrected_at: string;
}

export interface FollowUpQuestionnaireRecord {
  record_id: string;
  patient_id: string;
  visit_id: string;
  mode: FollowUpQuestionnaireMode;
  status: 'draft' | 'partially_completed' | 'finalized';
  questions: AdaptiveFollowUpQuestion[];
  answers: Record<string, AdaptiveQuestionAnswer>;
  correction_history: QuestionnaireCorrectionEntry[];
  created_at: string;
  updated_at: string;
  finalized_at?: string;
  finalized_by?: string;
}

// ─── Stage D: U17 Smart Reassessment Trigger ────────────────────────────────

export type ReassessmentTriggerSeverity =
  | 'informational'
  | 'routine_consideration'
  | 'targeted_reassessment'
  | 'mandatory_review'
  | 'urgent_escalation';

export type ApprovalImpactLevel =
  | 'none'
  | 'review_required'
  | 'stale_prescription'
  | 'block_release';

export type ReassessmentNavigationTab =
  | 'assessment'
  | 'medications'
  | 'labs'
  | 'diet'
  | 'flexible'
  | 'protocol'
  | 'report'
  | 'followup';

export interface ReassessmentFinding {
  trigger_id: string;
  patient_id: string;
  visit_id: string;
  source_event_id?: string;
  trigger_type: string;
  clinical_explanation_en: string;
  clinical_explanation_bn: string;
  severity: ReassessmentTriggerSeverity;
  approval_impact: ApprovalImpactLevel;
  non_overridable?: boolean;
  evidence_rationale: string;
  affected_components: string[];
  recommended_action_en: string;
  recommended_action_bn: string;
  selective_domain_target?: string;
  navigation_target: ReassessmentNavigationTab;
  resolution_status: 'unresolved' | 'reviewed_mitigated' | 'clinically_justified' | 'deferred';
  resolution_rationale?: string;
  resolution_author?: string;
  resolved_at?: string;
  context_fingerprint: string;
}

// ─── Stage E: U16 Therapeutic Protocol Phase Manager ────────────────────────

export type TherapeuticPhaseType =
  | 'baseline_assessment'
  | 'initial_stabilization'
  | 'active_therapeutic_intervention'
  | 'therapeutic_progression'
  | 'reassessment'
  | 'food_reintroduction'
  | 'maintenance'
  | 'intervention_tapering'
  | 'completion'
  | 'paused'
  | 'clinically_discontinued';

export type PhaseTransitionCandidateAction =
  | 'continue_current_phase'
  | 'review_current_phase'
  | 'modify_intervention'
  | 'consider_progression'
  | 'consider_reintroduction'
  | 'consider_maintenance'
  | 'consider_pausing'
  | 'consider_discontinuation'
  | 'insufficient_information';

export interface PhaseTransitionCandidate {
  suggested_action: PhaseTransitionCandidateAction;
  suggested_next_phase?: TherapeuticPhaseType;
  rationale_en: string;
  rationale_bn: string;
  supporting_observations: string[];
  missing_evidence: string[];
  requires_clinician_authorization: true;
}

export interface PhaseTransitionHistoryEntry {
  transition_id: string;
  episode_id: string;
  previous_phase: TherapeuticPhaseType;
  new_phase: TherapeuticPhaseType;
  transition_date: string;
  clinical_justification: string;
  relevant_observation_ids: string[];
  prescription_revision_id?: string;
  clinician_identity: string;
  review_status: 'authorized' | 'reverted';
}

export interface TherapeuticEpisodeRecord {
  episode_id: string;
  patient_id: string;
  indication_en: string;
  indication_bn: string;
  template_category?:
    | 'weight_management'
    | 'gi_intervention'
    | 'food_reintroduction'
    | 'metabolic_nutrition'
    | 'therapeutic_rehabilitation'
    | 'supplement_monitoring'
    | 'custom';
  start_date: string;
  current_phase: TherapeuticPhaseType;
  historical_phases: PhaseTransitionHistoryEntry[];
  linked_revision_ids: string[];
  clinical_objectives: string[];
  monitoring_requirements: string[];
  eligibility_conditions?: string[];
  progression_criteria?: string[];
  pause_criteria?: string[];
  review_requirements?: string[];
  completion_criteria?: string[];
  latest_candidate?: PhaseTransitionCandidate;
  updated_at: string;
}

// ─── Stage F & G: Revision Integration, 14-Domain & 7-Systems Links ─────────

export interface NutritionAdjustmentCandidate {
  candidate_id: string;
  domain:
    | 'portions'
    | 'meal_distribution'
    | 'medication_timing'
    | 'hydration'
    | 'therapeutic_fasting'
    | 'food_tolerance'
    | 'adherence_barriers'
    | 'nutrient_targets'
    | 'supplement_protocol';
  title_en: string;
  title_bn: string;
  rationale_en: string;
  rationale_bn: string;
  requires_clinical_review: boolean;
  missing_info_blocker?: string;
  navigation_target: ReassessmentNavigationTab;
}

export interface ClinicalFollowUpDecision {
  decision_id: string;
  patient_id: string;
  visit_id: string;
  action:
    | 'continue_current_approved'
    | 'create_revised_draft_from_historical'
    | 'begin_targeted_reassessment'
    | 'create_new_consultation_prescription'
    | 'pause_affected_intervention'
    | 'record_decision_without_modification';
  clinician_id: string;
  clinician_interpretation: string;
  source_revision_id?: string;
  new_draft_plan_id?: string;
  decided_at: string;
}

export interface FollowUpClinicalSummary {
  visit_id: string;
  patient_id: string;
  generated_at: string;
  calculated_facts: {
    baseline_comparisons: NutritionResponseComparison[];
    previous_visit_comparisons: NutritionResponseComparison[];
    adherence_overview: {
      diet_pct: number | null;
      medication_pct: number | null;
      supplement_pct: number | null;
      fasting_hours_actual: number | null;
      exercise_pct: number | null;
    };
    active_triggers_count: number;
    urgent_triggers_count: number;
    missing_data_fields: string[];
  };
  adverse_effects_reported: string[];
  medication_changes_summary: string[];
  lab_changes_summary: string[];
  reassessment_findings: ReassessmentFinding[];
  therapeutic_phase_statuses: Array<{ episode_id: string; indication_en: string; phase: TherapeuticPhaseType }>;
  adjustment_candidates: NutritionAdjustmentCandidate[];
  clinician_decision?: ClinicalFollowUpDecision;
}

export interface FourteenDomainLongitudinalEntry {
  domain_id: number;
  domain_name_en: string;
  domain_name_bn: string;
  status: 'observed_data' | 'no_followup_data';
  observation_ids: string[];
  summary_note_en: string;
  uncertainty_note?: string;
}

export interface SevenSystemsLongitudinalLink {
  system_id:
    | 'assimilation'
    | 'defense_repair'
    | 'energy'
    | 'biotransformation'
    | 'transport'
    | 'communication'
    | 'structural_integrity';
  atm_role: 'antecedent' | 'trigger' | 'mediator' | 'observation';
  observation_id: string;
  intervention_id?: string;
  evidence_classification: 'observation' | 'association' | 'candidate_hypothesis';
  timestamp: string;
  provenance: ObservationProvenanceSource;
  note_en: string;
}

// ─── Stage A02 / K01: Unified Patient Longitudinal Container & Future Handover ─

export interface FollowUpVisitRecord {
  visit_id: string;
  patient_id: string;
  visit_date: string;
  recorded_at: string;
  visit_type: 'baseline' | 'routine_followup' | 'targeted_reassessment' | 'urgent_review';
  linked_prescription?: HistoricalPrescriptionLink;
  observation_ids: string[];
  exposure_id?: string;
  questionnaire_record_id?: string;
  response_record_id?: string;
  trigger_ids: string[];
  decision?: ClinicalFollowUpDecision;
  clinician_notes?: string;
}

export interface AuthorizedPatientProgressReport {
  report_id: string;
  patient_id: string;
  visit_id: string;
  clinician_id: string;
  clinician_name: string;
  approved_at: string;
  approved_next_steps_en: string[];
  approved_next_steps_bn: string[];
  progress_highlights_en: string[];
  progress_highlights_bn: string[];
  monitoring_instructions_en: string;
  monitoring_instructions_bn: string;
  integrity_checksum: string;
}

export interface LongitudinalPatientRecord {
  /** Patient-reported food response history. Stored in existing R10 record, never a diagnosis. */
  ici_food_responses?: import('../engine/p2/iciAdaptiveResponse').ICIFoodResponse[];
  /** Prior exposure revisions displaced by a correction; review-only, never an active order. */
  ici_archived_exposures?: NutritionInterventionExposure[];
  schema_version: 1;
  patient_id: string;
  baseline_established: boolean;
  baseline_visit_id?: string;
  baseline_date?: string;
  timeline_events: ClinicalTimelineEvent[];
  followup_visits: FollowUpVisitRecord[];
  observations: LongitudinalObservation[];
  exposures: NutritionInterventionExposure[];
  questionnaires: FollowUpQuestionnaireRecord[];
  archived_questionnaires?: FollowUpQuestionnaireRecord[];
  responses: NutritionResponseRecord[];
  reassessment_findings: ReassessmentFinding[];
  therapeutic_episodes: TherapeuticEpisodeRecord[];
  clinician_goals: ClinicianDefinedGoal[];
  authorized_progress_reports?: AuthorizedPatientProgressReport[];
  domain_14_map?: FourteenDomainLongitudinalEntry[];
  systems_7_links?: SevenSystemsLongitudinalLink[];
  corruption_detected?: boolean;
  updated_at: string;
}

export interface R10FuturePhaseHandoverContract {
  patient_id: string;
  schema_version: 1;
  r16_safety_uncertainty: {
    unresolved_reviews: ReassessmentFinding[];
    historical_adverse_events: string[];
    missing_or_uncertain_observations: string[];
  };
  r17_nutrient_exposure: {
    exposures: NutritionInterventionExposure[];
    confirmed_conditions: ClinicalConditionId[];
    active_medications: R5MedicationRecord[];
  };
  r18_optimization_inputs: {
    diet_adherence_pct: number | null;
    practical_barriers: string[];
    food_substitutions_reported: string[];
    clinician_goals: ClinicianDefinedGoal[];
  };
  r21_temporal_timeline: {
    events: ClinicalTimelineEvent[];
    prescription_links: HistoricalPrescriptionLink[];
  };
  r24_response_patterns: {
    responses: NutritionResponseRecord[];
    associations: InterventionResponseAssociation[];
  };
}
