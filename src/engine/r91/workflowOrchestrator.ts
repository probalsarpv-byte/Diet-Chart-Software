/**
 * SHUDDHO Phase R9.1 — Live Clinical Workflow Orchestrator (W02)
 *
 * Deterministically computes real consultation stage readiness, statuses,
 * missing inputs, blocking clinical gates, downstream invalidation, and
 * next recommended action from live visit state (NEVER static checkboxes!).
 */

import { ClinicalVisit, PatientProfile, WeeklyDietPlan } from '../../types';
import { P2AnalysisResult } from '../p2/types';
import { R4ProtocolStudioData } from '../../types/r4Protocol';
import {
  R5MedicationRecord,
  R5NutritionAdjustmentContract,
  R4StaleSectionNotification
} from '../../types/r5Systems';
import { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig, R9Household } from '../../types/r9Affordability';
import { ComprehensiveSafetyEvaluation } from '../../clinical-safety/types';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';

export type WorkflowStageStatus =
  | 'not_started'
  | 'in_progress'
  | 'awaiting_verification'
  | 'needs_review'
  | 'approved'
  | 'released'
  | 'blocked';

export type ConsultationStageId =
  | 'patient_intake_assessment'
  | 'systems_medication_safety'
  | 'clinical_intelligence'
  | 'pre_intervention_report'
  | 'nutrition_prescription'
  | 'lifestyle_supplements'
  | 'affordability_kitchen'
  | 'final_patient_prescription'
  | 'followup_progress';

export type WorkflowTabRoute =
  | 'dashboard'
  | 'patients'
  | 'assessment'
  | 'systems_intelligence'
  | 'clinical_intelligence'
  | 'pre_intervention_report'
  | 'diet'
  | 'protocol_studio'
  | 'precision_affordability'
  | 'report'
  | 'followup';

export interface ConsultationStageState {
  stage_id: ConsultationStageId;
  order: number;
  tab_id: WorkflowTabRoute;
  title_en: string;
  title_bn: string;
  status: WorkflowStageStatus;
  missing_inputs_en: string[];
  missing_inputs_bn: string[];
  blocking_reasons_en: string[];
  blocking_reasons_bn: string[];
  optional_or_not_indicated?: boolean;
}

export interface ClinicalWorkflowOrchestratorInput {
  patient: PatientProfile;
  currentVisit?: ClinicalVisit | null;
  clinicalVisits?: ClinicalVisit[];
  r5Pathways?: { selected_pathways?: string[]; is_explicitly_no_pathways?: boolean } | null;
  r5Medications?: R5MedicationRecord[];
  r5NutritionContract?: R5NutritionAdjustmentContract | null;
  p2AnalysisResult?: P2AnalysisResult | null;
  clinicalSafetyEvaluation?: ComprehensiveSafetyEvaluation | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  activeFlexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  isDietPlanDirty?: boolean;
  r4Protocol?: R4ProtocolStudioData | null;
  isR4ProtocolDirty?: boolean;
  staleR4Notifications?: R4StaleSectionNotification[];
  activeR9Config?: R9PatientVisitConfig | null;
  activeHousehold?: R9Household | null;
  recipeRecoveryRequired?: boolean;
  reportReleaseGate?: {
    isEligible: boolean;
    blockingReasons: string[];
    blockingReasons_bn: string[];
  };
  progressReportsCount?: number;
  isFinalPrescriptionReleased?: boolean;
}

export interface ClinicalWorkflowOrchestratorState {
  visit_id: string;
  stages: ConsultationStageState[];
  stage_map: Record<ConsultationStageId, ConsultationStageState>;
  overall_progress_pct: number;
  current_recommended_stage: ConsultationStageState;
  next_action_en: string;
  next_action_bn: string;
  blocking_reasons_en: string[];
  blocking_reasons_bn: string[];
  downstream_stale_warnings_en: string[];
  downstream_stale_warnings_bn: string[];
  has_blocking_safety_issue: boolean;
  evaluated_at: string;
}

