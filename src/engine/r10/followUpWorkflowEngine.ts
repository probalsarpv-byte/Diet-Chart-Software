/**
 * SHUDDHO R10 — Stages F, G & I: Follow-up Workflow, 14-Domain/7-Systems Mapping & Reports
 *
 * Guarantees:
 * - Never auto-modifies approved historical prescriptions; revised drafts strip prior approval.
 * - Never fabricates improvement in 14 functional domains lacking follow-up data.
 * - U21 Patient Progress Report strictly hides internal hypotheses, unapproved candidates,
 *   raw safety scores, causal claims, and numeric kcal/macro targets.
 */

import { PatientProfile, WeeklyDietPlan } from '../../types';
import {
  AuthorizedPatientProgressReport,
  ClinicalFollowUpDecision,
  FollowUpClinicalSummary,
  FourteenDomainLongitudinalEntry,
  LongitudinalObservation,
  LongitudinalPatientRecord,
  NutritionAdjustmentCandidate,
  NutritionInterventionExposure,
  NutritionResponseRecord,
  ReassessmentFinding,
  SevenSystemsLongitudinalLink,
} from '../../types/r10Longitudinal';
import { R9FlexiblePrescriptionSnapshot } from '../../types/r9Affordability';
import {
  computeSnapshotIntegrityChecksum,
  FinalPrescriptionSnapshot,
} from '../r91/finalPrescriptionGovernance';
import { getWorkspaceIdForMode } from '../r91/prescriptionWorkspaceEngine';

const FOURTEEN_DOMAINS: Array<{ id: number; en: string; bn: string }> = [
  { id: 1, en: 'Clinical History & Timeline', bn: 'ক্লিনিক্যাল ইতিহাস ও টাইমলাইন' },
  { id: 2, en: 'Anthropometry & Body Composition', bn: 'নৃতাত্ত্বিক ও বডি কম্পোজিশন' },
  { id: 3, en: 'Metabolic & Glycemic', bn: 'মেটাবলিক ও গ্লাইসেমিক' },
  { id: 4, en: 'Gastrointestinal', bn: 'পরিপাকতন্ত্র (জিআই)' },
  { id: 5, en: 'Microbiome & Gut Ecology', bn: 'মাইক্রোবায়োম ও অন্ত্রের পরিবেশ' },
  { id: 6, en: 'Immune & Inflammatory', bn: 'রোগ প্রতিরোধ ও প্রদাহ' },
  { id: 7, en: 'Endocrine & Hormonal', bn: 'এন্ডোক্রাইন ও হরমোনাল' },
  { id: 8, en: 'Hepatic & Biotransformation', bn: 'যকৃত ও ডিটক্সিফিকেশন' },
  { id: 9, en: 'Mitochondrial & Energy', bn: 'মাইটোকন্ড্রিয়াল ও শক্তি উৎপাদন' },
  { id: 10, en: 'Sleep & Circadian', bn: 'ঘুম ও সার্কাডিয়ান রিদম' },
  { id: 11, en: 'Stress & Neurobehavioral', bn: 'মানসিক চাপ ও স্নায়বিক ভারসাম্য' },
  { id: 12, en: 'Dietary Habits & Eating', bn: 'খাদ্যাভ্যাস ও আহারের ধরন' },
  { id: 13, en: 'Medications, Supplements & Allergies', bn: 'ওষুধ, সাপ্লিমেন্ট ও অ্যালার্জি' },
  { id: 14, en: 'Environmental & Lifestyle', bn: 'পরিবেশগত ও জীবনযাত্রা' },
];

