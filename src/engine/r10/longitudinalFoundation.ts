/**
 * SHUDDHO R10 — Stage A, J, K: Longitudinal Data Foundation, Persistence Integrity & Future Handover
 *
 * Guarantees:
 * - Strict patient_id + visit_id + record_id isolation (zero cross-patient/cross-visit leakage).
 * - Preserves observation_date vs recorded_at; sorts chronologically by observation_date.
 * - Never fabricates baseline observations or converts missing/null values to 0.
 * - Preserves original_value and original_unit when normalizing units.
 * - Links follow-up periods to immutable approved FinalPrescriptionSnapshot revisions without mutating them.
 */

import { PatientProfile } from '../../types';
import {
  ClinicalTimelineEvent,
  FollowUpVisitRecord,
  HistoricalPrescriptionLink,
  LongitudinalObservation,
  LongitudinalPatientRecord,
  ObservationProvenanceSource,
  R10FuturePhaseHandoverContract,
} from '../../types/r10Longitudinal';
import { safeStorage } from '../../utils/storageManager';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import {
  FinalApprovalStorageAdapter,
  FinalPrescriptionSnapshot,
  loadFinalPrescriptionRevisionHistory,
  loadPersistedFinalPrescriptionSnapshot,
} from '../r91/finalPrescriptionGovernance';

export const R10_LONGITUDINAL_STORAGE_PREFIX = 'shuddho_r10_longitudinal_';

export function getR10LongitudinalStorageKey(patientId: string): string {
  return `${R10_LONGITUDINAL_STORAGE_PREFIX}${patientId}`;
}

export function createEmptyLongitudinalRecord(patientId: string): LongitudinalPatientRecord {
  return {
    schema_version: 1,
    patient_id: patientId,
    baseline_established: false,
    timeline_events: [],
    followup_visits: [],
    observations: [],
    exposures: [],
    questionnaires: [],
    responses: [],
    reassessment_findings: [],
    therapeutic_episodes: [],
    clinician_goals: [],
    updated_at: new Date().toISOString(),
  };
}

/**
 * Sorts clinical timeline events chronologically by observation_date (event time),
 * using recorded_at only as a deterministic tie-breaker.
 */
export function sortTimelineChronologically(events: ClinicalTimelineEvent[]): ClinicalTimelineEvent[] {
  return [...events].sort((a, b) => {
    const tA = new Date(a.observation_date).getTime();
    const tB = new Date(b.observation_date).getTime();
    const validA = Number.isFinite(tA) ? tA : 0;
    const validB = Number.isFinite(tB) ? tB : 0;
    if (validA !== validB) return validA - validB;
    const rA = new Date(a.recorded_at).getTime();
    const rB = new Date(b.recorded_at).getTime();
    return (Number.isFinite(rA) ? rA : 0) - (Number.isFinite(rB) ? rB : 0);
  });
}

/**
 * Normalizes a numeric observation value to canonical unit while preserving original_value and original_unit.
 * Never coerces null/undefined/NaN to 0.
 */
