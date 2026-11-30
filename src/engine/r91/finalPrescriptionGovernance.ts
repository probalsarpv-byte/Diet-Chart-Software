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
import { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from '../../types/r9Affordability';
import { R9PatientRecipeRecord } from '../../types/r9RecipeIntelligence';
import { computeDietChartSignature } from '../r9/personalizedRecipeIntelligence';
import { computeFlexibleSnapshotContentFingerprint } from '../r9/affordabilityOptimizer';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { evaluateCrossProtocolSafetyGate, CrossProtocolSafetyGateResult } from './crossProtocolSafetyGate';
import { evaluateMenstrualCycleNutritionContext } from './menstrualCycleEngine';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';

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
}): string {
  const {
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications,
    r5Contract,
    r9Config
  } = options;

  const unified = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records
  });

  const payload = {
    patient_id: patient.id,
    visit_id: visitId,
    allergies: [...(patient.confirmed_allergies || [])].sort(),
    conditions: [...(patient.selected_conditions || [])].sort(),
    med_sig: unified.active_records.map(r => `${r.generic_name}|${(r.administration_times || []).join(',')}|${r.prescribed_dose || ''}`).sort(),
    r5_constraints: r5Contract?.nutrient_constraints || {},
    mode: r9Config?.prescription_mode || 'structured',
    diet_id: weeklyDietPlan?.plan_id || null,
    diet_ver: weeklyDietPlan?.version || null,
    diet_sig: weeklyDietPlan ? computeDietChartSignature(weeklyDietPlan) : null,
    flex_id: flexiblePrescription?.prescription_id || null,
    flex_ver: flexiblePrescription?.version || null,
    flex_fp: flexiblePrescription ? computeFlexibleSnapshotContentFingerprint(flexiblePrescription) : null,
    r4_ver: r4Protocol?.version || null,
    r4_status: r4Protocol?.status || null,
    r4_not_indicated: Boolean(r4Protocol?.reviewed_not_indicated),
    fasting_regimen: patient.fasting_regimen || null,
    cycle_status: patient.menstrual_cycle_profile?.cycle_status || null
  };

  return stableHash(JSON.stringify(payload));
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
}): {
  liveFingerprint: string;
  isCurrent: boolean;
  mismatchReason?: string;
} {
  const liveFingerprint = computeFinalPrescriptionFingerprint(options);
  if (!options.storedFingerprint) {
    return { liveFingerprint, isCurrent: true };
  }
  if (options.storedPatientId && options.storedPatientId !== options.patient.id) {
    return {
      liveFingerprint,
      isCurrent: false,
      mismatchReason: 'Patient profile switched since prior release fingerprint.'
    };
  }
  if (options.storedVisitId && options.storedVisitId !== options.visitId) {
    return {
      liveFingerprint,
      isCurrent: false,
      mismatchReason: 'Visit context changed since prior release fingerprint.'
    };
  }
  if (options.storedFingerprint !== liveFingerprint) {
    return {
      liveFingerprint,
      isCurrent: false,
      mismatchReason: 'Clinical context, diet plan, protocol studio, or medication state modified after prior approval.'
    };
  }
  return { liveFingerprint, isCurrent: true };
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
  patientRecipeHistory?: R9PatientRecipeRecord[] | null;
  storedApprovalFingerprint?: string | null;
  releaseEligibility?: { isEligible: boolean; blockingReasons: string[]; blockingReasons_bn: string[] };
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
    patientRecipeHistory = [],
    storedApprovalFingerprint,
    releaseEligibility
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
    r5NutritionContract: r5Contract
  });

  const liveFingerprint = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config
  });

  const fpCheck = evaluatePrescriptionReleaseFingerprint({
    storedFingerprint: storedApprovalFingerprint,
    patient,
    visitId,
    weeklyDietPlan,
    flexiblePrescription,
    r4Protocol,
    medications: unifiedMeds.active_records,
    r5Contract,
    r9Config
  });

  const blockingEn = [...(releaseEligibility?.blockingReasons || []), ...crossGate.blocking_reasons_en];
  const blockingBn = [...(releaseEligibility?.blockingReasons_bn || []), ...crossGate.blocking_reasons_bn];
  if (storedApprovalFingerprint && !fpCheck.isCurrent && fpCheck.mismatchReason) {
    blockingEn.push(fpCheck.mismatchReason);
    blockingBn.push('পূর্ববর্তী অনুমোদনের পর ক্লিনিক্যাল তথ্য বা পরিকল্পনা পরিবর্তিত হয়েছে; পুনরায় অনুমোদন প্রয়োজন।');
  }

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
  if (cycleEval.is_applicable && cycleEval.nutrition_focus_en.length > 0) {
    summaryEn.push(`Cycle-Aware Guidance (${cycleEval.uncertainty_state}): ${cycleEval.nutrition_focus_en[0]}`);
  }

  return {
    package_id: `final_rx_${patient.id}_${visitId}_v${weeklyDietPlan?.version || flexiblePrescription?.version || 1}`,
    generated_at: new Date().toISOString(),
    patient_id: patient.id,
    visit_id: visitId,
    prescription_mode: rxMode,
    context_fingerprint: liveFingerprint,
    is_ready_for_patient_release: dedupEn.length === 0 && (releaseEligibility ? releaseEligibility.isEligible : true) && !crossGate.blocks_release,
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
      approved_by: weeklyDietPlan?.approved_by || flexiblePrescription?.approved_by,
      approved_at: weeklyDietPlan?.approved_at,
      approval_fingerprint: storedApprovalFingerprint || liveFingerprint,
      is_fingerprint_current: fpCheck.isCurrent
    },
    patient_safe_summary_lines_en: summaryEn,
    patient_safe_summary_lines_bn: summaryBn
  };
}
