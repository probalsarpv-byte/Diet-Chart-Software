import test from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import { evaluateFastingEligibility } from '../src/clinical-safety/fastingSafetyEngine';
import { extractPatientCycleProfile } from '../src/engine/r91/menstrualCycleEngine';
import { generateHydrationProtocol } from '../src/engine/hydrationEngine';
import { buildMealPrepSchedule } from '../src/engine/r9/groceryPlanner';
import { getPreferredCookingFatKeywords } from '../src/engine/r8/foodFoundation';
import {
  assembleFinalPatientPrescriptionPackage,
  computeFinalPrescriptionFingerprint,
  loadPersistedFinalPrescriptionSnapshot,
  recordFinalPrescriptionApprovalSnapshot
} from '../src/engine/r91/finalPrescriptionGovernance';
import {
  buildClinicianReportProjection,
  buildPatientReportProjection,
  validateReportReleaseEligibility
} from '../src/engine/reports/dualReportEngine';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../src/types';
import type { R5MedicationRecord } from '../src/types/r5Systems';

const foods = foodsData as unknown as FoodItem[];

function makeBasePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_phase5_test',
    name: 'Test Patient P5',
    age: 34,
    gender: 'female',
    visit_date: '2026-12-04',
    current_visit_id: 'vis_phase5_1',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 65,
    activity_level: 'sedentary',
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    selected_conditions: [],
    active_medications: [],
    gut_profile: {
      bloating_severity: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux: false,
      food_intolerances: [],
      digestive_fire_agni: 'samagni'
    },
    labs: { lab_flags: [] },
    calculated: {
      bmr: 1350,
      tdee: 1620,
      target_calories: 1620,
      target_protein_g: 75,
      target_carbs_g: 185,
      target_fat_g: 60,
      bmi: 25.4,
      bmi_category: 'Overweight',
      ideal_body_weight_kg: 55
    },
    ...overrides
  } as PatientProfile;
}

test('Phase 5A: fastingSafetyEngine honors reported_egfr <30, dialysis, hypokalemia, gout, and pregnancy conditions', () => {
  const dialysisPt = makeBasePatient({ confirmed_conditions: ['dialysis'] });
  const resDial = evaluateFastingEligibility(dialysisPt, 16);
  assert.equal(resDial.eligibility.is_eligible_for_fasting, false);
  assert.equal(resDial.eligibility.decision_category, 'contraindicated');

  const egfrPt = makeBasePatient({ labs: { lab_flags: [], reported_egfr: 24 } });
  const resEgfr = evaluateFastingEligibility(egfrPt, 14);
  assert.equal(resEgfr.eligibility.is_eligible_for_fasting, false);
  assert.equal(resEgfr.eligibility.risk_level, 'contraindicated');

  const hypokalemiaPt = makeBasePatient({ labs: { lab_flags: [], potassium: 3.1 } });
  const resK = evaluateFastingEligibility(hypokalemiaPt, 16);
  assert.equal(resK.eligibility.max_allowable_fasting_hours, 12);
  assert.ok(resK.safetyResults.some(r => r.rule_id === 'FASTING_HYPOKALEMIA_STOP'));

  const goutPt = makeBasePatient({ selected_conditions: ['uric_acid_gout'] });
  const resGout = evaluateFastingEligibility(goutPt, 16);
  assert.equal(resGout.eligibility.decision_category, 'eligible_with_precautions');
  assert.ok(resGout.eligibility.stop_criteria_en?.some(s => s.includes('podagra')));

  const severeGoutPt = makeBasePatient({ selected_conditions: ['uric_acid_gout'], labs: { lab_flags: [], uric_acid: 9.8 } });
  const resSevereGout = evaluateFastingEligibility(severeGoutPt, 16);
  assert.ok(resSevereGout.eligibility.max_allowable_fasting_hours <= 14);

  const pregCondPt = makeBasePatient({ selected_conditions: ['pregnancy_2nd' as any] });
  const resPreg = evaluateFastingEligibility(pregCondPt, 12);
  assert.equal(resPreg.eligibility.is_eligible_for_fasting, false);
  assert.equal(resPreg.eligibility.max_allowable_fasting_hours, 0);
});