export function createProvenanceObservation(params: {
  observation_id: string;
  patient_id: string;
  visit_id: string;
  domain: LongitudinalObservation['domain'];
  metric_key: string;
  label_en: string;
  label_bn: string;
  value?: number | null;
  value_text?: string | null;
  unit?: string;
  target_unit?: string;
  observation_date: string;
  recorded_at?: string;
  source: ObservationProvenanceSource;
  verification_status?: LongitudinalObservation['verification_status'];
  author_identity: string;
  measurement_context?: string;
  uncertainty_note?: string;
  prescription_link?: HistoricalPrescriptionLink;
  clinical_domain_id?: number;
}): LongitudinalObservation {
  const {
    value,
    value_text = null,
    unit,
    target_unit,
    recorded_at = new Date().toISOString(),
    verification_status = params.source === 'clinician_measured' || params.source === 'laboratory_reported'
      ? 'verified'
      : 'pending_review',
  } = params;

  const isValidNum = typeof value === 'number' && Number.isFinite(value);
  let normalizedVal: number | null = isValidNum ? value : null;
  let normalizedUnit = unit;

  // Deterministic clinical unit conversions (preserving original_value & original_unit!)
  if (isValidNum && unit && target_unit && unit.toLowerCase() !== target_unit.toLowerCase()) {
    const uFrom = unit.toLowerCase();
    const uTo = target_unit.toLowerCase();
    if (uFrom === 'mmol/l' && uTo === 'mg/dl' && (params.metric_key.includes('glucose') || params.metric_key.includes('sugar'))) {
      normalizedVal = Math.round(value * 18.0182 * 10) / 10;
      normalizedUnit = target_unit;
    } else if (uFrom === 'lb' && uTo === 'kg') {
      normalizedVal = Math.round(value * 0.453592 * 100) / 100;
      normalizedUnit = target_unit;
    } else if (uFrom === 'in' && uTo === 'cm') {
      normalizedVal = Math.round(value * 2.54 * 10) / 10;
      normalizedUnit = target_unit;
    }
  }

  return {
    observation_id: params.observation_id,
    patient_id: params.patient_id,
    visit_id: params.visit_id,
    domain: params.domain,
    metric_key: params.metric_key,
    label_en: params.label_en,
    label_bn: params.label_bn,
    value_numeric: normalizedVal,
    value_text,
    unit: normalizedUnit,
    original_value: isValidNum ? value : value_text ?? null,
    original_unit: unit,
    observation_date: params.observation_date,
    recorded_at,
    source: isValidNum || value_text !== null ? params.source : 'missing',
    verification_status,
    author_identity: params.author_identity,
    measurement_context: params.measurement_context,
    uncertainty_note: params.uncertainty_note,
    prescription_link: params.prescription_link,
    clinical_domain_id: params.clinical_domain_id,
  };
}

/**
 * Links an observation or follow-up period to the exact immutable approved FinalPrescriptionSnapshot
 * revision applicable at that visit/date. Never mutates historical snapshots.
 */
export function resolveHistoricalPrescriptionLink(
  storage: FinalApprovalStorageAdapter,
  patientId: string,
  visitId: string,
  observationDate?: string
): HistoricalPrescriptionLink | null {
  if (!patientId || !visitId) return null;

  const revisions = loadFinalPrescriptionRevisionHistory(storage, patientId, visitId)
    .filter(r => r.integrityValid && r.snapshot);

  let matchedSnapshot: FinalPrescriptionSnapshot | null = null;
  if (revisions.length > 0) {
    if (observationDate) {
      const obsTs = new Date(observationDate).getTime();
      const priorOrSame = revisions
        .filter(r => {
          const appTs = new Date(r.snapshot.approved_at).getTime();
          return Number.isFinite(obsTs) && Number.isFinite(appTs) ? appTs <= obsTs : true;
        })
        .sort((a, b) => new Date(b.snapshot.approved_at).getTime() - new Date(a.snapshot.approved_at).getTime());
      matchedSnapshot = priorOrSame[0]?.snapshot || revisions[revisions.length - 1].snapshot;
    } else {
      matchedSnapshot = revisions[revisions.length - 1].snapshot;
    }
  } else {
    const single = loadPersistedFinalPrescriptionSnapshot(storage, patientId, visitId);
    if (single.integrityValid && single.snapshot) {
      matchedSnapshot = single.snapshot;
    }
  }

  if (!matchedSnapshot) return null;

  return {
    patient_id: patientId,
    visit_id: visitId,
    workspace_id: matchedSnapshot.workspace_id,
    prescription_id: matchedSnapshot.prescription_id || matchedSnapshot.weekly_diet_plan?.plan_id || matchedSnapshot.flexible_prescription?.prescription_id,
    revision_id: matchedSnapshot.revision_id || matchedSnapshot.snapshot_id,
    approved_at: matchedSnapshot.approved_at,
    content_fingerprint: matchedSnapshot.approved_content_fingerprint || matchedSnapshot.approval_fingerprint,
    applicable_from: matchedSnapshot.approved_at,
    is_incomplete_legacy: !matchedSnapshot.approved_content_fingerprint,
  };
}

