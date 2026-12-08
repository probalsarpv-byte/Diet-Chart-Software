/**
 * SHUDDHO Phase R16 — Cross-Phase Integration (R10/R17/R18/R21/R24) & Durable Persistence
 * E06, E07, E08 Hardened:
 * - Tamper-evident canonical checksums, nested scope validation, duplicate detection & safe V1->V2 migration
 * - Rollback on failed writes / read-back mismatch / quota exhaustion
 * - Explicit archival summaries + storage warnings instead of silent `.slice(-12)` history truncation
 * - Shared knowledge governance persistence separated from patient-visit state
 * - Nullable R18 targets (never coerces missing nutrient targets to 0), distinguishes authorized vs candidate targets,
 *   separates hard constraints vs preferences, includes medication meal constraints & default 'unknown_unverified' feasibility
 */

import type { PatientProfile, WeeklyDietPlan } from '../../types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  EvidenceRevisionEntry,
  R16ArchivedScenarioSummary,
  R16PersistedState,
  R16UncertaintyAssessment,
  R17ReadinessContract,
  R18OptimizationSafetyContract,
  R18TargetSpec,
  SandboxResultClassification,
  SandboxSession,
} from '../../types/r16SafetyIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { buildR10FuturePhaseHandover } from '../r10/longitudinalFoundation';
import type { WorkspaceStorageLike } from '../r91/prescriptionWorkspaceEngine';
import { verifiedWrite, recoveryRequired, clearRecoveryRequired } from '../consolidated/verifiedStorage';
import {
  buildPatientAppliedEvidenceVersions,
  loadLivingEvidenceRegistry,
  SHARED_EVIDENCE_STORAGE_KEY,
} from './livingEvidenceEngine';

const MAX_ACTIVE_SANDBOX_SCENARIOS = 10;
const SOFT_STORAGE_WARNING_BYTES = 450_000;

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r16p_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function getR16StorageKey(patientId: string, visitId: string): string {
  return `shuddho_r16_safety_${patientId}_${visitId || 'default_visit'}`;
}

export function computeR16PersistedStateChecksum(state: Omit<R16PersistedState, 'integrity_checksum'>): string {
  const normalized = {
    schema_version: state.schema_version,
    patient_id: state.patient_id,
    visit_id: state.visit_id,
    workspace_id: state.workspace_id || null,
    uncertainty_reconciliations: state.uncertainty_reconciliations || {},
    evidence_lifecycle_overrides: state.evidence_lifecycle_overrides || {},
    patient_applied_evidence_versions: state.patient_applied_evidence_versions || {},
    sandbox_scenarios: state.sandbox_scenarios || [],
    archived_scenario_summaries: state.archived_scenario_summaries || [],
    updated_at: state.updated_at,
  };
  return stableHash(JSON.stringify(normalized));
}

export function createEmptyR16State(patientId: string, visitId: string): R16PersistedState {
  const base: Omit<R16PersistedState, 'integrity_checksum'> = {
    schema_version: 2,
    patient_id: patientId,
    visit_id: visitId || 'default_visit',
    uncertainty_reconciliations: {},
    evidence_lifecycle_overrides: {},
    patient_applied_evidence_versions: {},
    sandbox_scenarios: [],
    archived_scenario_summaries: [],
    corrupted_recovery_required: false,
    updated_at: new Date().toISOString(),
  };
  return {
    ...base,
    integrity_checksum: computeR16PersistedStateChecksum(base),
  };
}