test('Phase 5B: pregnancy/lactation overrides stale menstrual_cycle_profile', () => {
  const pt = makeBasePatient({
    population_group: 'pregnancy',
    trimester: 2,
    menstrual_cycle_profile: {
      cycle_status: 'regular',
      cycle_length_days: 28
    }
  });
  const extracted = extractPatientCycleProfile(pt);
  assert.equal(extracted?.cycle_status, 'pregnant');
});

test('Phase 5C: hydrationEngine unconstrained schedule matches baseline_fluid_target_ml and groceryPlanner buckets proteins properly', () => {
  const activeHeavyPt = makeBasePatient({ age: 30, gender: 'male', weight_kg: 82, activity_level: 'very_active' });
  const hydro = generateHydrationProtocol(activeHeavyPt);
  assert.equal(hydro.total_scheduled_ml, hydro.baseline_fluid_target_ml);
  assert.ok(hydro.total_scheduled_ml > 2150);

  const rohu = foods.find(f => f.category === 'protein');
  assert.ok(rohu, 'Need protein item in foods.json');
  const dummyPlan: WeeklyDietPlan = {
    plan_id: 'wp_5c',
    patient_id: 'pt_phase5_test',
    visit_id: 'vis_phase5_1',
    created_at: '2026-12-04T00:00:00Z',
    updated_at: '2026-12-04T00:00:00Z',
    version: 1,
    status: 'draft',
    is_approved: false,
    schema_version: 2,
    target_macros: { calories: 1600, protein_g: 75, carbs_g: 180, fat_g: 60 },
    overall_safety_status: 'SAFE',
    days: [
      {
        day_number: 1,
        day_name_en: 'Day 1',
        day_name_bn: 'দিন ১',
        safety_decision: 'SAFE',
        summary: { calories: 500, protein_g: 30, carbs_g: 10, fat_g: 5, fiber_g: 0, gl: 0, gl_is_estimated: true, pral: 0, calorie_variance: 0, protein_variance: 0, carbs_variance: 0, fat_variance: 0 },
        meals: [
          {
            id: 'm1',
            meal_type: 'lunch',
            title_en: 'Lunch',
            title_bn: 'দুপুর',
            target_time: '13:00',
            meal_calories: 500,
            meal_protein_g: 30,
            meal_carbs_g: 10,
            meal_fat_g: 5,
            meal_gl: 0,
            meal_gl_is_estimated: true,
            meal_pral: 0,
            incompatible_warnings: [],
            items: [
              {
                id: 'i1',
                food_id: rohu.id,
                food_name_en: rohu.name_en,
                food_name_bn: rohu.name_bn,
                category: 'protein',
                raw_weight_g: 100,
                cooked_weight_g: 100,
                cooked_display_en: '100g',
                cooked_display_bn: '১০০ গ্রাম',
                kcal: 150,
                protein_g: 20,
                carbs_g: 0,
                fat_g: 5,
                fiber_g: 0,
                prep_note_en: 'Cook',
                prep_note_bn: 'রান্না',
                alternatives: [],
                traffic_status: 'GREEN',
                is_locked: false
              }
            ]
          }
        ]
      }
    ]
  };
  const prep = buildMealPrepSchedule({ plans: [dummyPlan], foodPool: foods });
  const protBucket = prep.find(p => p.category_en.includes('Protein'));
  assert.ok(protBucket && protBucket.foods.some(f => f.food_id === rohu.id), 'Protein food must map to Protein batch prep, not Vegetables');
});

