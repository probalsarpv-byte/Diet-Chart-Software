import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import foodsData from '../src/data/foods.json';
import { FoodItem, PatientProfile } from '../src/types';
import { FinalApprovalStorageAdapter, recordFinalPrescriptionApprovalSnapshot } from '../src/engine/r91/finalPrescriptionGovernance';
import { approveWeeklyDietPlan, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { validateReportReleaseEligibility } from '../src/engine/reports/dualReportEngine';
import { markProtocolReviewedNotIndicated, generateAutomaticProtocolDraft } from '../src/engine/r4ProtocolStudioEngine';
import {
  appendTimelineEvent,
  buildR10FuturePhaseHandover,
  createEmptyLongitudinalRecord,
  createProvenanceObservation,
  loadOrMigrateLongitudinalPatient,
  resolveHistoricalPrescriptionLink,
  saveLongitudinalPatientRecord,
  sortTimelineChronologically,
  upsertFollowUpVisitRecord,
} from '../src/engine/r10/longitudinalFoundation';
import { buildNutritionResponseRecord, compareObservationPair } from '../src/engine/r10/nutritionResponseTracker';
import {
  addManualQuestionToQuestionnaire,
  buildAdaptiveFollowUpQuestions,
  createFollowUpQuestionnaireDraft,
  finalizeFollowUpQuestionnaire,
  initializeOrPreserveVisitQuestionnaire,
  recordQuestionnaireAnswer,
  validateAndRecordQuestionnaireAnswer,
} from '../src/engine/r10/adaptiveQuestionnaireEngine';
import { evaluateSmartReassessmentTriggers, resolveReassessmentFinding } from '../src/engine/r10/smartReassessmentEngine';
import {
  authorizePhaseTransition,
  createTherapeuticEpisode,
  evaluatePhaseTransitionCandidate,
} from '../src/engine/r10/therapeuticPhaseManager';
import {
  authorizePatientProgressReport,
  buildFollowUpClinicalSummary,
  buildR10FollowUpReports,
  buildSevenSystemsLongitudinalLinks,
  createRevisedDraftFromHistoricalSnapshot,
  mapObservationsTo14Domains,
} from '../src/engine/r10/followUpWorkflowEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function createMemStorage(): FinalApprovalStorageAdapter & { store: Map<string, string>; failNextWrite: boolean } {
  const store = new Map<string, string>();
  const api = {
    store,
    failNextWrite: false,
    getItem<T = any>(key: string): T | null {
      const raw = store.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    },
    setItem(key: string, value: any): boolean {
      if (api.failNextWrite) {
        api.failNextWrite = false;
        return false;
      }
      store.set(key, JSON.stringify(value));
      return true;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
  return api;
}

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r10_sim',
    name: 'R10 Longitudinal Sim',
    age: 42,
    gender: 'female',
    visit_date: '2026-10-01',
    current_visit_id: 'vis_r10_1',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 72,
    activity_level: 'sedentary',
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    allergy_reconciliation_status: 'none_confirmed',
    clinician_disallowed_foods: [],
    selected_conditions: ['t2d_ir'],
    active_medications: [],
    medication_records: [],
    medication_reconciliation_status: 'fully_reconciled',
    gut_profile: {
      bloating_severity: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux: false,
      food_intolerances: [],
      digestive_fire_agni: 'samagni',
    },
    labs: { lab_flags: [], reported_egfr: 78, fasting_glucose: 148, hba1c: 7.8 },
    calculated: {
      bmr: 1400,
      tdee: 1700,
      target_calories: 1700,
      target_protein_g: 75,
      target_carbs_g: 190,
      target_fat_g: 55,
      bmi: 28.1,
      bmi_category: 'Overweight',
      ideal_body_weight_kg: 56,
    },
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R10 — Longitudinal Nutrition Intelligence & Adaptive Follow-up', () => {
  it('L01-U15: Unit normalization, zero denominator, missing baseline, chronological order, malnutrition & hypoglycemia safeguards', () => {
    const pt = makePatient();
    // Chronological order respects observation_date, NOT recorded_at
    const sorted = sortTimelineChronologically([
      {
        event_id: 'e2',
        patient_id: pt.id,
        event_type: 'followup_visit',
        observation_date: '2026-11-01',
        recorded_at: '2026-11-01T10:00:00Z',
        source: 'clinician_measured',
        verification_status: 'verified',
        title_en: 'Nov Visit',
        title_bn: 'নভেম্বর',
        summary_en: 'Nov',
        summary_bn: 'নভেম্বর',
        author_identity: 'Dr. A',
      },
      {
        event_id: 'e1',
        patient_id: pt.id,
        event_type: 'initial_consultation',
        observation_date: '2026-10-01',
        recorded_at: '2026-12-01T10:00:00Z', // retrospective entry!
        source: 'clinician_measured',
        verification_status: 'verified',
        title_en: 'Oct Retrospective',
        title_bn: 'অক্টোবর',
        summary_en: 'Oct',
        summary_bn: 'অক্টোবর',
        author_identity: 'Dr. A',
      },
    ]);
    assert.equal(sorted[0].event_id, 'e1', 'Retrospective earlier observation_date must precede later event regardless of recorded_at');

    // Unit conversion preserves original_value & original_unit
    const gluMmol = createProvenanceObservation({
      observation_id: 'obs_g1',
      patient_id: pt.id,
      visit_id: 'vis_1',
      domain: 'metabolic_glycemic',
      metric_key: 'fasting_glucose',
      label_en: 'Fasting Glucose',
      label_bn: 'শর্করা',
      value: 8.0,
      unit: 'mmol/L',
      target_unit: 'mg/dL',
      observation_date: '2026-10-01',
      source: 'laboratory_reported',
      author_identity: 'Lab',
    });
    assert.equal(gluMmol.original_value, 8.0);
    assert.equal(gluMmol.original_unit, 'mmol/L');
    assert.equal(gluMmol.unit, 'mg/dL');
    assert.ok((gluMmol.value_numeric || 0) > 140);

    // Zero denominator -> percentage_change = null; unit mismatch -> not_comparable
    const zeroRef = createProvenanceObservation({
      observation_id: 'obs_z1',
      patient_id: pt.id,
      visit_id: 'vis_1',
      domain: 'gastrointestinal',
      metric_key: 'bloating_severity',
      label_en: 'Bloating',
      label_bn: 'পেট ফাঁপা',
      value: 0,
      unit: 'score',
      observation_date: '2026-10-01',
      source: 'patient_reported',
      author_identity: 'Patient',
    });
    const curS = { ...zeroRef, observation_id: 'obs_z2', visit_id: 'vis_2', value_numeric: 2, observation_date: '2026-10-15' };
    const zeroComp = compareObservationPair({ patient: pt, referenceObs: zeroRef, currentObs: curS });
    assert.equal(zeroComp.percentage_change, null, 'Zero denominator must never divide by zero');

    const unitMismatch = compareObservationPair({
      patient: pt,
      referenceObs: { ...zeroRef, unit: 'score' },
      currentObs: { ...curS, unit: 'days' },
    });
    assert.equal(unitMismatch.classification, 'not_comparable');

    // Malnutrition weight loss must classify as worsening (never improving!)
    const malPt = makePatient({ calculated: { ...pt.calculated!, bmi: 17.2 }, confirmed_conditions: ['malnutrition'] });
    const wt1 = createProvenanceObservation({
      observation_id: 'w1',
      patient_id: malPt.id,
      visit_id: 'v1',
      domain: 'anthropometry',
      metric_key: 'weight_kg',
      label_en: 'Weight',
      label_bn: 'ওজন',
      value: 46,
      unit: 'kg',
      observation_date: '2026-10-01',
      source: 'clinician_measured',
      author_identity: 'Dr',
    });
    const wt2 = { ...wt1, observation_id: 'w2', visit_id: 'v2', value_numeric: 43.5, observation_date: '2026-11-01' };
    const malComp = compareObservationPair({ patient: malPt, referenceObs: wt1, currentObs: wt2 });
    assert.equal(malComp.classification, 'worsening');

    // Hypoglycemia (<70 mg/dL) must classify as requires_clinical_reassessment (never improving!)
    const hypoObs = { ...gluMmol, observation_id: 'obs_hypo', visit_id: 'vis_2', value_numeric: 58, unit: 'mg/dL', observation_date: '2026-11-01' };
    const hypoComp = compareObservationPair({ patient: pt, referenceObs: gluMmol, currentObs: hypoObs });
    assert.equal(hypoComp.classification, 'requires_clinical_reassessment');
  });

  it('L01-U22: Adaptive questionnaire branching, quick mode safety retention, finalization & correction history', () => {
    const dmRenalPt = makePatient({
      selected_conditions: ['t2d_ir', 'ckd_stage_1_3b', 'gut_dysbiosis'],
      gender: 'female',
      age: 32,
    });
    const quickQs = buildAdaptiveFollowUpQuestions({ patient: dmRenalPt, mode: 'quick' });
    assert.ok(quickQs.some(q => q.question_id === 'fu_safety_red_flags'), 'Quick mode must retain critical safety screening');
    assert.ok(quickQs.some(q => q.question_id === 'fu_dm_hypo_episodes'), 'Diabetes branching active');
    assert.ok(quickQs.some(q => q.question_id === 'fu_renal_swelling_fluid'), 'Renal branching active');

    let draft = createFollowUpQuestionnaireDraft({ patient: dmRenalPt, visitId: 'vis_q1', mode: 'standard' });
    draft = addManualQuestionToQuestionnaire(draft, {
      question_id: 'fu_manual_1',
      section: 'clinician_summary',
      prompt_en: 'Manual follow-up check',
      prompt_bn: 'ম্যানুয়াল প্রশ্ন',
      answer_type: 'free_text',
      selection_reason: 'Clinician added',
      safety_relevance: 'informational',
      required: false,
    });
    assert.ok(draft.questions.some(q => q.question_id === 'fu_manual_1'));

    // Incomplete required questions cannot finalize
    const failFin = finalizeFollowUpQuestionnaire(draft, 'Dr. Rahman');
    assert.equal(failFin.ok, false);
    assert.ok(failFin.missingRequiredIds.length > 0);

    // Answer all required questions (including explicit unknown!)
    for (const q of draft.questions.filter(x => x.required)) {
      draft = recordQuestionnaireAnswer(draft, {
        question_id: q.question_id,
        value: q.answer_type === 'yes_no' ? false : q.question_id === 'fu_diet_adherence_pct' ? 85 : 'none',
        answer_status: q.question_id === 'fu_repro_pregnancy_lactation' ? 'unknown' : 'answered',
        answered_at: '2026-11-01T10:00:00Z',
        answered_by: 'Dr. Rahman',
      });
    }
    const okFin = finalizeFollowUpQuestionnaire(draft, 'Dr. Rahman');
    assert.equal(okFin.ok, true);
    assert.equal(okFin.record.status, 'finalized');

    // Editing after finalization logs append-only correction_history
    const corrected = recordQuestionnaireAnswer(
      okFin.record,
      {
        question_id: 'fu_diet_adherence_pct',
        value: 75,
        answer_status: 'answered',
        answered_at: '2026-11-01T10:05:00Z',
        answered_by: 'Dr. Rahman',
      },
      'Patient clarified evening snack skips'
    );
    assert.equal(corrected.correction_history.length, 1);
    assert.equal(corrected.correction_history[0].previous_value, 85);
    assert.equal(corrected.correction_history[0].new_value, 75);
  });

  it('L02 Scenarios 1-12: Diabetes, CKD, Reproductive transition, Poor Adherence, Historical Revisions, Missing Data, Isolation, Red Flag & Interrupted Save', () => {
    const storage = createMemStorage();
    const pt = makePatient({ id: 'pt_scen', current_visit_id: 'vis_base' });
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const planV1 = approveWeeklyDietPlan(generateWeeklyDietPlan(pt, ALL_FOODS, tl), 'Dr. Rahman');
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const rel = validateReportReleaseEligibility({ patient: pt, plan: planV1.days[0].meals, weeklyDietPlan: planV1, r4Protocol: r4 });
    const snapRes = recordFinalPrescriptionApprovalSnapshot({
      storage,
      patient: pt,
      visitId: 'vis_base',
      approvingClinician: { id: 'dr1', name: 'Dr. Rahman' },
      weeklyDietPlan: planV1,
      r4Protocol: r4,
      releaseEligibility: rel,
    });
    assert.equal(snapRes.ok, true);

    // Scenario 9: Existing patient without follow-up records -> Baseline not available (no fabrication)
    const emptyLoad = loadOrMigrateLongitudinalPatient(pt, storage);
    assert.equal(emptyLoad.record.baseline_established, false);

    // Scenario 7: Link observation to immutable historical revision & create non-destructive draft
    const histLink = resolveHistoricalPrescriptionLink(storage, pt.id, 'vis_base');
    assert.ok(histLink?.revision_id);
    const revDraft = createRevisedDraftFromHistoricalSnapshot({
      historicalSnapshot: snapRes.snapshot!,
      targetVisitId: 'vis_fu_2',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(revDraft.ok, true);
    assert.equal(revDraft.draftPlan?.is_approved, false, 'Revised draft must strip prior approval');
    assert.equal(revDraft.draftPlan?.status, 'draft');

    // Scenario 2 & 5 & 11: CKD eGFR drop + Pregnancy transition + Urgent Red Flag
    const ckdPregPt = makePatient({
      id: 'pt_scen',
      labs: { lab_flags: [], reported_egfr: 52, fasting_glucose: 62 },
    });
    let qUrg = createFollowUpQuestionnaireDraft({ patient: ckdPregPt, visitId: 'vis_fu_2', mode: 'standard' });
    qUrg = recordQuestionnaireAnswer(qUrg, { question_id: 'fu_safety_red_flags', value: true, answer_status: 'answered', answered_at: '2026-11-15T10:00:00Z', answered_by: 'Dr' });
    qUrg = recordQuestionnaireAnswer(qUrg, { question_id: 'fu_repro_pregnancy_lactation', value: 'newly_pregnant', answer_status: 'answered', answered_at: '2026-11-15T10:00:00Z', answered_by: 'Dr' });
    qUrg = recordQuestionnaireAnswer(qUrg, { question_id: 'fu_dm_fasting_glucose', value: 62, answer_status: 'answered', answered_at: '2026-11-15T10:00:00Z', answered_by: 'Dr' });

    const triggers = evaluateSmartReassessmentTriggers({
      patient: ckdPregPt,
      visitId: 'vis_fu_2',
      longitudinalRecord: emptyLoad.record,
      questionnaire: qUrg,
      exposure: {
        exposure_id: 'exp_low',
        patient_id: ckdPregPt.id,
        visit_id: 'vis_fu_2',
        period_start: '2026-10-01',
        period_end: '2026-11-15',
        prescribed_medications: [],
        prescribed_supplements: [],
        diet_adherence_pct: 35,
        source: 'patient_reported',
        recorded_at: '2026-11-15T10:00:00Z',
      },
      baselineLabs: { reported_egfr: 78 },
    });
    assert.equal(triggers.has_urgent_escalation, true);
    assert.equal(triggers.overall_approval_impact, 'block_release');
    assert.ok(triggers.findings.some(f => f.trigger_type === 'renal_biomarker_decline'));
    assert.ok(triggers.findings.some(f => f.trigger_type === 'pregnancy_transition'));
    assert.ok(triggers.findings.some(f => f.trigger_type === 'implementation_adherence_barrier'));

    // Non-overridable urgent red flag cannot be bypassed by acknowledgment
    const redFlagTrig = triggers.findings.find(f => f.trigger_type === 'urgent_clinical_red_flag')!;
    const bypassAttempt = resolveReassessmentFinding({
      finding: redFlagTrig,
      decision: 'reviewed_mitigated',
      rationale: 'Attempt bypass',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(bypassAttempt.ok, false);

    // Scenario 8: Multiple concurrent therapeutic episodes & explicit clinician phase transition (no auto-advance)
    const epMetabolic = createTherapeuticEpisode({
      patientId: pt.id,
      indicationEn: 'Glycemic',
      indicationBn: 'গ্লাইসেমিক',
      templateCategory: 'metabolic_nutrition',
      startDate: '2026-10-01',
    });
    const epGi = createTherapeuticEpisode({
      patientId: pt.id,
      indicationEn: 'GI',
      indicationBn: 'জিআই',
      templateCategory: 'gi_intervention',
      startDate: '2026-10-01',
    });
    const candPaused = evaluatePhaseTransitionCandidate({
      episode: epMetabolic,
      unresolvedFindings: triggers.findings,
    });
    assert.equal(candPaused.suggested_action, 'consider_pausing');
    assert.equal(candPaused.requires_clinician_authorization, true);
    const authTrans = authorizePhaseTransition({
      episode: epGi,
      newPhase: 'food_reintroduction',
      justification: 'Clinician authorized GI reintroduction',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(authTrans.ok, true);
    assert.equal(authTrans.episode.historical_phases.length, 1);

    // Stage G + I + K: 14-domain mapping (no fabricated improvement), 7-systems links, U21 report safety, R10 handover
    const obsWt = createProvenanceObservation({
      observation_id: 'obs_scen_wt',
      patient_id: pt.id,
      visit_id: 'vis_fu_2',
      domain: 'anthropometry',
      metric_key: 'weight_kg',
      label_en: 'Weight',
      label_bn: 'ওজন',
      value: 70,
      unit: 'kg',
      observation_date: '2026-11-15',
      source: 'clinician_measured',
      author_identity: 'Dr. Rahman',
      clinical_domain_id: 2,
    });
    const dom14 = mapObservationsTo14Domains([obsWt]);
    assert.equal(dom14.length, 14);
    assert.equal(dom14.find(d => d.domain_id === 2)?.status, 'observed_data');
    assert.equal(dom14.find(d => d.domain_id === 5)?.status, 'no_followup_data');
    const sys7 = buildSevenSystemsLongitudinalLinks([obsWt]);
    assert.equal(sys7[0].system_id, 'structural_integrity');

    const summary = buildFollowUpClinicalSummary({
      patient: ckdPregPt,
      visitId: 'vis_fu_2',
      longitudinalRecord: { ...emptyLoad.record, therapeutic_episodes: [epMetabolic, authTrans.episode] },
      findings: triggers.findings,
    });
    const rpts = buildR10FollowUpReports({ patient: ckdPregPt, summary });
    const serializedPtRpt = JSON.stringify(rpts.patientReport);
    assert.ok(!/"kcal"\s*:/.test(serializedPtRpt), 'U21 Patient Progress Report must never leak kcal');
    assert.ok(!/"adjustment_candidates"/.test(serializedPtRpt), 'U21 Patient Progress Report must not expose unapproved adjustment candidates');

    const handover = buildR10FuturePhaseHandover(ckdPregPt, { ...emptyLoad.record, reassessment_findings: triggers.findings });
    assert.ok(handover.r16_safety_uncertainty.unresolved_reviews.length > 0);

    // Scenario 10 & 12: Cross-patient isolation & interrupted save preserves verified state
    let rec = createEmptyLongitudinalRecord(pt.id);
    rec = { ...rec, observations: [obsWt] };
    const okSave = saveLongitudinalPatientRecord(rec, storage);
    assert.equal(okSave.ok, true);

    const crossContam = saveLongitudinalPatientRecord(
      { ...rec, observations: [{ ...obsWt, patient_id: 'other_patient' }] },
      storage
    );
    assert.equal(crossContam.ok, false, 'Cross-patient observation contamination must be blocked');

    storage.failNextWrite = true;
    const failedSave = saveLongitudinalPatientRecord({ ...rec, baseline_established: true }, storage);
    assert.equal(failedSave.ok, false);
    const reloaded = loadOrMigrateLongitudinalPatient(pt, storage);
    assert.equal(reloaded.record.baseline_established, false, 'Interrupted save must preserve prior verified state');
  });

  it('E10 adversarial closure: E01-E09 temporal links, immutable questionnaires, safety gating, persistence, revisions & report authorization', () => {
    const storage = createMemStorage();
    const pt = makePatient({ id: 'pt_e10_adv', current_visit_id: 'vis_base' });

    // E02: Never link an earlier observation to a future prescription; support follow-up via priorVisitIds
    const tl = resolveConflicts(ALL_FOODS, pt.selected_conditions, [], pt.confirmed_allergies, [], [], 1, undefined, pt.labs);
    const rxPlan = generateWeeklyDietPlan(pt, ALL_FOODS, tl);
    const approvedRx = approveWeeklyDietPlan(rxPlan, 'Dr. Rahman');
    const r4 = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const rel = validateReportReleaseEligibility({ patient: pt, plan: approvedRx.days[0].meals, weeklyDietPlan: approvedRx, r4Protocol: r4 });
    const snapRes = recordFinalPrescriptionApprovalSnapshot({
      storage,
      patient: pt,
      visitId: 'vis_base',
      approvingClinician: { id: 'dr1', name: 'Dr. Rahman' },
      weeklyDietPlan: approvedRx,
      r4Protocol: r4,
      releaseEligibility: rel,
    });
    assert.equal(snapRes.ok, true);
    if (!snapRes.ok) throw new Error('Expected snapshot');
    const rxSnap = snapRes.snapshot;

    const tooEarlyLink = resolveHistoricalPrescriptionLink(storage, pt.id, 'vis_base', '2026-09-01');
    assert.equal(tooEarlyLink, null, 'E02: Observation prior to prescription approval must return null');
    const validFollowUpLink = resolveHistoricalPrescriptionLink(storage, pt.id, 'vis_fu_1', '2099-01-01', ['vis_base']);
    assert.ok(validFollowUpLink && validFollowUpLink.revision_id === rxSnap.revision_id, 'E02: Follow-up observation links to prior visit prescription via priorVisitIds');

    // E03: Finalized questionnaire cannot be overwritten; invalid question_id / numeric / missing correctionReason rejected
    const baseRecord = createEmptyLongitudinalRecord(pt.id);
    const qDraft = createFollowUpQuestionnaireDraft({
      patient: pt,
      visitId: 'vis_fu_1',
      mode: 'comprehensive',
    });
    const unknownQRes = validateAndRecordQuestionnaireAnswer(qDraft, {
      question_id: 'nonexistent_q',
      answer_status: 'answered',
      value: 'yes',
      answered_by: 'Dr. Rahman',
      answered_at: '2026-11-01T10:00:00Z',
    });
    assert.equal(unknownQRes.ok, false, 'E03: Unknown question_id must be rejected');

    const badNumRes = validateAndRecordQuestionnaireAnswer(qDraft, {
      question_id: 'fu_diet_adherence_pct',
      answer_status: 'answered',
      value: 'not_a_number' as any,
      answered_by: 'Dr. Rahman',
      answered_at: '2026-11-01T10:00:00Z',
    });
    assert.equal(badNumRes.ok, false, 'E03: Non-finite numeric answer must be rejected');

    let qPop = qDraft;
    for (const q of qPop.questions.filter(x => x.required)) {
      qPop = recordQuestionnaireAnswer(qPop, {
        question_id: q.question_id,
        value: q.question_id === 'fu_safety_red_flags'
          ? 'unknown'
          : q.answer_type === 'yes_no'
          ? false
          : q.question_id === 'fu_diet_adherence_pct'
          ? 85
          : 'none',
        answer_status: q.question_id === 'fu_safety_red_flags' ? 'unknown' : 'answered',
        answered_by: 'Dr. Rahman',
        answered_at: '2026-11-01T10:00:00Z',
      });
    }
    const qFinRes = finalizeFollowUpQuestionnaire(qPop, 'Dr. Rahman');
    assert.equal(qFinRes.ok, true);
    const qFin = qFinRes.record;
    assert.equal(qFin.status, 'finalized');

    const overwriteAttempt = initializeOrPreserveVisitQuestionnaire({
      patient: pt,
      visitId: 'vis_fu_1',
      mode: 'comprehensive',
      longitudinalRecord: { ...baseRecord, questionnaires: [qFin] },
    });
    assert.equal(overwriteAttempt.ok, false, 'E03: Cannot overwrite finalized questionnaire for same visit');

    const amendNoReason = validateAndRecordQuestionnaireAnswer(qFin, {
      question_id: 'fu_safety_red_flags',
      answer_status: 'answered',
      value: false,
      answered_by: 'Dr. Rahman',
      answered_at: '2026-11-01T10:05:00Z',
    });
    assert.equal(amendNoReason.ok, false, 'E03: Amending finalized questionnaire without rationale must fail');

    const amendWithReason = validateAndRecordQuestionnaireAnswer(
      qFin,
      {
        question_id: 'fu_safety_red_flags',
        answer_status: 'answered',
        value: false,
        answered_by: 'Dr. Rahman',
        answered_at: '2026-11-01T10:06:00Z',
      },
      'Patient clarified no red-flag symptoms present'
    );
    assert.equal(amendWithReason.ok, true);
    assert.equal(amendWithReason.record.correction_history.length, 1);

    // E03/E04: Unknown safety-critical answer triggers mandatory_review; deferred mandatory finding still blocks
    const unknownEval = evaluateSmartReassessmentTriggers({
      patient: pt,
      visitId: 'vis_fu_1',
      longitudinalRecord: baseRecord,
      questionnaire: qFin,
    });
    assert.ok(
      unknownEval.findings.some(f => f.trigger_id.includes('trig_unknown_critical_fu_safety_red_flags') && f.severity === 'mandatory_review'),
      'E03/E04: Unknown safety-critical answer must trigger mandatory_review'
    );
    const critFinding = unknownEval.findings.find(f => f.severity === 'mandatory_review')!;
    const deferredRes = resolveReassessmentFinding({
      finding: critFinding,
      decision: 'deferred',
      clinicianId: 'Dr. Rahman',
      rationale: 'Awaiting family confirmation',
    });
    assert.equal(deferredRes.ok, true);
    assert.equal(deferredRes.finding.resolution_status, 'deferred');

    // E07: Phase transition requires justification and blocks on unresolved/deferred mandatory_review
    const ep = createTherapeuticEpisode({
      patientId: pt.id,
      indicationEn: 'Metabolic Reset',
      indicationBn: 'মেটাবলিক রিসেট',
      templateCategory: 'metabolic_nutrition',
      startDate: '2026-10-01',
    });
    const noJust = authorizePhaseTransition({
      episode: ep,
      newPhase: 'therapeutic_progression',
      justification: '   ',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(noJust.ok, false, 'E07: Empty clinical justification must be rejected');

    const blockedPhase = authorizePhaseTransition({
      episode: ep,
      newPhase: 'therapeutic_progression',
      justification: 'Attempt progression while mandatory review deferred',
      clinicianId: 'Dr. Rahman',
      unresolvedFindings: [deferredRes.finding],
    });
    assert.equal(blockedPhase.ok, false, 'E07: Deferred mandatory_review must block phase progression');

    // E05: Persistence protections (corrupted record block, stale overwrite, duplicate ID)
    const obsA = createProvenanceObservation({
      observation_id: 'obs_dup_1',
      patient_id: pt.id,
      visit_id: 'vis_fu_1',
      domain: 'anthropometry',
      metric_key: 'weight_kg',
      label_en: 'Weight',
      label_bn: 'ওজন',
      value: 71,
      unit: 'kg',
      observation_date: '2026-11-01',
      source: 'clinician_measured',
      author_identity: 'Dr. Rahman',
    });
    const dupSave = saveLongitudinalPatientRecord({ ...baseRecord, observations: [obsA, obsA] }, storage);
    assert.equal(dupSave.ok, false, 'E05: Duplicate observation IDs must be rejected');

    const corruptBlocked = saveLongitudinalPatientRecord({ ...baseRecord, corruption_detected: true }, storage);
    assert.equal(corruptBlocked.ok, false, 'E05: Record flagged corruption_detected must not overwrite storage');

    const goodSave = saveLongitudinalPatientRecord(
      { ...baseRecord, observations: [obsA], updated_at: '2026-11-01T12:00:00.000Z' },
      storage
    );
    assert.equal(goodSave.ok, true);
    const staleSave = saveLongitudinalPatientRecord(
      { ...baseRecord, observations: [obsA], updated_at: '2026-11-01T11:00:00.000Z' },
      storage
    );
    assert.equal(staleSave.ok, false, 'E05: Stale updated_at overwrite must be rejected');

    // E06: Historical revision creates target-visit draft, validates patient & integrity checksum
    const wrongPtDraft = createRevisedDraftFromHistoricalSnapshot({
      historicalSnapshot: rxSnap,
      expectedPatientId: 'other_pt',
      targetVisitId: 'vis_fu_2',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(wrongPtDraft.ok, false, 'E06: Cross-patient revision draft must be rejected');

    const tamperedSnap = { ...rxSnap, integrity_checksum: 'tampered_checksum' };
    const tamperedDraft = createRevisedDraftFromHistoricalSnapshot({
      historicalSnapshot: tamperedSnap,
      expectedPatientId: pt.id,
      targetVisitId: 'vis_fu_2',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(tamperedDraft.ok, false, 'E06: Tampered historical snapshot checksum must be rejected');

    const validDraft = createRevisedDraftFromHistoricalSnapshot({
      historicalSnapshot: rxSnap,
      expectedPatientId: pt.id,
      targetVisitId: 'vis_fu_2',
      clinicianId: 'Dr. Rahman',
    });
    assert.equal(validDraft.ok, true);
    assert.equal(validDraft.draftPlan?.visit_id, 'vis_fu_2');
    assert.equal(validDraft.draftPlan?.is_approved, false);

    // E09: Patient Progress Report stays DRAFT_BLOCKED until explicit authorizePatientProgressReport
    const summaryClean = buildFollowUpClinicalSummary({
      patient: pt,
      visitId: 'vis_fu_1',
      longitudinalRecord: baseRecord,
      findings: [],
    });
    const blockedReports = buildR10FollowUpReports({ patient: pt, summary: summaryClean });
    assert.equal(blockedReports.patientReport.release_status, 'DRAFT_BLOCKED', 'E09: Unauthorized patient report must stay DRAFT_BLOCKED');

    const clinicianDec = {
      decision_id: 'dec_1',
      patient_id: pt.id,
      visit_id: 'vis_fu_1',
      action: 'continue_current_approved' as const,
      clinician_id: 'Dr. Rahman',
      clinician_interpretation: 'Stable clinical response',
      decided_at: '2026-11-01T12:10:00Z',
    };
    const authNoSteps = authorizePatientProgressReport({
      patient: pt,
      summary: summaryClean,
      clinicianId: 'clin_1',
      clinicianName: 'Dr. Rahman',
      clinicianDecision: clinicianDec,
      approvedNextStepsEn: [],
      approvedNextStepsBn: [],
    });
    assert.equal(authNoSteps.ok, false, 'E09: Empty next steps must not be auto-populated or authorized');

    const authOk = authorizePatientProgressReport({
      patient: pt,
      summary: summaryClean,
      clinicianId: 'clin_1',
      clinicianName: 'Dr. Rahman',
      clinicianDecision: clinicianDec,
      approvedNextStepsEn: ['Continue current meal timing and hydration'],
      approvedNextStepsBn: ['বর্তমান খাবারের সময় ও পানি পান চালিয়ে যান'],
    });
    assert.equal(authOk.ok, true);
    const releasedReports = buildR10FollowUpReports({
      patient: pt,
      summary: summaryClean,
      authorizedPatientReport: authOk.report,
    });
    assert.equal(releasedReports.patientReport.release_status, 'RELEASED');
  });
});