export function loadR16PersistedState(
  patientId: string,
  visitId: string,
  storage: WorkspaceStorageLike
): { state: R16PersistedState; corrupted: boolean; corruptionReason?: string } {
  const effectiveVisitId = visitId || 'default_visit';
  if (!patientId) {
    return { state: createEmptyR16State('default', effectiveVisitId), corrupted: false };
  }
  const key = getR16StorageKey(patientId, effectiveVisitId);
  const raw = storage.getItem<R16PersistedState>(key);
  if (!raw) {
    const state = createEmptyR16State(patientId, effectiveVisitId);
    if (recoveryRequired(key)) return { state: { ...state, corrupted_recovery_required: true }, corrupted: true, corruptionReason: 'R16 missing after failed rollback.' };
    return { state, corrupted: false };
  }

  const failCorrupted = (reason: string) => ({
    state: {
      ...createEmptyR16State(patientId, effectiveVisitId),
      corrupted_recovery_required: true,
      corrupted_reason: reason,
    },
    corrupted: true,
    corruptionReason: reason,
  });

  if (recoveryRequired(key)) return failCorrupted('R16 storage recovery required after failed rollback.');
  if (
    typeof raw !== 'object' ||
    (raw.schema_version !== 1 && raw.schema_version !== 2) ||
    raw.patient_id !== patientId ||
    raw.visit_id !== effectiveVisitId ||
    typeof raw.uncertainty_reconciliations !== 'object' ||
    raw.uncertainty_reconciliations === null ||
    typeof raw.evidence_lifecycle_overrides !== 'object' ||
    raw.evidence_lifecycle_overrides === null ||
    !Array.isArray(raw.sandbox_scenarios)
  ) {
    return failCorrupted('R16 storage envelope invalid or patient/visit scope mismatch.');
  }

  // Nested scenario scope & duplicate ID checks (E06)
  const seenIds = new Set<string>();
  for (const sc of raw.sandbox_scenarios) {
    if (!sc || !sc.sandbox_id) {
      return failCorrupted('Corrupted sandbox scenario entry missing sandbox_id.');
    }
    if (seenIds.has(sc.sandbox_id)) {
      return failCorrupted(`Duplicate sandbox_id "${sc.sandbox_id}" detected.`);
    }
    seenIds.add(sc.sandbox_id);
    if (sc.patient_id !== patientId || sc.visit_id !== effectiveVisitId) {
      return failCorrupted(`Nested cross-patient or cross-visit sandbox scenario "${sc.sandbox_id}" detected.`);
    }
  }

  // Verify checksum for V2 records (and safely migrate V1 records without checksum)
  if (raw.schema_version === 2 && !raw.integrity_checksum) return failCorrupted('R16 V2 integrity checksum missing.');
  if (raw.integrity_checksum) {
    const { integrity_checksum, storage_warning, corrupted_recovery_required, corrupted_reason, ...rest } = raw;
    void storage_warning;
    void corrupted_recovery_required;
    void corrupted_reason;
    const expected = computeR16PersistedStateChecksum(rest);
    if (integrity_checksum !== expected) {
      return failCorrupted('R16 storage integrity checksum mismatch (tampering or partial write detected).');
    }
  } else if (raw.schema_version === 1) {
    // Safe non-destructive V1 -> V2 migration preserving all data
    const migratedBase: Omit<R16PersistedState, 'integrity_checksum'> = {
      ...raw,
      schema_version: 2,
      archived_scenario_summaries: raw.archived_scenario_summaries || [],
      patient_applied_evidence_versions: raw.patient_applied_evidence_versions || {},
    };
    return {
      state: {
        ...migratedBase,
        integrity_checksum: computeR16PersistedStateChecksum(migratedBase),
      },
      corrupted: false,
    };
  }

  return { state: raw, corrupted: false };
}

function compactSandboxForStorage(session: SandboxSession): SandboxSession {
  const stripAlt = (plan: WeeklyDietPlan): WeeklyDietPlan => ({
    ...plan,
    days: (plan.days || []).map(d => ({
      ...d,
      meals: (d.meals || []).map(m => ({
        ...m,
        items: (m.items || []).map(it => ({ ...it, alternatives: [] })),
      })),
    })),
  });
  return {
    ...session,
    baseline_plan: session.baseline_plan ? stripAlt(session.baseline_plan) : null,
    candidate_plan: session.candidate_plan ? stripAlt(session.candidate_plan) : null,
  };
}

function toArchiveSummary(session: SandboxSession): R16ArchivedScenarioSummary {
  return {
    sandbox_id: session.sandbox_id,
    patient_id: session.patient_id,
    visit_id: session.visit_id,
    created_at: session.created_at,
    clinician_id: session.clinician_id,
    classification: session.classification,
    baseline_fingerprint: session.baseline_fingerprint,
    operation_types: (session.operations || []).map(o => o.operation_type),
    archived_at: new Date().toISOString(),
    transferred_to_draft_at: session.transferred_to_draft_at,
  };
}

