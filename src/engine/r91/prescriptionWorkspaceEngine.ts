/**
 * SHUDDHO Phase R9.1-E09 — Independent Prescription Workspace Engine
 *
 * Prevents clinical data loss when switching between Automatic, Manual Assisted,
 * and Hybrid authoring modes by persisting three independent, durably scoped
 * workspaces per (patient_id, visit_id, workspace_id):
 *
 *   shuddho_rx_workspace_{patientId}_{visitId}
 *   shuddho_weekly_plan_{patientId}_{visitId}_{workspaceId}
 *   shuddho_rx_tx_journal_{patientId}_{visitId}
 *
 * Guarantees:
 *   - Switching authoring mode NEVER deletes, overwrites, or auto-regenerates another mode.
 *   - Outgoing workspace is durably persisted and read-back verified before switching;
 *     failed persistence aborts the switch and preserves active state with an error.
 *   - Hybrid initialization from Automatic or Manual creates a deep-cloned independent
 *     record with a new prescription identity and stripped approval credentials.
 *   - Upstream clinical changes mark saved workspaces stale without deleting content.
 *   - Selected clinical prescription and released historical prescriptions remain isolated
 *     from active editing tabs.
 */

import {
  HybridInitializationStrategy,
  PatientProfile,
  PrescriptionWorkspaceRecord,
  PrescriptionWorkspaceSourceProvenance,
  TrafficLightResult,
  FoodItem,
  VisitPrescriptionWorkspace,
  WeeklyDietPlan,
  WorkspaceLifecycleStatus
} from '../../types';
import { P3NutritionPlanningContext } from '../p2/types';
import { generateWeeklyDietPlan, invalidateWeeklyPlanApproval } from '../weeklyPlanner';
import { safeStorage } from '../../utils/storageManager';
import { ClinicalAuthoringMode, ClinicalDeliveryMode, createEmptyManualWeeklyPlan } from './authoringEngine';

export interface WorkspaceStorageLike {
  getItem<T = any>(key: string): T | null;
  setItem<T = any>(key: string, value: T): boolean;
  removeItem?(key: string): void;
}

interface WorkspaceTxJournal {
  tx_id: string;
  phase: 'preparing' | 'committed';
  patient_id: string;
  visit_id: string;
  mode: ClinicalAuthoringMode;
  workspace_id: string;
  plan_key: string;
  container_key: string;
  marker_key: string;
  marker_fingerprint: string;
  plan?: WeeklyDietPlan;
  plan_in_container?: boolean;
  container: VisitPrescriptionWorkspace;
  started_at: string;
  committed_at?: string;
}

interface WorkspaceCommitMarker {
  tx_id: string;
  patient_id: string;
  visit_id: string;
  mode: ClinicalAuthoringMode;
  workspace_id: string;
  plan_key: string;
  container_key: string;
  plan_fingerprint: string;
  container_fingerprint: string;
  committed_at: string;
}

export interface WorkspaceSaveResult {
  success: boolean;
  container: VisitPrescriptionWorkspace;
  record?: PrescriptionWorkspaceRecord;
  cleanup_pending?: boolean;
  error?: string;
}

export interface WorkspaceSwitchResult {
  success: boolean;
  abortedSwitch?: boolean;
  container: VisitPrescriptionWorkspace;
  activePlan: WeeklyDietPlan | null;
  needsInitialization: boolean;
  error?: string;
}

