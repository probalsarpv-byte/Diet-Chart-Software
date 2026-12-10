/**
 * SHUDDHO Phase R9.1-E Part 2 — Centralized Final Patient Prescription & Versioned Governance (W16, W17, W18)
 *
 * Clinical & Governance Guarantees:
 * - Single centralized Final Patient Prescription output inside Report Hub (Patient Mode U21).
 * - Unifies ONLY clinically verified / approved artifacts across Structured Diet Plan, Flexible Food
 *   Selection Guide, Personalized Recipes, Reconciled Medication Schedule, Protocol Studio (Exercise,
 *   Sleep/Circadian, Hydration, Supplements or explicit Reviewed-Not-Indicated), Menstrual Cycle-Aware
 *   Guidance (with honest uncertainty), Fasting & Stop Criteria, and Cross-Protocol Safety Verification.
 * - Deterministic context fingerprint binds approved release strictly to active `(patient_id, visit_id)`,
 *   medications, R5 clinical contract, diet/flexible signatures, and protocol studio version.
 * - Any clinical context drift (medication, allergy, visit, diet, protocol change) invalidates stale release.
 */

import { PatientProfile, WeeklyDietPlan } from '../../types';
import { R4ProtocolStudioData } from '../../types/r4Protocol';
import { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from '../../types/r9Affordability';
import { R9PatientRecipeRecord } from '../../types/r9RecipeIntelligence';
import { computeDietChartSignature } from '../r9/personalizedRecipeIntelligence';
import { computeFlexibleSnapshotContentFingerprint } from '../r9/affordabilityOptimizer';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { evaluateCrossProtocolSafetyGate, CrossProtocolSafetyGateResult } from './crossProtocolSafetyGate';
import { evaluateMenstrualCycleNutritionContext } from './menstrualCycleEngine';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type { EvidenceRevisionEntry, R16UncertaintyAssessment } from '../../types/r16SafetyIntelligence';
import { loadLivingEvidenceRegistry } from '../r16/livingEvidenceEngine';
import { populationInputProblems, prescriptionStructureProblems, authorizedFinalActor, validPatientProjection, canonicalClinicalJSON, matchesScope } from '../clinicalCorrection/ca0407Safety';
import { stageStorage, recoveryRequired } from '../consolidated/verifiedStorage';

export interface FinalApprovalStorageAdapter {
  getItem<T = any>(key: string): T | null;
  setItem(key: string, value: any): boolean;
  removeItem(key: string): boolean | void;
}

export const FINAL_APPROVAL_STORAGE_PREFIX = 'shuddho_final_approval_';
export const FINAL_APPROVAL_REVISIONS_PREFIX = 'shuddho_final_approval_revisions_';

export function getFinalApprovalSnapshotKey(patientId: string, visitId: string): string {
  return `${FINAL_APPROVAL_STORAGE_PREFIX}${patientId}_${visitId || 'default_visit'}`;
}

export function getFinalApprovalRevisionsKey(patientId: string, visitId: string): string {
  return `${FINAL_APPROVAL_REVISIONS_PREFIX}${patientId}_${visitId || 'default_visit'}`;
}

export interface FinalPrescriptionSnapshot {
  snapshot_id: string;
  revision_id?: string;
  schema_version: 1;
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  prescription_id?: string;
  prescription_mode: 'structured' | 'flexible' | 'hybrid';
  approved_by: string;
  approved_by_name: string;
  approved_by_role?: string;
  approved_by_license?: string;
  approved_at: string;
  approval_notes?: string;
  approval_fingerprint: string;
  approved_content_fingerprint?: string;
  integrity_checksum: string;
  weekly_diet_plan: WeeklyDietPlan | null;
  flexible_prescription: R9FlexiblePrescriptionSnapshot | null;
  r4_protocol: R4ProtocolStudioData | null;
  medications: R5MedicationRecord[];
  approved_recipes: R9PatientRecipeRecord[];
  patient_projection: any | null;
  final_package: FinalPatientPrescriptionPackage;
}

export interface FinalPrescriptionArtifactVersions {
  patient_id: string;
  visit_id: string;
  diet_plan_id?: string;
  diet_plan_version?: number;
  diet_plan_status?: string;
  flexible_prescription_id?: string;
  flexible_prescription_version?: number;
  r4_protocol_version?: number;
  r4_protocol_status?: string;
  r4_reviewed_not_indicated?: boolean;
  approved_recipes_count: number;
  active_medications_count: number;
  prescription_mode: 'structured' | 'flexible' | 'hybrid';
}

export interface FinalPatientPrescriptionPackage {
  package_id: string;
  generated_at: string;
  patient_id: string;
  visit_id: string;
  prescription_mode: 'structured' | 'flexible' | 'hybrid';
  context_fingerprint: string;
  is_ready_for_patient_release: boolean;
  blocking_reasons_en: string[];
  blocking_reasons_bn: string[];
  artifact_versions: FinalPrescriptionArtifactVersions;
  cross_protocol_gate: CrossProtocolSafetyGateResult;
  included_sections: {
    has_structured_diet: boolean;
    has_flexible_guide: boolean;
    has_approved_recipes: boolean;
    has_fasting_schedule: boolean;
    fasting_decision_category?: string;
    has_medication_timing_rules: boolean;
    has_protocol_studio: boolean;
    protocol_reviewed_not_indicated: boolean;
    has_cycle_guidance: boolean;
    cycle_uncertainty_state?: string;
  };
  clinician_attestation: {
    approved_by?: string;
    approved_at?: string;
    approval_fingerprint?: string;
    is_fingerprint_current: boolean;
  };
  patient_safe_summary_lines_en: string[];
  patient_safe_summary_lines_bn: string[];
}

function stableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `r91fp_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeFinalPrescriptionFingerprint(options: {
  patient: PatientProfile;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
}): string {
  const {
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory = [],
    longitudinalRecord,
    evidenceLifecycleOverrides = {}
  } = options;

  const unified = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records
  });

  const approvedRecipesSig = (patientRecipeHistory || [])
    .filter(r => r.patient_id === patient.id && r.visit_id === visitId && r.status === 'approved' && r.is_approved)
    .map(r => `${r.history_id}:${r.recipe_version}:${r.authorized_recipe_fingerprint || ''}`)
    .sort();

  const dietItemsContent = weeklyDietPlan
    ? (weeklyDietPlan.days || []).map(d => ({
        day: d.day_number,
        meals: (d.meals || []).map(m => ({
          id: m.id,
          type: m.meal_type,
          time: m.scheduled_time || m.target_time || null,
          items: (m.items || []).map(it => ({
            id: it.id,
            food_id: it.food_id,
            raw_g: it.raw_weight_g,
            cooked_g: it.cooked_weight_g,
            recipe: it.recipe_reference
              ? it.recipe_reference
              : null
          }))
        }))
      }))
    : null;

  const payload = {
    patient_id: patient.id,
    visit_id: visitId,
    age: patient.age ?? null,
    gender: patient.gender ?? null,
    height_cm: patient.height_cm ?? null,
    population_group: patient.population_group || null,
    trimester: patient.trimester || null,
    weight_kg: patient.weight_kg || null,
    bmr_floor_strategy: patient.bmr_floor_strategy || null,
    custom_calorie_floor: patient.custom_calorie_floor ?? null,
    allergy_reconciliation_status: patient.allergy_reconciliation_status || null,
    allergies: [...(patient.confirmed_allergies || [])].sort(),
    disallowed_foods: [...(patient.clinician_disallowed_foods || [])].sort(),
    disallowed_tags: [...(patient.clinician_disallowed_tags || [])].sort(),
    conditions: [...(patient.selected_conditions || [])].sort(),
    confirmed_conditions: [...(patient.confirmed_conditions || [])].sort(),
    preferred_oil: patient.dietary_preferences?.preferred_oil || null,
    fluid_prescription: patient.fluid_prescription || null,
    clinical_fluid_restriction: patient.clinical_safety?.fluid_restriction || null,
    feeding_status: patient.feeding_status || null,
    mental_health_safety: patient.mental_health_safety || null,
    clinician_meal_carb_targets: patient.clinician_meal_carb_targets || null,
    medication_reconciliation_status: patient.medication_reconciliation_status || null,
    med_sig: unified.active_records
      .map(
        r =>
          `${r.id || (r as any).record_id || ''}|${r.generic_name}|${r.formulation || ''}|${r.product_strength || ''}|${r.route || ''}|${(r.administration_times || []).join(',')}|${Boolean(r.is_timing_unknown)}|${r.prescribed_dose || ''}|${r.dose_unit || ''}|${r.relationship_to_meals || ''}|${r.duration || ''}|${r.prescriber_instructions || ''}|${r.verification_status || ''}|${(r as any).rule_coverage || ''}|${r.status || ''}|${Boolean(r.is_prn)}`
      )
      .sort(),
    r5_constraints: r5Contract?.nutrient_constraints || {},
    r5_meal_carb_targets: r5Contract?.meal_carbohydrate_targets || null,
    r5_acute_escalation: Boolean(r5Contract?.acute_escalation?.block_release || r5Contract?.acute_escalation?.required),
    r5_timing_buffers: r5Contract?.meal_schedule_rules?.timing_buffers || [],
    labs_sig: {
      egfr: r7LabSummary?.observations?.reported_egfr?.normalized_value ?? patient.labs?.reported_egfr ?? patient.labs?.egfr ?? null,
      egfr_verif: r7LabSummary?.observations?.reported_egfr?.verification_status ?? null,
      phosphorus: r7LabSummary?.observations?.phosphorus?.normalized_value ?? patient.labs?.phosphorus ?? (patient.labs as any)?.serum_phosphorus ?? null,
      potassium: r7LabSummary?.observations?.potassium?.normalized_value ?? r7LabSummary?.observations?.serum_potassium?.normalized_value ?? (patient.labs as any)?.potassium ?? (patient.labs as any)?.serum_potassium ?? null,
      sodium: r7LabSummary?.observations?.sodium?.normalized_value ?? patient.labs?.sodium ?? null,
      creatinine: (patient.labs as any)?.creatinine ?? null,
      uric_acid: r7LabSummary?.observations?.uric_acid?.normalized_value ?? patient.labs?.uric_acid ?? null,
      tsh: r7LabSummary?.observations?.tsh?.normalized_value ?? patient.labs?.tsh ?? null,
      hba1c: r7LabSummary?.observations?.hba1c?.normalized_value ?? patient.labs?.hba1c ?? null,
      fasting_glucose: patient.labs?.fasting_glucose ?? null,
      flags: [...(patient.labs?.lab_flags || [])].sort()
    },
    mode: r9Config?.prescription_mode || 'structured',
    workspace_id: weeklyDietPlan?.workspace_id || r9Config?.workspace_id || null,
    authoring_mode: weeklyDietPlan?.authoring_mode || r9Config?.authoring_mode || null,
    delivery_mode: weeklyDietPlan?.delivery_mode || null,
    r9_sections: r9Config?.report_sections || null,
    r9_division: r9Config?.selected_division || null,
    diet_id: weeklyDietPlan?.plan_id || null,
    diet_ver: weeklyDietPlan?.version || null,
    diet_status: weeklyDietPlan?.status || null,
    diet_macros: weeklyDietPlan?.target_macros || null,
    diet_dates: (weeklyDietPlan?.days || []).map(d => `${d.day_number}:${d.calendar_date || ''}:${d.fasting_schedule?.decision_status || ''}:${d.fasting_schedule?.planned_fasting_hours || 0}`),
    meal_timings: (weeklyDietPlan?.days || []).map(d => (d.meals || []).map(m => `${m.meal_type}:${m.scheduled_time || m.target_time || ''}`).join('|')),
    diet_sig: weeklyDietPlan ? computeDietChartSignature(weeklyDietPlan) : null,
    diet_items_content: dietItemsContent,
    actual_nutrition_targets: patient.calculated || null,
    lab_values_and_units: patient.labs || null,
    verified_lab_observations: r7LabSummary?.observations || null,
    protocol_content: r4Protocol ? { lifestyle: r4Protocol.lifestyle, exercise: r4Protocol.exercise, sleep: r4Protocol.sleep, hydration: r4Protocol.hydration, supplements: r4Protocol.supplements, chronotherapy: r4Protocol.chronotherapy_timeline, stress_management: r4Protocol.stress_management } : null,
    flexible_meal_rules: flexiblePrescription?.meal_rules || null,
    flex_id: flexiblePrescription?.prescription_id || null,
    flex_ver: flexiblePrescription?.version || null,
    flex_status: flexiblePrescription?.status || null,
    flex_fp: flexiblePrescription ? computeFlexibleSnapshotContentFingerprint(flexiblePrescription) : null,
    r4_ver: r4Protocol?.version || null,
    r4_status: r4Protocol?.status || null,
    r4_not_indicated: Boolean(r4Protocol?.reviewed_not_indicated),
    r4_supplements: (r4Protocol?.supplements || []).map(s => `${s.id}:${s.generic_nutrient}:${(s as any).canonical_nutrient_id || ''}:${s.approval_status}:${s.elemental_dose_numeric ?? s.total_compound_dose}:${s.administration_time || ''}`).sort(),
    r4_exercise: (r4Protocol?.exercise?.items || []).map(e => `${e.id}:${e.approval_status}:${e.intensity}:${e.duration_minutes}`).sort(),
    r4_hydration: r4Protocol?.hydration
      ? {
          total: r4Protocol.hydration.total_scheduled_ml,
          limit: r4Protocol.hydration.clinician_fluid_limit_ml ?? null,
          restricted: Boolean(r4Protocol.hydration.is_restricted),
          baseline: r4Protocol.hydration.baseline_fluid_target_ml ?? null
        }
      : null,
    r4_sleep: r4Protocol?.sleep
      ? {
          wake: r4Protocol.sleep.wake_time,
          sleep: r4Protocol.sleep.bed_time
        }
      : null,
    approved_recipes_sig: approvedRecipesSig,
    fasting_regimen: patient.fasting_regimen || null,
    cycle_profile: patient.menstrual_cycle_profile
      ? {
          status: patient.menstrual_cycle_profile.cycle_status,
          len: patient.menstrual_cycle_profile.cycle_length_days ?? null,
          lmp: patient.menstrual_cycle_profile.last_period_start_date ?? null,
          phase_prefs: patient.menstrual_cycle_profile.fasting_phase_preferences || null
        }
      : null,
    r10_longitudinal_sig: longitudinalRecord
      ? {
          obs: [...(longitudinalRecord.observations || [])]
            .map(o => `${o.observation_id}|${o.visit_id}|${o.metric_key}|${o.value_numeric ?? 'null'}|${o.unit || ''}|${o.observation_date}|${o.verification_status}`)
            .sort(),
          findings: [...(longitudinalRecord.reassessment_findings || [])]
            .map(f => `${f.trigger_id}|${f.visit_id}|${f.trigger_type}|${f.resolution_status}|${f.approval_impact}`)
            .sort()
        }
      : null,
    evidence_sig:
      Object.keys(evidenceLifecycleOverrides).length > 0
        ? loadLivingEvidenceRegistry(evidenceLifecycleOverrides)
            .map(e => `${e.evidence_id}:${e.guideline_version}:${e.review_status}`)
            .sort()
        : null
  };

  return stableHash(canonicalClinicalJSON(payload));
}

export function evaluatePrescriptionReleaseFingerprint(options: {
  storedFingerprint?: string | null;
  storedPatientId?: string | null;
  storedVisitId?: string | null;
  patient: PatientProfile;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
}): {
  liveFingerprint: string;
  isCurrent: boolean;
  hasStoredApproval: boolean;
  mismatchReason?: string;
} {
  const liveFingerprint = computeFinalPrescriptionFingerprint(options);
  if (!options.storedFingerprint) {
    return {
      liveFingerprint,
      isCurrent: false,
      hasStoredApproval: false,
      mismatchReason: 'No persisted final clinician approval snapshot exists for this visit.'
    };
  }
  if (options.storedPatientId && options.storedPatientId !== options.patient.id) {
    return {
      liveFingerprint,
      isCurrent: false,
      hasStoredApproval: true,
      mismatchReason: 'Patient profile switched since prior release fingerprint.'
    };
  }
  if (options.storedVisitId && options.storedVisitId !== options.visitId) {
    return {
      liveFingerprint,
      isCurrent: false,
      hasStoredApproval: true,
      mismatchReason: 'Visit context changed since prior release fingerprint.'
    };
  }
  if (options.storedFingerprint !== liveFingerprint) {
    return {
      liveFingerprint,
      isCurrent: false,
      hasStoredApproval: true,
      mismatchReason: 'Clinical context, diet plan, protocol studio, or medication state modified after prior approval.'
    };
  }
  return { liveFingerprint, isCurrent: true, hasStoredApproval: true };
}

export function assembleFinalPatientPrescriptionPackage(options: {
  patient: PatientProfile;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  storedApprovalFingerprint?: string | null;
  storedPatientId?: string | null;
  storedVisitId?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  releaseEligibility?: { isEligible: boolean; blockingReasons: string[]; blockingReasons_bn: string[] };
  r16UncertaintyAssessment?: R16UncertaintyAssessment | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
}): FinalPatientPrescriptionPackage {
  const {
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory = [],
    storedApprovalFingerprint,
    storedPatientId,
    storedVisitId,
    approvedByName,
    approvedAt,
    releaseEligibility,
    r16UncertaintyAssessment,
    longitudinalRecord,
    evidenceLifecycleOverrides
  } = options;

  const rxMode = r9Config?.prescription_mode || 'structured';
  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records
  });
  const fastingEval = evaluateFastingEligibility(
    patient,
    patient.fasting_regimen?.is_prescribed_fasting ? patient.fasting_regimen.planned_fasting_hours : undefined
  );
  const cycleEval = evaluateMenstrualCycleNutritionContext(patient);
  const crossGate = evaluateCrossProtocolSafetyGate({
    patient,
    weeklyDietPlan,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5NutritionContract: r5Contract,
    r7LabSummary
  });

  const liveFingerprint = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    longitudinalRecord,
    evidenceLifecycleOverrides
  });

  const fpCheck = evaluatePrescriptionReleaseFingerprint({
    storedFingerprint: storedApprovalFingerprint,
    storedPatientId,
    storedVisitId,
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    longitudinalRecord,
    evidenceLifecycleOverrides
  });

  const r16BlockingEn = r16UncertaintyAssessment?.has_blocking_uncertainty
    ? r16UncertaintyAssessment.blocking_reasons_en
    : [];
  const r16BlockingBn = r16UncertaintyAssessment?.has_blocking_uncertainty
    ? r16UncertaintyAssessment.blocking_reasons_bn
    : [];
  const blockingEn = [...(releaseEligibility?.blockingReasons || []), ...crossGate.blocking_reasons_en, ...r16BlockingEn];
  const blockingBn = [...(releaseEligibility?.blockingReasons_bn || []), ...crossGate.blocking_reasons_bn, ...r16BlockingBn];
  if (!fpCheck.isCurrent && fpCheck.mismatchReason) {
    blockingEn.push(fpCheck.mismatchReason);
    blockingBn.push(
      fpCheck.hasStoredApproval
        ? 'পূর্ববর্তী অনুমোদনের পর ক্লিনিক্যাল তথ্য বা পরিকল্পনা পরিবর্তিত হয়েছে; পুনরায় অনুমোদন প্রয়োজন।'
        : 'এই ভিজিটের জন্য চূড়ান্ত চিকিৎসক অনুমোদন স্ন্যাপশট এখনো সংরক্ষিত হয়নি; রোগীর কাছে বিতরণের পূর্বে অনুমোদন সম্পন্ন করুন।'
    );
  }

  const additionalBlocks = [
    ...populationInputProblems(patient),
    ...prescriptionStructureProblems(rxMode, patient.id, visitId, weeklyDietPlan, flexiblePrescription),
  ];
  if (!releaseEligibility?.isEligible) additionalBlocks.push('Current release eligibility must be verified explicitly.');
  if (r4Protocol && (!matchesScope(r4Protocol, patient.id, visitId) || r4Protocol.invalidated_at)) additionalBlocks.push('Protocol scope mismatch or invalidated protocol.');
  if (rxMode !== 'structured' && (r5Contract?.nutrient_constraints?.fluid_ml_max != null || r5Contract?.nutrient_constraints?.potassium_mg_max != null || r5Contract?.nutrient_constraints?.phosphorus_mg_max != null || r5Contract?.nutrient_constraints?.sodium_mg_max != null || Object.keys(r5Contract?.meal_carbohydrate_targets || {}).length || Object.keys(patient.clinician_meal_carb_targets || {}).length)) additionalBlocks.push('Flexible combinations under hard clinical bounds require independent all-combination validation before release.');
  blockingEn.push(...additionalBlocks);
  if (additionalBlocks.length) blockingBn.push('রোগী-ভিজিট, বিশেষ জনগোষ্ঠী, পরিকল্পনা বা নিরাপত্তা যাচাই অসম্পূর্ণ; প্রেসক্রিপশন প্রকাশ স্থগিত।');
  const dedupEn = Array.from(new Set(blockingEn));
  const dedupBn = Array.from(new Set(blockingBn));

  const approvedRecipes = (patientRecipeHistory || []).filter(
    r => r.patient_id === patient.id && r.visit_id === visitId && r.status === 'approved' && r.is_approved && r.include_in_patient_report
  );

  const hasStructured = Boolean(weeklyDietPlan && weeklyDietPlan.days?.length && rxMode !== 'flexible');
  const hasFlexible = Boolean(flexiblePrescription && flexiblePrescription.is_approved && (rxMode === 'flexible' || rxMode === 'hybrid'));
  const isFastingActive = Boolean(weeklyDietPlan?.days?.some(d => d.fasting_schedule?.is_fasting_active));
  const protocolNotIndicated = Boolean(r4Protocol?.reviewed_not_indicated);
  const hasProtocol = Boolean(r4Protocol && !protocolNotIndicated);

  // Patient-safe summary points (strictly food/timing/action guidance — NEVER numeric kcal/macros!)
  const summaryEn: string[] = [];
  const summaryBn: string[] = [];

  if (hasStructured) {
    summaryEn.push(`7-Day Household Diet Plan verified (${weeklyDietPlan?.days?.length} days, household spoons/bowls, zero calorie math).`);
    summaryBn.push(`৭-দিনের পারিবারিক খাদ্য পরিকল্পনা যাচাইকৃত (${weeklyDietPlan?.days?.length} দিন, বাটি/চামচ মাপ)।`);
  }
  if (hasFlexible) {
    summaryEn.push(`Flexible Daily Selection Guide included (${flexiblePrescription?.meal_rules.length} meal slots).`);
    summaryBn.push(`নমনীয় খাদ্য নির্বাচন নির্দেশিকা অন্তর্ভুক্ত (${flexiblePrescription?.meal_rules.length}টি আহার)।`);
  }
  if (isFastingActive && fastingEval.eligibility.stop_criteria_en?.length) {
    summaryEn.push(`Fasting & Stop Criteria active (${fastingEval.eligibility.decision_category}): ${fastingEval.eligibility.stop_criteria_en[0]}`);
    summaryBn.push(`উপবাস ও জরুরি বিরতি নির্দেশিকা: ${fastingEval.eligibility.stop_criteria_bn?.[0] || ''}`);
  }
  if (unifiedMeds.active_records.length > 0) {
    summaryEn.push(`Reconciled Medication Timing coordinated for ${unifiedMeds.active_records.length} active medication(s).`);
    summaryBn.push(`${unifiedMeds.active_records.length}টি সক্রিয় ওষুধের সাথে খাবারের সময়সূচি সমন্বিত।`);
  }
  if (protocolNotIndicated) {
    summaryEn.push('Protocol Studio sections reviewed and explicitly marked Not Clinically Indicated for this visit.');
    summaryBn.push('প্রোটোকল স্টুডিও পর্যালোচনাক্রমে এই ভিজিটের জন্য অনুপযোগী/অপ্রয়োজনীয় হিসেবে চিহ্নিত।');
  } else if (hasProtocol) {
    summaryEn.push('Lifestyle, Exercise, Sleep/Circadian, Hydration & Approved Supplement guidance consolidated.');
    summaryBn.push('জীবনযাপন, ব্যায়াম, ঘুম, পানি ও অনুমোদিত সাপ্লিমেন্ট নির্দেশিকা একত্রিত।');
  }
  if (cycleEval.is_applicable && (cycleEval.nutrition_focus_en.length > 0 || cycleEval.nutrition_focus_bn.length > 0)) {
    if (cycleEval.nutrition_focus_en[0]) {
      summaryEn.push(`Cycle-Aware Guidance (${cycleEval.uncertainty_state}): ${cycleEval.nutrition_focus_en[0]}`);
    }
    const cycleBnLine = cycleEval.nutrition_focus_bn[0] || cycleEval.cycle_caveat_bn;
    if (cycleBnLine) {
      summaryBn.push(`মাসিক চক্র-সচেতন নির্দেশনা (${cycleEval.estimated_phase}): ${cycleBnLine}`);
    }
  }

  return {
    package_id: `final_rx_${patient.id}_${visitId}_v${weeklyDietPlan?.version || flexiblePrescription?.version || 1}`,
    generated_at: new Date().toISOString(),
    patient_id: patient.id,
    visit_id: visitId,
    prescription_mode: rxMode,
    context_fingerprint: liveFingerprint,
    is_ready_for_patient_release:
      dedupEn.length === 0 &&
      (releaseEligibility ? releaseEligibility.isEligible : true) &&
      !r16UncertaintyAssessment?.has_blocking_uncertainty &&
      !crossGate.blocks_release &&
      fpCheck.isCurrent,
    blocking_reasons_en: dedupEn,
    blocking_reasons_bn: dedupBn,
    artifact_versions: {
      patient_id: patient.id,
      visit_id: visitId,
      diet_plan_id: weeklyDietPlan?.plan_id,
      diet_plan_version: weeklyDietPlan?.version,
      diet_plan_status: weeklyDietPlan?.status,
      flexible_prescription_id: flexiblePrescription?.prescription_id,
      flexible_prescription_version: flexiblePrescription?.version,
      r4_protocol_version: r4Protocol?.version,
      r4_protocol_status: r4Protocol?.status,
      r4_reviewed_not_indicated: protocolNotIndicated,
      approved_recipes_count: approvedRecipes.length,
      active_medications_count: unifiedMeds.active_records.length,
      prescription_mode: rxMode
    },
    cross_protocol_gate: crossGate,
    included_sections: {
      has_structured_diet: hasStructured,
      has_flexible_guide: hasFlexible,
      has_approved_recipes: approvedRecipes.length > 0,
      has_fasting_schedule: isFastingActive,
      fasting_decision_category: fastingEval.eligibility.decision_category,
      has_medication_timing_rules: unifiedMeds.active_records.length > 0,
      has_protocol_studio: hasProtocol,
      protocol_reviewed_not_indicated: protocolNotIndicated,
      has_cycle_guidance: cycleEval.is_applicable && cycleEval.nutrition_focus_en.length > 0,
      cycle_uncertainty_state: cycleEval.uncertainty_state
    },
    clinician_attestation: {
      approved_by: fpCheck.isCurrent ? (approvedByName || weeklyDietPlan?.approved_by || flexiblePrescription?.approved_by) : undefined,
      approved_at: fpCheck.isCurrent ? (approvedAt || weeklyDietPlan?.approved_at) : undefined,
      approval_fingerprint: fpCheck.isCurrent ? (storedApprovalFingerprint || undefined) : undefined,
      is_fingerprint_current: fpCheck.isCurrent
    },
    patient_safe_summary_lines_en: summaryEn,
    patient_safe_summary_lines_bn: summaryBn
  };
}

export function computeSnapshotIntegrityChecksum(snapshot: Omit<FinalPrescriptionSnapshot, 'integrity_checksum'>): string {
  const normalized = JSON.parse(JSON.stringify(snapshot));
  return stableHash(JSON.stringify(normalized));
}

export function recordFinalPrescriptionApprovalSnapshot(options: {
  storage: FinalApprovalStorageAdapter;
  patient: PatientProfile;
  visitId: string;
  approvingClinician: { id: string; name: string; role?: string; license_number?: string };
  notes?: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  flexiblePrescription?: R9FlexiblePrescriptionSnapshot | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r9Config?: R9PatientVisitConfig | null;
  r7LabSummary?: R7LabIntelligenceSummary;
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  releaseEligibility?: { isEligible: boolean; blockingReasons: string[]; blockingReasons_bn: string[] };
  r16UncertaintyAssessment?: R16UncertaintyAssessment | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  evidenceLifecycleOverrides?: Record<string, EvidenceRevisionEntry[]>;
  compiledPatientProjection?: any | null;
}): { ok: true; snapshot: FinalPrescriptionSnapshot } | { ok: false; error: string } {
  const {
    storage,
    patient,
    visitId,
    approvingClinician,
    notes,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications = [],
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory = [],
    releaseEligibility,
    r16UncertaintyAssessment,
    longitudinalRecord,
    evidenceLifecycleOverrides,
    compiledPatientProjection = null
  } = options;

  if (!patient?.id || !visitId || !authorizedFinalActor(approvingClinician)) {
    return { ok: false, error: 'Patient, visit, and licensed clinician identity are required to freeze final approval.' };
  }

  if (r16UncertaintyAssessment?.has_blocking_uncertainty) {
    return {
      ok: false,
      error: r16UncertaintyAssessment.blocking_reasons_en[0] || 'Blocking R16 clinical uncertainty prevents final prescription release.'
    };
  }

  if (!releaseEligibility?.isEligible) {
    return {
      ok: false,
      error: releaseEligibility?.blockingReasons[0] || 'Release eligibility checks failed; cannot freeze final prescription.'
    };
  }

  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records
  });

  if (!validPatientProjection(compiledPatientProjection, patient.id, visitId)) return { ok: false, error: 'A matching patient-facing projection is required before sealing.' };
  const approvalFingerprint = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    longitudinalRecord,
    evidenceLifecycleOverrides
  });

  const nowIso = new Date().toISOString();
  const basePackage = assembleFinalPatientPrescriptionPackage({
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config,
    r7LabSummary,
    patientRecipeHistory,
    storedApprovalFingerprint: approvalFingerprint,
    storedPatientId: patient.id,
    storedVisitId: visitId,
    approvedByName: approvingClinician.name,
    approvedAt: nowIso,
    releaseEligibility,
    r16UncertaintyAssessment,
    longitudinalRecord,
    evidenceLifecycleOverrides
  });

  if (!basePackage.is_ready_for_patient_release) {
    return {
      ok: false,
      error: basePackage.blocking_reasons_en[0] || 'Cross-protocol safety or prerequisite approval gates failed.'
    };
  }

  const approvedRecipes = (patientRecipeHistory || []).filter(
    r => r.patient_id === patient.id && r.visit_id === visitId && r.status === 'approved' && r.is_approved && r.include_in_patient_report
  );

  const contentFingerprint = stableHash(JSON.stringify({
    diet_sig: weeklyDietPlan ? computeDietChartSignature(weeklyDietPlan) : null,
    flex_fp: flexiblePrescription ? computeFlexibleSnapshotContentFingerprint(flexiblePrescription) : null,
    recipes: approvedRecipes.map(r => `${r.history_id}:${r.recipe_version}:${r.authorized_recipe_fingerprint || ''}`).sort(),
    r4_ver: r4Protocol?.version || null
  }));

  const revListKey = getFinalApprovalRevisionsKey(patient.id, visitId);
  const rawRevs = storage.getItem<FinalPrescriptionSnapshot[]>(revListKey);
  const currentKey = getFinalApprovalSnapshotKey(patient.id, visitId);
  if (recoveryRequired(currentKey) || recoveryRequired(revListKey) || (rawRevs !== null && !Array.isArray(rawRevs))) return { ok: false, error: 'Approval storage requires recovery; original records preserved.' };
  const existingRevs = rawRevs || [];
  const invalidHistory = existingRevs.some(r => {
    if (!r || !matchesScope(r, patient.id, visitId) || !r.integrity_checksum) return true;
    const { integrity_checksum, ...rest } = r;
    return computeSnapshotIntegrityChecksum(rest) !== integrity_checksum;
  });
  if (invalidHistory) return { ok: false, error: 'Approval history integrity failed; do not overwrite historical records.' };
  const previous = storage.getItem<FinalPrescriptionSnapshot>(currentKey);
  if (previous && !existingRevs.some(r => r.snapshot_id === previous.snapshot_id && canonicalClinicalJSON(r) === canonicalClinicalJSON(previous))) return { ok: false, error: 'Current approval is absent from verified revision history; recover before resealing.' };
  const nextRevisionId = `rev_${patient.id}_${visitId}_${existingRevs.length + 1}_${Date.now()}`;

  const unsignedSnapshot: Omit<FinalPrescriptionSnapshot, 'integrity_checksum'> = {
    snapshot_id: `final_snap_${patient.id}_${visitId}_${Date.now()}`,
    revision_id: nextRevisionId,
    schema_version: 1,
    patient_id: patient.id,
    visit_id: visitId,
    workspace_id: weeklyDietPlan?.workspace_id || r9Config?.workspace_id,
    prescription_id: weeklyDietPlan?.plan_id || flexiblePrescription?.prescription_id,
    prescription_mode: (r9Config?.prescription_mode || 'structured') as 'structured' | 'flexible' | 'hybrid',
    approved_by: approvingClinician.id || approvingClinician.name,
    approved_by_name: approvingClinician.name,
    approved_by_role: approvingClinician.role,
    approved_by_license: approvingClinician.license_number,
    approved_at: nowIso,
    approval_notes: notes?.trim() || undefined,
    approval_fingerprint: approvalFingerprint,
    approved_content_fingerprint: contentFingerprint,
    weekly_diet_plan: weeklyDietPlan ? JSON.parse(JSON.stringify(weeklyDietPlan)) : null,
    flexible_prescription: flexiblePrescription ? JSON.parse(JSON.stringify(flexiblePrescription)) : null,
    r4_protocol: r4Protocol ? JSON.parse(JSON.stringify(r4Protocol)) : null,
    medications: JSON.parse(JSON.stringify(unifiedMeds.active_records)),
    approved_recipes: JSON.parse(JSON.stringify(approvedRecipes)),
    patient_projection: compiledPatientProjection ? JSON.parse(JSON.stringify({
      ...compiledPatientProjection,
      is_approved: true,
      is_released: true
    })) : null,
    final_package: JSON.parse(JSON.stringify(basePackage))
  };

  const fullSnapshot: FinalPrescriptionSnapshot = {
    ...unsignedSnapshot,
    integrity_checksum: computeSnapshotIntegrityChecksum(unsignedSnapshot)
  };

  const key = getFinalApprovalSnapshotKey(patient.id, visitId);
  // Existing verified staged-write infrastructure. Not a database transaction.
  const staged = stageStorage(storage);
  staged.storage.setItem(revListKey, [...existingRevs, fullSnapshot]);
  staged.storage.setItem(key, fullSnapshot);
  const committed = staged.commit();
  if (!committed.ok) return { ok: false, error: committed.error || 'Final approval write verification failed.' };
  const readBack = storage.getItem<FinalPrescriptionSnapshot>(key);
  if (!readBack || canonicalClinicalJSON(readBack) !== canonicalClinicalJSON(fullSnapshot)) return { ok: false, error: 'Final approval read-back verification failed.' };

  return { ok: true, snapshot: readBack };
}

export function loadFinalPrescriptionRevisionHistory(
  storage: FinalApprovalStorageAdapter,
  patientId: string,
  visitId: string
): Array<{ snapshot: FinalPrescriptionSnapshot; integrityValid: boolean; legacyIncomplete: boolean }> {
  if (!patientId || !visitId) return [];
  const rawList = storage.getItem<FinalPrescriptionSnapshot[]>(getFinalApprovalRevisionsKey(patientId, visitId));
  if (!Array.isArray(rawList)) return [];
  return rawList.map(raw => {
    if (!raw || typeof raw !== 'object' || !raw.integrity_checksum || !raw.approval_fingerprint) {
      return { snapshot: raw, integrityValid: false, legacyIncomplete: true };
    }
    const { integrity_checksum, ...rest } = raw;
    const valid = matchesScope(raw, patientId, visitId) && computeSnapshotIntegrityChecksum(rest) === integrity_checksum;
    return { snapshot: raw, integrityValid: valid, legacyIncomplete: !raw.approved_content_fingerprint };
  });
}

export function loadPersistedFinalPrescriptionSnapshot(
  storage: FinalApprovalStorageAdapter,
  patientId: string,
  visitId: string
): {
  snapshot: FinalPrescriptionSnapshot | null;
  integrityValid: boolean;
  corruptionDetected: boolean;
} {
  if (!patientId || !visitId) {
    return { snapshot: null, integrityValid: false, corruptionDetected: false };
  }
  const key = getFinalApprovalSnapshotKey(patientId, visitId);
  const revisionsKey = getFinalApprovalRevisionsKey(patientId, visitId);
  if (recoveryRequired(key) || recoveryRequired(revisionsKey)) return { snapshot: null, integrityValid: false, corruptionDetected: true };
  const raw = storage.getItem<FinalPrescriptionSnapshot>(key);
  if (!raw) {
    return { snapshot: null, integrityValid: false, corruptionDetected: false };
  }
  if (raw.patient_id !== patientId || raw.visit_id !== visitId || !raw.integrity_checksum || !raw.approval_fingerprint) {
    return { snapshot: null, integrityValid: false, corruptionDetected: true };
  }
  const { integrity_checksum, ...rest } = raw;
  const expectedChecksum = computeSnapshotIntegrityChecksum(rest);
  if (expectedChecksum !== integrity_checksum) {
    return { snapshot: null, integrityValid: false, corruptionDetected: true };
  }
  if (
    raw.final_package?.context_fingerprint &&
    raw.final_package.context_fingerprint !== raw.approval_fingerprint
  ) {
    return { snapshot: null, integrityValid: false, corruptionDetected: true };
  }
  if (raw.approved_content_fingerprint) {
    const recomputedContentFp = stableHash(JSON.stringify({
      diet_sig: raw.weekly_diet_plan ? computeDietChartSignature(raw.weekly_diet_plan) : null,
      flex_fp: raw.flexible_prescription ? computeFlexibleSnapshotContentFingerprint(raw.flexible_prescription) : null,
      recipes: (raw.approved_recipes || []).map(r => `${r.history_id}:${r.recipe_version}:${r.authorized_recipe_fingerprint || ''}`).sort(),
      r4_ver: raw.r4_protocol?.version || null
    }));
    if (recomputedContentFp !== raw.approved_content_fingerprint) {
      return { snapshot: null, integrityValid: false, corruptionDetected: true };
    }
  }
  const revisions = storage.getItem<FinalPrescriptionSnapshot[]>(revisionsKey);
  if (!Array.isArray(revisions) || !revisions.some(r => r?.snapshot_id === raw.snapshot_id && canonicalClinicalJSON(r) === canonicalClinicalJSON(raw))) return { snapshot: null, integrityValid: false, corruptionDetected: true };
  if (!matchesScope(raw.final_package, patientId, visitId) || !raw.final_package?.is_ready_for_patient_release || !validPatientProjection(raw.patient_projection, patientId, visitId)) return { snapshot: null, integrityValid: false, corruptionDetected: true };
  return { snapshot: raw, integrityValid: true, corruptionDetected: false };
}
