import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { PatientProfile, FoodItem } from '../src/types';
import {
  assembleFinalPatientPrescriptionPackage,
  computeFinalPrescriptionFingerprint,
  evaluatePrescriptionReleaseFingerprint,
  FinalApprovalStorageAdapter,
  getFinalApprovalSnapshotKey,
  loadFinalPrescriptionRevisionHistory,
  loadPersistedFinalPrescriptionSnapshot,
  recordFinalPrescriptionApprovalSnapshot
} from '../src/engine/r91/finalPrescriptionGovernance';
import { buildPatientReportProjection } from '../src/engine/reports/dualReportEngine';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { validateReportReleaseEligibility } from '../src/engine/reports/dualReportEngine';
import foodsData from '../src/data/foods.json';

function createMemoryStorage(): FinalApprovalStorageAdapter & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem<T>(key: string): T | null {
      const raw = store.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    setItem<T>(key: string, value: T): boolean {
      store.set(key, JSON.stringify(value));
      return true;
    },
    removeItem(key: string): void {
      store.delete(key);
    }
  };
}

const ALL_FOODS = foodsData as FoodItem[];

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pat_final_rx_1',
    name: 'Final Prescription Governance Patient',
    age: 38,
    gender: 'male',
    phone: '01700000003',
    visit_date: '2026-11-30',
    current_visit_id: 'vis_final_rx_1',
    current_phase: 3,
    height_cm: 170,
    weight_kg: 71,
    waist_cm: 88,
    activity_level: 'lightly_active',
    sleep_hours: 7.5,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    feeding_status: {
      route: 'oral_standard',
      oral_intake_permitted: true,
      requires_specialist_support: false
    },
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: [],
    active_medications: [],
    gut_profile: {
      bloating: 'none',
      acid_reflux_hypoacidity: false,
      bristol_stool_score: 4,
      energy_score: 7,
      sleep_quality_score: 7,
      digestive_fire_agni: 'samagni'
    },
    labs: { lab_flags: [] },
    calculated: {
      bmi: 24.6,
      bmi_category_bn: 'স্বাভাবিক',
      bmi_category_en: 'Normal',
      ibw_kg: 65,
      adjusted_bw_kg: 67,
      whtr: 0.52,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1580,
      tdee: 1980,
      bmr_safe_calorie_floor: 1580,
      target_calories: 1850,
      target_protein_g: 85,
      target_carbs_g: 210,
      target_fat_g: 60,
      protein_ratio_used: '1.2 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: true,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

describe('R9.1-E Part 2 — Centralized Final Patient Prescription & Context Fingerprint Governance (W16–W18)', () => {
  it('1. Assembles unified Final Patient Prescription package without exposing numeric kcal or macros', () => {
    const pt = makePatient();
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies);
    const draftPlan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    const approvedPlan = approveWeeklyDietPlan(draftPlan, 'Dr. Rahman BMDC-4411', 'Balanced diabetes nutrition plan');
    assert.equal(approvedPlan.is_approved, true);

    const r4Draft = markProtocolReviewedNotIndicated(
      generateAutomaticProtocolDraft(pt),
      'Dr. Rahman BMDC-4411'
    );

    const releaseEligibility = validateReportReleaseEligibility({
      patient: pt,
      plan: approvedPlan.days[0].meals,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      expectedVisitId: pt.current_visit_id
    });

    const unsealedPkg = assembleFinalPatientPrescriptionPackage({
      patient: pt,
      visitId: pt.current_visit_id!,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      releaseEligibility
    });
    // E02 fail-closed: missing stored approval snapshot MUST block release (no !storedFingerprint bypass)
    assert.equal(unsealedPkg.is_ready_for_patient_release, false);
    assert.ok(unsealedPkg.blocking_reasons_en.some(r => /No persisted final clinician approval snapshot/i.test(r)));

    const memStorage = createMemoryStorage();
    const compiledProjection = buildPatientReportProjection({
      patient: pt,
      dietChart: approvedPlan.days[0].meals,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      includeAllDays: true
    });
    const recorded = recordFinalPrescriptionApprovalSnapshot({
      storage: memStorage,
      patient: pt,
      visitId: pt.current_visit_id!,
      approvingClinician: { id: 'doc_1', name: 'Dr. Rahman BMDC-4411', license_number: 'BMDC-4411' },
      notes: 'Verified final patient chart',
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      releaseEligibility,
      compiledPatientProjection: compiledProjection
    });
    assert.equal(recorded.ok, true);
    if (!recorded.ok) return;

    const pkg = assembleFinalPatientPrescriptionPackage({
      patient: pt,
      visitId: pt.current_visit_id!,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      storedApprovalFingerprint: recorded.snapshot.approval_fingerprint,
      storedPatientId: recorded.snapshot.patient_id,
      storedVisitId: recorded.snapshot.visit_id,
      approvedByName: recorded.snapshot.approved_by_name,
      approvedAt: recorded.snapshot.approved_at,
      releaseEligibility
    });

    assert.equal(pkg.is_ready_for_patient_release, true);
    assert.equal(pkg.included_sections.has_structured_diet, true);
    assert.equal(pkg.included_sections.protocol_reviewed_not_indicated, true);
    assert.ok(pkg.context_fingerprint.startsWith('r91fp_'));

    // Strictly ZERO numeric kcal/gram macro values leaked into patient summary lines
    const combinedSummary = [...pkg.patient_safe_summary_lines_en, ...pkg.patient_safe_summary_lines_bn].join(' ');
    assert.equal(/\d+\s*(kcal|calories|g\s+protein|g\s+carbs)/i.test(combinedSummary), false);
  });

  it('2. Detects clinical context drift via deterministic context_fingerprint and blocks stale release', () => {
    const pt = makePatient();
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies);
    const draftPlan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    const approvedPlan = approveWeeklyDietPlan(draftPlan, 'Dr. Rahman BMDC-4411', 'OK');

    const baselineFp = computeFinalPrescriptionFingerprint({
      patient: pt,
      visitId: 'vis_final_rx_1',
      weeklyDietPlan: approvedPlan
    });

    // Context drift: new confirmed allergy or newly added medication alters live fingerprint!
    const modifiedPatient = makePatient({
      confirmed_allergies: ['peanut']
    });
    const fpCheck = evaluatePrescriptionReleaseFingerprint({
      storedFingerprint: baselineFp,
      storedPatientId: pt.id,
      storedVisitId: 'vis_final_rx_1',
      patient: modifiedPatient,
      visitId: 'vis_final_rx_1',
      weeklyDietPlan: approvedPlan
    });

    assert.equal(fpCheck.isCurrent, false);
    assert.ok(fpCheck.mismatchReason);

    const stalePkg = assembleFinalPatientPrescriptionPackage({
      patient: modifiedPatient,
      visitId: 'vis_final_rx_1',
      weeklyDietPlan: approvedPlan,
      storedApprovalFingerprint: baselineFp,
      storedPatientId: pt.id,
      storedVisitId: 'vis_final_rx_1'
    });
    assert.equal(stalePkg.is_ready_for_patient_release, false);
    assert.equal(stalePkg.clinician_attestation.is_fingerprint_current, false);
  });

  it('3. E02: Preserves immutable approved snapshot across later edits and rejects checksum tampering', () => {
    const pt = makePatient();
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies);
    const draftPlan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    const approvedPlan = approveWeeklyDietPlan(draftPlan, 'Dr. Rahman BMDC-4411', 'Initial approval');
    const r4Draft = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman BMDC-4411');
    const releaseEligibility = validateReportReleaseEligibility({
      patient: pt,
      plan: approvedPlan.days[0].meals,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      expectedVisitId: pt.current_visit_id
    });
    const memStorage = createMemoryStorage();
    const recorded = recordFinalPrescriptionApprovalSnapshot({
      storage: memStorage,
      patient: pt,
      visitId: pt.current_visit_id!,
      approvingClinician: { id: 'doc_1', name: 'Dr. Rahman BMDC-4411' },
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      releaseEligibility,
      compiledPatientProjection: buildPatientReportProjection({
        patient: pt,
        dietChart: approvedPlan.days[0].meals,
        weeklyDietPlan: approvedPlan,
        r4Protocol: r4Draft,
        includeAllDays: true
      })
    });
    assert.equal(recorded.ok, true);
    if (!recorded.ok) return;

    // Later medication/lab/supplement drift blocks live release until re-approved, while persisted snapshot stays intact
    const mutatedPatient = makePatient({
      active_medications: ['glimepiride'],
      labs: { lab_flags: [], fasting_glucose: 165 }
    });
    const liveAfterDrift = assembleFinalPatientPrescriptionPackage({
      patient: mutatedPatient,
      visitId: pt.current_visit_id!,
      weeklyDietPlan: approvedPlan,
      r4Protocol: r4Draft,
      storedApprovalFingerprint: recorded.snapshot.approval_fingerprint,
      storedPatientId: recorded.snapshot.patient_id,
      storedVisitId: recorded.snapshot.visit_id
    });
    assert.equal(liveAfterDrift.is_ready_for_patient_release, false);

    const loaded = loadPersistedFinalPrescriptionSnapshot(memStorage, pt.id, pt.current_visit_id!);
    assert.equal(loaded.integrityValid, true);
    assert.equal(loaded.corruptionDetected, false);
    assert.equal(loaded.snapshot?.approved_by_name, 'Dr. Rahman BMDC-4411');
    assert.equal(loaded.snapshot?.medications.length, 0);

    // Checksum tamper detection
    const key = getFinalApprovalSnapshotKey(pt.id, pt.current_visit_id!);
    const raw = JSON.parse(memStorage.store.get(key)!);
    raw.approved_by_name = 'Tampered User';
    memStorage.store.set(key, JSON.stringify(raw));
    const tampered = loadPersistedFinalPrescriptionSnapshot(memStorage, pt.id, pt.current_visit_id!);
    assert.equal(tampered.integrityValid, false);
    assert.equal(tampered.corruptionDetected, true);
    assert.equal(tampered.snapshot, null);
  });

  it('4. C02 & C03: Append-only approved revision history preserves prior versions & fingerprint detects formulation/meal-timing/workspace drift', () => {
    const pt = makePatient();
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const plan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    const approvedV1 = approveWeeklyDietPlan(plan, 'Dr. Rahman');
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const memStorage = createMemoryStorage();

    const rel1 = validateReportReleaseEligibility({ patient: pt, plan: approvedV1.days[0].meals, weeklyDietPlan: approvedV1, r4Protocol: r4 });
    const rec1 = recordFinalPrescriptionApprovalSnapshot({
      storage: memStorage,
      patient: pt,
      visitId: pt.current_visit_id!,
      approvingClinician: { id: 'dr1', name: 'Dr. Rahman' },
      weeklyDietPlan: approvedV1,
      r4Protocol: r4,
      releaseEligibility: rel1
    });
    assert.equal(rec1.ok, true);
    assert.ok(rec1.snapshot?.approved_content_fingerprint);

    // Approve v2 -> must append without overwriting v1 in revision history
    const approvedV2 = approveWeeklyDietPlan({ ...approvedV1, version: approvedV1.version + 1 }, 'Dr. Rahman');
    const rel2 = validateReportReleaseEligibility({ patient: pt, plan: approvedV2.days[0].meals, weeklyDietPlan: approvedV2, r4Protocol: r4 });
    const rec2 = recordFinalPrescriptionApprovalSnapshot({
      storage: memStorage,
      patient: pt,
      visitId: pt.current_visit_id!,
      approvingClinician: { id: 'dr1', name: 'Dr. Rahman' },
      weeklyDietPlan: approvedV2,
      r4Protocol: r4,
      releaseEligibility: rel2
    });
    assert.equal(rec2.ok, true);

    const history = loadFinalPrescriptionRevisionHistory(memStorage, pt.id, pt.current_visit_id!);
    assert.equal(history.length, 2);
    assert.equal(history[0].integrityValid, true);
    assert.equal(history[1].integrityValid, true);
    assert.equal(history[0].snapshot.weekly_diet_plan?.version, approvedV1.version);
    assert.equal(history[1].snapshot.weekly_diet_plan?.version, approvedV2.version);

    // C03: Formulation / strength / meal timing change alters fingerprint
    const fpBase = computeFinalPrescriptionFingerprint({
      patient: pt,
      visitId: pt.current_visit_id!,
      weeklyDietPlan: approvedV2,
      medications: [{ id: 'm1', generic_name: 'Metformin', formulation: 'IR', product_strength: '500 mg', brand_name: 'Comet', prescribed_dose: '500', dose_unit: 'mg', frequency: 'OD', administration_times: ['08:00'], relationship_to_meals: 'with_meal', verification_status: 'clinician_verified', route: 'oral', is_timing_unknown: false, is_prn: false, rule_coverage: 'fully_covered', source: 'clinician_entry', status: 'active' }]
    });
    const fpXR = computeFinalPrescriptionFingerprint({
      patient: pt,
      visitId: pt.current_visit_id!,
      weeklyDietPlan: approvedV2,
      medications: [{ id: 'm1', generic_name: 'Metformin', formulation: 'XR', product_strength: '500 mg', brand_name: 'Comet XR', prescribed_dose: '500', dose_unit: 'mg', frequency: 'OD', administration_times: ['08:00'], relationship_to_meals: 'with_meal', verification_status: 'clinician_verified', route: 'oral', is_timing_unknown: false, is_prn: false, rule_coverage: 'fully_covered', source: 'clinician_entry', status: 'active' }]
    });
    assert.notEqual(fpBase, fpXR, 'Medication formulation change must invalidate fingerprint');
  });
});
