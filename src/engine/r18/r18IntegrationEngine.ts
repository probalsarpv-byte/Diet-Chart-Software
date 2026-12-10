/**
 * SHUDDHO Phase R18 — Stage K & L: Safe Single-Artifact Draft Application & R19/R20 Readiness
 * Revalidates patient, visit, workspace, clinical context fingerprint, allergies,
 * nutrient exposure, and R16/R17 safety status before applying an unapproved draft.
 * NEVER routes through the inherited defective R16 multi-artifact transfer mechanism,
 * NEVER automatically approves or releases a patient prescription, and NEVER mutates
 * historical approved snapshots.
 */

import foodsData from '../../data/foods.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type { R16PersistedState } from '../../types/r16SafetyIntelligence';
import type {
  R18FutureR19R20InputContract,
  R18OptimizationCandidate,
} from '../../types/r18PrecisionOptimization';
import { evaluateClinicalUncertainty } from '../r16/uncertaintyEngine';
import { buildClinicalConflictMap } from '../r17/clinicalConflictMap';
import { compileR18Constraints } from './constraintCompiler';
import { validateOptimizationCandidateFeasibility } from './feasibilityValidator';
import { buildR18OptimizationContract } from './optimizationContract';
import { matchesLiveFingerprint, lockedPlanProblems, populationInputProblems, matchesScope } from '../clinicalCorrection/ca0407Safety';

const ALL_CANONICAL_FOODS = foodsData as unknown as FoodItem[];

export interface R18CandidateApplicationResult {
  ok: boolean;
  advisory_only?: boolean;
  error?: string;
  draft_weekly_plan?: WeeklyDietPlan;
}

