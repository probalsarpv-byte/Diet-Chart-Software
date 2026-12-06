/**
 * SHUDDHO Phase R16 — Cross-Phase Integration (R10/R17/R18/R21/R24) & Durable Persistence
 */

import type { PatientProfile, WeeklyDietPlan } from '../../types';
import type { R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  R16PersistedState,
  R16UncertaintyAssessment,
  R17ReadinessContract,
  R18OptimizationSafetyContract,
  SandboxResultClassification,
  SandboxSession,
} from '../../types/r16SafetyIntelligence';
import { buildR10FuturePhaseHandover } from '../r10/longitudinalFoundation';
import type { WorkspaceStorageLike } from '../r91/prescriptionWorkspaceEngine';
import { loadLivingEvidenceRegistry } from './livingEvidenceEngine';

export function getR16StorageKey(patientId: string, visitId: string): string {
  return `shuddho_r16_safety_${patientId}_${visitId || 'default_visit'}`;
}

export function createEmptyR16State(patientId: string, visitId: string): R16PersistedState {
  return {
    schema_version: 1,
    patient_id: patientId,
    visit_id: visitId || 'default_visit',
    uncertainty_reconciliations: {},
    evidence_lifecycle_overrides: {},
    sandbox_scenarios: [],
    updated_at: new Date().toISOString(),
  };
}

export function loadR16PersistedState(
  patientId: string,
  visitId: string,
  storage: WorkspaceStorageLike
): { state: R16PersistedState; corrupted: boolean } {
  const effectiveVisitId = visitId || 'default_visit';
  if (!patientId) {
    return { state: createEmptyR16State('default', effectiveVisitId), corrupted: false };
  }
  const key = getR16StorageKey(patientId, effectiveVisitId);
  const raw = storage.getItem<R16PersistedState>(key);
  if (!raw) {
    return { state: createEmptyR16State(patientId, effectiveVisitId), corrupted: false };
  }
  if (
    typeof raw !== 'object' ||
    raw.patient_id !== patientId ||
    raw.visit_id !== effectiveVisitId ||
    typeof raw.uncertainty_reconciliations !== 'object' ||
    !Array.isArray(raw.sandbox_scenarios)
  ) {
    return { state: createEmptyR16State(patientId, effectiveVisitId), corrupted: true };
  }
  return { state: raw, corrupted: false };
}

function compactSandboxForStorage(session: SandboxSession): SandboxSession {
  // C01/Stage H: Avoid bloating localStorage by stripping alternatives arrays on stored sandbox plans.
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
    baseline_plan: stripAlt(session.baseline_plan),
    candidate_plan: stripAlt(session.candidate_plan),
  };
}

export function saveR16PersistedState(
  state: R16PersistedState,
  storage: WorkspaceStorageLike
): { ok: boolean; state: R16PersistedState; error?: string } {
  if (!state.patient_id || !state.visit_id) {
    return { ok: false, state, error: 'Missing patient or visit scope for R16 persistence.' };
  }
  const key = getR16StorageKey(state.patient_id, state.visit_id);
  const boundedScenarios = state.sandbox_scenarios.slice(-12).map(compactSandboxForStorage);
  const nextState: R16PersistedState = {
    ...state,
    schema_version: 1,
    sandbox_scenarios: boundedScenarios,
    updated_at: new Date().toISOString(),
  };

  if (!storage.setItem(key, nextState)) {
    return { ok: false, state, error: 'Failed to persist R16 safety intelligence state.' };
  }
  const readBack = storage.getItem<R16PersistedState>(key);
  if (
    !readBack ||
    readBack.patient_id !== nextState.patient_id ||
    readBack.visit_id !== nextState.visit_id ||
    readBack.updated_at !== nextState.updated_at
  ) {
    return { ok: false, state, error: 'Read-back verification failed for R16 safety intelligence state.' };
  }
  return { ok: true, state: readBack };
}

