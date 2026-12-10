/**
 * SHUDDHO Phase R17 — Stage F & Stage I: Integrated Personalized Nutrition Contract
 * & Future Phase Handover Builders (R18 Optimization, R19/R20 Assessment, R21/R24 Temporal).
 * Projection of canonical R5/R7/R8/R10/R16 contracts; never a competing source of truth.
 */

import foodsData from '../../data/foods.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { ExpandedClinicalPathwayId, R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  EvidenceRevisionEntry,
  R16PersistedState,
  R16UncertaintyAssessment,
  R18TargetSpec,
} from '../../types/r16SafetyIntelligence';
import type {
  R17ClinicalSnapshotSignature,
  R17ContractFeasibilityStatus,
  R17IntegratedNutritionContract,
  R17PersistedDecisionsState,
  R17TemporalHandoverReference,
  R17ToR18OptimizationHandover,
  R17ToR19AssessmentReadiness,
} from '../../types/r17NutrientIntelligence';
import { safeStorage } from '../../utils/storageManager';
import { verifiedWrite, recoveryRequired } from '../consolidated/verifiedStorage';
import { resolveConflicts } from '../conflictResolver';
import { createEmptyLongitudinalRecord } from '../r10/longitudinalFoundation';
import { evaluateClinicalUncertainty } from '../r16/uncertaintyEngine';
import { buildR17ReadinessContract, createEmptyR16State } from '../r16/r16IntegrationEngine';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { buildClinicalDependencyGraph } from './clinicalDependencyGraph';
import { buildClinicalConflictMap } from './clinicalConflictMap';
import { evaluateNutrientPriorities } from './nutrientPriorityEngine';
import { evaluateNutrientInteractions } from './nutrientInteractionEngine';
import { evaluateFoodMatrixProfile, evaluateWeeklyPlanFoodMatrix } from './foodMatrixEngine';
import { resolveExplicitNutrientAuthorization } from '../ca01/clinicalEvidenceAuthority';

export interface StorageLike {
  getItem: <T = any>(key: string) => T | null;
  setItem: (key: string, value: any) => boolean;
}

export function getR17DecisionsStorageKey(patientId: string, visitId: string): string {
  return `shuddho_r17_decisions::${patientId || 'none'}::${visitId || 'default'}`;
}