export function generateNutritionAdjustmentCandidates(params: {
  findings: ReassessmentFinding[];
  responseRecord?: NutritionResponseRecord | null;
  exposure?: NutritionInterventionExposure | null;
}): NutritionAdjustmentCandidate[] {
  const { findings, responseRecord, exposure } = params;
  const candidates: NutritionAdjustmentCandidate[] = [];

  for (const f of findings) {
    if (f.trigger_type === 'hypoglycemia_event') {
      candidates.push({
        candidate_id: `cand_cho_${f.trigger_id}`,
        domain: 'meal_distribution',
        title_en: 'Review meal carbohydrate distribution & insulin timing',
        title_bn: 'খাবারের কার্বোহাইড্রেট বণ্টন ও ইনসুলিন সময়সূচি পর্যালোচনা',
        rationale_en: f.clinical_explanation_en,
        rationale_bn: f.clinical_explanation_bn,
        requires_clinical_review: true,
        navigation_target: 'diet',
      });
    } else if (f.trigger_type === 'medication_regimen_change') {
      candidates.push({
        candidate_id: `cand_med_${f.trigger_id}`,
        domain: 'medication_timing',
        title_en: 'Reconcile changed medication timing & drug-nutrient rules',
        title_bn: 'পরিবর্তিত ওষুধের সময়সূচি ও খাদ্য-ওষুধ সমন্বয় পর্যালোচনা',
        rationale_en: f.clinical_explanation_en,
        rationale_bn: f.clinical_explanation_bn,
        requires_clinical_review: true,
        navigation_target: 'medications',
      });
    } else if (f.trigger_type === 'renal_biomarker_decline' || f.trigger_type === 'new_laboratory_results') {
      candidates.push({
        candidate_id: `cand_lab_${f.trigger_id}`,
        domain: 'nutrient_targets',
        title_en: 'Reassess clinician-authorized renal/electrolyte targets from updated labs',
        title_bn: 'নতুন ল্যাব অনুযায়ী চিকিৎসক-অনুমোদিত রেনাল/ইলেকট্রোলাইট লক্ষ্য পর্যালোচনা',
        rationale_en: f.clinical_explanation_en,
        rationale_bn: f.clinical_explanation_bn,
        requires_clinical_review: true,
        navigation_target: 'labs',
      });
    } else if (f.trigger_type === 'reported_adverse_reaction') {
      candidates.push({
        candidate_id: `cand_tol_${f.trigger_id}`,
        domain: 'food_tolerance',
        title_en: 'Review offending food tolerances & supplement tolerability',
        title_bn: 'অসহিষ্ণু খাবার ও সাপ্লিমেন্ট সহনশীলতা পর্যালোচনা',
        rationale_en: f.clinical_explanation_en,
        rationale_bn: f.clinical_explanation_bn,
        requires_clinical_review: true,
        navigation_target: 'diet',
      });
    }
  }

  if (exposure && typeof exposure.diet_adherence_pct === 'number' && exposure.diet_adherence_pct < 60) {
    candidates.push({
      candidate_id: `cand_adh_${exposure.exposure_id}`,
      domain: 'adherence_barriers',
      title_en: 'Address practical implementation & meal affordability barriers',
      title_bn: 'খাদ্যতালিকা বাস্তবায়নের ব্যবহারিক বাধা ও ব্যয় পর্যালোচনা',
      rationale_en: `Reported dietary adherence is ${exposure.diet_adherence_pct}%.`,
      rationale_bn: `ডায়েট অনুসরণের হার ${exposure.diet_adherence_pct}%।`,
      requires_clinical_review: false,
      navigation_target: 'diet',
    });
  }

  if (responseRecord?.missing_observations?.length) {
    candidates.push({
      candidate_id: `cand_missing_${responseRecord.record_id}`,
      domain: 'portions',
      title_en: 'Collect missing follow-up measurements before modifying prescription',
      title_bn: 'প্রেসক্রিপশন পরিবর্তনের আগে অনুপস্থিত ফলো-আপ তথ্য সংগ্রহ করুন',
      rationale_en: `${responseRecord.missing_observations.length} missing observation(s) limit longitudinal comparison.`,
      rationale_bn: 'অনুপস্থিত ফলো-আপ তথ্যের কারণে তুলনামূলক মূল্যায়ন সীমিত।',
      requires_clinical_review: true,
      missing_info_blocker: responseRecord.missing_observations.join('; '),
      navigation_target: 'followup',
    });
  }

  return candidates;
}

