/**
 * SHUDDHO Clinical Functional Nutrition Platform
 * Phase R5: Advanced Functional Nutrition Assessment & Systems Intelligence Contracts
 * 
 * Defines core contracts for:
 * 1. Life-Stage First Population Model & Clinical Contexts
 * 2. Optional Overlapping Clinical Pathways Registry (16+ domains)
 * 3. 7-Domain Functional Medicine Matrix & ATM (Antecedents, Triggers, Mediators)
 * 4. Deterministic Interconnected Systems Network (Nodes & Typed Edges)
 * 5. Structured Running Medication Entry & Reconciliation
 * 6. Insulin-Aware Nutrition Regimen & Carbohydrate Synchronization
 * 7. Comprehensive Medication-Nutrition Interaction Rules & Psychiatric Nutrition
 * 8. Multimorbidity Conflict Priority Resolution Layer
 * 9. R4 Integration Adapter & Stale Section Invalidation Contracts
 */

import { PopulationGroup } from './index';

// ── 1. Population Model — Life Stage First ──────────────────────────
export type LifeStage =
  | 'infant'          // 0 - 1 year
  | 'child'           // 1 - 12 years
  | 'adolescent'      // 12 - 18 years
  | 'adult'           // 18 - 64 years
  | 'older_adult'     // 65+ years (geriatric context)
  | 'not_yet_assessed';

export interface PregnancyModifier {
  active: boolean;
  trimester?: 1 | 2 | 3;
  gestational_age_weeks?: number;
  expected_due_date?: string;
  is_high_risk?: boolean;
}

export interface LactationModifier {
  active: boolean;
  stage?: '<6m' | '>6m';
  exclusive_breastfeeding?: boolean;
  postpartum_months?: number;
}

export type ClinicalContextFlag =
  | 'oncology'
  | 'renal_disease'
  | 'malnutrition_risk'
  | 'specialized_feeding'
  | 'frailty'
  | 'disability_functional_limitation'
  | 'bariatric_history'
  | 'eating_disorder_history';

export interface R5PopulationProfile {
  life_stage: LifeStage;
  age?: number;               // Explicitly optional! Never assumed 0 when unentered.
  is_age_unentered: boolean;  // True when user has not recorded age
  sex?: 'male' | 'female' | 'other' | 'unentered';
  pregnancy?: PregnancyModifier;
  lactation?: LactationModifier;
  clinical_contexts: ClinicalContextFlag[];
  historical_population_group?: PopulationGroup; // Backwards compatibility anchor
}

// ── 2. Optional Overlapping Clinical Pathways (16+ Domains) ─────────
export type ExpandedClinicalPathwayId =
  | 'metabolic_endocrine'                 // T2D, IR, Thyroid, PCOS, Metabolic Syndrome
  | 'gastrointestinal_hepatobiliary'      // GERD, SIBO, IBD, IBS, NAFLD, Cirrhosis
  | 'cardiovascular'                      // Hypertension, Dyslipidemia, CAD, Atherosclerosis
  | 'renal_electrolyte'                   // CKD 1-5, Hemodialysis, Proteinuria, Nephrotic
  | 'oncology'                            // Solid tumors, Hematologic, Chemotherapy support
  | 'underweight_malnutrition'            // Involuntary weight loss, Sarcopenia, Micronutrient deficiency
  | 'surgical_postoperative'              // Pre/Post-op, Bariatric, Resection, Stoma
  | 'critical_care_specialized_feeding'   // TPN, PPN, Enteral PEG/NG, Dysphagia, NPO
  | 'mental_health_neuropsychiatric'      // Major Depression, Anxiety, Bipolar, Schizophrenia
  | 'neurological_neurodevelopmental'     // Epilepsy, Migraine, Parkinson's, ADHD, Autism
  | 'autoimmune_inflammatory'             // RA, Hashimoto's, Lupus, Celiac, Chronic Inflammation
  | 'reproductive_hormonal'               // Infertility, Menopause, Endometriosis, Andropause
  | 'musculoskeletal_bone'                // Osteoporosis, Osteoarthritis, Gout, Chronic Pain
  | 'dermatological_skin'                 // Eczema, Psoriasis, Acne, Wound Healing
  | 'feeding_swallowing_rehabilitation'   // Mechanical Dysphagia, Oral Aversion, Stroke Rehab
  | 'other_multimorbidity';               // Complex multi-system intersecting conditions