export function saveR16PersistedState(
  state: R16PersistedState,
  storage: WorkspaceStorageLike,
  options?: { expectedUpdatedAt?: string }
): { ok: boolean; state: R16PersistedState; error?: string; warning?: string } {
  if (!state.patient_id || !state.visit_id) {
    return { ok: false, state, error: 'Missing patient or visit scope for R16 persistence.' };
  }
  if (state.corrupted_recovery_required) {
    return { ok: false, state, error: 'Unresolved R16 storage corruption requires explicit recovery before saving.' };
  }

  const key = getR16StorageKey(state.patient_id, state.visit_id);
  const previousSnapshot = storage.getItem<R16PersistedState>(key);
  if (recoveryRequired(key) || (previousSnapshot && loadR16PersistedState(state.patient_id, state.visit_id, storage).corrupted)) {
    return { ok: false, state: { ...state, corrupted_recovery_required: true }, error: 'Existing R16 storage requires recovery; write rejected.' };
  }

  // Stale-write protection if caller passed expectedUpdatedAt
  if (
    options?.expectedUpdatedAt &&
    previousSnapshot &&
    previousSnapshot.updated_at &&
    previousSnapshot.updated_at !== options.expectedUpdatedAt
  ) {
    return {
      ok: false,
      state: previousSnapshot,
      error: 'Stale R16 state write rejected because storage was updated concurrently.',
    };
  }

  // Nested scope & uniqueness validation prior to write
  const seenIds = new Set<string>();
  for (const s of state.sandbox_scenarios) {
    if (!s.sandbox_id) return { ok: false, state, error: 'Sandbox scenario missing unique sandbox_id.' };
    if (seenIds.has(s.sandbox_id)) return { ok: false, state, error: `Duplicate sandbox_id "${s.sandbox_id}".` };
    seenIds.add(s.sandbox_id);
    if (s.patient_id !== state.patient_id || s.visit_id !== state.visit_id) {
      return { ok: false, state, error: `Cross-patient/visit sandbox scenario "${s.sandbox_id}" rejected.` };
    }
  }

  // Explicit archival policy instead of silent `.slice(-12)` truncation
  const compactedAll = state.sandbox_scenarios.map(compactSandboxForStorage);
  let activeScenarios = compactedAll;
  const archived = [...(state.archived_scenario_summaries || [])];
  if (compactedAll.length > MAX_ACTIVE_SANDBOX_SCENARIOS) {
    const overflowCount = compactedAll.length - MAX_ACTIVE_SANDBOX_SCENARIOS;
    const toArchive = compactedAll.slice(0, overflowCount);
    activeScenarios = compactedAll.slice(overflowCount);
    const archivedIds = new Set(archived.map(a => a.sandbox_id));
    for (const s of toArchive) {
      if (!archivedIds.has(s.sandbox_id)) {
        archived.push(toArchiveSummary(s));
      }
    }
  }

  const nowIso = new Date().toISOString();
  const baseNext: Omit<R16PersistedState, 'integrity_checksum'> = {
    ...state,
    schema_version: 2,
    sandbox_scenarios: activeScenarios,
    archived_scenario_summaries: archived,
    patient_applied_evidence_versions:
      state.patient_applied_evidence_versions && Object.keys(state.patient_applied_evidence_versions).length > 0
        ? state.patient_applied_evidence_versions
        : buildPatientAppliedEvidenceVersions(state.evidence_lifecycle_overrides),
    corrupted_recovery_required: false,
    updated_at: nowIso,
  };

  const payloadBytes = JSON.stringify(baseNext).length;
  const storageWarning =
    payloadBytes > SOFT_STORAGE_WARNING_BYTES
      ? `R16 visit storage size (${Math.round(payloadBytes / 1024)} KB) approaching browser quota; older scenarios archived to summaries.`
      : undefined;

  const nextState: R16PersistedState = {
    ...baseNext,
    ...(storageWarning ? { storage_warning: storageWarning } : {}),
    integrity_checksum: computeR16PersistedStateChecksum(baseNext),
  };

  const write = verifiedWrite(storage, key, nextState);
  if (!write.ok) return { ok: false, state: { ...(previousSnapshot || state), corrupted_recovery_required: !write.rollbackVerified }, error: write.rollbackVerified ? 'R16 write/read-back failed; previous content restored.' : 'R16 rollback failed; recovery required.' };
  const verified = loadR16PersistedState(state.patient_id, state.visit_id, storage);
  if (verified.corrupted) return { ok: false, state: verified.state, error: verified.corruptionReason || 'R16 post-write checksum invalid.' };
  return { ok: true, state: verified.state, warning: storageWarning };
}