export function buildFollowUpClinicalSummary(params: {
  patient: PatientProfile;
  visitId: string;
  longitudinalRecord: LongitudinalPatientRecord;
  baselineResponse?: NutritionResponseRecord | null;
  previousResponse?: NutritionResponseRecord | null;
  exposure?: NutritionInterventionExposure | null;
  findings: ReassessmentFinding[];
  decision?: ClinicalFollowUpDecision;
}): FollowUpClinicalSummary {
  const {
    patient,
    visitId,
    longitudinalRecord,
    baselineResponse,
    previousResponse,
    exposure,
    findings,
    decision,
  } = params;

  const adjustmentCandidates = generateNutritionAdjustmentCandidates({
    findings,
    responseRecord: baselineResponse || previousResponse,
    exposure,
  });

  return {
    visit_id: visitId,
    patient_id: patient.id,
    generated_at: new Date().toISOString(),
    calculated_facts: {
      baseline_comparisons: baselineResponse?.comparisons || [],
      previous_visit_comparisons: previousResponse?.comparisons || [],
      adherence_overview: {
        diet_pct: exposure?.diet_adherence_pct ?? null,
        medication_pct: exposure?.medication_adherence_pct ?? null,
        supplement_pct: exposure?.supplement_adherence_pct ?? null,
        fasting_hours_actual: exposure?.actual_completed_fasting_hours ?? null,
        exercise_pct: exposure?.exercise_adherence_pct ?? null,
      },
      active_triggers_count: findings.filter(f => f.resolution_status === 'unresolved').length,
      urgent_triggers_count: findings.filter(f => f.severity === 'urgent_escalation').length,
      missing_data_fields: Array.from(
        new Set([
          ...(baselineResponse?.missing_observations || []),
          ...(exposure?.missing_reporting_fields || []),
        ])
      ),
    },
    adverse_effects_reported: exposure?.adverse_effects_reported || [],
    medication_changes_summary: findings
      .filter(f => f.trigger_type === 'medication_regimen_change' || f.trigger_type === 'hypoglycemia_event')
      .map(f => f.clinical_explanation_en),
    lab_changes_summary: findings
      .filter(f => f.trigger_type === 'renal_biomarker_decline' || f.trigger_type === 'new_laboratory_results')
      .map(f => f.clinical_explanation_en),
    reassessment_findings: findings,
    therapeutic_phase_statuses: longitudinalRecord.therapeutic_episodes.map(ep => ({
      episode_id: ep.episode_id,
      indication_en: ep.indication_en,
      phase: ep.current_phase,
    })),
    adjustment_candidates: adjustmentCandidates,
    clinician_decision: decision,
  };
}

/**
 * Stage F03: Non-destructively creates a new DRAFT WeeklyDietPlan from a selected historical
 * approved FinalPrescriptionSnapshot, preserving foods/weights/schedules while stripping
 * prior approvals so full R9.1 revalidation and sign-off are required.
 */