/**
 * Loads or non-destructively migrates a patient's longitudinal record.
 * Never fabricates baseline data when none exists ("Baseline not available").
 */
export function loadOrMigrateLongitudinalPatient(
  patient: PatientProfile,
  storage: FinalApprovalStorageAdapter = safeStorage
): { record: LongitudinalPatientRecord; corruptionDetected: boolean } {
  if (!patient?.id) {
    return { record: createEmptyLongitudinalRecord(''), corruptionDetected: false };
  }
  const key = getR10LongitudinalStorageKey(patient.id);
  const raw = storage.getItem<LongitudinalPatientRecord>(key);

  if (raw) {
    if (typeof raw !== 'object' || raw.patient_id !== patient.id || !Array.isArray(raw.observations)) {
      return { record: createEmptyLongitudinalRecord(patient.id), corruptionDetected: true };
    }
    return {
      record: {
        ...raw,
        timeline_events: sortTimelineChronologically(raw.timeline_events || []),
      },
      corruptionDetected: false,
    };
  }

  // Non-destructive migration from existing verified snapshots/visits ONLY (never fabricate!)
  const migrated = createEmptyLongitudinalRecord(patient.id);
  const snapshots: any[] = Array.isArray((patient as any).visit_snapshots) ? (patient as any).visit_snapshots : [];
  const baselineSnap = snapshots.find((s: any) => s.is_baseline) || snapshots[0];
  if (baselineSnap && baselineSnap.patient_id === patient.id) {
    migrated.baseline_established = true;
    migrated.baseline_visit_id = baselineSnap.visit_id;
    migrated.baseline_date = baselineSnap.visit_date;
    const link = resolveHistoricalPrescriptionLink(storage, patient.id, baselineSnap.visit_id, baselineSnap.visit_date);
    if (typeof baselineSnap.anthropometry?.weight_kg === 'number') {
      migrated.observations.push(
        createProvenanceObservation({
          observation_id: `obs_mig_wt_${baselineSnap.visit_id}`,
          patient_id: patient.id,
          visit_id: baselineSnap.visit_id,
          domain: 'anthropometry',
          metric_key: 'weight_kg',
          label_en: 'Body Weight',
          label_bn: 'শরীরের ওজন',
          value: baselineSnap.anthropometry.weight_kg,
          unit: 'kg',
          observation_date: baselineSnap.visit_date,
          source: 'clinician_measured',
          author_identity: 'legacy_snapshot_migration',
          prescription_link: link || undefined,
          clinical_domain_id: 2,
        })
      );
    }
    migrated.timeline_events.push({
      event_id: `evt_base_${baselineSnap.visit_id}`,
      patient_id: patient.id,
      visit_id: baselineSnap.visit_id,
      prescription_link: link || undefined,
      event_type: 'initial_consultation',
      observation_date: baselineSnap.visit_date,
      recorded_at: baselineSnap.captured_at || baselineSnap.visit_date,
      source: 'clinician_measured',
      verification_status: 'verified',
      title_en: 'Baseline Consultation Snapshot',
      title_bn: 'বেসলাইন কনসাল্টেশন স্ন্যাপশট',
      summary_en: 'Migrated baseline consultation record.',
      summary_bn: 'পূর্ববর্তী বেসলাইন কনসাল্টেশন রেকর্ড।',
      author_identity: 'legacy_snapshot_migration',
    });
  }

  return { record: migrated, corruptionDetected: false };
}

/**
 * Durably saves a patient's longitudinal record with scope check, duplicate ID protection, and read-back verification.
 */