export type R5ClinicalPathwayId = ExpandedClinicalPathwayId;

export type ClinicalPathwayCategory =
  | 'Metabolic & Organ Systems'
  | 'Immune & Inflammatory'
  | 'Neuropsychiatric & Brain'
  | 'Surgical & Acute Care'
  | 'Life Span & Musculoskeletal';

export type PathwaySelectionState =
  | 'NOT_ASSESSED'
  | 'NO_KNOWN_PATHWAY'
  | 'PATHWAYS_SELECTED';

export interface ClinicalPathwayMetadata {
  id: ExpandedClinicalPathwayId;
  category: ClinicalPathwayCategory;
  title_en: string;
  title_bn: string;
  description_en: string;
  description_bn: string;
  icon_name: string;
  relevant_conditions_map: string[];
}

export interface PatientPathwayState {
  status: PathwaySelectionState;
  selected_pathways: ExpandedClinicalPathwayId[];
  notes?: string;
  assessed_at?: string;
}

// ── 3. 7-Domain Functional Medicine Matrix & ATM Model ──────────────
export type FunctionalMatrixDomain =
  | 'assimilation'             // Digestion, Absorption, Microbiome, GI barrier
  | 'defense_repair'           // Immune, Inflammation, Infection, Food reactions
  | 'energy'                   // Mitochondria, Oxidation-Reduction, Satiety/Energy
  | 'biotransformation'        // Liver Phase I/II, Toxicity, Elimination
  | 'transport'                // Cardiovascular, Lymphatic, Endothelial, Fluid
  | 'communication'            // Endocrine, Neurotransmitters, Cytokines
  | 'structural_integrity';    // Cell membranes, Musculoskeletal, Connective tissue

export type ATMType =
  | 'antecedent'               // Genetic, family, or historical predisposing factor
  | 'trigger'                  // Initiating acute event or circumstance
  | 'mediator';                // Factors perpetuating the observed dysfunction

export type FunctionalConfidenceClassification =
  | 'OBSERVED'
  | 'PATIENT_REPORTED'
  | 'LAB_SUPPORTED'
  | 'CLINICIAN_VERIFIED'
  | 'PLAUSIBLE_HYPOTHESIS'
  | 'INSUFFICIENT_EVIDENCE'
  | 'confirmed_clinical'
  | 'patient_reported'
  | 'lab_supported'
  | 'clinician_verified'
  | 'plausible_hypothesis'
  | 'insufficient_evidence';

export interface FunctionalObservation {
  id: string;
  observation_id?: string;
  patient_id?: string;
  domain: FunctionalMatrixDomain;
  clinical_domain?: string;
  atm_type?: ATMType;
  observation_type?: 'symptom' | 'biomarker' | 'anthropometric' | 'dietary' | 'medication_impact' | 'lifestyle' | 'pathway_context';
  title_en: string;
  title_bn: string;
  description_en: string;
  description_bn: string;
  confidence_status: FunctionalConfidenceClassification;
  evidence_source: string;
  source_type: 'intake_self_report' | 'clinical_history' | 'biomarker_lab' | 'functional_assessment' | 'clinician_evaluation';
  supporting_data?: any;
  clinician_verified: boolean;
  related_systems?: FunctionalMatrixDomain[];
  potential_nutrition_implication?: string;
  visit_id?: string;
  recorded_at: string;
}

// ── 4. Deterministic Interconnected Systems Network Engine ──────────
export type SystemsNodeType =
  | 'PatientObservation'
  | 'FunctionalSystem'
  | 'ClinicalCondition'
  | 'MedicationExposure'
  | 'NutrientExposure'
  | 'LifestyleFactor'
  | 'LaboratoryObservation'
  | 'ClinicalHypothesis'
  | 'SafetyConstraint'
  | 'InterventionCandidate';

export type SystemsEdgeRelation =
  | 'ASSOCIATED_WITH'
  | 'MAY_CONTRIBUTE_TO'
  | 'MAY_MODIFY'
  | 'INTERACTS_WITH'
  | 'REQUIRES_REVIEW'
  | 'CONTRAINDICATES'
  | 'SUPPORTED_BY'
  | 'CONFLICTS_WITH';