export function createRevisedDraftFromHistoricalSnapshot(params: {
  historicalSnapshot: FinalPrescriptionSnapshot;
  expectedPatientId?: string;
  targetVisitId: string;
  clinicianId: string;
}): {
  ok: boolean;
  draftPlan?: WeeklyDietPlan;
  draftFlexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  targetWorkspaceId?: string;
  error?: string;
} {
  const { historicalSnapshot, expectedPatientId, targetVisitId, clinicianId } = params;
  if (!historicalSnapshot || !historicalSnapshot.patient_id) {
    return { ok: false, error: 'Missing historical snapshot.' };
  }
  if (expectedPatientId && historicalSnapshot.patient_id !== expectedPatientId) {
    return {
      ok: false,
      error: `Cross-patient snapshot mismatch (${historicalSnapshot.patient_id} !== ${expectedPatientId}).`,
    };
  }
  if (!historicalSnapshot.integrity_checksum) {
    return { ok: false, error: 'Historical snapshot is missing integrity checksum.' };
  }
  const { integrity_checksum, ...restSnap } = historicalSnapshot;
  if (computeSnapshotIntegrityChecksum(restSnap) !== integrity_checksum) {
    return { ok: false, error: 'Historical snapshot failed integrity checksum verification.' };
  }

  const srcPlan = historicalSnapshot.weekly_diet_plan;
  const srcFlex = historicalSnapshot.flexible_prescription;
  if (!srcPlan && !srcFlex) {
    return {
      ok: false,
      error: 'Historical approved snapshot does not contain a structured or flexible prescription to copy.',
    };
  }

  const now = new Date().toISOString();
  const targetMode = srcPlan?.authoring_mode || 'automatic';
  const targetWorkspaceId = getWorkspaceIdForMode(historicalSnapshot.patient_id, targetVisitId, targetMode);

  let draftPlan: WeeklyDietPlan | undefined;
  if (srcPlan) {
    const cloned: WeeklyDietPlan = JSON.parse(JSON.stringify(srcPlan));
    draftPlan = {
      ...cloned,
      plan_id: `plan_${historicalSnapshot.patient_id}_${targetVisitId}_rev_${Date.now()}`,
      patient_id: historicalSnapshot.patient_id,
      visit_id: targetVisitId,
      workspace_id: targetWorkspaceId,
      authoring_mode: targetMode,
      delivery_mode: cloned.delivery_mode || (historicalSnapshot.prescription_mode as any) || 'structured',
      version: (cloned.version || 1) + 1,
      status: 'draft',
      is_approved: false,
      approved_by: undefined,
      approved_at: undefined,
      approval_metadata: undefined,
      previous_approval: cloned.previous_approval || (cloned.approved_by && cloned.approved_at ? {
        approved_by: cloned.approved_by,
        approval_date: cloned.approved_at,
        version: cloned.version || 1,
        approval_metadata: cloned.approval_metadata,
      } : undefined),
      source_provenance: {
        initialization_strategy: 'legacy_migration',
        source_mode: targetMode,
        source_prescription_id: cloned.plan_id,
        created_at: now,
      },
      clinician_notes: `Revised draft copied non-destructively from historical revision ${historicalSnapshot.revision_id || historicalSnapshot.snapshot_id} by ${clinicianId}.`,
      updated_at: now,
    };
  }

  let draftFlexibleRx: R9FlexiblePrescriptionSnapshot | null = null;
  if (srcFlex) {
    const clonedFlex: R9FlexiblePrescriptionSnapshot = JSON.parse(JSON.stringify(srcFlex));
    draftFlexibleRx = {
      ...clonedFlex,
      prescription_id: `flex_${historicalSnapshot.patient_id}_${targetVisitId}_rev_${Date.now()}`,
      patient_id: historicalSnapshot.patient_id,
      visit_id: targetVisitId,
      workspace_id: targetWorkspaceId,
      authoring_mode: targetMode,
      version: (clonedFlex.version || 1) + 1,
      status: 'draft',
      is_approved: false,
      approved_by: undefined,
      approved_at: undefined,
      approval_role: undefined,
      approval_notes: undefined,
      source_plan_id: draftPlan?.plan_id,
      source_plan_version: draftPlan?.version,
    };
  }

  return { ok: true, draftPlan, draftFlexibleRx, targetWorkspaceId };
}

/**
 * Stage G01: Maps observations to the 14 clinical assessment domains without fabricating
 * improvement where no follow-up data exists.
 */
export function mapObservationsTo14Domains(
  observations: LongitudinalObservation[]
): FourteenDomainLongitudinalEntry[] {
  return FOURTEEN_DOMAINS.map(dom => {
    const matched = observations.filter(o => o.clinical_domain_id === dom.id);
    if (matched.length === 0) {
      return {
        domain_id: dom.id,
        domain_name_en: dom.en,
        domain_name_bn: dom.bn,
        status: 'no_followup_data',
        observation_ids: [],
        summary_note_en: 'No follow-up observation recorded for this domain.',
      };
    }
    return {
      domain_id: dom.id,
      domain_name_en: dom.en,
      domain_name_bn: dom.bn,
      status: 'observed_data',
      observation_ids: matched.map(m => m.observation_id),
      summary_note_en: `${matched.length} longitudinal observation(s) recorded.`,
      uncertainty_note: matched.some(m => m.source === 'patient_reported' || m.source === 'estimated')
        ? 'Contains patient-reported or estimated values.'
        : undefined,
    };
  });
}

/**
 * Stage G02/G03: Connects longitudinal observations to the 7 Functional Systems Matrix
 * using ATM classification without confirming diagnoses from symptom changes alone.
 */