function computeR17DecisionsChecksum(state: Omit<R17PersistedDecisionsState, 'integrity_checksum'>): string {
  const payload = JSON.stringify({
    schema_version: state.schema_version,
    patient_id: state.patient_id,
    visit_id: state.visit_id,
    priority_overrides: state.priority_overrides,
    conflict_resolutions: state.conflict_resolutions,
    acknowledged_reassessment_ids: state.acknowledged_reassessment_ids,
    review_history: state.review_history,
  });
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r17dec_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function createEmptyR17DecisionsState(patientId: string, visitId: string): R17PersistedDecisionsState {
  const base: Omit<R17PersistedDecisionsState, 'integrity_checksum'> = {
    schema_version: 1,
    patient_id: patientId,
    visit_id: visitId,
    priority_overrides: {},
    conflict_resolutions: {},
    acknowledged_reassessment_ids: [],
    review_history: [],
    updated_at: new Date().toISOString(),
  };
  return { ...base, integrity_checksum: computeR17DecisionsChecksum(base) };
}

export function loadR17DecisionsState(
  patientId: string,
  visitId: string,
  storage: StorageLike = safeStorage
): { state: R17PersistedDecisionsState; corrupted: boolean } {
  if (!patientId || !visitId) {
    return { state: createEmptyR17DecisionsState(patientId, visitId), corrupted: false };
  }
  const key = getR17DecisionsStorageKey(patientId, visitId);
  const raw = storage.getItem<R17PersistedDecisionsState>(key);
  if (!raw) return { state: createEmptyR17DecisionsState(patientId, visitId), corrupted: recoveryRequired(key) };
  if (raw.patient_id !== patientId || raw.visit_id !== visitId) {
    return { state: createEmptyR17DecisionsState(patientId, visitId), corrupted: true };
  }
  if (typeof raw !== 'object' || !raw.priority_overrides || !raw.conflict_resolutions || !Array.isArray(raw.acknowledged_reassessment_ids) || !Array.isArray(raw.review_history)) return { state: createEmptyR17DecisionsState(patientId, visitId), corrupted: true };
  const { integrity_checksum, ...rest } = raw;
  const expected = computeR17DecisionsChecksum(rest);
  if (recoveryRequired(key) || !integrity_checksum || integrity_checksum !== expected || raw.schema_version !== 1) {
    return { state: createEmptyR17DecisionsState(patientId, visitId), corrupted: true };
  }
  return { state: raw, corrupted: false };
}

export function saveR17DecisionsState(
  state: R17PersistedDecisionsState,
  storage: StorageLike = safeStorage
): { ok: boolean; saved?: R17PersistedDecisionsState; error?: string } {
  if (!state.patient_id || !state.visit_id) {
    return { ok: false, error: 'Patient and visit identity required.' };
  }
  const nextBase: Omit<R17PersistedDecisionsState, 'integrity_checksum'> = {
    schema_version: 1,
    patient_id: state.patient_id,
    visit_id: state.visit_id,
    priority_overrides: state.priority_overrides || {},
    conflict_resolutions: state.conflict_resolutions || {},
    acknowledged_reassessment_ids: [...(state.acknowledged_reassessment_ids || [])],
    review_history: [...(state.review_history || [])],
    updated_at: new Date().toISOString(),
  };
  const next: R17PersistedDecisionsState = {
    ...nextBase,
    integrity_checksum: computeR17DecisionsChecksum(nextBase),
  };
  const key = getR17DecisionsStorageKey(state.patient_id, state.visit_id);
  const previous = loadR17DecisionsState(state.patient_id, state.visit_id, storage);
  if (previous.corrupted) return { ok: false, error: 'R17 decisions corrupted; preserve original and recover explicitly.' };
  const write = verifiedWrite(storage, key, next);
  if (!write.ok) return { ok: false, error: write.rollbackVerified ? 'R17 write/read-back failed; previous content restored.' : 'R17 rollback failed; recovery required.' };
  const checked = loadR17DecisionsState(state.patient_id, state.visit_id, storage);
  if (checked.corrupted) return { ok: false, error: 'R17 read-back integrity check failed.' };
  return { ok: true, saved: checked.state };
}

function makeSpec(
  value: number | null | undefined,
  unit: string,
  authStatus: R18TargetSpec['authorization_status'],
  scope: R18TargetSpec['temporal_scope']
): R18TargetSpec {
  const valid = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  return {
    value: valid,
    unit,
    authorization_status: valid === null ? 'missing_unresolved' : authStatus,
    temporal_scope: scope,
  };
}

export function buildR17IntegratedNutritionContract(params: {
  patient: PatientProfile;
  visitId: string;
  workspaceId?: string;
  pathwayIds?: ExpandedClinicalPathwayId[];
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  r16UncertaintyAssessment?: R16UncertaintyAssessment | null;
  r16State?: R16PersistedState | null;
  sharedEvidenceOverrides?: Record<string, EvidenceRevisionEntry[]>;
  decisionsState?: R17PersistedDecisionsState | null;
  previousSignature?: R17ClinicalSnapshotSignature | null;
  foods?: FoodItem[];
  explicitAuthorizedBounds?: Parameters<typeof buildClinicalConflictMap>[0]['explicitAuthorizedBounds'];
}): R17IntegratedNutritionContract {
  const {
    patient,
    visitId,
    workspaceId = 'ws_auto',
    pathwayIds = [],
    medications = [],
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    longitudinalRecord,
    r16UncertaintyAssessment,
    r16State,
    sharedEvidenceOverrides,
    decisionsState: suppliedDecisions,
    previousSignature,
    foods = foodsData as unknown as FoodItem[],
    explicitAuthorizedBounds,
  } = params;

  const decisionsState = suppliedDecisions?.patient_id === patient.id && suppliedDecisions.visit_id === visitId ? suppliedDecisions : undefined;
  const effectiveLongitudinal = longitudinalRecord || createEmptyLongitudinalRecord(patient.id);
  const effectiveR16State = r16State || createEmptyR16State(patient.id, visitId);

  const uncertaintyAssessment =
    r16UncertaintyAssessment ||
    evaluateClinicalUncertainty({
      patient,
      visitId,
      weeklyDietPlan: weeklyDietPlan || undefined,
      r4Protocol: r4Protocol || undefined,
      r5Contract: r5Contract || undefined,
      longitudinalRecord: effectiveLongitudinal,
      foodPool: foods,
      savedReconciliations: effectiveR16State.uncertainty_reconciliations,
      evidenceLifecycleOverrides: sharedEvidenceOverrides || effectiveR16State.evidence_lifecycle_overrides,
    });

  const readinessContract = buildR17ReadinessContract({
    patient,
    visitId,
    uncertaintyAssessment,
    longitudinalRecord: effectiveLongitudinal,
    r16State: effectiveR16State,
    sharedEvidenceOverrides,
  });

  const dependencyGraph = buildClinicalDependencyGraph({
    patient,
    visitId,
    medications,
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    longitudinalRecord: effectiveLongitudinal,
    uncertaintyAssessment,
    previousSignature,
  });

  const conflictMap = buildClinicalConflictMap({
    patient,
    visitId,
    pathwayIds,
    medications,
    r5Contract,
    r4Protocol,
    uncertaintyAssessment,
    reconciledConflicts: decisionsState?.conflict_resolutions,
    workspaceId,
    contextFingerprint: uncertaintyAssessment.context_fingerprint,
    explicitAuthorizedBounds,
  });

  const nutrientPriorities = evaluateNutrientPriorities({
    patient,
    visitId,
    medications,
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    uncertaintyAssessment,
    conflictMap,
    priorityOverrides: decisionsState?.priority_overrides,
  });

  const applicableInteractions = evaluateNutrientInteractions({
    patient,
    foods,
    medications,
    r4Protocol,
    weeklyDietPlan,
  });

  const mealMatrixEvaluations = evaluateWeeklyPlanFoodMatrix({
    patient,
    weeklyDietPlan,
    foods,
  });

  const plannedFoodIds = new Set(
    (weeklyDietPlan?.days || []).flatMap(d => d.meals.flatMap(m => m.items.map(i => i.food_id)))
  );
  const foodMap = new Map(foods.map(f => [f.id, f]));
  const foodMatrixProfiles = Array.from(plannedFoodIds)
    .map(fid => foodMap.get(fid))
    .filter((f): f is FoodItem => Boolean(f))
    .map(evaluateFoodMatrixProfile);

  // Layer 1: Non-overridable safety restrictions
  const safetyRestrictions: string[] = [
    ...(patient.confirmed_allergies || []).map(a => `ALLERGY_EXCLUDED:${a}`),
    ...(patient.clinician_disallowed_foods || []).map(f => `CLINICIAN_DISALLOWED:${f}`),
  ];
  if (patient.feeding_status?.route === 'npo_nil_per_os' || patient.feeding_status?.route === 'unknown') {
    safetyRestrictions.push(`FEEDING_ROUTE_BLOCK:${patient.feeding_status.route}`);
  }
  if (patient.population_group === 'pregnancy') {
    safetyRestrictions.push('PREGNANCY_NO_FASTING_NO_HYPOCALORIC_DEFICIT');
  }
  for (const r of nutrientPriorities.records.filter(x => x.adjustability === 'protected')) {
    safetyRestrictions.push(`PROTECTED_PRIORITY:${r.nutrient_id}:${r.priority_category}`);
  }

  // Layer 2: Explicitly authorized constraints (S01: Do NOT treat non-renal protein_g_per_kg as a ceiling)
  const isRenalSelected = (patient.selected_conditions || []).some(c => /ckd|renal/i.test(c));
  const proteinAuthKg =
    r5Contract?.nutrient_constraints?.protein_g_per_kg != null && patient.weight_kg > 0
      ? Math.round(r5Contract.nutrient_constraints.protein_g_per_kg * patient.weight_kg * 10) / 10
      : null;
  const potassiumAuth = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'potassium' });
  const phosphorusAuth = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'phosphorus' });
  const sodiumAuth = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'sodium' });
  const fluidAuth = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'fluid' });
  const explicitFluidValue = fluidAuth.is_explicit
    ? fluidAuth.value
    : (r5Contract?.nutrient_constraints?.fluid_ml_max ?? patient.fluid_prescription?.total_fluid_limit_ml) ?? null;

  const explicitlyAuthorized: Record<string, R18TargetSpec> = {
    potassium_max_mg: makeSpec(potassiumAuth.is_explicit ? potassiumAuth.value : null, 'mg/day', potassiumAuth.is_explicit ? 'clinician_authorized' : 'missing_unresolved', 'day'),
    phosphorus_max_mg: makeSpec(phosphorusAuth.is_explicit ? phosphorusAuth.value : null, 'mg/day', phosphorusAuth.is_explicit ? 'clinician_authorized' : 'missing_unresolved', 'day'),
    sodium_max_mg: makeSpec(sodiumAuth.is_explicit ? sodiumAuth.value : null, 'mg/day', sodiumAuth.is_explicit ? 'clinician_authorized' : 'missing_unresolved', 'day'),
    fluid_max_ml: makeSpec(fluidAuth.is_explicit ? explicitFluidValue : null, 'mL/day', fluidAuth.is_explicit ? 'clinician_authorized' : 'missing_unresolved', 'day'),
    protein_max_g: makeSpec(isRenalSelected && ['clinician_approved','prescriber_documented'].includes(r5Contract?.nutrient_constraints?.protein_g_per_kg_max_provenance || '') && patient.weight_kg > 0 && typeof r5Contract?.nutrient_constraints?.protein_g_per_kg_max === 'number' ? r5Contract.nutrient_constraints.protein_g_per_kg_max * patient.weight_kg : null, 'g/day', 'clinician_authorized', 'day'),
    protein_target_g: makeSpec(!isRenalSelected ? proteinAuthKg : null, 'g/day', 'calculated_candidate_only', 'day'),
    carbohydrate_max_g: makeSpec(['clinician_approved','prescriber_documented'].includes(r5Contract?.nutrient_constraints?.carbohydrate_g_max_provenance || '') ? r5Contract?.nutrient_constraints?.carbohydrate_g_max : null, 'g/day', 'clinician_authorized', 'day'),
  };

  // Layer 3: Proposed nutritional objectives (null stays null!)
  const calc = patient.calculated;
  const proposedObjectives: Record<string, R18TargetSpec> = {
    energy_kcal: makeSpec(calc?.target_calories, 'kcal/day', 'calculated_candidate_only', 'day'),
    protein_g: makeSpec(calc?.target_protein_g, 'g/day', 'calculated_candidate_only', 'day'),
    carbs_g: makeSpec(calc?.target_carbs_g, 'g/day', 'calculated_candidate_only', 'day'),
    fat_g: makeSpec(calc?.target_fat_g, 'g/day', 'calculated_candidate_only', 'day'),
  };

  // Layer 4: Adjustable preferences
  const adjustablePrefs: string[] = [
    ...(patient.dietary_preferences?.preferred_oil ? [`preferred_oil:${patient.dietary_preferences.preferred_oil}`] : []),
    ...(patient.dietary_preferences?.meal_structure ? [`meal_structure:${patient.dietary_preferences.meal_structure}`] : []),
    ...(patient.dietary_preferences?.is_vegetarian ? ['vegetarian:true'] : []),
    ...Object.entries(decisionsState?.priority_overrides || {}).map(
      ([nid, ov]) => `priority_override:${nid}=${ov.overridden_category}`
    ),
  ];

  // Layer 5: Unresolved clinical requirements
  const unresolvedSet = new Set<string>(readinessContract.unresolved_constraints);
  for (const c of conflictMap.conflicts) {
    if (c.blocks_verified_feasibility || c.resolution_status === 'unresolved_review_required') {
      unresolvedSet.add(`${c.conflict_id}:${c.classification}`);
    }
  }
  for (const p of nutrientPriorities.records) {
    if (p.priority_category === 'insufficient_information') {
      unresolvedSet.add(`missing_priority_info:${p.nutrient_id}`);
    }
  }

  // S04: Pre-optimization R17 contract must NEVER declare feasible_verified before candidate evaluation
  let feasibilityStatus: R17ContractFeasibilityStatus = 'constraints_ready_for_optimization';
  if (
    conflictMap.has_infeasible_conflict ||
    patient.feeding_status?.route === 'npo_nil_per_os' ||
    patient.feeding_status?.route === 'unknown' ||
    uncertaintyAssessment.records.some(r => r.clinical_relevance === 'existing_hard_stop' && r.resolution_status === 'unresolved')
  ) {
    feasibilityStatus = 'infeasible_hard_conflict';
  } else if (
    conflictMap.has_unresolved_conflict ||
    uncertaintyAssessment.has_blocking_uncertainty ||
    unresolvedSet.size > 0
  ) {
    feasibilityStatus = 'unresolved_review_required';
  } else if (
    nutrientPriorities.records.some(r => r.priority_category === 'monitoring_required') ||
    dependencyGraph.reassessment_triggers.length > 0
  ) {
    feasibilityStatus = 'feasible_with_monitoring';
  }

  const activeFunctionalDomains = dependencyGraph.nodes
    .filter(n => n.category === 'functional_domain')
    .map(n => n.label_en);
  const symptomSignals = dependencyGraph.nodes
    .filter(n => n.category === 'symptom')
    .map(n => n.label_en);

  return {
    contract_version: 'r17.v1',
    patient_id: patient.id,
    visit_id: visitId,
    workspace_id: workspaceId,
    context_fingerprint: uncertaintyAssessment.context_fingerprint,
    population_group: patient.population_group,
    selected_conditions: [...(patient.selected_conditions || [])],
    functional_nutrition_context: {
      active_domains: activeFunctionalDomains,
      symptom_signals: symptomSignals,
      note_en: 'Functional observations support context and monitoring; never substitute for lab diagnosis.',
    },
    non_overridable_safety_restrictions: safetyRestrictions,
    explicitly_authorized_constraints: explicitlyAuthorized,
    proposed_nutritional_objectives: proposedObjectives,
    adjustable_preferences: adjustablePrefs,
    unresolved_clinical_requirements: Array.from(unresolvedSet),
    nutrient_priorities: nutrientPriorities,
    clinical_conflicts: conflictMap,
    dependency_graph: dependencyGraph,
    applicable_interactions: applicableInteractions,
    food_matrix_profiles: foodMatrixProfiles,
    meal_matrix_evaluations: mealMatrixEvaluations,
    r16_uncertainty_records: uncertaintyAssessment.records,
    evidence_references: readinessContract.evidence_references,
    r10_longitudinal_context: readinessContract.r10_handover,
    r16_readiness_source: readinessContract,
    feasibility_status: feasibilityStatus,
    clinician_review_history: [...(decisionsState?.review_history || [])],
  };
}