export function saveLongitudinalPatientRecord(
  record: LongitudinalPatientRecord,
  storage: FinalApprovalStorageAdapter = safeStorage
): { ok: boolean; record: LongitudinalPatientRecord; error?: string } {
  if (!record?.patient_id) {
    return { ok: false, record, error: 'Missing patient_id for longitudinal persistence.' };
  }

  // Duplicate observation ID guard & cross-patient guard
  const seenObs = new Set<string>();
  for (const obs of record.observations) {
    if (obs.patient_id !== record.patient_id) {
      return { ok: false, record, error: `Cross-patient observation contamination blocked (${obs.patient_id} !== ${record.patient_id}).` };
    }
    if (seenObs.has(obs.observation_id)) {
      return { ok: false, record, error: `Duplicate observation_id detected: ${obs.observation_id}` };
    }
    seenObs.add(obs.observation_id);
  }

  for (const v of record.followup_visits) {
    if (v.patient_id !== record.patient_id) {
      return { ok: false, record, error: `Cross-patient follow-up visit blocked (${v.patient_id}).` };
    }
  }

  const nextRecord: LongitudinalPatientRecord = {
    ...record,
    timeline_events: sortTimelineChronologically(record.timeline_events),
    updated_at: new Date().toISOString(),
  };

  const key = getR10LongitudinalStorageKey(record.patient_id);
  const wrote = storage.setItem(key, nextRecord);
  const readBack = wrote ? storage.getItem<LongitudinalPatientRecord>(key) : null;
  if (!wrote || !readBack || readBack.patient_id !== record.patient_id || readBack.updated_at !== nextRecord.updated_at) {
    return { ok: false, record, error: 'Storage write-verify failed while persisting longitudinal patient record.' };
  }

  return { ok: true, record: readBack };
}

export function appendTimelineEvent(
  record: LongitudinalPatientRecord,
  event: ClinicalTimelineEvent
): LongitudinalPatientRecord {
  if (event.patient_id !== record.patient_id) {
    return record;
  }
  const deduped = record.timeline_events.filter(e => e.event_id !== event.event_id);
  return {
    ...record,
    timeline_events: sortTimelineChronologically([...deduped, event]),
  };
}

export function upsertFollowUpVisitRecord(
  record: LongitudinalPatientRecord,
  visit: FollowUpVisitRecord
): LongitudinalPatientRecord {
  if (visit.patient_id !== record.patient_id) return record;
  const filtered = record.followup_visits.filter(v => v.visit_id !== visit.visit_id);
  return {
    ...record,
    followup_visits: [...filtered, visit].sort(
      (a, b) => new Date(a.visit_date).getTime() - new Date(b.visit_date).getTime()
    ),
  };
}

/**
 * Stage K01: Exports structured R10 interfaces for future R16, R17, R18, R21, R24 phases
 * without implementing premature causal inference or closed-loop optimization.
 */
export function buildR10FuturePhaseHandover(
  patient: PatientProfile,
  record: LongitudinalPatientRecord
): R10FuturePhaseHandoverContract {
  const unifiedMeds = resolveUnifiedPatientMedications(patient);
  const latestExposure = record.exposures[record.exposures.length - 1];
  const allAssociations = record.responses.flatMap(r => r.associations || []);
  const allMissing = Array.from(new Set(record.responses.flatMap(r => r.missing_observations || [])));
  const allAdverse = Array.from(new Set(record.exposures.flatMap(e => e.adverse_effects_reported || [])));

  return {
    patient_id: patient.id,
    schema_version: 1,
    r16_safety_uncertainty: {
      unresolved_reviews: record.reassessment_findings.filter(f => f.resolution_status === 'unresolved'),
      historical_adverse_events: allAdverse,
      missing_or_uncertain_observations: allMissing,
    },
    r17_nutrient_exposure: {
      exposures: record.exposures,
      confirmed_conditions: patient.selected_conditions || [],
      active_medications: unifiedMeds.active_records,
    },
    r18_optimization_inputs: {
      diet_adherence_pct: latestExposure?.diet_adherence_pct ?? null,
      practical_barriers: latestExposure?.practical_barriers || [],
      food_substitutions_reported: latestExposure?.food_substitutions_reported || [],
      clinician_goals: record.clinician_goals,
    },
    r21_temporal_timeline: {
      events: sortTimelineChronologically(record.timeline_events),
      prescription_links: record.followup_visits
        .map(v => v.linked_prescription)
        .filter((x): x is HistoricalPrescriptionLink => Boolean(x)),
    },
    r24_response_patterns: {
      responses: record.responses,
      associations: allAssociations,
    },
  };
}