export interface SystemsNetworkNode {
  id: string;
  type: SystemsNodeType;
  label_en: string;
  label_bn: string;
  functional_domains: FunctionalMatrixDomain[];
  confidence: 'verified_fact' | 'patient_reported' | 'hypothesis' | 'unconfirmed';
  data_payload?: Record<string, any>;
}

export interface SystemsNetworkEdge {
  id: string;
  source_node_id: string;
  target_node_id: string;
  relationship: SystemsEdgeRelation;
  clinical_relevance: 'critical_safety' | 'high_priority' | 'moderate' | 'exploratory';
  evidence_citation: string;
  rationale_en: string;
  rationale_bn: string;
  uncertainty_flag: boolean;
  applicable_population?: string;
  last_evaluated: string;
}

export interface SystemsNetworkGraph {
  nodes: SystemsNetworkNode[];
  edges: SystemsNetworkEdge[];
  evaluated_at: string;
  active_conflicts_count: number;
  unresolved_hypotheses_count: number;
}

// ── 5. Structured Running Medication Entry & Reconciliation ─────────
export type R5MedicationStatus =
  | 'active'
  | 'discontinued'
  | 'historical'
  | 'completed'
  | 'held'
  | 'draft_candidate'
  | 'unknown';

export type R5RuleCoverageStatus =
  | 'fully_covered'
  | 'partially_covered'
  | 'identity_only'
  | 'rules_unavailable';

export interface R5MedicationRecord {
  id: string;
  brand_name?: string;
  generic_name: string;
  manufacturer?: string;
  formulation?: string;              // e.g. "Tablet", "Capsule", "Injection"
  product_strength?: string;         // e.g. "500 mg", "10 mg/5 mL"
  prescribed_dose?: string;          // e.g. "500 mg" or "2 tablets"
  dose_unit?: string;                // e.g. "mg", "units", "tablets"
  frequency?: string;                // e.g. "Twice Daily", "With breakfast"
  route: string;                     // e.g. "Oral", "Subcutaneous"
  administration_times: string[];    // e.g. ["08:00", "20:00"]
  is_timing_unknown: boolean;
  relationship_to_meals: 'with_meal' | 'before_meal_empty_stomach' | 'after_meal' | 'independent_of_meals' | 'bedtime' | 'unknown';
  indication?: string;
  start_date?: string;
  stop_date?: string;
  is_prn: boolean;                   // Pro re nata / As-needed
  is_historical?: boolean;           // Past/completed medication course
  duration?: string;                 // e.g. "14 days", "1 month"
  duration_bn?: string;              // e.g. "১৪ দিন"
  duration_weeks?: number;
  prescriber_instructions?: string;
  dose_titration_history?: string;
  adherence_status?: 'adherent' | 'intermittent_misses' | 'severe_nonadherence' | 'unknown';
  adverse_effects_reported?: string[];
  verification_status: 'patient_reported' | 'clinician_verified' | 'prescription_documented' | 'unverified';
  status: R5MedicationStatus;
  rule_coverage: R5RuleCoverageStatus;
  source: 'intake_staged' | 'clinician_entry' | 'legacy_record';
  verified_by?: string;
  verified_at?: string;
  notes?: string;
  // R9.1 Unified Reconciliation & Multi-Insulin Metadata
  active_ingredients?: string[];
  is_combination_product?: boolean;
  insulin_class?: 'basal' | 'bolus_rapid' | 'bolus_regular' | 'nph' | 'premixed' | 'pump_rapid' | 'unknown';
  meal_timing_instruction?: string;
  prescribed_units?: number;
  total_daily_units?: number;
  requires_reconciliation?: boolean;
  reconciliation_notes?: string[];
}

// ── 6. Insulin-Aware Nutrition Regimen ──────────────────────────────
export type InsulinRegimenType =
  | 'basal_only'
  | 'nph_only'
  | 'rapid_acting_mealtime'
  | 'regular_insulin'
  | 'nph_intermediate'
  | 'premixed_fixed_ratio'
  | 'basal_plus_regular'
  | 'nph_plus_rapid'
  | 'nph_plus_regular'
  | 'basal_bolus_multiple_daily_injections'
  | 'fixed_dose_mealtime'
  | 'flexible_carb_ratio_bolus'
  | 'continuous_subcutaneous_insulin_pump'
  | 'automated_insulin_delivery'
  | 'mixed_unknown_requires_reconciliation';