export function buildSevenSystemsLongitudinalLinks(
  observations: LongitudinalObservation[],
  exposure?: NutritionInterventionExposure | null
): SevenSystemsLongitudinalLink[] {
  const domainToSystem = (domain: LongitudinalObservation['domain']): SevenSystemsLongitudinalLink['system_id'] => {
    switch (domain) {
      case 'gastrointestinal': return 'assimilation';
      case 'metabolic_glycemic': return 'energy';
      case 'womens_health': return 'communication';
      case 'anthropometry': return 'structural_integrity';
      case 'functional_lifestyle': return 'defense_repair';
      default: return 'biotransformation';
    }
  };

  return observations.map(obs => ({
    system_id: domainToSystem(obs.domain),
    atm_role: 'observation',
    observation_id: obs.observation_id,
    intervention_id: exposure?.exposure_id,
    evidence_classification: obs.source === 'clinician_measured' || obs.source === 'laboratory_reported'
      ? 'observation'
      : 'association',
    timestamp: obs.observation_date,
    provenance: obs.source,
    note_en: `${obs.label_en}: ${obs.value_numeric ?? obs.value_text ?? 'missing'} ${obs.unit || ''}`.trim(),
  }));
}

/**
 * Stage I01 & I02: Clinician Follow-up Report vs U21 Patient-Safe Progress Report
 */
