/** Synthetic integration checks at the P2 → P3 boundary, not clinical validation. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PatientProfile } from '../../src/types';
import { calculateAnthropometrics } from '../../src/engine/anthropometrics';
import { runP2Analysis } from '../../src/engine/p2';

type Profile = Partial<Omit<PatientProfile, 'calculated'>>;
type Answers = Record<string, unknown>;

function analyze(patch: Profile = {}, assessmentAnswers: Answers = {}) {
  const p: Omit<PatientProfile, 'calculated'> = {
    schema_version: 2, id: 'synthetic', current_visit_id: 'visit', visit_date: '2026-12-01',
    name: 'Synthetic', phone: '', current_phase: 1, age: 34, gender: 'female',
    height_cm: 164, weight_kg: 61, waist_cm: 76, sleep_hours: 7, shift_worker: false,
    population_group: 'adult_standard', activity_level: 'sedentary', bmr_floor_strategy: 'clamped_to_bmr',
    selected_conditions: [], confirmed_conditions: [], active_medications: [], confirmed_allergies: [],
    clinician_disallowed_foods: [], clinician_disallowed_tags: [], labs: { lab_flags: [] },
    feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
    gut_profile: {
      bloating: 'none', acid_reflux_hypoacidity: false, bristol_stool_score: 4,
      energy_score: 7, sleep_quality_score: 7, digestive_fire_agni: 'samagni',
    },
    ...patch,
  };
  const calculated = calculateAnthropometrics(
    p.age, p.gender, p.height_cm, p.weight_kg, p.waist_cm, p.activity_level,
    p.selected_conditions, p.population_group, p.trimester,
  );
  const r = runP2Analysis({ patient: { ...p, calculated }, visitId: p.current_visit_id, assessmentAnswers });
  const context = r.p3PlanningContext;
  assert.equal(context.clinicalAssessmentApproved, false);
  assert.equal(context.iciDraftReview?.authorization, 'draft_only');
  assert.ok(r.hypotheses.every(h => !h.isConfirmedDiagnosis));
  assert.ok(Object.values(context.prescriptions).every(order => !order.hasConfirmedLimit));
  return r;
}

function findings(p: Profile, answers?: Answers) {
  return analyze(p, answers).p3PlanningContext.clinicalSafetyFindings.join('\n');
}

const renal: Profile = { population_group: 'renal' };
const oncology: Profile = { population_group: 'oncology' };
const pregnant: Profile = { population_group: 'pregnancy', trimester: 3 };

const conditions: [string, Profile, RegExp][] = [
  ['gastroparesis', { selected_conditions: ['t2d_ir'] }, /meal tolerance.*timing/i],
  ['obstructive sleep apnea', { sleep_hours: 5 }, /sleep quality.*meal/i],
  ['bariatric surgery', {}, /bariatric.*stage/i],
  ['gallbladder disease', {}, /fat tolerance.*timing/i],
  ['hemodialysis', renal, /dialysis schedule.*meal/i],
  ['peritoneal dialysis', renal, /dialysate.*contribution/i],
  ['renal transplant', renal, /transplant.*medication/i],
  ['acute kidney injury', renal, /acute kidney.*lab/i],
  ['colorectal cancer ostomy', oncology, /ostomy.*fluid/i],
  ['gastric cancer post-gastrectomy', oncology, /postoperative.*tolerance/i],
];

for (const [name, profile, topic] of conditions) {
  test(`Only a documented condition triggers its review: ${name}`, () => {
    const review = findings({ ...profile, confirmed_conditions: [name] });
    assert.match(review, topic);
    assert.doesNotMatch(findings(profile), topic);
    assert.doesNotMatch(findings({ ...profile, custom_clinical_notes: name }), topic);
    for (const qualifier of ['no', 'suspected', 'family history of']) {
      const label = `${qualifier} ${name}`;
      assert.doesNotMatch(findings({ ...profile, confirmed_conditions: [label] }), topic, label);
    }
  });
}

const screens: [string, Profile, RegExp][] = [
  ['orthostatic_dizziness', {}, /orthostat|postural/i],
  ['cardio_lightheaded_rapid_standing', {}, /orthostat|postural/i],
  ['pregnancy_possible', { selected_conditions: ['pcos'] }, /pregnan|preconception|fertility/i],
  ['food_safety_concern', pregnant, /food safety|pasteuri|undercook|listeria/i],
  ['mouth_pain', oncology, /oral pain|mouth|mucositis/i],
  ['oncology_mucositis_mouth_sores', oncology, /oral pain|mouth|mucositis/i],
  ['snoring_apnea_gasping', {}, /sleep quality.*meal/i],
  ['early_satiety', {}, /meal tolerance.*timing/i],
  ['fat_meal_trigger', {}, /fat tolerance.*timing/i],
  ['r19_reproductive_planning', { selected_conditions: ['pcos'] }, /preconception/i],
  ['r19_sports_context', {}, /training.*meal/i],
  ['underweight_refeeding_edema_risk', {}, /refeeding/i],
];

for (const [key, profile, topic] of screens) {
  test(`Only an affirmative screen triggers its review: ${key}`, () => {
    assert.match(findings(profile, { [key]: 'yes' }), topic);
    assert.doesNotMatch(findings(profile), topic);
    for (const value of ['no', 'not_sure', 'unknown', false, 'not yes', ['yes']]) {
      assert.doesNotMatch(findings(profile, { [key]: value }), topic, `${key}=${value}`);
    }
  });
}

test('Possible pregnancy remains unconfirmed', () => {
  const result = analyze({ selected_conditions: ['pcos'] }, { pregnancy_possible: 'yes' });
  assert.equal(result.masanumasikaAnalysis.applicable, false);
  assert.equal(result.p3PlanningContext.pregnancyContext, undefined);
});

test('Repeated structured evidence produces one review and unrelated history produces none', () => {
  const p = { confirmed_conditions: ['BARIATRIC_SURGERY', 'bariatric surgery'] };
  const answers = { surgical_history_past: ['bariatric_gastric'] };
  const topic = /bariatric.*stage/i;
  assert.match(findings({}, answers), topic);
  const c = analyze(p, answers).p3PlanningContext;
  assert.equal(c.clinicalSafetyFindings.filter(line => topic.test(line)).length, 1);
  assert.doesNotMatch(findings({}, { surgical_history_past: ['none'] }), topic);
});

test('The native dialysis selector distinguishes modalities and explicit non-dialysis', () => {
  const hemo = findings(renal, { renal_dialysis_status: 'hemodialysis_thrice_weekly' });
  assert.match(hemo, /dialysis/i);
  assert.doesNotMatch(hemo, /peritoneal dialysis/i);
  assert.match(findings(renal, { renal_dialysis_status: 'peritoneal_dialysis' }), /dialysate|peritoneal dialysis/i);
  assert.doesNotMatch(findings(renal, { renal_dialysis_status: 'not_on_dialysis' }), /dialysis|dialysate/i);
  assert.doesNotMatch(findings(renal, { renal_dialysis_status: ['hemodialysis_twice_weekly'] }), /dialysis|dialysate/i);
});

test('Reported training days are distinguished from free text', () => {
  assert.match(findings({ activity_level: 'very_active' }, { training_days: 'mon_wed_fri' }), /training|exercise/i);
  assert.doesNotMatch(findings({ activity_level: 'very_active' }, { training_days: 'no training' }), /training|exercise/i);
});

test('Reported intake duration must be finite and positive', () => {
  assert.match(findings({ population_group: 'malnutrition_risk' }, { very_low_intake_days: 12 }), /refeeding/i);
  for (const days of [0, -1, NaN, Infinity, 'not known']) {
    assert.doesNotMatch(findings({}, { very_low_intake_days: days }), /refeeding/i);
  }
});

const obstetric = /pregnan|obstetric|pre.eclamps/i;
function assertBlocked(r: ReturnType<typeof analyze>) {
  const flag = r.redFlags.find(f => obstetric.test(f.title_en + ' ' + f.recommendedAction_en));
  assert.ok(flag?.requiresClinicianReview && flag.blocksAutoIntervention);
  assert.equal(flag.urgency, 'immediate');
  const c = r.p3PlanningContext;
  assert.ok(c.clinicalSafetyFindings.some(f => f.includes(flag.title_en)));
  assert.equal(c.iciDraftReview?.blocked, true);
  assert.ok(c.iciDraftReview?.blockingReasons.includes(flag.title_en));
}

for (const [headache, visual] of [['yes', 'no'], ['no', 'yes'], ['yes', 'yes']]) {
  test(`Pregnancy safety block reaches the draft: headache=${headache}, visual=${visual}`, () => {
    assertBlocked(analyze(pregnant, { severe_headache: headache, visual_changes: visual }));
  });
}

test('A high pregnancy BP reading independently blocks the draft without symptoms', () => {
  for (const vitals of [{ systolic_bp: 166 }, { diastolic_bp: 112 }]) {
    assertBlocked(analyze({ ...pregnant, vitals }, { severe_headache: 'no', visual_changes: 'no' }));
  }
});

test('No obstetric flag from absent, negative or unstructured answers or pregnancy possibility alone', () => {
  const controls = [
    analyze(pregnant),
    analyze(pregnant, { severe_headache: 'no', visual_changes: 'no' }),
    analyze({ ...pregnant, vitals: { systolic_bp: NaN, diastolic_bp: Infinity } }),
    analyze({ ...pregnant, custom_clinical_notes: 'Severe headache and visual changes' }),
    analyze({}, { pregnancy_possible: 'yes', severe_headache: 'yes', visual_changes: 'yes' }),
  ];
  for (const r of controls) {
    assert.ok(!r.redFlags.some(f => obstetric.test(f.title_en + ' ' + f.recommendedAction_en)));
  }
});