export interface IndividualInsulinExposure {
  record_id: string;
  formulation_name: string;
  generic_name: string;
  brand_name?: string;
  insulin_class: 'basal' | 'bolus_rapid' | 'bolus_regular' | 'nph' | 'premixed' | 'pump_rapid' | 'unknown';
  administration_times: string[];
  is_timing_unknown: boolean;
  prescribed_dose?: string;
  prescribed_units?: number;
  frequency?: string;
  relationship_to_meals: R5MedicationRecord['relationship_to_meals'];
  timing_relative_to_meal: 'immediate_pre_meal' | '15_min_pre_meal' | '30_min_pre_meal' | 'post_meal' | 'bedtime' | 'unknown';
  verification_status: R5MedicationRecord['verification_status'];
  unknown_formulation: boolean;
}

export interface InsulinAdministrationEvent {
  record_id: string;
  formulation_name: string;
  insulin_class: IndividualInsulinExposure['insulin_class'];
  time: string;
  is_timing_unknown: boolean;
  meal_slot_hint?: 'breakfast' | 'lunch' | 'dinner' | 'bedtime' | 'unspecified';
  prescribed_units?: number;
}

export type DiabetesMedicationClass =
  | 'insulin'
  | 'sulfonylurea'
  | 'meglitinide'
  | 'sglt2_inhibitor'
  | 'glp1_agonist'
  | 'dual_gip_glp1_agonist'
  | 'dpp4_inhibitor'
  | 'biguanide_metformin'
  | 'thiazolidinedione'
  | 'alpha_glucosidase_inhibitor';

export interface CombinedMedicationMetabolicRisk {
  active_classes: DiabetesMedicationClass[];
  active_agents: Array<{
    record_id: string;
    ingredient: string;
    drug_class: DiabetesMedicationClass;
    source_drug_name: string;
    verification_status: R5MedicationRecord['verification_status'];
  }>;
  hypoglycemia_risk_tier: 'none' | 'low' | 'moderate' | 'high' | 'critical';
  ketoacidosis_euglycemic_risk: boolean;
  hydration_requirement_increase: boolean;
  gi_appetite_suppression_risk: boolean;
  fluid_retention_caution: boolean;
  agi_sucrose_rescue_warning: boolean;
  meal_carbohydrate_consistency_required: boolean;
  prolonged_fasting_contraindicated: boolean;
  clinical_coordination_required: boolean;
  combination_agents_decomposed: Array<{
    record_id: string;
    brand_or_generic: string;
    ingredients: string[];
  }>;
  guidance_en: string[];
  guidance_bn: string[];
}

export interface InsulinRegimenContext {
  active: boolean;
  regimen_type: InsulinRegimenType;
  formulation_name: string;           // Summary label preserving all products
  prescribed_units?: number;
  administration_time?: string;
  timing_relative_to_meal?: 'immediate_pre_meal' | '15_min_pre_meal' | '30_min_pre_meal' | 'post_meal' | 'bedtime' | 'unknown';
  is_fixed_meal_dosing: boolean;
  prescriber_icr?: number;            // Insulin-to-Carb Ratio (1 unit per X grams carb) - NEVER INVENTED!
  prescriber_isf?: number;            // Insulin Sensitivity Factor (1 unit lowers BG by X mg/dL)
  cgm_smbg_available: boolean;
  hypoglycemia_history_past_month: boolean;
  fast_acting_carbs_mandate: boolean; // Mandates 15-20g rapid glucose on hand
  required_action_summary_en: string;
  required_action_summary_bn: string;
  // R9.1 Multiple Insulin Exposure Fidelity
  insulin_products?: IndividualInsulinExposure[];
  administration_events?: InsulinAdministrationEvent[];
  unknown_formulation_detected?: boolean;
  unknown_timing_detected?: boolean;
  requires_clinical_reconciliation?: boolean;
  fasting_contraindicated?: boolean;
  carbohydrate_consistency_mandate?: boolean;
  prescriber_coordination_required?: boolean;
  glucose_monitoring_cadence?: string;
}