export function clearCorruptedR16StateWithAudit(
  patientId: string,
  visitId: string,
  storage: WorkspaceStorageLike
): { ok: boolean; state: R16PersistedState; error?: string } {
  const fresh = createEmptyR16State(patientId, visitId);
  const key = getR16StorageKey(patientId, visitId);
  const raw = storage.getItem(key);
  if (raw !== null && !verifiedWrite(storage, `${key}::recovery_archive::${Date.now()}`, { patient_id: patientId, visit_id: visitId, archived_at: new Date().toISOString(), previous: raw }).ok) return { ok: false, state: fresh, error: 'Cannot archive previous R16 data; recovery aborted.' };
  if (!verifiedWrite(storage, key, fresh).ok) return { ok: false, state: fresh, error: 'Unable to verify R16 recovery write.' };
  clearRecoveryRequired(key);
  return { ok: true, state: fresh };
}

// ── E07: Shared Clinical Knowledge Governance Persistence ────────────────────

export function loadSharedEvidenceOverrides(
  storage: WorkspaceStorageLike
): { overrides: Record<string, EvidenceRevisionEntry[]>; corrupted: boolean } {
  const raw = storage.getItem<{ schema_version?: number; overrides?: Record<string, EvidenceRevisionEntry[]> }>(
    SHARED_EVIDENCE_STORAGE_KEY
  );
  if (!raw) return { overrides: {}, corrupted: false };
  if (typeof raw !== 'object' || typeof raw.overrides !== 'object' || raw.overrides === null) {
    return { overrides: {}, corrupted: true };
  }
  return { overrides: raw.overrides, corrupted: false };
}

export function saveSharedEvidenceOverrides(
  overrides: Record<string, EvidenceRevisionEntry[]>,
  storage: WorkspaceStorageLike
): { ok: boolean; error?: string } {
  const prev = storage.getItem(SHARED_EVIDENCE_STORAGE_KEY);
  const next = { schema_version: 1, overrides, updated_at: new Date().toISOString() };
  if (!storage.setItem(SHARED_EVIDENCE_STORAGE_KEY, next)) {
    if (prev) storage.setItem(SHARED_EVIDENCE_STORAGE_KEY, prev);
    return { ok: false, error: 'Failed to persist shared evidence governance overrides.' };
  }
  const readBack = storage.getItem<{ updated_at?: string }>(SHARED_EVIDENCE_STORAGE_KEY);
  if (!readBack || readBack.updated_at !== next.updated_at) {
    if (prev) storage.setItem(SHARED_EVIDENCE_STORAGE_KEY, prev);
    return { ok: false, error: 'Shared evidence override read-back mismatch; rolled back.' };
  }
  return { ok: true };
}

// ── E08: R17 & R18 Integration Contracts ──────────────────────────────────────

export function buildR17ReadinessContract(params: {
  patient: PatientProfile;
  visitId: string;
  uncertaintyAssessment: R16UncertaintyAssessment;
  longitudinalRecord: LongitudinalPatientRecord;
  r16State: R16PersistedState;
  sharedEvidenceOverrides?: Record<string, EvidenceRevisionEntry[]>;
}): R17ReadinessContract {
  const { patient, visitId, uncertaintyAssessment, longitudinalRecord, r16State, sharedEvidenceOverrides } = params;
  const effectiveOverrides = sharedEvidenceOverrides || r16State.evidence_lifecycle_overrides;
  return {
    patient_id: patient.id,
    visit_id: visitId,
    context_fingerprint: uncertaintyAssessment.context_fingerprint,
    evidence_references: loadLivingEvidenceRegistry(effectiveOverrides),
    uncertainty_records: uncertaintyAssessment.records,
    unresolved_constraints: uncertaintyAssessment.blocking_reasons_en,
    r10_handover: buildR10FuturePhaseHandover(patient, longitudinalRecord),
  };
}

function makeR18TargetSpec(
  val: number | null | undefined,
  unit: string,
  authStatus: R18TargetSpec['authorization_status'],
  scope: R18TargetSpec['temporal_scope']
): R18TargetSpec {
  const valid = typeof val === 'number' && Number.isFinite(val) && val > 0;
  return {
    value: valid ? val : null,
    unit,
    authorization_status: valid ? authStatus : 'missing_unresolved',
    temporal_scope: scope,
  };
}