// ── STAGE I: FUTURE INTEGRATION HANDOVERS ─────────────────────────────────────

export function buildR17ToR18OptimizationHandover(params: {
  contract: R17IntegratedNutritionContract;
  patient: PatientProfile;
  weeklyDietPlan?: WeeklyDietPlan | null;
  medications?: R5MedicationRecord[];
  foods?: FoodItem[];
}): R17ToR18OptimizationHandover {
  const {
    contract,
    patient,
    weeklyDietPlan,
    medications = [],
    foods = foodsData as unknown as FoodItem[],
  } = params;

  const tl = resolveConflicts(
    foods,
    patient.selected_conditions || [],
    [],
    patient.confirmed_allergies || [],
    patient.clinician_disallowed_foods || [],
    [],
    patient.current_phase || 1,
    undefined,
    patient.labs
  );

  const eligibleIds = [...tl.green, ...tl.yellow].map(f => f.id);
  const excludedIds = tl.red.map(f => f.id);
  const matrixByFood: R17ToR18OptimizationHandover['food_eligibility_and_matrix']['matrix_considerations_by_food'] = {};
  for (const f of [...tl.green, ...tl.yellow].slice(0, 60)) {
    const mp = evaluateFoodMatrixProfile(f);
    matrixByFood[f.id] = {
      whole_food_structure: mp.whole_food_structure,
      processing_level: mp.processing_level,
      matrix_data_status: mp.matrix_data_status,
      gi_tolerance_flags: mp.gi_tolerance_flags,
    };
  }

  const authorizedRanges: R17ToR18OptimizationHandover['authorized_nutrient_ranges'] = {};
  for (const p of contract.nutrient_priorities.records) {
    const authKind =
      p.authorization_status === 'non_overridable_safety'
        ? 'non_overridable_safety_restriction'
        : p.priority_category === 'insufficient_information' || p.authorization_status === 'missing_unresolved'
          ? 'missing_or_unresolved_requirement'
          : p.authorization_status === 'clinician_authorized' && p.applicable_maximum !== null && p.applicable_minimum !== null
            ? 'authorized_target_or_range'
            : p.authorization_status === 'clinician_authorized' && p.applicable_maximum !== null
              ? 'explicitly_authorized_therapeutic_maximum'
              : p.authorization_status === 'clinician_authorized' && p.applicable_minimum !== null
                ? 'explicitly_authorized_therapeutic_minimum'
                : p.authorization_status === 'clinician_authorized'
                  ? 'authorized_target_or_range'
                  : p.priority_category === 'safety_critical_adequacy'
                    ? 'population_reference_requirement'
                    : p.adjustability === 'adjustable' && p.applicable_target === null && p.applicable_minimum === null && p.applicable_maximum === null
                      ? 'adjustable_optimization_objective'
                      : 'calculated_candidate_target';

    authorizedRanges[p.nutrient_id] = {
      nutrient_id: p.nutrient_id,
      authorization_kind: authKind,
      min: p.applicable_minimum,
      target: p.applicable_target,
      max: p.applicable_maximum,
      unit: p.unit,
      scope: p.temporal_scope,
      clinical_applicability: p.source_clinical_conditions,
      source: p.authorization_status === 'clinician_authorized' || p.authorization_status === 'non_overridable_safety' ? 'canonical_clinical_contract' : 'calculated_or_population_reference',
      authorization_status: p.authorization_status,
      evidence_reference: p.evidence_reference,
    };
  }

  const adjustableObjectives = contract.nutrient_priorities.records
    .filter(p => p.adjustability === 'adjustable')
    .map(p => ({
      nutrient_id: p.nutrient_id,
      priority_category: p.priority_category,
      weight_hint: (
        p.priority_category === 'confirmed_deficiency_priority' || p.priority_category === 'therapeutic_target_priority'
          ? 'high'
          : p.priority_category === 'supportive_nutrient_consideration'
            ? 'moderate'
            : 'low'
      ) as 'high' | 'moderate' | 'low',
    }));

  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications);
  const mealMedConstraints = unifiedMeds.active_records
    .filter(m => m.relationship_to_meals || (m.administration_times?.length || 0) > 0 || /warfarin|insulin|levothyroxine/i.test(m.generic_name))
    .map(m => ({
      medication_name: m.generic_name,
      relationship_to_meals: m.relationship_to_meals || 'unspecified',
      administration_times: [...(m.administration_times || [])],
      constraint_note_en: m.prescriber_instructions || `Coordinate meal slot with ${m.generic_name}.`,
    }));

  const lockedComponents = (weeklyDietPlan?.days || []).flatMap(day =>
    day.meals.flatMap(meal =>
      meal.items
        .filter(item => item.is_locked)
        .map(item => ({
          day_number: day.day_number,
          meal_id: meal.id,
          food_id: item.food_id,
          raw_weight_g: item.raw_weight_g,
        }))
    )
  );

  return {
    handover_version: 'r17_to_r18.v1',
    patient_id: contract.patient_id,
    visit_id: contract.visit_id,
    workspace_id: contract.workspace_id,
    context_fingerprint: contract.context_fingerprint,
    protected_hard_constraints: contract.non_overridable_safety_restrictions,
    authorized_nutrient_ranges: authorizedRanges,
    adjustable_optimization_objectives: adjustableObjectives,
    nutrient_priorities: contract.nutrient_priorities.records,
    food_eligibility_and_matrix: {
      eligible_food_ids: eligibleIds,
      excluded_food_ids: excludedIds,
      matrix_considerations_by_food: matrixByFood,
    },
    meal_level_medication_constraints: mealMedConstraints,
    applicable_interaction_rules: contract.applicable_interactions.map(i => ({
      interaction_id: i.interaction_id,
      action_classification: i.action_classification,
      entities: [i.entity_a, i.entity_b],
    })),
    clinical_conflicts: contract.clinical_conflicts.conflicts,
    uncertainty_and_evidence_limitations: contract.r16_uncertainty_records.map(r => `${r.label_en}: ${r.limitation_note_en}`),
    locked_prescription_components: lockedComponents,
    feasibility_status: contract.feasibility_status,
  };
}