test('Phase 5D: FinalPrescriptionFingerprint tracks oil, P, reported_egfr & fluid limits; Bangla cycle summary & checksum validation work', () => {
  const pt1 = makeBasePatient({
    menstrual_cycle_profile: {
      cycle_status: 'regular',
      cycle_length_days: 28,
      last_period_start_date: '2026-11-20'
    },
    dietary_preferences: { preferred_oil: 'mustard' },
    labs: { lab_flags: [], reported_egfr: 55, phosphorus: 4.1 }
  });
  const fp1 = computeFinalPrescriptionFingerprint({ patient: pt1, visitId: 'vis_phase5_1' });
  const fpOil = computeFinalPrescriptionFingerprint({
    patient: { ...pt1, dietary_preferences: { preferred_oil: 'desi_ghee' } },
    visitId: 'vis_phase5_1'
  });
  const fpPhos = computeFinalPrescriptionFingerprint({
    patient: { ...pt1, labs: { lab_flags: [], reported_egfr: 55, phosphorus: 5.8 } },
    visitId: 'vis_phase5_1'
  });
  const fpEgfr = computeFinalPrescriptionFingerprint({
    patient: { ...pt1, labs: { lab_flags: [], reported_egfr: 25, phosphorus: 4.1 } },
    visitId: 'vis_phase5_1'
  });
  assert.notEqual(fp1, fpOil);
  assert.notEqual(fp1, fpPhos);
  assert.notEqual(fp1, fpEgfr);
  assert.ok(getPreferredCookingFatKeywords({ dietary_preferences: { preferred_oil: 'olive' } })[0] === 'olive oil');

  const pkg = assembleFinalPatientPrescriptionPackage({
    patient: pt1,
    visitId: 'vis_phase5_1',
    medications: [],
    patientRecipeHistory: []
  });
  assert.ok(pkg.patient_safe_summary_lines_bn.some(l => l.includes('মাসিক চক্র')), 'Bangla summary must include cycle guidance');

  // Corruption detection if snapshot checksum mismatches
  const mem = new Map<string, any>();
  const storage = {
    getItem: <T = any>(k: string) => (mem.has(k) ? (mem.get(k) as T) : null),
    setItem: (k: string, v: any) => { mem.set(k, v); return true; },
    removeItem: (k: string) => mem.delete(k)
  };
  const dummyProj = buildPatientReportProjection({ patient: { ...pt1, current_visit_id: 'vis_phase5_1' }, dietChart: [] });
  const saved = recordFinalPrescriptionApprovalSnapshot({
    storage,
    patient: pt1,
    visitId: 'vis_phase5_1',
    approvingClinician: { id: 'dr_1', name: 'Dr. Farhana Rahman', role: 'CLINICAL_DIRECTOR' },
    releaseEligibility: { isEligible: true, blockingReasons: [], blockingReasons_bn: [] },
    compiledPatientProjection: dummyProj
  });
  assert.equal(saved.ok, true);
  const key = Array.from(mem.keys())[0];
  const raw = mem.get(key);
  raw.approval_fingerprint = 'r91fp_tampered';
  mem.set(key, raw);
  const loaded = loadPersistedFinalPrescriptionSnapshot(storage, pt1.id, 'vis_phase5_1');
  assert.equal(loaded.corruptionDetected, true);
  assert.equal(loaded.integrityValid, false);
});