function computeProgressReportChecksum(report: Omit<AuthorizedPatientProgressReport, 'integrity_checksum'>): string {
  const raw = JSON.stringify(report);
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r10pr_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function authorizePatientProgressReport(params: {
  patient: PatientProfile;
  summary: FollowUpClinicalSummary;
  clinicianId: string;
  clinicianName: string;
  clinicianDecision: ClinicalFollowUpDecision;
  approvedNextStepsEn: string[];
  approvedNextStepsBn: string[];
  monitoringInstructionsEn?: string;
  monitoringInstructionsBn?: string;
}): { ok: boolean; report?: AuthorizedPatientProgressReport; error?: string } {
  const {
    patient,
    summary,
    clinicianId,
    clinicianName,
    clinicianDecision,
    approvedNextStepsEn,
    approvedNextStepsBn,
    monitoringInstructionsEn = 'Continue recording meal tolerance, hydration, and any new symptoms before your next consultation.',
    monitoringInstructionsBn = 'পরবর্তী কনসাল্টেশনের আগে খাবারের সহ্যক্ষমতা, পানি পান ও যেকোনো নতুন লক্ষণ নোট করে রাখুন।',
  } = params;

  if (!clinicianId?.trim() || !clinicianName?.trim()) {
    return { ok: false, error: 'Licensed clinician identity is required to authorize patient progress report.' };
  }
  if (!clinicianDecision || !clinicianDecision.decision_id) {
    return { ok: false, error: 'Explicit clinician follow-up decision is required before patient progress report release.' };
  }
  if (!approvedNextStepsEn.some(s => s.trim().length > 0) && !approvedNextStepsBn.some(s => s.trim().length > 0)) {
    return { ok: false, error: 'Clinician must provide approved next steps (automatic defaults cannot be labeled clinician-approved).' };
  }
  const hasBlockingUnresolved = summary.reassessment_findings.some(
    f => (f.resolution_status === 'unresolved' || f.resolution_status === 'deferred') &&
      (f.approval_impact === 'block_release' || f.severity === 'urgent_escalation')
  );
  if (hasBlockingUnresolved) {
    return { ok: false, error: 'Unresolved urgent or release-blocking reassessment findings prevent patient progress report release.' };
  }

  const unsigned: Omit<AuthorizedPatientProgressReport, 'integrity_checksum'> = {
    report_id: `pr_${patient.id}_${summary.visit_id}_${Date.now()}`,
    patient_id: patient.id,
    visit_id: summary.visit_id,
    clinician_id: clinicianId.trim(),
    clinician_name: clinicianName.trim(),
    approved_at: new Date().toISOString(),
    approved_next_steps_en: approvedNextStepsEn.filter(s => s.trim().length > 0),
    approved_next_steps_bn: approvedNextStepsBn.filter(s => s.trim().length > 0),
    progress_highlights_en: summary.calculated_facts.baseline_comparisons
      .filter(c => c.classification === 'improving' || c.classification === 'stable')
      .map(c => `${c.label_en}: ${c.classification}`),
    progress_highlights_bn: summary.calculated_facts.baseline_comparisons
      .filter(c => c.classification === 'improving' || c.classification === 'stable')
      .map(c => `${c.label_bn}: ${c.classification === 'improving' ? 'উন্নতির পথে' : 'স্থিতিশীল'}`),
    monitoring_instructions_en: monitoringInstructionsEn,
    monitoring_instructions_bn: monitoringInstructionsBn,
  };

  return {
    ok: true,
    report: {
      ...unsigned,
      integrity_checksum: computeProgressReportChecksum(unsigned),
    },
  };
}

/**
 * Stage I01 & I02: Clinician Draft Preview vs Authorized U21 Patient Progress Report
 * E09: Clinician identity alone NEVER implies approval.
 */
export function buildR10FollowUpReports(params: {
  patient: PatientProfile;
  summary: FollowUpClinicalSummary;
  authorizedPatientReport?: AuthorizedPatientProgressReport | null;
}) {
  const { patient, summary, authorizedPatientReport } = params;

  const clinicianReport = {
    report_type: 'r10_clinician_followup_report' as const,
    patient_id: patient.id,
    patient_name: patient.name,
    visit_id: summary.visit_id,
    generated_at: summary.generated_at,
    summary,
  };

  let isValidAuthorized = false;
  if (
    authorizedPatientReport &&
    authorizedPatientReport.patient_id === patient.id &&
    authorizedPatientReport.visit_id === summary.visit_id &&
    authorizedPatientReport.integrity_checksum
  ) {
    const { integrity_checksum, ...rest } = authorizedPatientReport;
    isValidAuthorized = computeProgressReportChecksum(rest) === integrity_checksum;
  }

  // U21 Patient Progress Report: strictly NO internal hypotheses, NO unapproved candidates,
  // NO raw internal safety scores, NO causal claims, NO numeric kcal/macro leakage!
  const patientReport = {
    report_type: 'r10_patient_progress_report' as const,
    patient_id: patient.id,
    patient_name: patient.name,
    visit_id: summary.visit_id,
    generated_at: summary.generated_at,
    approved_by: isValidAuthorized ? authorizedPatientReport!.clinician_name : null,
    approved_at: isValidAuthorized ? authorizedPatientReport!.approved_at : null,
    is_approved: isValidAuthorized,
    release_status: isValidAuthorized ? ('RELEASED' as const) : ('DRAFT_BLOCKED' as const),
    progress_highlights_en: isValidAuthorized
      ? authorizedPatientReport!.progress_highlights_en
      : [],
    progress_highlights_bn: isValidAuthorized
      ? authorizedPatientReport!.progress_highlights_bn
      : [],
    implementation_barriers_reported: summary.calculated_facts.adherence_overview.diet_pct !== null
      ? [`Reported plan adherence: ${summary.calculated_facts.adherence_overview.diet_pct}%`]
      : [],
    approved_next_steps_en: isValidAuthorized
      ? authorizedPatientReport!.approved_next_steps_en
      : ['Pending explicit clinician decision and authorization for patient release.'],
    approved_next_steps_bn: isValidAuthorized
      ? authorizedPatientReport!.approved_next_steps_bn
      : ['রোগীর রিপোর্ট মুক্তির জন্য চিকিৎসকের চূড়ান্ত সিদ্ধান্ত ও অনুমোদন অপেক্ষমাণ।'],
    monitoring_instructions_en: isValidAuthorized
      ? authorizedPatientReport!.monitoring_instructions_en
      : 'Draft preview only — not yet authorized for patient release.',
    monitoring_instructions_bn: isValidAuthorized
      ? authorizedPatientReport!.monitoring_instructions_bn
      : 'খসড়া প্রিভিউ — এখনো রোগীর জন্য অনুমোদিত নয়।',
  };

  return { clinicianReport, patientReport };
}