export function prepareR18CandidateDraftApplication(params: {
  candidate: R18OptimizationCandidate;
  patient: PatientProfile;
  expectedVisitId: string;
  expectedWorkspaceId: string;
  expectedContextFingerprint?: string; // assertion only; never a replacement for live computation
  contextInputs?: Parameters<typeof buildR18OptimizationContract>[0];
  baselineWeeklyDietPlan?: WeeklyDietPlan | null;
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  longitudinalRecord?: LongitudinalPatientRecord | null;
  r16State?: R16PersistedState | null;
  foods?: FoodItem[];
}): R18CandidateApplicationResult {
  const {
    candidate,
    patient,
    expectedVisitId,
    expectedWorkspaceId,
    expectedContextFingerprint,
    contextInputs,
    baselineWeeklyDietPlan,
    r5Contract,
    r4Protocol,
    medications = [],
    longitudinalRecord,
    r16State,
    foods = ALL_CANONICAL_FOODS,
  } = params;

  // 1. Strict cross-patient, cross-visit & cross-workspace isolation
  if (candidate.patient_id !== patient.id) {
    return { ok: false, error: 'Cross-patient candidate application rejected.' };
  }
  if (candidate.visit_id !== expectedVisitId) {
    return { ok: false, error: 'Cross-visit candidate application rejected.' };
  }
  if (candidate.workspace_id !== expectedWorkspaceId) {
    return { ok: false, error: 'Cross-workspace candidate application rejected.' };
  }

  // 2. Recompute the same live context used by optimization. Caller fingerprint is only an assertion.
  if (baselineWeeklyDietPlan && !matchesScope(baselineWeeklyDietPlan, patient.id, expectedVisitId)) {
    return { ok: false, error: 'Baseline plan belongs to a different patient or visit.' };
  }
  const populationProblems = populationInputProblems(patient);
  if (populationProblems.length) return { ok: false, advisory_only: true, error: populationProblems[0] };
  const liveContract = buildR18OptimizationContract({
    ...contextInputs,
    patient,
    visitId: expectedVisitId,
    workspaceId: expectedWorkspaceId,
    medications,
    r5Contract,
    r4Protocol,
    weeklyDietPlan: baselineWeeklyDietPlan || undefined,
    longitudinalRecord,
    r16State,
    foods,
  });
  if (!matchesLiveFingerprint(candidate.context_fingerprint, liveContract.context_fingerprint, expectedContextFingerprint)) {
    return { ok: false, error: 'Candidate context is stale or mismatched. Re-run optimization.' };
  }

  // 3. Revalidate R16 unresolved hard stops & R17 conflicts
  const liveUncertainty = evaluateClinicalUncertainty({
    patient,
    visitId: expectedVisitId,
    workspaceId: expectedWorkspaceId,
    weeklyDietPlan: candidate.weekly_plan || undefined,
    r4Protocol: r4Protocol || undefined,
    medications,
    r5Contract: r5Contract || undefined,
    longitudinalRecord: longitudinalRecord || undefined,
    savedReconciliations: r16State?.uncertainty_reconciliations,
    foodPool: foods,
  });

  if (liveUncertainty.records.some(r => r.clinical_relevance === 'existing_hard_stop' && r.resolution_status === 'unresolved')) {
    return {
      ok: false,
      advisory_only: true,
      error: 'Unresolved R16 safety hard stop prevents applying candidate directly; kept advisory-only.',
    };
  }

  const liveConflictMap = buildClinicalConflictMap({
    patient,
    visitId: expectedVisitId,
    medications,
    r5Contract,
    r4Protocol,
    uncertaintyAssessment: liveUncertainty,
  });
  if (liveConflictMap.has_infeasible_conflict) {
    return {
      ok: false,
      advisory_only: true,
      error: 'Infeasible clinical conflict prevents draft application; kept advisory-only.',
    };
  }

  // 4. Standalone Flexible / null-plan candidates stay advisory-only for single-artifact weekly plan apply
  if (!candidate.weekly_plan) {
    return {
      ok: false,
      advisory_only: true,
      error: 'Candidate has no structured weekly plan (standalone Flexible Rx); kept advisory-only.',
    };
  }

  // 5. Revalidate against original baseline constraints, never candidate-derived locks.
  const lockProblems = lockedPlanProblems(baselineWeeklyDietPlan, candidate.weekly_plan);
  if (lockProblems.length) return { ok: false, advisory_only: true, error: `Candidate modified locked content: ${lockProblems.join(', ')}` };
  if (!matchesScope(candidate.weekly_plan, patient.id, expectedVisitId) || candidate.weekly_plan.workspace_id !== expectedWorkspaceId) {
    return { ok: false, error: 'Candidate plan scope does not match the active workspace.' };
  }
  const compiled = compileR18Constraints({ contract: liveContract, patient, r5Contract, medications });
  const revalidation = validateOptimizationCandidateFeasibility({
    candidatePlan: candidate.weekly_plan,
    contract: liveContract,
    compiled,
    patient,
    foods,
    r9Config: contextInputs?.r9Config,
  });

  if (revalidation.violations.length > 0 || revalidation.indeterminate_ceilings.length > 0 || !['feasible_verified','feasible_with_monitoring'].includes(revalidation.feasibility_status) || !candidate.constraint_verification.passed_all_hard_constraints) {
    return {
      ok: false,
      advisory_only: true,
      error: revalidation.violations[0]?.explanation_en || 'Post-optimization safety revalidation failed.',
    };
  }

  // 6. Produce strict UNAPPROVED single-artifact draft (never auto-approved, never releases patient Rx!)
  const draftPlan: WeeklyDietPlan = {
    ...JSON.parse(JSON.stringify(candidate.weekly_plan)),
    patient_id: patient.id,
    visit_id: expectedVisitId,
    workspace_id: expectedWorkspaceId,
    status: 'draft',
    is_approved: false,
    approved_by: undefined,
    approved_at: undefined,
    approval_date: undefined,
    approval_metadata: undefined,
    approval_notes: undefined,
  };

  return {
    ok: true,
    draft_weekly_plan: draftPlan,
  };
}

/**
 * Stage L: R19/R20 Integration Readiness Helper
 * Merges future specialty clinical observations and behavioral/food-insecurity inputs
 * cleanly into one canonical R18OptimizationContract without duplicating patient records.
 */
export function buildR18ContractWithFutureR19R20Inputs(
  baseParams: Parameters<typeof buildR18OptimizationContract>[0],
  futureInputs: R18FutureR19R20InputContract
) {
  return buildR18OptimizationContract({
    ...baseParams,
    futureR19R20Inputs: futureInputs,
  });
}