// ── 7. Comprehensive Medication-Nutrition Interaction Rules ────────
export type DrugNutritionSeverity =
  | 'critical_hard_stop'
  | 'high_clinical_review'
  | 'moderate_caution'
  | 'monitoring_advisory';

export interface MedicationNutritionRule {
  rule_id: string;
  drug_category: 'diabetes_endocrine' | 'cardiovascular_renal' | 'psychiatric_neurological' | 'gastrointestinal' | 'antimicrobial_immune' | 'oncology_metabolic';
  generic_patterns: string[];
  severity: DrugNutritionSeverity;
  affected_nutrient_ids?: string[];
  interaction_mechanism?: string;
  route_applicability?: string[];
  timing_requirements?: string;
  relevant_lab_markers?: string[];
  evidence_grade?: 'A' | 'B' | 'C' | 'D';
  rule_version?: string;
  evidence_id?: string;
  trigger_criteria_en: string;
  trigger_criteria_bn: string;
  nutritional_consequence_en: string;
  nutritional_consequence_bn: string;
  mechanism_rationale_en: string;
  mechanism_rationale_bn: string;
  evidence_source: string;
  revision_date: string;
  required_action_en: string;
  required_action_bn: string;
  title_en: string;
  title_bn: string;
}

export interface DrugNutrientFinding {
  rule_id: string;
  drug_name: string;
  severity: DrugNutritionSeverity;
  title_en: string;
  title_bn: string;
  rationale_en: string;
  rationale_bn: string;
  required_action_en: string;
  required_action_bn: string;
  evidence_source: string;
  affected_nutrients: string[];
  affected_nutrient_ids?: string[];
  relevant_lab_markers?: string[];
  relevant_labs_status?: 'missing' | 'normal' | 'borderline_or_low' | 'elevated' | 'not_applicable';
  intervention_state?:
    | 'monitoring_consideration'
    | 'lab_supported_abnormality'
    | 'candidate_intervention'
    | 'clinician_approved'
    | 'contraindicated'
    | 'historical_only';
  monitoring_indication?: string;
  evidence_grade?: 'A' | 'B' | 'C' | 'D';
  evidence_id?: string;
  rule_version?: string;
  drug_status?: R5MedicationStatus;
  source_verification_status?: R5MedicationRecord['verification_status'];
  route?: string;
  is_active_administration?: boolean;
}

// ── 8. Multimorbidity Conflict Priority Resolution ──────────────────
export interface CompetingRecommendation {
  source_condition: string;
  recommendation_en: string;
  recommendation_bn: string;
  nutrient_parameter: string;
  priority_weight: number;
}

export interface MultimorbidityConflictResolution {
  conflict_id: string;
  parameter: string;                  // e.g. "potassium", "fluid", "carbohydrate", "fiber"
  competing_conditions: string[];
  competing_recommendations: CompetingRecommendation[];
  resolved_priority_recommendation_en: string;
  resolved_priority_recommendation_bn: string;
  clinical_decision_rationale_en: string;
  clinical_decision_rationale_bn: string;
  requires_clinician_verification: boolean;
  hard_safety_boundary_en?: string;
  hard_safety_boundary_bn?: string;
}

// ── 9. R4/R5 Handoff & Invalidation Contract ────────────────────────
export type R4SectionId =
  | 'lifestyle'
  | 'exercise'
  | 'sleep'
  | 'hydration'
  | 'supplements'
  | 'chronotherapy';

export interface R4StaleSectionNotification {
  section: R4SectionId;
  reason_en: string;
  reason_bn: string;
  invalidated_by: 'medication_change' | 'pathway_change' | 'vital_or_lab_change' | 'fluid_prescription_change';
  requires_reapproval: boolean;
}

export interface R5ClinicalContextPayload {
  population: R5PopulationProfile;
  pathways: PatientPathwayState;
  functional_findings: FunctionalObservation[];
  medications: R5MedicationRecord[];
  insulin_context: InsulinRegimenContext;
  dni_findings: DrugNutrientFinding[];
  multimorbidity_resolutions: MultimorbidityConflictResolution[];
  systems_graph: SystemsNetworkGraph;
  stale_r4_sections: R4StaleSectionNotification[];
  generated_at: string;
}