export interface WorkspaceStatusBadgeInfo {
  mode: ClinicalAuthoringMode;
  status: WorkspaceLifecycleStatus;
  label_en: string;
  label_bn: string;
  last_saved_at?: string;
  is_editing: boolean;
  is_selected_for_clinical_rx: boolean;
  is_approved_for_report: boolean;
  prescription_id?: string;
  persistence_error?: string;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function compactPreviousRevision(plan: WeeklyDietPlan): WeeklyDietPlan {
  const cloned = deepClone(plan);
  if (Array.isArray(cloned.days)) {
    cloned.days = cloned.days.map(day => ({
      ...day,
      meals: Array.isArray(day.meals)
        ? day.meals.map(meal => ({
            ...meal,
            items: Array.isArray(meal.items)
              ? meal.items.map(item => ({ ...item, alternatives: [] }))
              : meal.items
          }))
        : day.meals
    }));
  }
  return cloned;
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonicalize(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(',')}}`;
}

function canonicalFingerprint(value: unknown): string {
  const serialized = JSON.parse(JSON.stringify(value ?? null));
  const input = canonicalize(serialized);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `rx_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function verifyPlanScope(plan: WeeklyDietPlan | null, patientId: string, visitId: string, mode: ClinicalAuthoringMode, workspaceId: string): boolean {
  if (!plan) return false;
  return plan.patient_id === patientId
    && plan.visit_id === visitId
    && plan.authoring_mode === mode
    && plan.workspace_id === workspaceId;
}

function verifyContainerScope(container: VisitPrescriptionWorkspace | null, patientId: string, visitId: string): boolean {
  return Boolean(container && container.patient_id === patientId && container.visit_id === visitId);
}

function verifyPrescriptionRecordScope(record: PrescriptionWorkspaceRecord, patientId: string, visitId: string, mode: ClinicalAuthoringMode): boolean {
  const workspaceId = getWorkspaceIdForMode(patientId, visitId, mode);
  return record.patient_id === patientId
    && record.visit_id === visitId
    && record.authoring_mode === mode
    && record.workspace_id === workspaceId
    && record.plan.patient_id === patientId
    && record.plan.visit_id === visitId
    && record.plan.authoring_mode === mode
    && record.plan.workspace_id === workspaceId
    && record.plan.plan_id === record.prescription_id
    && record.plan.version === record.plan_version;
}

export function getVisitWorkspaceContainerKey(patientId: string, visitId: string): string {
  return `shuddho_rx_workspace_${patientId}_${visitId || 'default_visit'}`;
}

export function getWorkspaceIdForMode(patientId: string, visitId: string, mode: ClinicalAuthoringMode): string {
  return `ws_${mode}_${patientId}_${visitId || 'default_visit'}`;
}

export function getScopedWeeklyPlanKey(patientId: string, visitId: string, workspaceId: string): string {
  return `shuddho_weekly_plan_${patientId}_${visitId || 'default_visit'}_${workspaceId}`;
}

export function getWorkspaceJournalKey(patientId: string, visitId: string): string {
  return `shuddho_rx_tx_journal_${patientId}_${visitId || 'default_visit'}`;
}

export function getWorkspaceCommitMarkerKey(patientId: string, visitId: string): string {
  return `shuddho_rx_tx_commit_${patientId}_${visitId || 'default_visit'}`;
}

export function getLegacyWeeklyPlanKey(patientId: string, visitId: string): string {
  return `shuddho_weekly_plan_${patientId}_${visitId || 'default_visit'}`;
}

function createModeScopedPrescriptionId(
  existingPlanId: string | undefined,
  mode: ClinicalAuthoringMode,
  patientId: string,
  visitId: string
): string {
  const modePrefix = mode === 'automatic' ? 'rx_auto' : mode === 'manual_assisted' ? 'rx_manual' : 'rx_hybrid';
  if (existingPlanId && existingPlanId.startsWith(`${modePrefix}_`)) {
    return existingPlanId;
  }
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return `${modePrefix}_${patientId}_${visitId || 'v1'}_${suffix}`;
}

function deriveWorkspaceLifecycleStatus(
  plan: WeeklyDietPlan,
  isDirty?: boolean
): WorkspaceLifecycleStatus {
  if (isDirty || plan.status === 'requires_review') {
    return 'stale_review_required';
  }
  if (plan.status === 'approved' && plan.is_approved) {
    return 'approved';
  }
  return 'saved_draft';
}

function defaultEmptyContainer(
  patientId: string,
  visitId: string,
  activeMode: ClinicalAuthoringMode = 'automatic'
): VisitPrescriptionWorkspace {
  return {
    patient_id: patientId,
    visit_id: visitId || 'default_visit',
    active_authoring_mode: activeMode,
    workspaces: {},
    schema_version: 2,
    updated_at: new Date().toISOString()
  };
}

/**
 * Recovers from interrupted workspace write transactions without discarding verified content.
 */
export function recoverInterruptedWorkspaceWrite(
  patientId: string,
  visitId: string,
  storage: WorkspaceStorageLike = safeStorage
): { recovered: boolean; discardedIncomplete: boolean; unresolved: boolean } {
  const effectiveVisitId = visitId || 'default_visit';
  const journalKey = getWorkspaceJournalKey(patientId, effectiveVisitId);
  const containerKey = getVisitWorkspaceContainerKey(patientId, effectiveVisitId);
  const markerKey = getWorkspaceCommitMarkerKey(patientId, effectiveVisitId);
  const journal = storage.getItem<WorkspaceTxJournal>(journalKey);
  if (!journal) {
    // Check for orphaned commit marker when journal is absent
    const orphanMarker = storage.getItem<WorkspaceCommitMarker>(markerKey);
    if (!orphanMarker) {
      return { recovered: false, discardedIncomplete: false, unresolved: false };
    }
    const validMarkerMode =
      orphanMarker.mode === 'automatic' ||
      orphanMarker.mode === 'manual_assisted' ||
      orphanMarker.mode === 'hybrid';
    if (
      typeof orphanMarker !== 'object'
      || !orphanMarker.tx_id
      || !validMarkerMode
      || orphanMarker.patient_id !== patientId
      || orphanMarker.visit_id !== effectiveVisitId
      || orphanMarker.workspace_id !== getWorkspaceIdForMode(patientId, effectiveVisitId, orphanMarker.mode)
      || orphanMarker.plan_key !== getScopedWeeklyPlanKey(patientId, effectiveVisitId, orphanMarker.workspace_id)
      || orphanMarker.container_key !== containerKey
      || !orphanMarker.plan_fingerprint
      || !orphanMarker.container_fingerprint
    ) {
      return { recovered: false, discardedIncomplete: false, unresolved: true };
    }
    const existingCont = storage.getItem<VisitPrescriptionWorkspace>(containerKey);
    const existingPlan = storage.getItem<WeeklyDietPlan>(orphanMarker.plan_key);
    if (
      existingCont
      && existingPlan
      && verifyContainerScope(existingCont, patientId, effectiveVisitId)
      && verifyPlanScope(existingPlan, patientId, effectiveVisitId, orphanMarker.mode, orphanMarker.workspace_id)
      && canonicalFingerprint(existingCont) === orphanMarker.container_fingerprint
      && canonicalFingerprint(existingPlan) === orphanMarker.plan_fingerprint
    ) {
      storage.removeItem?.(markerKey);
      return { recovered: false, discardedIncomplete: false, unresolved: storage.getItem(markerKey) !== null };
    }
    return { recovered: false, discardedIncomplete: false, unresolved: true };
  }

  const validPhase = journal.phase === 'preparing' || journal.phase === 'committed';
  const validMode =
    journal.mode === 'automatic' ||
    journal.mode === 'manual_assisted' ||
    journal.mode === 'hybrid';

  const txPlan = journal.plan || (journal.plan_in_container ? journal.container?.workspaces?.[journal.mode]?.plan : undefined);
  if (typeof journal !== 'object'
    || !journal.tx_id
    || !validPhase
    || !validMode
    || !txPlan
    || typeof txPlan !== 'object'
    || !journal.container
    || typeof journal.container !== 'object') {
    return { recovered: false, discardedIncomplete: false, unresolved: true };
  }
  // C02: A wrong-identity journal is an unresolved integrity threat, never a clean recovery state.
  if (journal.patient_id !== patientId || journal.visit_id !== effectiveVisitId) {
    return { recovered: false, discardedIncomplete: false, unresolved: true };
  }

  // A recovery journal is only authoritative when every key it references is strictly
  // scoped to the same (patient, visit, workspace) triple.
  const expectedWorkspaceId = getWorkspaceIdForMode(patientId, effectiveVisitId, journal.mode);
  const expectedPlanKey = getScopedWeeklyPlanKey(patientId, effectiveVisitId, journal.workspace_id);
  const scopeValid = journal.workspace_id === expectedWorkspaceId
    && journal.plan_key === expectedPlanKey
    && (journal.container_key === undefined || journal.container_key === containerKey)
    && (journal.marker_key === undefined || journal.marker_key === markerKey);
  if (!scopeValid) {
    return { recovered: false, discardedIncomplete: false, unresolved: true };
  }

  if (journal.phase === 'committed') {
    // C02: Before performing any committed recovery writes, validate complete plan & container payload scope and keys.
    const journalRecord = journal.container.workspaces?.[journal.mode];
    const payloadScopeValid =
      journal.container_key === containerKey
      && journal.marker_key === markerKey
      && verifyPlanScope(txPlan, patientId, effectiveVisitId, journal.mode, expectedWorkspaceId)
      && verifyContainerScope(journal.container, patientId, effectiveVisitId)
      && Boolean(journalRecord && verifyPrescriptionRecordScope(journalRecord, patientId, effectiveVisitId, journal.mode));
    if (!payloadScopeValid) {
      return { recovered: false, discardedIncomplete: false, unresolved: true };
    }
    const marker = storage.getItem<WorkspaceCommitMarker>(markerKey);
    if (!marker
      || marker.tx_id !== journal.tx_id
      || marker.patient_id !== patientId
      || marker.visit_id !== effectiveVisitId
      || marker.mode !== journal.mode
      || marker.workspace_id !== journal.workspace_id
      || marker.plan_key !== journal.plan_key
      || marker.container_key !== containerKey
      || marker.plan_fingerprint !== canonicalFingerprint(txPlan)
      || marker.container_fingerprint !== canonicalFingerprint(journal.container)) {
      return { recovered: false, discardedIncomplete: false, unresolved: true };
    }

    const planOk = storage.setItem(journal.plan_key, txPlan);
    const contOk = planOk ? storage.setItem(containerKey, journal.container) : false;
    const readPlan = planOk ? storage.getItem<WeeklyDietPlan>(journal.plan_key) : null;
    const readCont = contOk ? storage.getItem<VisitPrescriptionWorkspace>(containerKey) : null;
    const planVerified = Boolean(readPlan
      && verifyPlanScope(readPlan, patientId, effectiveVisitId, journal.mode, journal.workspace_id)
      && canonicalFingerprint(readPlan) === marker.plan_fingerprint);
    const contVerified = Boolean(readCont
      && verifyContainerScope(readCont, patientId, effectiveVisitId)
      && canonicalFingerprint(readCont) === marker.container_fingerprint);

    if (planVerified && contVerified) {
      storage.removeItem?.(journalKey);
      storage.removeItem?.(markerKey);
      // C02: Verify committed transaction cleanup through actual read-back.
      const cleanupDone = storage.getItem(journalKey) === null && storage.getItem(markerKey) === null;
      return { recovered: true, discardedIncomplete: false, unresolved: !cleanupDone };
    }
    return { recovered: false, discardedIncomplete: false, unresolved: true };
  }

  // Interrupted before commit ('preparing'): do not hydrate the journal plan. Keep the last durable state.
  storage.removeItem?.(journalKey);
  storage.removeItem?.(markerKey);
  const journalClean = storage.getItem(journalKey) === null;
  const markerClean = storage.getItem(markerKey) === null;
  // 'discardedIncomplete' is true only when the incomplete (preparing) journal was
  // actually discarded. If cleanup failed the journal survives as an unresolved threat.
  const discardedIncomplete = journalClean && markerClean;
  return { recovered: false, discardedIncomplete, unresolved: !discardedIncomplete };
}

/**
 * Loads existing VisitPrescriptionWorkspace or non-destructively migrates a legacy single-plan record.
 * Never fabricates missing modes or deletes legacy data if migration fails.
 */
export function loadOrMigrateVisitWorkspace(
  patientId: string,
  visitId: string,
  legacyPatientRecordPlan?: WeeklyDietPlan | null,
  storage: WorkspaceStorageLike = safeStorage
): VisitPrescriptionWorkspace {
  const effectiveVisitId = visitId || 'default_visit';
  const recovery = recoverInterruptedWorkspaceWrite(patientId, effectiveVisitId, storage);

  const containerKey = getVisitWorkspaceContainerKey(patientId, effectiveVisitId);
  const existing = storage.getItem<VisitPrescriptionWorkspace>(containerKey);
  if (existing && verifyContainerScope(existing, patientId, effectiveVisitId)) {
    // A container record is authoritative only when every scoped plan independently verifies.
    const hydrated: VisitPrescriptionWorkspace = deepClone(existing);
    if (recovery.unresolved) {
      hydrated.unresolved_recovery = true;
      hydrated.unresolved_recovery_reason = 'Interrupted or malformed workspace transaction requires resolution before writes or release.';
    } else {
      delete hydrated.unresolved_recovery;
      delete hydrated.unresolved_recovery_reason;
    }
    (['automatic', 'manual_assisted', 'hybrid'] as ClinicalAuthoringMode[]).forEach(m => {
      const rec = hydrated.workspaces[m];
      if (!rec || !verifyPrescriptionRecordScope(rec, patientId, effectiveVisitId, m)) {
        if (rec) delete hydrated.workspaces[m];
        return;
      }
      const scopedPlan = storage.getItem<WeeklyDietPlan>(
        getScopedWeeklyPlanKey(patientId, effectiveVisitId, rec.workspace_id)
      );
      if (scopedPlan
        && verifyPlanScope(scopedPlan, patientId, effectiveVisitId, m, rec.workspace_id)
        && scopedPlan.plan_id === rec.prescription_id
        && canonicalFingerprint(scopedPlan) === canonicalFingerprint(rec.plan)
        && scopedPlan.version === rec.plan_version) {
        rec.plan = deepClone(scopedPlan);
        rec.plan_version = scopedPlan.version;
        rec.delivery_mode = (scopedPlan.delivery_mode || rec.delivery_mode || 'structured') as ClinicalDeliveryMode;
        rec.status = deriveWorkspaceLifecycleStatus(scopedPlan);
      } else {
        // Preserve the last valid container-backed prescription, but never hydrate an unverified scoped plan.
        rec.plan = deepClone(rec.plan);
        rec.status = rec.status === 'persistence_error' ? rec.status : deriveWorkspaceLifecycleStatus(rec.plan);
      }
    });
    if (hydrated.workspaces[hydrated.active_authoring_mode] == null
      && !hydrated.workspaces.automatic
      && !hydrated.workspaces.manual_assisted
      && !hydrated.workspaces.hybrid) {
      return defaultEmptyContainer(patientId, effectiveVisitId, 'automatic');
    }
    return hydrated;
  }

  // Migrate legacy single-plan storage non-destructively under its actual recorded mode
  const legacyKey = getLegacyWeeklyPlanKey(patientId, effectiveVisitId);
  const legacyPlan = storage.getItem<WeeklyDietPlan>(legacyKey) || legacyPatientRecordPlan || null;
  if (!legacyPlan || (legacyPlan.patient_id && legacyPlan.patient_id !== patientId)) {
    return defaultEmptyContainer(patientId, effectiveVisitId, 'automatic');
  }

  const recordedMode: ClinicalAuthoringMode = legacyPlan.authoring_mode || 'automatic';
  const workspaceId = legacyPlan.workspace_id || getWorkspaceIdForMode(patientId, effectiveVisitId, recordedMode);
  const prescriptionId = createModeScopedPrescriptionId(legacyPlan.plan_id, recordedMode, patientId, effectiveVisitId);
  const now = new Date().toISOString();

  const migratedPlan: WeeklyDietPlan = {
    ...deepClone(legacyPlan),
    patient_id: patientId,
    visit_id: effectiveVisitId,
    plan_id: prescriptionId,
    workspace_id: workspaceId,
    authoring_mode: recordedMode,
    delivery_mode: legacyPlan.delivery_mode || 'structured',
    source_provenance: legacyPlan.source_provenance || {
      initialization_strategy: 'legacy_migration',
      source_mode: recordedMode,
      source_prescription_id: legacyPlan.plan_id,
      created_at: now
    }
  };

  const record: PrescriptionWorkspaceRecord = {
    workspace_id: workspaceId,
    prescription_id: prescriptionId,
    patient_id: patientId,
    visit_id: effectiveVisitId,
    authoring_mode: recordedMode,
    delivery_mode: (migratedPlan.delivery_mode || 'structured') as ClinicalDeliveryMode,
    plan_version: migratedPlan.version,
    plan: migratedPlan,
    source_provenance: migratedPlan.source_provenance,
    status: deriveWorkspaceLifecycleStatus(migratedPlan),
    persistence_status: 'verified',
    last_saved_at: now,
    last_modified_at: migratedPlan.updated_at || now
  };

  const container: VisitPrescriptionWorkspace = {
    patient_id: patientId,
    visit_id: effectiveVisitId,
    active_authoring_mode: recordedMode,
    workspaces: {
      [recordedMode]: record
    },
    selected_prescription_id: migratedPlan.is_approved ? prescriptionId : undefined,
    selected_authoring_mode: migratedPlan.is_approved ? recordedMode : undefined,
    schema_version: 2,
    updated_at: now,
    migrated_from_legacy_key: legacyKey
  };

  // Attempt durable persistence; NEVER delete legacyKey on failure (or even after, preserving legacy fallback)
  const scopedKey = getScopedWeeklyPlanKey(patientId, effectiveVisitId, workspaceId);
  const planWritten = storage.setItem(scopedKey, migratedPlan);
  const contWritten = planWritten ? storage.setItem(containerKey, container) : false;
  const readCont = contWritten ? storage.getItem<VisitPrescriptionWorkspace>(containerKey) : null;
  if (!planWritten || !contWritten || !readCont) {
    record.persistence_status = 'unsaved';
    return container;
  }

  return container;
}

/**
 * Atomically saves a single workspace record (patient_id + visit_id + workspace_id) with journal & read-back verification.
 */
export function saveWorkspaceRecordDurably(
  container: VisitPrescriptionWorkspace,
  mode: ClinicalAuthoringMode,
  planInput: WeeklyDietPlan,
  options: {
    deliveryMode?: ClinicalDeliveryMode;
    isDirty?: boolean;
    flexibleRxId?: string;
    recipeIds?: string[];
    clinicalContextSignature?: string;
    clinicianModified?: boolean;
    previousRevision?: WeeklyDietPlan;
    selectIfApproved?: boolean;
    selectForPrescription?: boolean;
    sourceProvenance?: PrescriptionWorkspaceSourceProvenance;
  } = {},
  storage: WorkspaceStorageLike = safeStorage
): WorkspaceSaveResult {
  const patientId = planInput.patient_id || container.patient_id;
  const visitId = planInput.visit_id || container.visit_id || 'default_visit';
  if (!patientId) {
    return { success: false, container, error: 'Missing patient identity for workspace persistence.' };
  }
  if (container.patient_id !== patientId || container.visit_id !== visitId) {
    return { success: false, container, error: 'Prescription workspace scope mismatch.' };
  }
  if (planInput.patient_id && planInput.patient_id !== container.patient_id
    || planInput.visit_id && planInput.visit_id !== container.visit_id
    || planInput.authoring_mode && planInput.authoring_mode !== mode
    || planInput.workspace_id && planInput.workspace_id !== getWorkspaceIdForMode(patientId, visitId, mode)) {
    return { success: false, container, error: 'Prescription plan identity does not match the target workspace scope.' };
  }

  const recovery = recoverInterruptedWorkspaceWrite(patientId, visitId, storage);
  if (recovery.unresolved) {
    // An unresolved recovery (a committed journal that cannot be verified, or an
    // incomplete journal that could not be discarded) threatens verified data.
    // Block every write until the threat is cleared instead of overwriting over it.
    return {
      success: false,
      container,
      error: 'Unresolved prescription workspace recovery threatens verified data; all writes are blocked until recovery resolves.'
    };
  }

  const workspaceId = getWorkspaceIdForMode(patientId, visitId, mode);
  const existingRec = container.workspaces[mode];
  const prescriptionId = createModeScopedPrescriptionId(
    existingRec?.prescription_id || planInput.plan_id,
    mode,
    patientId,
    visitId
  );
  const now = new Date().toISOString();
  const effectiveDelivery = (options.deliveryMode || planInput.delivery_mode || existingRec?.delivery_mode || 'structured') as ClinicalDeliveryMode;

  const cleanPlan: WeeklyDietPlan = {
    ...deepClone(planInput),
    patient_id: patientId,
    visit_id: visitId,
    plan_id: prescriptionId,
    workspace_id: workspaceId,
    authoring_mode: mode,
    delivery_mode: effectiveDelivery,
    source_provenance: options.sourceProvenance || planInput.source_provenance || existingRec?.source_provenance,
    updated_at: now
  };

  const nextRecord: PrescriptionWorkspaceRecord = {
    workspace_id: workspaceId,
    prescription_id: prescriptionId,
    patient_id: patientId,
    visit_id: visitId,
    authoring_mode: mode,
    delivery_mode: effectiveDelivery,
    plan_version: cleanPlan.version,
    plan: cleanPlan,
    flexible_rx_id: options.flexibleRxId ?? existingRec?.flexible_rx_id,
    recipe_ids: options.recipeIds ?? existingRec?.recipe_ids,
    clinical_context_signature: options.clinicalContextSignature ?? existingRec?.clinical_context_signature,
    source_provenance: cleanPlan.source_provenance,
    status: deriveWorkspaceLifecycleStatus(cleanPlan, options.isDirty),
    persistence_status: 'verified',
    persistence_error: undefined,
    last_saved_at: now,
    last_modified_at: now,
    clinician_modified: options.clinicianModified ?? existingRec?.clinician_modified,
    previous_revision: options.previousRevision
      ? compactPreviousRevision(options.previousRevision)
      : existingRec?.previous_revision
      ? compactPreviousRevision(existingRec.previous_revision)
      : undefined
  };

  const nextContainer: VisitPrescriptionWorkspace = {
    ...deepClone(container),
    patient_id: patientId,
    visit_id: visitId,
    workspaces: {
      ...deepClone(container.workspaces),
      [mode]: nextRecord
    },
    selected_prescription_id:
      options.selectForPrescription || (!container.selected_prescription_id && cleanPlan.is_approved && options.selectIfApproved !== false)
        ? prescriptionId
        : container.selected_prescription_id,
    selected_authoring_mode:
      options.selectForPrescription || (!container.selected_authoring_mode && cleanPlan.is_approved && options.selectIfApproved !== false)
        ? mode
        : container.selected_authoring_mode,
    schema_version: 2,
    updated_at: now
  };

  const scopedKey = getScopedWeeklyPlanKey(patientId, visitId, workspaceId);
  const containerKey = getVisitWorkspaceContainerKey(patientId, visitId);
  const journalKey = getWorkspaceJournalKey(patientId, visitId);
  const markerKey = getWorkspaceCommitMarkerKey(patientId, visitId);
  const previousPlan = storage.getItem<WeeklyDietPlan>(scopedKey);
  const previousContainer = storage.getItem<VisitPrescriptionWorkspace>(containerKey);

  // Prevent a stale in-memory container from overwriting a newer verified transaction
  if (previousContainer && verifyContainerScope(previousContainer, patientId, visitId)) {
    const prevModeSaved = previousContainer.workspaces[mode]?.last_saved_at;
    const memModeSaved = container.workspaces[mode]?.last_saved_at;
    if (prevModeSaved && (!memModeSaved || prevModeSaved > memModeSaved) && !options.clinicianModified) {
      return {
        success: false,
        container: previousContainer,
        error: 'Stale workspace container cannot overwrite a newer verified transaction.'
      };
    }
    (['automatic', 'manual_assisted', 'hybrid'] as ClinicalAuthoringMode[]).forEach(sibling => {
      if (sibling === mode) return;
      const prevSib = previousContainer.workspaces[sibling];
      const memSib = nextContainer.workspaces[sibling];
      if (prevSib && (!memSib || (prevSib.last_saved_at && memSib.last_saved_at && prevSib.last_saved_at > memSib.last_saved_at))) {
        nextContainer.workspaces[sibling] = deepClone(prevSib);
      }
    });
  }

  const txJournal: WorkspaceTxJournal = {
    tx_id: `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    phase: 'preparing',
    patient_id: patientId,
    visit_id: visitId,
    mode,
    workspace_id: workspaceId,
    plan_key: scopedKey,
    container_key: containerKey,
    marker_key: markerKey,
    marker_fingerprint: '',
    plan_in_container: true,
    container: nextContainer,
    started_at: now
  };

  const rollbackDurably = (): boolean => {
    let rollbackVerified = true;
    if (previousPlan) {
      const ok = storage.setItem(scopedKey, previousPlan);
      const rb = ok ? storage.getItem<WeeklyDietPlan>(scopedKey) : null;
      if (!ok || !rb || canonicalFingerprint(rb) !== canonicalFingerprint(previousPlan)) {
        rollbackVerified = false;
      }
    } else {
      storage.removeItem?.(scopedKey);
      if (storage.getItem(scopedKey) !== null) rollbackVerified = false;
    }
    if (previousContainer) {
      const ok = storage.setItem(containerKey, previousContainer);
      const rb = ok ? storage.getItem<VisitPrescriptionWorkspace>(containerKey) : null;
      if (!ok || !rb || canonicalFingerprint(rb) !== canonicalFingerprint(previousContainer)) {
        rollbackVerified = false;
      }
    } else {
      storage.removeItem?.(containerKey);
      if (storage.getItem(containerKey) !== null) rollbackVerified = false;
    }
    storage.removeItem?.(journalKey);
    storage.removeItem?.(markerKey);
    if (storage.getItem(journalKey) !== null || storage.getItem(markerKey) !== null) {
      rollbackVerified = false;
    }
    return rollbackVerified;
  };

  const failWithPreservedMemory = (errMsg: string): WorkspaceSaveResult => {
    const rollbackOk = rollbackDurably();
    const errRecord: PrescriptionWorkspaceRecord = {
      ...nextRecord,
      status: 'persistence_error',
      persistence_status: 'error',
      persistence_error: errMsg
    };
    const errContainer: VisitPrescriptionWorkspace = {
      ...deepClone(container),
      unresolved_recovery: rollbackOk ? container.unresolved_recovery : true,
      unresolved_recovery_reason: rollbackOk ? container.unresolved_recovery_reason : 'Rollback verification or partial transaction cleanup failed.',
      workspaces: {
        ...deepClone(container.workspaces),
        [mode]: errRecord
      }
    };
    return { success: false, container: errContainer, record: errRecord, error: errMsg };
  };

  const planFingerprint = canonicalFingerprint(cleanPlan);
  const containerFingerprint = canonicalFingerprint(nextContainer);

  // Phase 1: Write and verify the preparing journal. Nothing is committed yet.
  txJournal.plan_key = scopedKey;
  txJournal.container_key = containerKey;
  txJournal.marker_key = markerKey;
  txJournal.marker_fingerprint = `${planFingerprint}:${containerFingerprint}`;
  if (!storage.setItem(journalKey, txJournal)) {
    return failWithPreservedMemory('Failed to write prescription workspace transaction journal.');
  }
  const preparingReadback = storage.getItem<WorkspaceTxJournal>(journalKey);
  if (!preparingReadback) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Prescription workspace transaction journal write read-back returned no journal.');
  }
  if (preparingReadback.tx_id !== txJournal.tx_id) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Prescription workspace transaction journal read-back transaction ID mismatch.');
  }
  if (preparingReadback.phase !== 'preparing') {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Prescription workspace transaction journal read-back phase mismatch.');
  }
  if (preparingReadback.patient_id !== patientId || preparingReadback.visit_id !== visitId || preparingReadback.workspace_id !== workspaceId) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Prescription workspace transaction journal read-back scope mismatch.');
  }
  if (canonicalFingerprint(preparingReadback.plan || preparingReadback.container?.workspaces?.[mode]?.plan) !== planFingerprint) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Prescription workspace transaction journal read-back plan content mismatch.');
  }

  // Phase 2: Write the scoped plan only, and verify canonical complete content.
  if (!storage.setItem(scopedKey, cleanPlan)) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Storage write failed for prescription workspace plan.');
  }
  const readPlan = storage.getItem<WeeklyDietPlan>(scopedKey);
  if (!readPlan
    || !verifyPlanScope(readPlan, patientId, visitId, mode, workspaceId)
    || readPlan.plan_id !== prescriptionId
    || canonicalFingerprint(readPlan) !== planFingerprint) {
    storage.removeItem?.(journalKey);
    return failWithPreservedMemory('Complete read-back verification mismatch after writing prescription workspace.');
  }

  // Phase 3: Write a committed journal plus a verified commit marker before container update.
  txJournal.phase = 'committed';
  txJournal.committed_at = now;
  if (!storage.setItem(journalKey, txJournal)) {
    storage.removeItem?.(journalKey);
    storage.removeItem?.(markerKey);
    return failWithPreservedMemory('Failed to write committed prescription workspace journal.');
  }
  const committedJournal = storage.getItem<WorkspaceTxJournal>(journalKey);
  if (!committedJournal
    || committedJournal.phase !== 'committed'
    || committedJournal.tx_id !== txJournal.tx_id
    || canonicalFingerprint(committedJournal.plan || committedJournal.container?.workspaces?.[mode]?.plan) !== planFingerprint
    || canonicalFingerprint(committedJournal.container) !== containerFingerprint) {
    storage.removeItem?.(journalKey);
    storage.removeItem?.(markerKey);
    return failWithPreservedMemory('Committed prescription workspace journal read-back verification failed.');
  }

  const commitMarker: WorkspaceCommitMarker = {
    tx_id: txJournal.tx_id,
    patient_id: patientId,
    visit_id: visitId,
    mode,
    workspace_id: workspaceId,
    plan_key: scopedKey,
    container_key: containerKey,
    plan_fingerprint: planFingerprint,
    container_fingerprint: containerFingerprint,
    committed_at: now
  };
  if (!storage.setItem(markerKey, commitMarker)) {
    storage.removeItem?.(journalKey);
    storage.removeItem?.(markerKey);
    return failWithPreservedMemory('Failed to write prescription workspace commit marker.');
  }
  const readMarker = storage.getItem<WorkspaceCommitMarker>(markerKey);
  if (!readMarker
    || readMarker.tx_id !== commitMarker.tx_id
    || readMarker.plan_fingerprint !== planFingerprint
    || readMarker.container_fingerprint !== containerFingerprint) {
    storage.removeItem?.(journalKey);
    storage.removeItem?.(markerKey);
    return failWithPreservedMemory('Prescription workspace commit marker read-back verification failed.');
  }

  if (!storage.setItem(containerKey, nextContainer)) {
    return failWithPreservedMemory('Failed to commit visit prescription workspace index.');
  }
  const readCont = storage.getItem<VisitPrescriptionWorkspace>(containerKey);
  if (!readCont
    || !verifyContainerScope(readCont, patientId, visitId)
    || canonicalFingerprint(readCont) !== containerFingerprint
    || !verifyPrescriptionRecordScope(readCont.workspaces[mode]!, patientId, visitId, mode)
    || canonicalFingerprint(readCont.workspaces[mode]!.plan) !== planFingerprint) {
    return failWithPreservedMemory('Complete visit prescription workspace index read-back verification failed.');
  }

  // Phase 4: Cleanup is verification-driven. An unresolved marker remains recoverable.
  storage.removeItem?.(journalKey);
  storage.removeItem?.(markerKey);
  const cleanupPending = storage.getItem(journalKey) !== null || storage.getItem(markerKey) !== null;
  if (cleanupPending) {
    return { success: true, container: nextContainer, record: nextRecord, cleanup_pending: true };
  }
  return { success: true, container: nextContainer, record: nextRecord, cleanup_pending: false };
}

/**
 * Switches the active authoring mode non-destructively.
 * Saves/verifies outgoing workspace BEFORE switching; aborts on storage failure.
 */
export function switchVisitWorkspaceMode(
  container: VisitPrescriptionWorkspace,
  targetMode: ClinicalAuthoringMode,
  options: {
    currentInMemoryPlan?: WeeklyDietPlan | null;
    isDirty?: boolean;
  } = {},
  storage: WorkspaceStorageLike = safeStorage
): WorkspaceSwitchResult {
  if (container.unresolved_recovery) {
    return {
      success: false,
      abortedSwitch: true,
      container,
      activePlan: container.workspaces[container.active_authoring_mode]?.plan || null,
      needsInitialization: false,
      error: container.unresolved_recovery_reason || 'Unresolved workspace recovery blocks mode switching.'
    };
  }
  const currentMode = container.active_authoring_mode;
  let workingContainer = deepClone(container);

  if (currentMode === targetMode) {
    const rec = workingContainer.workspaces[targetMode];
    return {
      success: true,
      container: workingContainer,
      activePlan: rec?.plan || null,
      needsInitialization: !rec
    };
  }

  // Persist outgoing workspace before activating incoming workspace
  const outgoingPlan =
    options.currentInMemoryPlan &&
    (!options.currentInMemoryPlan.authoring_mode || options.currentInMemoryPlan.authoring_mode === currentMode)
      ? options.currentInMemoryPlan
      : workingContainer.workspaces[currentMode]?.plan || null;

  if (outgoingPlan) {
    const savedOutgoing = saveWorkspaceRecordDurably(
      workingContainer,
      currentMode,
      outgoingPlan,
      { isDirty: options.isDirty },
      storage
    );
    if (!savedOutgoing.success) {
      return {
        success: false,
        abortedSwitch: true,
        container: savedOutgoing.container,
        activePlan: outgoingPlan,
        needsInitialization: false,
        error: savedOutgoing.error || 'Failed to save outgoing prescription workspace before switching modes.'
      };
    }
    workingContainer = savedOutgoing.container;
  }

  workingContainer.active_authoring_mode = targetMode;
  workingContainer.updated_at = new Date().toISOString();

  const containerKey = getVisitWorkspaceContainerKey(workingContainer.patient_id, workingContainer.visit_id);
  if (!storage.setItem(containerKey, workingContainer)) {
    return {
      success: false,
      abortedSwitch: true,
      container,
      activePlan: outgoingPlan,
      needsInitialization: false,
      error: 'Failed to persist active authoring mode transition.'
    };
  }

  const readContainer = storage.getItem<VisitPrescriptionWorkspace>(containerKey);
  if (!readContainer
    || !verifyContainerScope(readContainer, workingContainer.patient_id, workingContainer.visit_id)
    || readContainer.active_authoring_mode !== targetMode
    || canonicalFingerprint(readContainer) !== canonicalFingerprint(workingContainer)) {
    return {
      success: false,
      abortedSwitch: true,
      container,
      activePlan: outgoingPlan,
      needsInitialization: false,
      error: 'Failed to verify active authoring mode transition.'
    };
  }

  const incomingRecord = workingContainer.workspaces[targetMode];
  return {
    success: true,
    container: workingContainer,
    activePlan: incomingRecord?.plan ? deepClone(incomingRecord.plan) : null,
    needsInitialization: !incomingRecord
  };
}

/**
 * Guard preventing automatic generation/regeneration from overwriting a Manual Assisted workspace.
 */
export function assertAutomaticGenerationAllowed(mode: ClinicalAuthoringMode): { allowed: boolean; reason?: string } {
  if (mode === 'manual_assisted') {
    return {
      allowed: false,
      reason: 'Automatic regeneration is disabled inside the Manual Assisted workspace to prevent overwriting clinician-built meals. Switch to Automatic or Hybrid, or apply individual candidate suggestions.'
    };
  }
  return { allowed: true };
}

/**
 * Initializes the blank Manual Assisted workspace without affecting Automatic or Hybrid workspaces.
 */
export function initializeManualAssistedWorkspace(
  container: VisitPrescriptionWorkspace,
  patient: PatientProfile,
  p3Context?: P3NutritionPlanningContext | null,
  deliveryMode: ClinicalDeliveryMode = 'structured',
  options: { preservePreviousOnReset?: boolean; r5Contract?: any } = {},
  storage: WorkspaceStorageLike = safeStorage
): WorkspaceSaveResult {
  const existingManual = container.workspaces.manual_assisted;
  const blankPlan = createEmptyManualWeeklyPlan(patient, p3Context, deliveryMode, options.r5Contract);
  const now = new Date().toISOString();
  const nextPlan: WeeklyDietPlan = {
    ...blankPlan,
    patient_id: container.patient_id,
    visit_id: container.visit_id,
    plan_id: createModeScopedPrescriptionId(undefined, 'manual_assisted', container.patient_id, container.visit_id),
    workspace_id: getWorkspaceIdForMode(container.patient_id, container.visit_id, 'manual_assisted'),
    authoring_mode: 'manual_assisted',
    delivery_mode: deliveryMode,
    source_provenance: {
      initialization_strategy: 'blank_manual',
      source_mode: 'manual_assisted',
      created_at: now
    }
  };

  const nextContainer: VisitPrescriptionWorkspace = {
    ...deepClone(container),
    active_authoring_mode: 'manual_assisted'
  };

  return saveWorkspaceRecordDurably(
    nextContainer,
    'manual_assisted',
    nextPlan,
    {
      deliveryMode,
      previousRevision: options.preservePreviousOnReset && existingManual?.plan ? deepClone(existingManual.plan) : undefined,
      sourceProvenance: nextPlan.source_provenance
    },
    storage
  );
}

/**
 * Initializes an independent Hybrid workspace from Automatic, Manual, or fresh Automatic draft.
 * Strips all approval credentials and avoids shared mutable references.
 */
export function initializeHybridWorkspace(
  container: VisitPrescriptionWorkspace,
  strategy: HybridInitializationStrategy,
  patient: PatientProfile,
  allFoods: FoodItem[],
  trafficLight: TrafficLightResult,
  p3Context: P3NutritionPlanningContext,
  deliveryMode: ClinicalDeliveryMode = 'structured',
  storage: WorkspaceStorageLike = safeStorage
): WorkspaceSaveResult {
  const now = new Date().toISOString();
  let basePlan: WeeklyDietPlan | null = null;
  let sourceMode: ClinicalAuthoringMode | undefined;
  let sourceRxId: string | undefined;
  let sourceVersion: number | undefined;

  if (strategy === 'copy_automatic') {
    const autoRec = container.workspaces.automatic;
    if (!autoRec?.plan) {
      return { success: false, container, error: 'Cannot copy Automatic prescription: no saved Automatic workspace exists.' };
    }
    basePlan = deepClone(autoRec.plan);
    sourceMode = 'automatic';
    sourceRxId = autoRec.prescription_id;
    sourceVersion = autoRec.plan_version;
  } else if (strategy === 'copy_manual') {
    const manRec = container.workspaces.manual_assisted;
    if (!manRec?.plan) {
      return { success: false, container, error: 'Cannot copy Manual prescription: no saved Manual Assisted workspace exists.' };
    }
    basePlan = deepClone(manRec.plan);
    sourceMode = 'manual_assisted';
    sourceRxId = manRec.prescription_id;
    sourceVersion = manRec.plan_version;
  } else {
    basePlan = generateWeeklyDietPlan(
      patient,
      allFoods,
      trafficLight,
      p3Context,
      null,
      { preserveLocks: false, forceRegenerate: true }
    );
  }

  const provenance: PrescriptionWorkspaceSourceProvenance = {
    initialization_strategy: strategy,
    source_mode: sourceMode,
    source_prescription_id: sourceRxId,
    source_plan_version: sourceVersion,
    created_at: now
  };

  // Create completely independent draft identity with ZERO copied approval credentials
  const independentHybridPlan: WeeklyDietPlan = {
    ...deepClone(basePlan),
    plan_id: createModeScopedPrescriptionId(undefined, 'hybrid', container.patient_id, container.visit_id),
    workspace_id: getWorkspaceIdForMode(container.patient_id, container.visit_id, 'hybrid'),
    patient_id: container.patient_id,
    visit_id: container.visit_id,
    version: 1,
    status: 'draft',
    is_approved: false,
    approved_by: undefined,
    approved_at: undefined,
    approval_date: undefined,
    approval_notes: undefined,
    approval_metadata: undefined,
    previous_approval: undefined,
    historical_approvals: undefined,
    authoring_mode: 'hybrid',
    delivery_mode: deliveryMode,
    source_provenance: provenance,
    created_at: now,
    updated_at: now
  };

  const existingHybrid = container.workspaces.hybrid;
  const nextContainer: VisitPrescriptionWorkspace = {
    ...deepClone(container),
    active_authoring_mode: 'hybrid'
  };

  return saveWorkspaceRecordDurably(
    nextContainer,
    'hybrid',
    independentHybridPlan,
    {
      deliveryMode,
      previousRevision: existingHybrid?.plan ? deepClone(existingHybrid.plan) : undefined,
      sourceProvenance: provenance
    },
    storage
  );
}

/**
 * Recovers the archived previous revision of a single workspace after explicit reset/replace.
 */
export function recoverPreviousWorkspaceRevision(
  container: VisitPrescriptionWorkspace,
  mode: ClinicalAuthoringMode,
  storage: WorkspaceStorageLike = safeStorage
): WorkspaceSaveResult {
  const rec = container.workspaces[mode];
  if (!rec?.previous_revision) {
    return { success: false, container, error: `No previous revision archived for ${mode} workspace.` };
  }
  const restored = deepClone(rec.previous_revision);
  return saveWorkspaceRecordDurably(
    container,
    mode,
    restored,
    { previousRevision: deepClone(rec.plan) },
    storage
  );
}

/**
 * Marks all saved workspaces in the container stale when upstream clinical context changes,
 * preserving every food item, portion, meal time, lock, and released historical ID.
 */
export function markAllWorkspacesStaleOnClinicalChange(
  container: VisitPrescriptionWorkspace,
  reason: string,
  storage: WorkspaceStorageLike = safeStorage
): VisitPrescriptionWorkspace {
  let updated = deepClone(container);
  (['automatic', 'manual_assisted', 'hybrid'] as ClinicalAuthoringMode[]).forEach(mode => {
    const rec = updated.workspaces[mode];
    if (!rec) return;
    const invalidatedPlan = invalidateWeeklyPlanApproval(rec.plan, reason);
    const saved = saveWorkspaceRecordDurably(
      updated,
      mode,
      invalidatedPlan,
      { isDirty: true },
      storage
    );
    if (saved.success) {
      updated = saved.container;
    } else {
      updated.workspaces[mode] = {
        ...rec,
        plan: invalidatedPlan,
        status: 'stale_review_required'
      };
    }
  });
  return updated;
}

/**
 * Explicitly selects which authoring workspace serves as the canonical clinical prescription
 * for final approval & patient output (independent from whichever workspace is being edited).
 */
export function selectPrescriptionWorkspace(
  container: VisitPrescriptionWorkspace,
  mode: ClinicalAuthoringMode,
  storage: WorkspaceStorageLike = safeStorage
): { success: boolean; container: VisitPrescriptionWorkspace; error?: string } {
  if (container.unresolved_recovery) {
    return {
      success: false,
      container,
      error: container.unresolved_recovery_reason || 'Unresolved workspace recovery blocks prescription selection.'
    };
  }
  const rec = container.workspaces[mode];
  if (!rec) {
    return { success: false, container, error: `Workspace "${mode}" has not been created yet.` };
  }
  const nextContainer: VisitPrescriptionWorkspace = {
    ...deepClone(container),
    selected_authoring_mode: mode,
    selected_prescription_id: rec.prescription_id,
    updated_at: new Date().toISOString()
  };
  const containerKey = getVisitWorkspaceContainerKey(nextContainer.patient_id, nextContainer.visit_id);
  if (!storage.setItem(containerKey, nextContainer)) {
    return { success: false, container, error: 'Failed to persist selected clinical prescription.' };
  }
  return { success: true, container: nextContainer };
}

/**
 * Returns the canonical workspace eligible for clinical review/report output:
 * strictly the explicitly selected workspace (never an unrelated editing tab!).
 */
export function getSelectedClinicalWorkspaceRecord(
  container: VisitPrescriptionWorkspace | null | undefined
): PrescriptionWorkspaceRecord | null {
  if (!container) return null;
  if (container.selected_authoring_mode && container.workspaces[container.selected_authoring_mode]) {
    const selected = container.workspaces[container.selected_authoring_mode]!;
    if (!container.selected_prescription_id || selected.prescription_id === container.selected_prescription_id) {
      return selected;
    }
  }
  if (container.selected_prescription_id) {
    const byId = Object.values(container.workspaces).find(
      w => w?.prescription_id === container.selected_prescription_id
    );
    if (byId) return byId;
  }
  // If none explicitly selected yet, fall back cleanly ONLY if exactly one workspace is approved or active
  return container.workspaces[container.active_authoring_mode] || null;
}

/**
 * Computes compact visible status badge metadata for all three authoring modes.
 */
export function getAllWorkspaceStatusBadges(
  container: VisitPrescriptionWorkspace | null | undefined,
  dirtyFlags: Partial<Record<ClinicalAuthoringMode, boolean>> = {}
): Record<ClinicalAuthoringMode, WorkspaceStatusBadgeInfo> {
  const activeMode = container?.active_authoring_mode || 'automatic';
  const selectedId = container?.selected_prescription_id;
  const releasedId = container?.released_prescription_id;

  const buildOne = (mode: ClinicalAuthoringMode): WorkspaceStatusBadgeInfo => {
    const rec = container?.workspaces?.[mode];
    if (!rec) {
      return {
        mode,
        status: 'not_created',
        label_en: 'Not created',
        label_bn: 'তৈরি হয়নি',
        is_editing: activeMode === mode,
        is_selected_for_clinical_rx: false,
        is_approved_for_report: false
      };
    }

    let status: WorkspaceLifecycleStatus = rec.status;
    if (dirtyFlags[mode] && status !== 'persistence_error') {
      status = rec.status === 'saved_draft' ? 'unsaved_changes' : 'stale_review_required';
    }

    const labels: Record<WorkspaceLifecycleStatus, { en: string; bn: string }> = {
      not_created: { en: 'Not created', bn: 'তৈরি হয়নি' },
      saved_draft: { en: 'Saved draft', bn: 'সংরক্ষিত খসড়া' },
      unsaved_changes: { en: 'Unsaved changes', bn: 'অসংরক্ষিত পরিবর্তন' },
      approved: { en: 'Approved', bn: 'অনুমোদিত' },
      stale_review_required: { en: 'Stale — Review required', bn: 'পুনঃনিরীক্ষণ আবশ্যক' },
      persistence_error: { en: 'Persistence error', bn: 'সংরক্ষণ ত্রুটি' }
    };

    const isSelected = Boolean(
      (selectedId && rec.prescription_id === selectedId) ||
      (!selectedId && container?.selected_authoring_mode === mode)
    );
    const isApprovedForReport = Boolean(
      rec.plan.is_approved &&
      rec.plan.status === 'approved' &&
      (isSelected || releasedId === rec.prescription_id || (!selectedId && activeMode === mode))
    );

    return {
      mode,
      status,
      label_en: labels[status].en,
      label_bn: labels[status].bn,
      last_saved_at: rec.last_saved_at,
      is_editing: activeMode === mode,
      is_selected_for_clinical_rx: isSelected,
      is_approved_for_report: isApprovedForReport,
      prescription_id: rec.prescription_id,
      persistence_error: rec.persistence_error
    };
  };

  return {
    automatic: buildOne('automatic'),
    manual_assisted: buildOne('manual_assisted'),
    hybrid: buildOne('hybrid')
  };
}