/**
 * Stage G02: R17 Readiness Contract (Conflict Map, Dependency Graph, Nutrient Priority/Matrix)
 */
export function buildR17ReadinessContract(params: {
  patient: PatientProfile;
  visitId: string;
  uncertaintyAssessment: R16UncertaintyAssessment;
  longitudinalRecord: LongitudinalPatientRecord;
  r16State: R16PersistedState;
}): R17ReadinessContract {
  const { patient, visitId, uncertaintyAssessment, longitudinalRecord, r16State } = params;
  return {
    patient_id: patient.id,
    visit_id: visitId,
    context_fingerprint: uncertaintyAssessment.context_fingerprint,
    evidence_references: loadLivingEvidenceRegistry(r16State.evidence_lifecycle_overrides),
    uncertainty_records: uncertaintyAssessment.records,
    unresolved_constraints: uncertaintyAssessment.blocking_reasons_en,
    r10_handover: buildR10FuturePhaseHandover(patient, longitudinalRecord),
  };
}

/**
 * Stage G03: R18 Readiness Contract (Machine-readable safety contract for future optimizer)
 */
export function buildR18OptimizationSafetyContract(params: {
  patient: PatientProfile;
  visitId: string;
  uncertaintyAssessment: R16UncertaintyAssessment;
  r5Contract?: R5NutritionAdjustmentContract | null;
  r16State: R16PersistedState;
  candidateFeasibility?: SandboxResultClassification;
}): R18OptimizationSafetyContract {
  const {
    patient,
    visitId,
    uncertaintyAssessment,
    r5Contract,
    r16State,
    candidateFeasibility = 'no_additional_issue_within_evaluated_constraints',
  } = params;

  const evidence = loadLivingEvidenceRegistry(r16State.evidence_lifecycle_overrides);
  const hardConstraints = [
    ...(patient.confirmed_allergies || []).map(a => `EXCLUDE_ALLERGEN:${a}`),
    ...(patient.clinician_disallowed_foods || []).map(f => `EXCLUDE_FOOD:${f}`),
    `BMR_FLOOR:${patient.calculated?.bmr || 0}`,
  ];
  if (patient.feeding_status?.route === 'npo_nil_per_os' || patient.feeding_status?.route === 'unknown') {
    hardConstraints.push(`FEEDING_ROUTE_BLOCK:${patient.feeding_status.route}`);
  }

  return {
    patient_id: patient.id,
    visit_id: visitId,
    context_fingerprint: uncertaintyAssessment.context_fingerprint,
    hard_constraints: hardConstraints,
    authorized_nutrient_targets: {
      energy_kcal: patient.calculated?.target_calories || 0,
      protein_g: patient.calculated?.target_protein_g || 0,
      carbs_g: patient.calculated?.target_carbs_g || 0,
      fat_g: patient.calculated?.target_fat_g || 0,
      potassium_ceiling_mg: r5Contract?.nutrient_constraints?.potassium_mg_max ?? null,
      phosphorus_ceiling_mg: r5Contract?.nutrient_constraints?.phosphorus_mg_max ?? null,
      sodium_ceiling_mg: r5Contract?.nutrient_constraints?.sodium_mg_max ?? null,
      fluid_limit_ml: r5Contract?.nutrient_constraints?.fluid_ml_max ?? patient.clinical_safety?.fluid_restriction?.limit_ml ?? null,
    },
    adjustable_preferences: [
      ...(patient.dietary_preferences?.preferred_oil ? [`preferred_oil:${patient.dietary_preferences.preferred_oil}`] : []),
    ],
    relevant_uncertainty_ids: uncertaintyAssessment.records.map(r => r.uncertainty_id),
    mandatory_review_required: uncertaintyAssessment.has_blocking_uncertainty || uncertaintyAssessment.mandatory_review_count > 0,
    evidence_ids: evidence.map(e => e.evidence_id),
    candidate_feasibility_status: candidateFeasibility,
  };
}