export function buildR17ToR19AssessmentReadiness(contract: R17IntegratedNutritionContract): R17ToR19AssessmentReadiness {
  const activationDomains = new Set<string>();
  for (const cond of contract.selected_conditions) {
    if (/ckd|renal/i.test(cond)) activationDomains.add('specialty_renal');
    if (/t2d|diabetes/i.test(cond)) activationDomains.add('specialty_glycemic');
    if (/ibs|gut/i.test(cond)) activationDomains.add('specialty_gi_fodmap');
    if (/pcos/i.test(cond)) activationDomains.add('specialty_reproductive');
  }
  if (contract.population_group === 'pregnancy' || contract.population_group === 'lactation') {
    activationDomains.add('specialty_maternal');
  }

  return {
    patient_id: contract.patient_id,
    visit_id: contract.visit_id,
    population_group: contract.population_group,
    selected_conditions: contract.selected_conditions,
    active_functional_domains: contract.functional_nutrition_context.active_domains,
    activated_dependency_node_ids: contract.dependency_graph.nodes.map(n => n.node_id),
    candidate_question_activation_domains: Array.from(activationDomains),
    missing_clinical_inputs: contract.unresolved_clinical_requirements,
  };
}

export function buildR17TemporalHandoverReference(contract: R17IntegratedNutritionContract): R17TemporalHandoverReference {
  const evMap: Record<string, string> = {};
  for (const ev of contract.evidence_references) {
    evMap[ev.evidence_id] = ev.guideline_version;
  }
  return {
    patient_id: contract.patient_id,
    visit_id: contract.visit_id,
    context_fingerprint: contract.context_fingerprint,
    priority_snapshot_ids: contract.nutrient_priorities.records.map(r => `${r.nutrient_id}:${r.priority_category}`),
    reassessment_trigger_ids: contract.dependency_graph.reassessment_triggers.map(t => t.trigger_id),
    evidence_version_map: evMap,
    uncertainty_ids: contract.r16_uncertainty_records.map(r => r.uncertainty_id),
    causal_inference_prohibited: true,
  };
}