// ── 10. Nutrition Adjustment Contract (R5 Intelligence → Diet Engine) ─
export type MealCarbohydrateTargetProvenance =
  | 'clinician_approved'
  | 'prescriber_documented'
  | 'evidence_based_estimate'
  | 'unconfirmed_candidate'
  | 'missing_required_info';

export interface MealCarbohydrateTargetSpec {
  meal_slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner';
  target_carbs_g?: number;
  min_carbs_g?: number;
  max_carbs_g?: number;
  required_meal_occasion: boolean;
  clinically_indicated_snack?: boolean;
  timing_constraint_hhmm?: string;
  linked_administration_event_ids?: string[];
  provenance: MealCarbohydrateTargetProvenance;
  rationale_en: string;
  requires_reconciliation?: boolean;
}

export interface R5NutritionAdjustmentContract {
  patient_id: string;
  clinical_pathway_ids: string[];
  nutrient_constraints: {
    potassium_mg_max?: number;
    potassium_mg_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    potassium_mg_max_authorized_by?: string;
    potassium_mg_max_authorized_at?: string;
    sodium_mg_max?: number;
    sodium_mg_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    sodium_mg_max_authorized_by?: string;
    sodium_mg_max_authorized_at?: string;
    phosphorus_mg_max?: number;
    phosphorus_mg_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    phosphorus_mg_max_authorized_by?: string;
    phosphorus_mg_max_authorized_at?: string;
    protein_g_per_kg?: number;
    fluid_ml_max?: number;
    fluid_ml_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    fluid_ml_max_authorized_by?: string;
    fluid_ml_max_authorized_at?: string;
    carbohydrate_g_max?: number;
    carbohydrate_g_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    protein_g_per_kg_max?: number;
    protein_g_per_kg_max_provenance?: 'clinician_approved' | 'prescriber_documented' | 'evidence_based_estimate';
    carbohydrate_consistency_required: boolean;
  };
  meal_carbohydrate_targets?: Partial<Record<'breakfast' | 'lunch' | 'evening_snack' | 'dinner', MealCarbohydrateTargetSpec>>;
  meal_target_reconciliation_required?: boolean;
  glucose_monitoring_requirements_en?: string[];
  hypoglycemia_precautions_en?: string[];
  prescriber_defined_constraints_en?: string[];
  acute_escalation?: {
    required: boolean;
    trigger?: string;
    message_en: string;
    message_bn: string;
    priority: 'CRITICAL_URGENT' | 'HIGH_REVIEW';
    block_release: boolean;
  };
  clinical_review_flags?: {
    parameter: string;
    flag: 'CLINICAL_REVIEW_REQUIRED' | 'RISK_FLAG' | 'NUTRITION_ADJUSTMENT_CANDIDATE' | 'CLINICIAN_APPROVED_TARGET' | 'HARD_CONTRAINDICATION';
    rationale_en: string;
    rationale_bn: string;
    evidence_status?: string;
  }[];
  adjustment_candidates?: Array<{
    id: string;
    triggering_source: string;
    clinical_rationale: string;
    relevant_functional_systems: string[];
    evidence_status: string;
    proposed_adjustment: string;
    clinician_review_required: boolean;
    affected_diet_components: string[];
  }>;
  absolute_contraindications: {
    food_id?: string;
    food_name_bn: string;
    food_name_en?: string;
    reason_bn: string;
    reason_en?: string;
    priority_level: number;
  }[];
  conditional_cautions: {
    food_id?: string;
    food_name_bn: string;
    food_name_en?: string;
    guideline_bn: string;
    guideline_en?: string;
  }[];
  meal_schedule_rules: {
    timing_buffers: {
      id?: string;
      trigger_event: string;
      target_event?: string;
      buffer_hours: number;
      buffer_minutes?: number;
      severity?: 'critical' | 'high' | 'moderate';
      description: string;
      description_bn?: string;
    }[];
    fasting_eligible: boolean;
    fasting_contraindication_reasons: string[];
    default_fasting_schedule?: '12_12' | '14_10' | '16_8' | 'none';
  };
  reconciled_medications?: {
    active_count: number;
    unverified_count: number;
    legacy_fallback_used: boolean;
    missing_reconciliation_items: string[];
    decomposed_ingredients: string[];
  };
  insulin_regimen?: InsulinRegimenContext;
  diabetes_medications_risk?: CombinedMedicationMetabolicRisk;
  lab_safety_context?: {
    potassium_state: 'available_verified' | 'available_unverified' | 'conflicting' | 'invalid' | 'pending' | 'unavailable';
    serum_potassium_mmol_l?: number;
    egfr_state: 'available_verified' | 'available_unverified' | 'clinically_ineligible' | 'conflicting' | 'invalid' | 'pending' | 'unavailable' | 'review_required';
    egfr_source: 'reported' | 'calculated' | 'unavailable';
    reported_egfr_ml_min?: number;
    calculated_egfr_ml_min?: number;
  };
  provenance: {
    generated_at: string;
    engine_version: string;
  };
}

