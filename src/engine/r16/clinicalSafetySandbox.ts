/**
 * SHUDDHO Phase R16 — U31: Clinical Safety Digital Sandbox
 * Non-destructive, clinician-controlled simulation reusing existing safety engines.
 */

import foodsData from '../../data/foods.json';
import type { DietChartMealItem, FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { ClinicalAuthoringMode, ClinicalDeliveryMode } from '../r91/authoringEngine';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import type { R9FlexiblePrescriptionSnapshot, R9PatientVisitConfig } from '../../types/r9Affordability';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  SandboxComparisonReport,
  SandboxNutrientDelta,
  SandboxOperation,
  SandboxResultClassification,
  SandboxSession,
} from '../../types/r16SafetyIntelligence';
import { resolveConflicts } from '../conflictResolver';
import { aggregateMealItemsNutrients } from '../r8/foodFoundation';
import { evaluateCrossProtocolSafetyGate } from '../r91/crossProtocolSafetyGate';
import { computeFinalPrescriptionFingerprint } from '../r91/finalPrescriptionGovernance';
import { mapClinicalRulesToEvidence } from './livingEvidenceEngine';
import { evaluateClinicalUncertainty } from './uncertaintyEngine';

const ALL_FOODS_DEFAULT = foodsData as unknown as FoodItem[];

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function buildFoodMealItem(food: FoodItem, rawGrams: number, trafficStatus: 'GREEN' | 'YELLOW' | 'RED'): DietChartMealItem {
  const factor = rawGrams / 100;
  const kcal = Math.round(((food.per_100g.kcal ?? 0) * factor) * 10) / 10;
  const protein_g = Math.round(((food.per_100g.protein_g ?? 0) * factor) * 10) / 10;
  const carbs_g = Math.round(((food.per_100g.carbs_g ?? 0) * factor) * 10) / 10;
  const fat_g = Math.round(((food.per_100g.fat_g ?? 0) * factor) * 10) / 10;
  const fiber_g = Math.round(((food.per_100g.fiber_g ?? 0) * factor) * 10) / 10;
  const ratio = food.raw_to_cooked_ratio || 1;
  const cookedG = Math.round(rawGrams * ratio);
  return {
    id: `sbx_item_${food.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    food_id: food.id,
    food_name_bn: food.name_bn,
    food_name_en: food.name_en,
    category: food.category,
    raw_weight_g: rawGrams,
    cooked_weight_g: cookedG,
    cooked_display_bn: `${cookedG} গ্রাম`,
    cooked_display_en: `${cookedG} g`,
    kcal,
    protein_g,
    carbs_g,
    fat_g,
    fiber_g,
    prep_note_bn: food.prep_note_bn || '',
    prep_note_en: food.prep_note_en || '',
    alternatives: [],
    traffic_status: trafficStatus,
  };
}

function recalculateDayAndPlanTotals(plan: WeeklyDietPlan): WeeklyDietPlan {
  const days = (plan.days || []).map(day => {
    let dayKcal = 0;
    let dayPro = 0;
    let dayCarbs = 0;
    let dayFat = 0;
    const meals = (day.meals || []).map(meal => {
      let mk = 0;
      let mp = 0;
      let mc = 0;
      let mf = 0;
      for (const it of meal.items || []) {
        mk += it.kcal || 0;
        mp += it.protein_g || 0;
        mc += it.carbs_g || 0;
        mf += it.fat_g || 0;
      }
      dayKcal += mk;
      dayPro += mp;
      dayCarbs += mc;
      dayFat += mf;
      return {
        ...meal,
        meal_kcal: Math.round(mk),
        meal_protein_g: Math.round(mp * 10) / 10,
        meal_carbs_g: Math.round(mc * 10) / 10,
        meal_fat_g: Math.round(mf * 10) / 10,
      };
    });
    return {
      ...day,
      meals,
      total_kcal: Math.round(dayKcal),
      total_protein_g: Math.round(dayPro * 10) / 10,
      total_carbs_g: Math.round(dayCarbs * 10) / 10,
      total_fat_g: Math.round(dayFat * 10) / 10,
    };
  });

  return {
    ...plan,
    days,
    status: 'draft',
    is_approved: false,
    approved_by: undefined,
    approved_at: undefined,
    approval_date: undefined,
    approval_metadata: undefined,
    updated_at: new Date().toISOString(),
  };
}

export function runClinicalSafetySandbox(params: {
  patient: PatientProfile;
  visitId: string;
  sourceWorkspaceId: string;
  sourceAuthoringMode: ClinicalAuthoringMode;
  sourceDeliveryMode: ClinicalDeliveryMode;
  clinicianId: string;
  baselinePlan: WeeklyDietPlan;
  operations: SandboxOperation[];
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r7LabSummary?: R7LabIntelligenceSummary | null;
  flexibleRx?: R9FlexiblePrescriptionSnapshot | null;
  r9Config?: R9PatientVisitConfig | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  foodPool?: FoodItem[];
  sandboxId?: string;
}): SandboxSession {
  const {
    patient,
    visitId,
    sourceWorkspaceId,
    sourceAuthoringMode,
    sourceDeliveryMode,
    clinicianId,
    baselinePlan,
    operations,
    r4Protocol,
    medications = [],
    r5Contract,
    r7LabSummary,
    flexibleRx,
    r9Config,
    longitudinalRecord,
    foodPool = ALL_FOODS_DEFAULT,
    sandboxId = `sbx_${patient.id}_${visitId}_${Date.now().toString(36)}`,
  } = params;

  const foodMap = new Map(foodPool.map(f => [f.id, f]));
  const clonedBaseline = deepClone(baselinePlan);
  let candidatePlan = deepClone(baselinePlan);
  let candidateR4 = r4Protocol ? deepClone(r4Protocol) : null;
  let candidateFlex = flexibleRx ? deepClone(flexibleRx) : null;
  let simPatient = deepClone(patient);
  let simMeds = deepClone(medications);

  const tl = resolveConflicts(
    foodPool,
    simPatient.selected_conditions,
    [],
    simPatient.confirmed_allergies,
    simPatient.clinician_disallowed_foods || [],
    [],
    simPatient.current_phase || 1,
    undefined,
    simPatient.labs
  );
  const redSet = new Set(tl.red.map(r => r.id));
  const yellowSet = new Set(tl.yellow.map(y => y.id));
  const statusFor = (id: string): 'GREEN' | 'YELLOW' | 'RED' =>
    redSet.has(id) ? 'RED' : yellowSet.has(id) ? 'YELLOW' : 'GREEN';

  const changedFoods: SandboxComparisonReport['changed_foods'] = [];

  for (const op of operations) {
    if (op.operation_type === 'food_substitution' || op.operation_type === 'cooking_oil_substitution') {
      const repFood = op.replacement_food_id ? foodMap.get(op.replacement_food_id) : undefined;
      if (repFood) {
        for (const day of candidatePlan.days) {
          if (op.day_number && day.day_number !== op.day_number) continue;
          for (const meal of day.meals) {
            if (op.meal_id && meal.id !== op.meal_id) continue;
            const idx = meal.items.findIndex(i =>
              op.target_item_id ? i.id === op.target_item_id || i.food_id === op.target_item_id : false
            );
            if (idx >= 0) {
              const oldItem = meal.items[idx];
              const grams = op.new_raw_weight_g ?? oldItem.raw_weight_g;
              const newItem = buildFoodMealItem(repFood, grams, statusFor(repFood.id));
              changedFoods.push({
                day_number: day.day_number,
                meal_id: meal.id,
                before: `${oldItem.food_name_en} (${oldItem.raw_weight_g}g)`,
                after: `${newItem.food_name_en} (${newItem.raw_weight_g}g)`,
              });
              meal.items[idx] = newItem;
            }
          }
        }
      }
    } else if (op.operation_type === 'portion_adjustment') {
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          const idx = meal.items.findIndex(i =>
            op.target_item_id ? i.id === op.target_item_id || i.food_id === op.target_item_id : false
          );
          if (idx >= 0 && op.new_raw_weight_g !== undefined && op.new_raw_weight_g >= 0) {
            const oldItem = meal.items[idx];
            const food = foodMap.get(oldItem.food_id);
            if (food) {
              const updated = buildFoodMealItem(food, op.new_raw_weight_g, oldItem.traffic_status || 'GREEN');
              changedFoods.push({
                day_number: day.day_number,
                meal_id: meal.id,
                before: `${oldItem.food_name_en} (${oldItem.raw_weight_g}g)`,
                after: `${updated.food_name_en} (${updated.raw_weight_g}g)`,
              });
              meal.items[idx] = updated;
            }
          }
        }
      }
    } else if (op.operation_type === 'food_addition_or_removal') {
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          if (op.replacement_food_id) {
            const addFood = foodMap.get(op.replacement_food_id);
            if (addFood) {
              const newItem = buildFoodMealItem(addFood, op.new_raw_weight_g ?? 50, statusFor(addFood.id));
              meal.items.push(newItem);
              changedFoods.push({
                day_number: day.day_number,
                meal_id: meal.id,
                before: '(none)',
                after: `+ ${newItem.food_name_en} (${newItem.raw_weight_g}g)`,
              });
            }
          } else if (op.target_item_id) {
            const old = meal.items.find(i => i.id === op.target_item_id || i.food_id === op.target_item_id);
            if (old) {
              meal.items = meal.items.filter(i => i.id !== old.id);
              changedFoods.push({
                day_number: day.day_number,
                meal_id: meal.id,
                before: `${old.food_name_en} (${old.raw_weight_g}g)`,
                after: '(removed)',
              });
            }
          }
        }
      }
    } else if (op.operation_type === 'meal_timing_adjustment' && op.new_scheduled_time) {
      for (const day of candidatePlan.days) {
        if (op.day_number && day.day_number !== op.day_number) continue;
        for (const meal of day.meals) {
          if (op.meal_id && meal.id !== op.meal_id) continue;
          meal.scheduled_time = op.new_scheduled_time;
          meal.target_time = op.new_scheduled_time;
        }
      }
    } else if (op.operation_type === 'fasting_window_modification' && op.new_fasting_hours !== undefined) {
      simPatient.fasting_regimen = {
        ...(simPatient.fasting_regimen || {
          is_prescribed_fasting: true,
          decision_category: 'allowed_with_standard_monitoring',
        }),
        is_prescribed_fasting: op.new_fasting_hours > 0,
        planned_fasting_hours: op.new_fasting_hours,
      } as any;
      candidatePlan.days = candidatePlan.days.map(d => ({
        ...d,
        fasting_schedule: {
          ...(d.fasting_schedule || {
            is_fasting_active: op.new_fasting_hours! > 0,
            fasting_window_label: `${op.new_fasting_hours}h`,
            eating_window_hours: Math.max(0, 24 - op.new_fasting_hours!),
            decision_status: 'fasting_requires_review',
          }),
          is_fasting_active: op.new_fasting_hours! > 0,
          planned_fasting_hours: op.new_fasting_hours!,
          eating_window_hours: Math.max(0, 24 - op.new_fasting_hours!),
        } as any,
      }));
    } else if (op.operation_type === 'hydration_adjustment' && op.new_hydration_ml !== undefined && candidateR4) {
      candidateR4 = {
        ...candidateR4,
        hydration: {
          ...candidateR4.hydration,
          total_scheduled_ml: op.new_hydration_ml,
        },
      };
    } else if (op.operation_type === 'supplement_review' && op.proposed_r4_protocol) {
      candidateR4 = deepClone(op.proposed_r4_protocol);
    } else if (op.operation_type === 'flexible_prescription_modification' && op.proposed_flexible_rx) {
      candidateFlex = deepClone(op.proposed_flexible_rx);
    } else if (op.operation_type === 'simulated_external_medication_change' && op.proposed_medications) {
      // Strictly evaluates nutrition compatibility for prescriber-proposed medication changes.
      simMeds = deepClone(op.proposed_medications);
    }
  }

  candidatePlan = recalculateDayAndPlanTotals(candidatePlan);

  const baselineGate = evaluateCrossProtocolSafetyGate({
    patient,
    weeklyDietPlan: clonedBaseline,
    r4Protocol,
    medications,
    r5NutritionContract: r5Contract,
    r7LabSummary: r7LabSummary || undefined,
  });

  const candidateGate = evaluateCrossProtocolSafetyGate({
    patient: simPatient,
    weeklyDietPlan: candidatePlan,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5NutritionContract: r5Contract,
    r7LabSummary: r7LabSummary || undefined,
  });

  const uncertainty = evaluateClinicalUncertainty({
    patient: simPatient,
    visitId,
    weeklyDietPlan: candidatePlan,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5Contract,
    r7LabSummary,
    longitudinalRecord,
    foodPool,
  });

  const baselineItems = clonedBaseline.days.flatMap(d => d.meals.flatMap(m => m.items));
  const candidateItems = candidatePlan.days.flatMap(d => d.meals.flatMap(m => m.items));
  const numDays = Math.max(1, candidatePlan.days.length);
  const trackedNuts = ['energy', 'protein', 'available_carbohydrate', 'total_fat', 'potassium', 'phosphorus', 'sodium', 'vitamin_k'];
  const baseAgg = aggregateMealItemsNutrients(baselineItems, trackedNuts, foodPool);
  const candAgg = aggregateMealItemsNutrients(candidateItems, trackedNuts, foodPool);

  const nutrient_deltas: SandboxNutrientDelta[] = trackedNuts.map(nid => {
    const b = baseAgg[nid];
    const c = candAgg[nid];
    const bAvg = Math.round(((b?.known_total || 0) / numDays) * 100) / 100;
    const cAvg = Math.round(((c?.known_total || 0) / numDays) * 100) / 100;
    return {
      nutrient_id: nid,
      label_en: c?.label_en || b?.label_en || nid,
      unit: c?.unit || b?.unit || '',
      baseline_daily_avg: bAvg,
      candidate_daily_avg: cAvg,
      delta: Math.round((cAvg - bAvg) * 100) / 100,
      candidate_has_unknown: Boolean(c?.is_incomplete),
      candidate_has_estimated: uncertainty.nutrient_exposure_summaries.some(
        s => s.scope === 'week' && s.nutrient_id === nid && s.estimated_food_ids.length > 0
      ),
    };
  });

  const baseIssueSet = new Set(baselineGate.blocking_reasons_en);
  const newlyIntroduced = candidateGate.blocking_reasons_en.filter(r => !baseIssueSet.has(r));
  const existingUnresolved = candidateGate.blocking_reasons_en.filter(r => baseIssueSet.has(r));

  const hardStopFindings = candidateGate.findings.filter(f => f.severity === 'HARD_STOP');
  const mandatoryReviewFindings = candidateGate.unresolved_mandatory_reviews;
  const advisoryFindings = candidateGate.findings.filter(f => f.severity !== 'HARD_STOP' && f.severity !== 'CLINICAL_REVIEW_REQUIRED');

  const hasRedFood = candidatePlan.days.some(d => d.meals.some(m => m.items.some(i => i.traffic_status === 'RED')));
  const hasHardStop =
    hardStopFindings.length > 0 ||
    hasRedFood ||
    candidateGate.blocks_release;

  let classification: SandboxResultClassification = 'no_additional_issue_within_evaluated_constraints';
  if (candidatePlan.days.length === 0 || candidatePlan.days.every(d => d.meals.every(m => m.items.length === 0))) {
    classification = 'infeasible';
  } else if (hasHardStop) {
    classification = 'blocked_by_hard_constraint';
  } else if (uncertainty.has_blocking_uncertainty) {
    classification = 'insufficient_information';
  } else if (mandatoryReviewFindings.length > 0 || uncertainty.mandatory_review_count > 0) {
    classification = 'clinical_review_required';
  } else if (advisoryFindings.length > 0 || uncertainty.informational_count > 0) {
    classification = 'conditionally_acceptable';
  }

  const ruleIds = Array.from(
    new Set([
      ...hardStopFindings.map(h => h.code),
      ...mandatoryReviewFindings.map(m => m.code),
      'FOOD_COMPOSITION_PROVENANCE',
    ])
  );
  const evMap = mapClinicalRulesToEvidence(ruleIds);
  const evidenceRefs = Array.from(
    new Set(
      Object.values(evMap.mapped)
        .flat()
        .map(e => `${e.evidence_id} (${e.title})`)
    )
  );

  const baselineFp = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan: clonedBaseline,
    flexiblePrescription: flexibleRx,
    r4Protocol,
    medications,
    r5Contract,
    r9Config,
    r7LabSummary: r7LabSummary || undefined,
  });

  const candidateFp = computeFinalPrescriptionFingerprint({
    patient: simPatient,
    visitId,
    weeklyDietPlan: candidatePlan,
    flexiblePrescription: candidateFlex,
    r4Protocol: candidateR4,
    medications: simMeds,
    r5Contract,
    r9Config,
    r7LabSummary: r7LabSummary || undefined,
  });

  const evaluation_limitations = [
    'Sandbox evaluates deterministic nutritional, allergy, medication-timing, and hard-stop rules only; it does not predict future clinical biomarkers or replace licensed clinician judgment.',
    ...(uncertainty.records.some(r => r.verification_status === 'unknown' || r.verification_status === 'category_estimate')
      ? ['One or more foods carry unknown or category-estimated nutrient values.']
      : []),
  ];

  const now = new Date().toISOString();
  return {
    sandbox_id: sandboxId,
    schema_version: 1,
    patient_id: patient.id,
    visit_id: visitId,
    source_workspace_id: sourceWorkspaceId,
    source_authoring_mode: sourceAuthoringMode,
    source_delivery_mode: sourceDeliveryMode,
    source_prescription_revision: `${clonedBaseline.plan_id}:v${clonedBaseline.version}`,
    baseline_fingerprint: baselineFp,
    clinician_id: clinicianId,
    created_at: now,
    updated_at: now,
    is_stale: false,
    operations: deepClone(operations),
    baseline_plan: clonedBaseline,
    candidate_plan: candidatePlan,
    candidate_r4_protocol: candidateR4,
    candidate_flexible_rx: candidateFlex,
    candidate_r9_config: r9Config ? deepClone(r9Config) : null,
    cross_protocol_gate: candidateGate,
    uncertainty_assessment: uncertainty,
    classification,
    evaluation_limitations,
    comparison: {
      baseline_fingerprint: baselineFp,
      candidate_fingerprint: candidateFp,
      changed_foods: changedFoods,
      nutrient_deltas,
      newly_introduced_issues: newlyIntroduced,
      existing_unresolved_issues: existingUnresolved,
      evidence_references: evidenceRefs,
      uncertainty_limitations: uncertainty.blocking_reasons_en,
      clinical_implications_note_en:
        'Calculated nutrient exposure changes reflect food composition tables and portion math, not proven clinical outcomes.',
      theoretical_mechanisms_note_en:
        'Any systems-biology or therapeutic rationale remains exploratory unless backed by verified clinical trials and clinician sign-off.',
    },
  };
}

export function checkSandboxStaleness(session: SandboxSession, currentBaselineFingerprint: string): SandboxSession {
  if (session.baseline_fingerprint !== currentBaselineFingerprint) {
    return {
      ...session,
      is_stale: true,
      stale_reason: 'Clinical context, medications, labs, or baseline prescription changed after sandbox simulation.',
    };
  }
  return session;
}

export function prepareSandboxTransferToDraft(params: {
  session: SandboxSession;
  expectedPatientId: string;
  expectedVisitId: string;
  expectedWorkspaceId: string;
  currentBaselineFingerprint: string;
  clinicianId: string;
}): { ok: boolean; draftPlan?: WeeklyDietPlan; error?: string } {
  const {
    session,
    expectedPatientId,
    expectedVisitId,
    expectedWorkspaceId,
    currentBaselineFingerprint,
    clinicianId,
  } = params;

  if (!clinicianId?.trim()) {
    return { ok: false, error: 'Clinician identity is required to transfer a sandbox candidate to draft.' };
  }
  if (session.patient_id !== expectedPatientId || session.visit_id !== expectedVisitId) {
    return { ok: false, error: 'Cross-patient or cross-visit sandbox transfer blocked.' };
  }
  if (session.source_workspace_id !== expectedWorkspaceId) {
    return { ok: false, error: 'Sandbox workspace scope mismatch.' };
  }
  if (session.is_stale || session.baseline_fingerprint !== currentBaselineFingerprint) {
    return { ok: false, error: 'Sandbox result is stale because clinical context changed; re-run simulation before transferring.' };
  }
  if (session.classification === 'blocked_by_hard_constraint' || session.classification === 'infeasible') {
    return { ok: false, error: `Cannot transfer ${session.classification} sandbox candidate into a clinical draft.` };
  }

  const now = new Date().toISOString();
  const cloned = deepClone(session.candidate_plan);
  const draftPlan: WeeklyDietPlan = {
    ...cloned,
    plan_id: `plan_${expectedPatientId}_${expectedVisitId}_sbx_${Date.now().toString(36)}`,
    patient_id: expectedPatientId,
    visit_id: expectedVisitId,
    workspace_id: expectedWorkspaceId,
    authoring_mode: session.source_authoring_mode,
    delivery_mode: session.source_delivery_mode,
    version: (cloned.version || 1) + 1,
    status: 'draft',
    is_approved: false,
    approved_by: undefined,
    approved_at: undefined,
    approval_date: undefined,
    approval_metadata: undefined,
    clinician_notes: `Draft transferred from R16 Sandbox ${session.sandbox_id} by ${clinicianId}. Requires standard validation and Final Approval.`,
    updated_at: now,
  };

  return { ok: true, draftPlan };
}