export function evaluateClinicalWorkflowOrchestrator(
  input: ClinicalWorkflowOrchestratorInput
): ClinicalWorkflowOrchestratorState {
  const {
    patient,
    currentVisit,
    r5Pathways,
    r5Medications = [],
    r5NutritionContract,
    p2AnalysisResult,
    clinicalSafetyEvaluation,
    weeklyDietPlan,
    activeFlexibleRx,
    isDietPlanDirty = false,
    r4Protocol,
    isR4ProtocolDirty = false,
    staleR4Notifications = [],
    activeR9Config,
    activeHousehold,
    recipeRecoveryRequired = false,
    reportReleaseGate,
    progressReportsCount = 0,
    isFinalPrescriptionReleased = false
  } = input;

  const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'initial_visit';
  const unifiedMeds = resolveUnifiedPatientMedications(patient, r5Medications);

  const staleWarningsEn: string[] = [];
  const staleWarningsBn: string[] = [];
  if (isDietPlanDirty) {
    staleWarningsEn.push('Upstream clinical changes detected — Diet Plan requires regeneration or re-review.');
    staleWarningsBn.push('পূর্ববর্তী ক্লিনিক্যাল তথ্য পরিবর্তিত হয়েছে — ডায়েট প্ল্যান পুনঃনিরীক্ষণ প্রয়োজন।');
  }
  if (isR4ProtocolDirty || staleR4Notifications.length > 0) {
    staleWarningsEn.push('Protocol Studio (Lifestyle/Exercise/Supplements) requires re-review after clinical/medication changes.');
    staleWarningsBn.push('ওষুধ বা ক্লিনিক্যাল পরিবর্তনের পর প্রোটোকল স্টুডিও পুনঃনিরীক্ষণ প্রয়োজন।');
  }
  if (recipeRecoveryRequired) {
    staleWarningsEn.push('Pending atomic recipe transaction requires recovery before release.');
    staleWarningsBn.push('অসম্পূর্ণ রেসিপি লেনদেন পুনরুদ্ধার আবশ্যক।');
  }

  // Stage 1: Intake, Allergies, Medications & 14-Domain Assessment
  const s1MissingEn: string[] = [];
  const s1MissingBn: string[] = [];
  const hasDemographics = Boolean(patient.name?.trim() && patient.age >= 0 && patient.height_cm > 0 && patient.weight_kg > 0);
  if (!hasDemographics) {
    s1MissingEn.push('Complete verified age, height, weight, and demographics');
    s1MissingBn.push('বয়স, উচ্চতা ও ওজন সম্পন্ন করুন');
  }
  const allergyReconciled =
    patient.allergy_reconciliation_status === 'allergies_confirmed' ||
    patient.allergy_reconciliation_status === 'none_confirmed';
  if (!allergyReconciled) {
    s1MissingEn.push('Confirm food allergies or verify "No Known Allergies"');
    s1MissingBn.push('খাদ্য অ্যালার্জি বা অ্যালার্জি না থাকার নিশ্চয়তা দিন');
  }
  const medStatus = patient.medication_reconciliation_status || 'not_assessed';
  const medReconciled = medStatus === 'fully_reconciled' || medStatus === 'no_medications';
  if (!medReconciled) {
    s1MissingEn.push('Complete medication reconciliation (verify doses, timings, or "No Medications")');
    s1MissingBn.push('ওষুধের মাত্রা ও সময় যাচাই সম্পন্ন করুন');
  }

  let s1Status: WorkflowStageStatus = 'not_started';
  if (hasDemographics && allergyReconciled && medReconciled) {
    s1Status = 'approved';
  } else if (hasDemographics) {
    s1Status = 'awaiting_verification';
  }

  const stage1: ConsultationStageState = {
    stage_id: 'patient_intake_assessment',
    order: 1,
    tab_id: 'assessment',
    title_en: 'Intake, Vitals & 14-Domain Assessment',
    title_bn: 'রোগীর তথ্য ও ১৪-ডোমেন অ্যাসেসমেন্ট',
    status: s1Status,
    missing_inputs_en: s1MissingEn,
    missing_inputs_bn: s1MissingBn,
    blocking_reasons_en: [],
    blocking_reasons_bn: []
  };

  // Stage 2: Functional Systems, Medication & Safety Screening
  const s2MissingEn: string[] = [];
  const s2MissingBn: string[] = [];
  const s2BlockEn: string[] = [];
  const s2BlockBn: string[] = [];
  const pathwaysAssessed =
    (r5Pathways?.selected_pathways && r5Pathways.selected_pathways.length > 0) ||
    Boolean(r5Pathways?.is_explicitly_no_pathways);
  if (!pathwaysAssessed) {
    s2MissingEn.push('Review clinical pathways or confirm no active pathway');
    s2MissingBn.push('ক্লিনিক্যাল পাথওয়ে পর্যালোচনা করুন');
  }
  if (unifiedMeds.unverified_count > 0 || unifiedMeds.missing_reconciliation_items.length > 0) {
    s2MissingEn.push(`Unverified medications/dosing (${unifiedMeds.missing_reconciliation_items.length} item(s))`);
    s2MissingBn.push('অযাচাইকৃত ওষুধ/মাত্রা সমন্বয় বাকি');
  }
  if (r5NutritionContract?.acute_escalation?.block_release) {
    s2BlockEn.push(r5NutritionContract.acute_escalation.message_en);
    s2BlockBn.push(r5NutritionContract.acute_escalation.message_bn);
  }
  if (clinicalSafetyEvaluation?.overallDecision === 'HARD_STOP') {
    for (const hs of clinicalSafetyEvaluation.hardStops) {
      s2BlockEn.push(hs.title_en);
      s2BlockBn.push(hs.title_bn);
    }
  }

  let s2Status: WorkflowStageStatus = 'not_started';
  if (s2BlockEn.length > 0) s2Status = 'blocked';
  else if (pathwaysAssessed && medReconciled) s2Status = 'approved';
  else if (pathwaysAssessed || unifiedMeds.active_records.length > 0) s2Status = 'needs_review';

  const stage2: ConsultationStageState = {
    stage_id: 'systems_medication_safety',
    order: 2,
    tab_id: 'systems_intelligence',
    title_en: 'Systems & Medication Safety',
    title_bn: 'ফাংশনাল সিস্টেমস ও ওষুধ নিরাপত্তা',
    status: s2Status,
    missing_inputs_en: s2MissingEn,
    missing_inputs_bn: s2MissingBn,
    blocking_reasons_en: s2BlockEn,
    blocking_reasons_bn: s2BlockBn
  };

  // Stage 3: Clinical Intelligence & Root-Cause Hypotheses
  const s3MissingEn: string[] = [];
  const s3MissingBn: string[] = [];
  let s3Status: WorkflowStageStatus = 'not_started';
  if (!p2AnalysisResult) {
    s3MissingEn.push('Run root-cause & hypothesis analysis');
    s3MissingBn.push('রুট-কজ ও হাইপোথিসিস বিশ্লেষণ সম্পন্ন করুন');
  } else if (p2AnalysisResult.report?.isApproved) {
    s3Status = 'approved';
  } else {
    s3Status = 'needs_review';
    s3MissingEn.push('Review ranked hypotheses and priority targets');
    s3MissingBn.push('হাইপোথিসিস ও অগ্রাধিকার পর্যালোচনা করুন');
  }

  const stage3: ConsultationStageState = {
    stage_id: 'clinical_intelligence',
    order: 3,
    tab_id: 'clinical_intelligence',
    title_en: 'Clinical Intelligence & Hypotheses',
    title_bn: 'ক্লিনিক্যাল ইন্টেলিজেন্স ও হাইপোথিসিস',
    status: s3Status,
    missing_inputs_en: s3MissingEn,
    missing_inputs_bn: s3MissingBn,
    blocking_reasons_en: [],
    blocking_reasons_bn: []
  };

  // Stage 4: Pre-Intervention Clinical Report & Sign-off (W07)
  const s4MissingEn: string[] = [];
  const s4MissingBn: string[] = [];
  const s4BlockEn: string[] = [];
  const s4BlockBn: string[] = [];
  let s4Status: WorkflowStageStatus = 'not_started';
  if (!p2AnalysisResult) {
    s4MissingEn.push('Complete Clinical Intelligence analysis first to generate Pre-Intervention Report');
    s4MissingBn.push('প্রাক-হস্তক্ষেপ প্রতিবেদন তৈরি করতে ক্লিনিক্যাল ইন্টেলিজেন্স সম্পন্ন করুন');
  } else if (p2AnalysisResult.report?.isApproved) {
    s4Status = 'approved';
  } else {
    s4Status = 'awaiting_verification';
    s4MissingEn.push('Clinician sign-off required on Pre-Intervention Clinical Report before prescription release');
    s4MissingBn.push('প্রেসক্রিপশন প্রকাশের পূর্বে প্রাক-হস্তক্ষেপ প্রতিবেদনে চিকিৎসকের অনুমোদন প্রয়োজন');
  }
  if (p2AnalysisResult?.report?.sectionK_clinicalSafety?.hardStops?.length) {
    s4BlockEn.push('Clinical safety hard stops present in Pre-Intervention Report');
    s4BlockBn.push('প্রাক-হস্তক্ষেপ প্রতিবেদনে ক্লিনিক্যাল হার্ড স্টপ বিদ্যমান');
    s4Status = 'blocked';
  }

  const stage4: ConsultationStageState = {
    stage_id: 'pre_intervention_report',
    order: 4,
    tab_id: 'pre_intervention_report',
    title_en: 'Pre-Intervention Clinical Report',
    title_bn: 'প্রাক-হস্তক্ষেপ ক্লিনিক্যাল প্রতিবেদন',
    status: s4Status,
    missing_inputs_en: s4MissingEn,
    missing_inputs_bn: s4MissingBn,
    blocking_reasons_en: s4BlockEn,
    blocking_reasons_bn: s4BlockBn
  };

  // Stage 5: Fasting, Meal Structure & 7-Day / Flexible Nutrition Prescription (E04 Strict Delivery-Mode Governance)
  const s5MissingEn: string[] = [];
  const s5MissingBn: string[] = [];
  const s5BlockEn: string[] = [];
  const s5BlockBn: string[] = [];
  const effectiveDeliveryMode: 'structured' | 'flexible' | 'hybrid' =
    (activeR9Config?.prescription_mode || weeklyDietPlan?.delivery_mode || 'structured') as 'structured' | 'flexible' | 'hybrid';

  const planMatchesPatient = Boolean(weeklyDietPlan && (!weeklyDietPlan.patient_id || weeklyDietPlan.patient_id === patient.id));
  const hasWeeklyPlan = Boolean(weeklyDietPlan && weeklyDietPlan.days?.length > 0 && planMatchesPatient);
  const hasFlexiblePlan = Boolean(
    activeFlexibleRx &&
      (!activeFlexibleRx.patient_id || activeFlexibleRx.patient_id === patient.id) &&
      (!activeFlexibleRx.visit_id || activeFlexibleRx.visit_id === visitId)
  );

  const isStructuredApproved = Boolean(
    weeklyDietPlan &&
      planMatchesPatient &&
      weeklyDietPlan.status === 'approved' &&
      weeklyDietPlan.is_approved &&
      !weeklyDietPlan.invalidated_at &&
      weeklyDietPlan.target_completeness_status !== 'incomplete_requires_reconciliation' &&
      !isDietPlanDirty
  );
  const isFlexibleApproved = Boolean(
    hasFlexiblePlan &&
      activeFlexibleRx?.is_approved &&
      activeFlexibleRx.status === 'approved' &&
      !activeFlexibleRx.invalidation_reason
  );

  const dietApproved =
    effectiveDeliveryMode === 'structured'
      ? isStructuredApproved
      : effectiveDeliveryMode === 'flexible'
      ? isFlexibleApproved
      : Boolean(isStructuredApproved && isFlexibleApproved);

  if (effectiveDeliveryMode === 'structured') {
    if (!hasWeeklyPlan) {
      s5MissingEn.push('Generate or author a 7-Day Diet Plan for Structured delivery');
      s5MissingBn.push('নির্দিষ্ট চার্টের জন্য ৭-দিনের ডায়েট প্ল্যান তৈরি করুন');
    } else if (isDietPlanDirty) {
      s5MissingEn.push('Upstream clinical profile changed — refresh/re-review Diet Plan');
      s5MissingBn.push('তথ্য পরিবর্তিত হওয়ায় ডায়েট প্ল্যান পুনঃনিরীক্ষণ প্রয়োজন');
    } else if (!isStructuredApproved) {
      s5MissingEn.push('Clinician approval required for Structured Nutrition Prescription');
      s5MissingBn.push('পুষ্টি পরিকল্পনায় চিকিৎসকের অনুমোদন প্রয়োজন');
    }
  } else if (effectiveDeliveryMode === 'flexible') {
    if (!hasFlexiblePlan) {
      s5MissingEn.push('Draft a standalone Flexible Food Selection Prescription (no 7-day fixed menu required)');
      s5MissingBn.push('স্বতন্ত্র ফ্লেক্সিবল খাদ্য নির্বাচন প্রেসক্রিপশন প্রস্তুত করুন');
    } else if (activeFlexibleRx?.invalidation_reason) {
      s5MissingEn.push(`Flexible Prescription invalidated (${activeFlexibleRx.invalidation_reason}) — clinician re-approval required`);
      s5MissingBn.push('ফ্লেক্সিবল প্রেসক্রিপশন পুনঃনিরীক্ষণ ও অনুমোদন আবশ্যক');
    } else if (!isFlexibleApproved) {
      s5MissingEn.push('Clinician sign-off required for Flexible Nutrition Prescription');
      s5MissingBn.push('ফ্লেক্সিবল প্রেসক্রিপশনে চিকিৎসকের অনুমোদন প্রয়োজন');
    }
  } else {
    if (!hasWeeklyPlan || !hasFlexiblePlan) {
      s5MissingEn.push('Hybrid delivery requires BOTH a 7-Day Diet Plan AND a Flexible Food Selection Prescription');
      s5MissingBn.push('হাইব্রিড প্রদানের জন্য ৭-দিনের ডায়েট প্ল্যান এবং ফ্লেক্সিবল প্রেসক্রিপশন উভয়ই আবশ্যক');
    } else if (isDietPlanDirty || !isStructuredApproved || !isFlexibleApproved) {
      s5MissingEn.push('Hybrid delivery requires current clinician approval on BOTH Structured Diet Plan and Flexible Prescription');
      s5MissingBn.push('হাইব্রিড প্রদানের জন্য ডায়েট প্ল্যান এবং ফ্লেক্সিবল উভয়ের অনুমোদন প্রয়োজন');
    }
  }

  if (weeklyDietPlan?.overall_safety_status === 'HARD_STOP' && effectiveDeliveryMode !== 'flexible') {
    s5BlockEn.push(...(weeklyDietPlan.unresolved_hard_stops || ['Diet safety hard stop active']));
    s5BlockBn.push('ডায়েট প্ল্যানে নিরাপত্তা হার্ড স্টপ সক্রিয়');
  }
  if (weeklyDietPlan?.target_completeness_status === 'incomplete_requires_reconciliation' && effectiveDeliveryMode !== 'flexible') {
    s5MissingEn.push('Nutritional targets incomplete — complete anthropometrics/targets before approving plan');
    s5MissingBn.push('পুষ্টি লক্ষ্যমাত্রা অসম্পূর্ণ — অনুমোদনের আগে সমন্বয় আবশ্যক');
  }

  let s5Status: WorkflowStageStatus = 'not_started';
  if (s5BlockEn.length > 0) s5Status = 'blocked';
  else if (dietApproved) s5Status = 'approved';
  else if (isDietPlanDirty || Boolean(activeFlexibleRx?.invalidation_reason)) s5Status = 'needs_review';
  else if (hasWeeklyPlan || hasFlexiblePlan) s5Status = 'in_progress';

  const stage5: ConsultationStageState = {
    stage_id: 'nutrition_prescription',
    order: 5,
    tab_id: 'diet',
    title_en: 'Fasting, Meal Structure & Diet Plan',
    title_bn: 'উপবাস, খাবারের সময় ও ডায়েট প্ল্যান',
    status: s5Status,
    missing_inputs_en: s5MissingEn,
    missing_inputs_bn: s5MissingBn,
    blocking_reasons_en: s5BlockEn,
    blocking_reasons_bn: s5BlockBn
  };

  // Stage 6: Lifestyle, Exercise, Sleep, Hydration & Supplements
  const s6MissingEn: string[] = [];
  const s6MissingBn: string[] = [];
  const s6BlockEn: string[] = [];
  const s6BlockBn: string[] = [];
  const r4Status = r4Protocol?.status;
  const r4ReviewedSections = new Set(r4Protocol?.reviewed_not_indicated_sections || []);
  const hasUnreviewedIndicatedEx = Boolean(r4Protocol?.exercise?.items?.length && !r4ReviewedSections.has('exercise'));
  const hasUnreviewedIndicatedSupp = Boolean(
    r4Protocol?.supplements?.some(s => s.approval_status === 'clinician_approved' || s.approval_status === 'draft_candidate') &&
      !r4ReviewedSections.has('supplements')
  );
  const r4ReviewedNotIndicatedComplete = Boolean(
    (r4Protocol as any)?.reviewed_not_indicated && !hasUnreviewedIndicatedEx && !hasUnreviewedIndicatedSupp
  );
  let s6Status: WorkflowStageStatus = 'not_started';
  if (r4Protocol?.safety_evaluation?.overall_status === 'HARD_STOP') {
    s6Status = 'blocked';
    s6BlockEn.push('Safety conflict in Lifestyle/Supplement Protocol Studio');
    s6BlockBn.push('প্রোটোকল স্টুডিওতে নিরাপত্তা সংঘাত বিদ্যমান');
  } else if ((r4Status === 'active' && !isR4ProtocolDirty && staleR4Notifications.length === 0) || r4ReviewedNotIndicatedComplete) {
    s6Status = 'approved';
  } else if (isR4ProtocolDirty || staleR4Notifications.length > 0) {
    s6Status = 'needs_review';
    s6MissingEn.push('Protocol requires re-review after upstream changes');
    s6MissingBn.push('প্রোটোকল পুনঃনিরীক্ষণ প্রয়োজন');
  } else if (r4Protocol) {
    s6Status = 'in_progress';
    if ((r4Protocol as any)?.reviewed_not_indicated && (hasUnreviewedIndicatedEx || hasUnreviewedIndicatedSupp)) {
      s6MissingEn.push('Some indicated Exercise/Supplement sections remain outside Reviewed — Not Indicated');
      s6MissingBn.push('সক্রিয় এক্সারসাইজ/সাপ্লিমেন্ট সেকশনগুলোর অনুমোদন এখনো বাকি আছে');
    } else {
      s6MissingEn.push('Approve Lifestyle, Exercise & Supplement Protocol (or mark Reviewed — Not Indicated)');
      s6MissingBn.push('প্রোটোকল অনুমোদন করুন অথবা পর্যালোচনা সম্পন্ন চিহ্নিত করুন');
    }
  } else {
    s6MissingEn.push('Generate, author, or mark Protocol Studio as Reviewed — Not Indicated');
    s6MissingBn.push('জীবনধারা ও সাপ্লিমেন্ট প্রোটোকল পর্যালোচনা করুন');
  }

  const stage6: ConsultationStageState = {
    stage_id: 'lifestyle_supplements',
    order: 6,
    tab_id: 'protocol_studio',
    title_en: 'Lifestyle, Exercise, Sleep & Supplements',
    title_bn: 'জীবনধারা, ব্যায়াম, ঘুম ও সাপ্লিমেন্ট',
    status: s6Status,
    missing_inputs_en: s6MissingEn,
    missing_inputs_bn: s6MissingBn,
    blocking_reasons_en: s6BlockEn,
    blocking_reasons_bn: s6BlockBn,
    optional_or_not_indicated: r4ReviewedNotIndicatedComplete
  };

  // Stage 7: Affordability, Family Kitchen & Recipes (Optional / Reviewed)
  const s7MissingEn: string[] = [];
  const s7MissingBn: string[] = [];
  const s7BlockEn: string[] = [];
  const s7BlockBn: string[] = [];
  const r9ReviewedNotIndicated = Boolean((activeR9Config as any)?.reviewed_not_indicated);
  let s7Status: WorkflowStageStatus = 'not_started';
  if (recipeRecoveryRequired) {
    s7Status = 'blocked';
    s7BlockEn.push('Pending atomic recipe transaction requires crash recovery');
    s7BlockBn.push('রেসিপি ট্রানজেকশন রিকভারি আবশ্যক');
  } else if (Boolean((activeR9Config as any)?.approved_by_clinician) || activeHousehold || r9ReviewedNotIndicated) {
    s7Status = 'approved';
  } else if (activeR9Config?.enable_r9_intelligence) {
    s7Status = 'in_progress';
    s7MissingEn.push('Finalize Budget / Family Kitchen configuration or mark Reviewed');
    s7MissingBn.push('বাজেট ও পারিবারিক রান্নাঘর সেটিংস সম্পন্ন করুন');
  } else {
    s7MissingEn.push('Optional: configure food budget, family kitchen scaling, and personalized recipes');
    s7MissingBn.push('ঐচ্ছিক: বাজেট, পারিবারিক রান্না ও রেসিপি পরিকল্পনা');
  }

  const stage7: ConsultationStageState = {
    stage_id: 'affordability_kitchen',
    order: 7,
    tab_id: 'precision_affordability',
    title_en: 'Budget, Family Kitchen & Recipes',
    title_bn: 'বাজেট, পারিবারিক রান্না ও রেসিপি',
    status: s7Status,
    missing_inputs_en: s7MissingEn,
    missing_inputs_bn: s7MissingBn,
    blocking_reasons_en: s7BlockEn,
    blocking_reasons_bn: s7BlockBn,
    optional_or_not_indicated: r9ReviewedNotIndicated
  };

  // Stage 8: Final Approved Patient Prescription & Report Hub
  const s8BlockEn: string[] = [...(reportReleaseGate?.blockingReasons || [])];
  const s8BlockBn: string[] = [...(reportReleaseGate?.blockingReasons_bn || [])];
  let s8Status: WorkflowStageStatus = 'not_started';
  if (s8BlockEn.length > 0) {
    s8Status = 'blocked';
  } else if (isFinalPrescriptionReleased) {
    s8Status = 'released';
  } else if (reportReleaseGate?.isEligible) {
    s8Status = 'approved';
  } else if (hasWeeklyPlan || hasFlexiblePlan) {
    s8Status = 'awaiting_verification';
  }

  const stage8: ConsultationStageState = {
    stage_id: 'final_patient_prescription',
    order: 8,
    tab_id: 'report',
    title_en: 'Final Patient Prescription & Release',
    title_bn: 'চূড়ান্ত রোগী প্রেসক্রিপশন ও রিলিজ',
    status: s8Status,
    missing_inputs_en: s8Status === 'approved' || s8Status === 'released' ? [] : ['Satisfy all clinical approval & safety gates to release Patient Prescription'],
    missing_inputs_bn: s8Status === 'approved' || s8Status === 'released' ? [] : ['চূড়ান্ত প্রেসক্রিপশন প্রকাশের পূর্বে সকল অনুমোদন সম্পন্ন করুন'],
    blocking_reasons_en: s8BlockEn,
    blocking_reasons_bn: s8BlockBn
  };

  // Stage 9: Longitudinal Follow-Up & Progress Review
  const s9Status: WorkflowStageStatus =
    progressReportsCount > 0 ? 'approved' : 'not_started';
  const stage9: ConsultationStageState = {
    stage_id: 'followup_progress',
    order: 9,
    tab_id: 'followup',
    title_en: 'Follow-Up & Progress Tracking',
    title_bn: 'ফলো-আপ ও অগ্রগতি পর্যবেক্ষণ',
    status: s9Status,
    missing_inputs_en: progressReportsCount > 0 ? [] : ['Schedule follow-up appointment & record progress metrics on next visit'],
    missing_inputs_bn: progressReportsCount > 0 ? [] : ['পরবর্তী ভিজিটের জন্য ফলো-আপ তারিখ নির্ধারণ করুন'],
    blocking_reasons_en: [],
    blocking_reasons_bn: []
  };

  const stages = [stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8, stage9];
  const stageMap = stages.reduce((acc, s) => {
    acc[s.stage_id] = s;
    return acc;
  }, {} as Record<ConsultationStageId, ConsultationStageState>);

  // Core required stages for progress percentage (Stages 1..6 + 8; Stages 7 & 9 are optional/follow-up)
  const coreStages = [stage1, stage2, stage3, stage4, stage5, stage6, stage8];
  const completedCount = coreStages.filter(s => s.status === 'approved' || s.status === 'released').length;
  const overallPct = Math.round((completedCount / coreStages.length) * 100);

  // Recommend first incomplete or blocked required stage
  const firstBlocked = stages.find(s => s.status === 'blocked');
  const firstActionable =
    firstBlocked ||
    coreStages.find(s => s.status !== 'approved' && s.status !== 'released') ||
    stage8;

  const allBlockingEn = Array.from(new Set(stages.flatMap(s => s.blocking_reasons_en)));
  const allBlockingBn = Array.from(new Set(stages.flatMap(s => s.blocking_reasons_bn)));

  const nextActionEn =
    firstBlocked
      ? `Resolve clinical blocker in ${firstBlocked.title_en}`
      : firstActionable.missing_inputs_en[0] || `Review ${firstActionable.title_en}`;
  const nextActionBn =
    firstBlocked
      ? `${firstBlocked.title_bn}-এ নিরাপত্তা বাধা সমাধান করুন`
      : firstActionable.missing_inputs_bn[0] || `${firstActionable.title_bn} পর্যালোচনা করুন`;

  return {
    visit_id: visitId,
    stages,
    stage_map: stageMap,
    overall_progress_pct: overallPct,
    current_recommended_stage: firstActionable,
    next_action_en: nextActionEn,
    next_action_bn: nextActionBn,
    blocking_reasons_en: allBlockingEn,
    blocking_reasons_bn: allBlockingBn,
    downstream_stale_warnings_en: staleWarningsEn,
    downstream_stale_warnings_bn: staleWarningsBn,
    has_blocking_safety_issue: allBlockingEn.length > 0,
    evaluated_at: new Date().toISOString()
  };
}

export function getStageForTab(
  state: ClinicalWorkflowOrchestratorState,
  tabId: string
): ConsultationStageState | undefined {
  return state.stages.find(s => s.tab_id === tabId);
}
