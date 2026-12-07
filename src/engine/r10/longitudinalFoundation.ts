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
  observationDate?: string,
  priorVisitIds?: string[]
): HistoricalPrescriptionLink | null {
  if (!patientId || !visitId) return null;

  const candidateVisitIds = Array.from(new Set([visitId, ...(priorVisitIds || [])].filter(Boolean)));
  const obsEndTs = observationDate
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(observationDate) ? `${observationDate}T23:59:59.999Z` : observationDate).getTime()
    : NaN;

  const validCandidates: Array<{ snapshot: FinalPrescriptionSnapshot; visitId: string }> = [];

  for (const cid of candidateVisitIds) {
    const revisions = loadFinalPrescriptionRevisionHistory(storage, patientId, cid)
      .filter(r =>
        r.integrityValid &&
        r.snapshot &&
        r.snapshot.patient_id === patientId &&
        r.snapshot.visit_id === cid
      );

    if (revisions.length > 0) {
      for (const r of revisions) {
        validCandidates.push({ snapshot: r.snapshot, visitId: cid });
      }
    } else {
      const single = loadPersistedFinalPrescriptionSnapshot(storage, patientId, cid);
      if (
        single.integrityValid &&
        single.snapshot &&
        single.snapshot.patient_id === patientId &&
        single.snapshot.visit_id === cid
      ) {
        validCandidates.push({ snapshot: single.snapshot, visitId: cid });
      }
    }
  }

  if (validCandidates.length === 0) return null;

  // E02: Never associate an observation with a prescription approved AFTER the observation date.
  // Remove unsafe latest-revision fallback when no temporally applicable revision exists.
  const applicable = validCandidates
    .filter(c => {
      if (!observationDate || !Number.isFinite(obsEndTs)) return true;
      const appTs = new Date(c.snapshot.approved_at).getTime();
      return Number.isFinite(appTs) && appTs <= obsEndTs;
    })
    .sort((a, b) => new Date(b.snapshot.approved_at).getTime() - new Date(a.snapshot.approved_at).getTime());

  const chosen = applicable[0];
  if (!chosen) return null;

  const matchedSnapshot = chosen.snapshot;
  return {
    patient_id: patientId,
    visit_id: chosen.visitId,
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
      const corrupted = createEmptyLongitudinalRecord(patient.id);
      corrupted.corruption_detected = true;
      return { record: corrupted, corruptionDetected: true };
    }
    return {
      record: {
        ...raw,
        corruption_detected: false,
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
function canonicalRecordContentHash(rec: LongitudinalPatientRecord): string {
  const str = JSON.stringify({
    patient_id: rec.patient_id,
    baseline_established: rec.baseline_established,
    obs: rec.observations.map(o => `${o.observation_id}:${o.value_numeric ?? ''}:${o.value_text ?? ''}:${o.observation_date}`),
    visits: rec.followup_visits.map(v => `${v.visit_id}:${v.visit_date}`),
    exp: rec.exposures.map(e => `${e.exposure_id}:${e.diet_adherence_pct ?? ''}`),
    q: rec.questionnaires.map(q => `${q.record_id}:${q.status}:${Object.keys(q.answers).length}`),
    archQ: (rec.archived_questionnaires || []).map(q => `${q.record_id}:${q.status}`),
    trig: rec.reassessment_findings.map(f => `${f.trigger_id}:${f.resolution_status}`),
    ep: rec.therapeutic_episodes.map(e => `${e.episode_id}:${e.current_phase}:${e.historical_phases.length}`),
    authReports: (rec.authorized_progress_reports || []).map(r => r.report_id),
    tl: rec.timeline_events.map(t => t.event_id),
  });
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `r10_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function saveLongitudinalPatientRecord(
  record: LongitudinalPatientRecord,
  storage: FinalApprovalStorageAdapter = safeStorage
): { ok: boolean; record: LongitudinalPatientRecord; error?: string } {
  if (!record?.patient_id) {
    return { ok: false, record, error: 'Missing patient_id for longitudinal persistence.' };
  }
  if (record.corruption_detected) {
    return {
      ok: false,
      record,
      error: 'Corrupted longitudinal storage record detected; refusing to overwrite existing data.',
    };
  }

  const checkUniqueAndScope = <T extends { patient_id: string }>(
    items: T[],
    idGetter: (item: T) => string,
    label: string
  ): string | null => {
    const seen = new Set<string>();
    for (const item of items) {
      if (item.patient_id !== record.patient_id) {
        return `Cross-patient ${label} contamination blocked (${item.patient_id} !== ${record.patient_id}).`;
      }
      const id = idGetter(item);
      if (!id) return `Missing ${label} identifier.`;
      if (seen.has(id)) return `Duplicate ${label} ID detected: ${id}`;
      seen.add(id);
    }
    return null;
  };

  const errMsg =
    checkUniqueAndScope(record.observations, o => o.observation_id, 'observation') ||
    checkUniqueAndScope(record.followup_visits, v => v.visit_id, 'followup_visit') ||
    checkUniqueAndScope(record.exposures, e => e.exposure_id, 'exposure') ||
    checkUniqueAndScope(record.questionnaires, q => q.record_id, 'questionnaire') ||
    checkUniqueAndScope(record.responses, r => r.record_id, 'response') ||
    checkUniqueAndScope(record.reassessment_findings, f => `${f.trigger_id}:${f.visit_id}`, 'reassessment_finding') ||
    checkUniqueAndScope(record.therapeutic_episodes, e => e.episode_id, 'therapeutic_episode') ||
    checkUniqueAndScope(record.timeline_events, t => t.event_id, 'timeline_event') ||
    checkUniqueAndScope(record.authorized_progress_reports || [], r => r.report_id, 'authorized_progress_report');

  if (errMsg) {
    return { ok: false, record, error: errMsg };
  }

  const key = getR10LongitudinalStorageKey(record.patient_id);
  const previousStored = storage.getItem<LongitudinalPatientRecord>(key);
  if (previousStored) {
    if (
      typeof previousStored !== 'object' ||
      previousStored.patient_id !== record.patient_id ||
      !Array.isArray(previousStored.observations)
    ) {
      return {
        ok: false,
        record,
        error: 'Existing storage record is corrupted; refusing to overwrite corrupted data.',
      };
    }
    if (previousStored.updated_at && record.updated_at && previousStored.updated_at > record.updated_at) {
      return {
        ok: false,
        record: previousStored,
        error: 'Stale longitudinal record cannot overwrite a newer verified save.',
      };
    }
  }

  const nextRecord: LongitudinalPatientRecord = {
    ...record,
    corruption_detected: false,
    timeline_events: sortTimelineChronologically(record.timeline_events),
    updated_at: new Date().toISOString(),
  };
  const expectedHash = canonicalRecordContentHash(nextRecord);

  const rollbackToPrevious = (): boolean => {
    if (previousStored) {
      const ok = storage.setItem(key, previousStored);
      const rb = ok ? storage.getItem<LongitudinalPatientRecord>(key) : null;
      return Boolean(ok && rb && canonicalRecordContentHash(rb) === canonicalRecordContentHash(previousStored));
    }
    storage.removeItem?.(key);
    return storage.getItem(key) === null;
  };

  const wrote = storage.setItem(key, nextRecord);
  const readBack = wrote ? storage.getItem<LongitudinalPatientRecord>(key) : null;
  if (
    !wrote ||
    !readBack ||
    readBack.patient_id !== record.patient_id ||
    readBack.updated_at !== nextRecord.updated_at ||
    canonicalRecordContentHash(readBack) !== expectedHash
  ) {
    const rbOk = rollbackToPrevious();
    return {
      ok: false,
      record: previousStored || record,
      error: rbOk
        ? 'Storage write-verify failed; rolled back cleanly to previous verified longitudinal state.'
        : 'Storage write-verify and rollback failed while persisting longitudinal patient record.',
    };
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