// ── 11. Unified Chronological Prescription Schedule Contract ──────────
export type PrescriptionScheduleItemType = 'MEDICATION' | 'SUPPLEMENT';

export type ScheduleMealRelationship =
  | 'BEFORE_MEAL'
  | 'WITH_MEAL'
  | 'AFTER_MEAL'
  | 'EMPTY_STOMACH'
  | 'INDEPENDENT'
  | 'BEDTIME'
  | 'UNKNOWN';

export interface PrescriptionScheduleItem {
  id: string;
  time_slot_bn: string;        // e.g. "সকালের নাস্তার পূর্বে (খালি পেটে)", "দুপুরের খাবারের পর"
  time_slot_en: string;        // e.g. "Before Breakfast (Empty Stomach)", "After Lunch"
  type: PrescriptionScheduleItemType;
  brand_name: string;          // e.g. "Seclo 20", "Magnesium Glycinate"
  generic_name: string;        // e.g. "Omeprazole", "Magnesium"
  dosage_and_quantity: string; // e.g. "20 mg (১টি ক্যাপসুল)", "200 mg (২টি ট্যাবলেট)"
  duration: string;            // e.g. "১৪ দিন", "১ মাস", "চলবে (Ongoing)"
  clinical_instructions_bn: string;
  clinical_instructions_en: string;
  meal_relationship: ScheduleMealRelationship;
  approval_status: 'APPROVED' | 'DRAFT_CANDIDATE' | 'REQUIRES_REVIEW';
  actual_time?: string;        // e.g. "08:30" or "UNKNOWN"
  is_prn?: boolean;            // As-needed
  source_id?: string;          // Medication / Supplement record ID
  source_type?: 'medication' | 'supplement';
  verification_status?: string;
}

export interface UnifiedPrescriptionSchedule {
  patient_id: string;
  items: PrescriptionScheduleItem[];
  clinician_signoff?: {
    clinician_name: string;
    license_number?: string;
    approved_at: string;
  };
  generated_at: string;
}

// ── 12. 7-Food-Group Traffic Light Guide Contract ─────────────────────
export type SevenFoodGroupCategory =
  | 'grains_carbs'       // 1. শস্য ও কার্বোহাইড্রেট
  | 'proteins'           // 2. প্রোটিন
  | 'vegetables'         // 3. শাকসবজি
  | 'fruits'             // 4. ফলমূল
  | 'fats_oils'          // 5. ফ্যাট ও তেল
  | 'dairy_probiotics'   // 6. দুগ্ধজাত ও প্রোবায়োটিক
  | 'spices_beverages';  // 7. মশলা ও পানীয়

export interface FoodGuideEntry {
  food_id: string;
  name_bn: string;
  name_en: string;
  household_measure_bn?: string;
  household_measure_en?: string;
  guidance_bn?: string;
  guidance_en?: string;
}

export interface SevenFoodGroupSection {
  group_id: SevenFoodGroupCategory;
  title_bn: string;
  title_en: string;
  green: FoodGuideEntry[];
  yellow: FoodGuideEntry[];
  red: FoodGuideEntry[];
}

export interface StructuredTrafficLightGuide {
  groups: SevenFoodGroupSection[];
  total_green: number;
  total_yellow: number;
  total_red: number;
  unclassified_queue?: FoodGuideEntry[];
  generated_at: string;
}