export function buildR18OptimizationSafetyContract(params: {
  patient: PatientProfile;
  visitId: string;
  uncertaintyAssessment: R16UncertaintyAssessment;
  r5Contract?: R5NutritionAdjustmentContract | null;
  medications?: R5MedicationRecord[];
  longitudinalRecord?: LongitudinalPatientRecord | null;
  r16State: R16PersistedState;
  sharedEvidenceOverrides?: Record<string, EvidenceRevisionEntry[]>;
  candidateFeasibility?: SandboxResultClassification | 'unknown_unverified';
}): R18OptimizationSafetyContract {
  const {
    patient,
    visitId,
    uncertaintyAssessment,
    r5Contract,
    medications,
    longitudinalRecord,
    r16State,
    sharedEvidenceOverrides,
    // E08: Never default unknown feasibility to affirmative safe result
    candidateFeasibility = 'unknown_unverified',
  } = params;

  const effectiveOverrides = sharedEvidenceOverrides || r16State.evidence_lifecycle_overrides;
  const evidence = loadLivingEvidenceRegistry(effectiveOverrides);
  const hardConstraints = [
    ...(patient.confirmed_allergies || []).map(a => `EXCLUDE_ALLERGEN:${a}`),
    ...(patient.clinician_disallowed_foods || []).map(f => `EXCLUDE_FOOD:${f}`),
  ];

  // Do NOT treat BMR as a universal non-overridable therapeutic floor; reflect population & clinician strategy cleanly
  const isAdultStandardBmrFloor =
    patient.population_group !== 'pediatric' &&
    patient.population_group !== 'pregnancy' &&
    patient.bmr_floor_strategy !== 'unrestricted_clinical_guidance' &&
    typeof patient.calculated?.bmr === 'number' &&
    Number.isFinite(patient.calculated.bmr) &&
    patient.calculated.bmr > 0;
  if (isAdultStandardBmrFloor) {
    hardConstraints.push(`BMR_FLOOR_STRATEGY_${(patient.bmr_floor_strategy || 'clamped_to_bmr').toUpperCase()}:${patient.calculated!.bmr}`);
  }
  if (patient.feeding_status?.route === 'npo_nil_per_os' || patient.feeding_status?.route === 'unknown') {
    hardConstraints.push(`FEEDING_ROUTE_BLOCK:${patient.feeding_status.route}`);
  }
  if (r5Contract?.nutrient_constraints?.potassium_mg_max != null) {
    hardConstraints.push(`POTASSIUM_DAILY_MAX_MG:${r5Contract.nutrient_constraints.potassium_mg_max}`);
  }
  if (r5Contract?.nutrient_constraints?.phosphorus_mg_max != null) {
    hardConstraints.push(`PHOSPHORUS_DAILY_MAX_MG:${r5Contract.nutrient_constraints.phosphorus_mg_max}`);
  }
  if (r5Contract?.nutrient_constraints?.sodium_mg_max != null) {
    hardConstraints.push(`SODIUM_DAILY_MAX_MG:${r5Contract.nutrient_constraints.sodium_mg_max}`);
  }

  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records,
  });
  const medicationMealConstraints = unifiedMeds.active_records
    .filter(m => m.relationship_to_meals || (m.administration_times?.length || 0) > 0 || /warfarin|insulin|levothyroxine/i.test(m.generic_name))
    .map(m => ({
      medication_name: m.generic_name,
      relationship_to_meals: m.relationship_to_meals || 'unspecified',
      administration_times: [...(m.administration_times || [])],
      constraint_note_en: m.prescriber_instructions || `Coordinate meal timing with ${m.generic_name} (${m.relationship_to_meals || 'see timing'}).`,
    }));

  const calc = patient.calculated;
  const validNum = (n: number | null | undefined): number | null =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;

  // Distinguish clinician-authorized targets vs calculated candidates (missing remains null, NEVER coerced to 0)
  const proteinMaxFromR5 =
    r5Contract?.nutrient_constraints?.protein_g_per_kg != null && typeof patient.weight_kg === 'number' && patient.weight_kg > 0
      ? Math.round(r5Contract.nutrient_constraints.protein_g_per_kg * patient.weight_kg * 10) / 10
      : null;

  const carbsAuth = validNum(r5Contract?.nutrient_constraints?.carbohydrate_g_max);
  const potassiumAuth = validNum(r5Contract?.nutrient_constraints?.potassium_mg_max);
  const phosphorusAuth = validNum(r5Contract?.nutrient_constraints?.phosphorus_mg_max);
  const sodiumAuth = validNum(r5Contract?.nutrient_constraints?.sodium_mg_max);
  const fluidAuth = validNum(
    r5Contract?.nutrient_constraints?.fluid_ml_max ??
      patient.fluid_prescription?.total_fluid_limit_ml ??
      (patient.clinical_safety?.fluid_restriction?.is_restricted ? patient.clinical_safety.fluid_restriction.limit_ml : null)
  );

  const adjustablePrefs = [
    ...(patient.dietary_preferences?.preferred_oil ? [`preferred_oil:${patient.dietary_preferences.preferred_oil}`] : []),
    ...(patient.dietary_preferences?.meal_structure ? [`meal_structure:${patient.dietary_preferences.meal_structure}`] : []),
    ...(patient.dietary_preferences?.is_vegetarian ? ['vegetarian:true'] : []),
  ];

  return {
    patient_id: patient.id,
    visit_id: visitId,
    context_fingerprint: uncertaintyAssessment.context_fingerprint,
    hard_constraints: hardConstraints,
    preferences: adjustablePrefs,
    medication_meal_constraints: medicationMealConstraints,
    authorized_nutrient_targets: {
      energy_kcal: null, // Computed targets are candidate values unless formally authorized separately
      protein_g: proteinMaxFromR5,
      carbs_g: carbsAuth,
      fat_g: null,
      potassium_ceiling_mg: potassiumAuth,
      phosphorus_ceiling_mg: phosphorusAuth,
      sodium_ceiling_mg: sodiumAuth,
      fluid_limit_ml: fluidAuth,
      detailed_targets: {
        energy_kcal: makeR18TargetSpec(validNum(calc?.target_calories), 'kcal/day', 'calculated_candidate_only', 'day'),
        protein_g: makeR18TargetSpec(
          proteinMaxFromR5 ?? validNum(calc?.target_protein_g),
          'g/day',
          proteinMaxFromR5 !== null ? 'clinician_authorized' : 'calculated_candidate_only',
          'day'
        ),
        carbs_g: makeR18TargetSpec(
          carbsAuth ?? validNum(calc?.target_carbs_g),
          'g/day',
          carbsAuth !== null ? 'clinician_authorized' : 'calculated_candidate_only',
          'day'
        ),
        fat_g: makeR18TargetSpec(validNum(calc?.target_fat_g), 'g/day', 'calculated_candidate_only', 'day'),
        potassium_mg: makeR18TargetSpec(potassiumAuth, 'mg/day', 'clinician_authorized', 'day'),
        phosphorus_mg: makeR18TargetSpec(phosphorusAuth, 'mg/day', 'clinician_authorized', 'day'),
        sodium_mg: makeR18TargetSpec(sodiumAuth, 'mg/day', 'clinician_authorized', 'day'),
        fluid_ml: makeR18TargetSpec(
          fluidAuth,
          'mL/day',
          r5Contract?.nutrient_constraints?.fluid_ml_max != null ? 'clinician_authorized' : 'patient_specific_rx',
          'day'
        ),
      },
    },
    calculated_candidate_targets: {
      energy_kcal: validNum(calc?.target_calories),
      protein_g: validNum(calc?.target_protein_g),
      carbs_g: validNum(calc?.target_carbs_g),
      fat_g: validNum(calc?.target_fat_g),
      bmr_kcal: validNum(calc?.bmr),
      bmr_floor_strategy: patient.bmr_floor_strategy || null,
    },
    adjustable_preferences: adjustablePrefs,
    relevant_uncertainty_ids: uncertaintyAssessment.records.map(r => r.uncertainty_id),
    unresolved_safety_findings: uncertaintyAssessment.blocking_reasons_en,
    mandatory_review_required: uncertaintyAssessment.has_blocking_uncertainty || uncertaintyAssessment.mandatory_review_count > 0,
    evidence_ids: evidence.map(e => e.evidence_id),
    evidence_references: evidence.map(e => ({
      evidence_id: e.evidence_id,
      clinical_rule_id: e.clinical_rule_id,
      guideline_version: e.guideline_version,
      review_status: e.review_status,
      source_verified: e.source_verified,
    })),
    r10_longitudinal_context: longitudinalRecord ? buildR10FuturePhaseHandover(patient, longitudinalRecord) : undefined,
    candidate_feasibility_status: candidateFeasibility,
  };
}