test('Phase 5E: DualReportEngine & R6 expose oil, Warfarin Vit-K, filter candidate timeline items, and reject placeholders', () => {
  const warfarinMed: R5MedicationRecord = {
    id: 'med_warf',
    generic_name: 'Warfarin Sodium',
    brand_name: 'Marevan 5mg',
    prescribed_dose: '5',
    dose_unit: 'mg',
    frequency: 'Once daily',
    administration_times: ['20:00'],
    relationship_to_meals: 'after_meal',
    verification_status: 'clinician_verified',
    route: 'oral',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };
  const pt = makeBasePatient({
    dietary_preferences: { preferred_oil: 'desi_ghee' },
    labs: { lab_flags: [], phosphorus: 4.8, reported_egfr: 45, potassium: 4.2, sodium: 138 }
  });
  const patientProj = buildPatientReportProjection({
    patient: pt,
    dietChart: [],
    medications: [warfarinMed],
    dniResult: {
      timeline: [
        { time: '08:00', title_en: 'Breakfast', title_bn: 'সকালের নাশতা', instructions_en: 'Eat', instructions_bn: 'খান' },
        { time: '09:00', title_en: 'Vitamin D3 (Candidate)', title_bn: 'ভিটামিন ডি৩ (Candidate)', instructions_en: 'Unapproved candidate', instructions_bn: 'অপ্রমাণিত' },
        { time: '22:00', title_en: 'Bedtime Magnesium', title_bn: 'ম্যাগনেসিয়াম', instructions_en: 'Take Magnesium Glycinate before sleep', instructions_bn: 'ম্যাগনেসিয়াম খান' }
      ],
      criticalWarnings: [],
      depletions: []
    }
  });

  assert.match(patientProj.safety_instructions.cooking_oil_rules_en, /Desi Cow Ghee/);
  assert.ok(patientProj.safety_instructions.medication_food_rules_en?.some(r => r.includes('Warfarin Vitamin-K')));
  assert.equal(patientProj.chronological_schedule.length, 1, 'Candidate & unapproved Magnesium schedule lines must be filtered out of U21 schedule');
  assert.equal(patientProj.nutritionist_signoff.clinician_name, 'Pending Clinician Approval');

  const clinicianProj = buildClinicianReportProjection({
    patient: pt,
    dietChart: [],
    weeklyDietPlan: {
      plan_id: 'wp_2d',
      patient_id: pt.id,
      visit_id: 'vis_phase5_1',
      created_at: '2026-12-04T00:00:00Z',
      updated_at: '2026-12-04T00:00:00Z',
      version: 1,
      status: 'draft',
      is_approved: false,
      schema_version: 2,
      target_macros: { calories: 1600, protein_g: 75, carbs_g: 180, fat_g: 60 },
      overall_safety_status: 'SAFE',
      days: [
        { day_number: 1, day_name_en: 'Day 1', day_name_bn: 'দিন ১', safety_decision: 'SAFE', meals: [], summary: { calories: 1500, protein_g: 70, carbs_g: 180, fat_g: 50, fiber_g: 25, gl: 70, gl_is_estimated: true, pral: -2, calorie_variance: 0, protein_variance: 0, carbs_variance: 0, fat_variance: 0 } },
        { day_number: 2, day_name_en: 'Day 2', day_name_bn: 'দিন ২', safety_decision: 'SAFE', meals: [], summary: { calories: 1700, protein_g: 80, carbs_g: 200, fat_g: 60, fiber_g: 30, gl: 80, gl_is_estimated: true, pral: 2, calorie_variance: 0, protein_variance: 0, carbs_variance: 0, fat_variance: 0 } }
      ]
    },
    includeAllDays: true
  });
  assert.equal(clinicianProj.energy_and_macro_analytics.planned_calories_kcal, 1600, 'Clinician analytics aggregates across multi-day plan');
  assert.equal(clinicianProj.serum_laboratory_biomarkers?.phosphorus_serum?.value, 4.8);
  assert.equal(clinicianProj.serum_laboratory_biomarkers?.reported_egfr_serum?.value, 45);
  assert.equal(clinicianProj.patient_context.preferred_oil, 'desi_ghee');

  // Placeholder clinician signoff blocked in release eligibility
  const eligPlaceholder = validateReportReleaseEligibility({
    patient: pt,
    plan: [],
    weeklyDietPlan: {
      plan_id: 'wp_p',
      patient_id: pt.id,
      visit_id: 'vis_phase5_1',
      created_at: '2026-12-04T00:00:00Z',
      updated_at: '2026-12-04T00:00:00Z',
      version: 1,
      status: 'approved',
      is_approved: true,
      approved_by: 'Clinician',
      schema_version: 2,
      target_macros: { calories: 1600, protein_g: 75, carbs_g: 180, fat_g: 60 },
      overall_safety_status: 'SAFE',
      days: [{ day_number: 1, day_name_en: 'Day 1', day_name_bn: 'দিন ১', safety_decision: 'SAFE', meals: [], summary: { calories: 1600, protein_g: 75, carbs_g: 180, fat_g: 60, fiber_g: 25, gl: 70, gl_is_estimated: true, pral: 0, calorie_variance: 0, protein_variance: 0, carbs_variance: 0, fat_variance: 0 } }]
    }
  });
  assert.ok(eligPlaceholder.blockingReasons.some(r => r.includes('placeholder clinician name')));
});
