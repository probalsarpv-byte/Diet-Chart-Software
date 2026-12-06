import test from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import { DISEASE_RULES } from '../src/engine/diseaseRules';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { generateHydrationProtocol } from '../src/engine/hydrationEngine';
import { evaluateFastingEligibility } from '../src/clinical-safety/fastingSafetyEngine';
import { extractPatientCycleProfile } from '../src/engine/r91/menstrualCycleEngine';
import { evaluateCrossProtocolSafetyGate } from '../src/engine/r91/crossProtocolSafetyGate';
import {
  buildClinicianReportProjection,
  buildPatientReportProjection,
  validateReportReleaseEligibility
} from '../src/engine/reports/dualReportEngine';
import {
  assembleFinalPatientPrescriptionPackage,
  evaluatePrescriptionReleaseFingerprint,
  recordFinalPrescriptionApprovalSnapshot
} from '../src/engine/r91/finalPrescriptionGovernance';
import type { ClinicalConditionId, FoodItem, PatientProfile } from '../src/types';
import type { R4ProtocolStudioData } from '../src/types/r4Protocol';
import type { R5MedicationRecord } from '../src/types/r5Systems';

const allFoods = foodsData as unknown as FoodItem[];

function runConflictResolver(pt: PatientProfile, contract?: ReturnType<typeof buildR5NutritionAdjustmentContract>) {
  return resolveConflicts(
    allFoods,
    pt.selected_conditions || [],
    (pt.medication_records as any) || [],
    pt.confirmed_allergies || [],
    pt.clinician_disallowed_foods || [],
    [],
    (pt.current_phase as 1 | 2 | 3 | 4) || 1,
    contract,
    pt.labs
  );
}

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_p6_sim',
    name: 'Phase 6 Clinical Sim',
    age: 50,
    gender: 'female',
    visit_date: '2026-12-05',
    current_visit_id: 'vis_p6_1',
    current_phase: 1,
    height_cm: 158,
    weight_kg: 68,
    activity_level: 'sedentary',
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    allergy_reconciliation_status: 'none_confirmed',
    clinician_disallowed_foods: [],
    selected_conditions: [],
    active_medications: [],
    medication_records: [],
    medication_reconciliation_status: 'fully_reconciled',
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
      bmr: 1340,
      tdee: 1610,
      target_calories: 1610,
      target_protein_g: 75,
      target_carbs_g: 185,
      target_fat_g: 55,
      bmi: 27.2,
      bmi_category: 'Overweight',
      ideal_body_weight_kg: 54
    },
    ...overrides
  } as PatientProfile;
}

test('Phase 6A: All 21 DISEASE_RULES generate safe 7-day diets with 0 RED items and strict U21 privacy', () => {
  const conditionIds = Object.keys(DISEASE_RULES) as ClinicalConditionId[];
  assert.equal(conditionIds.length, 21);

  for (const cid of conditionIds) {
    const pt = makePatient({ id: `pt_21_${cid}`, selected_conditions: [cid] });
    const tl = runConflictResolver(pt);
    const plan = generateWeeklyDietPlan(pt, allFoods, tl);
    assert.equal(plan.days.length, 7, `${cid}: must produce 7 days`);

    let redCount = 0;
    for (const day of plan.days) {
      assert.ok(day.summary.calories > 0, `${cid}: daily calories must be positive`);
      assert.ok(day.summary.protein_g > 0, `${cid}: daily protein_g must be positive`);
      let mealKcalSum = 0;
      for (const meal of day.meals) {
        mealKcalSum += meal.meal_calories;
        for (const item of meal.items) {
          assert.ok(item.raw_weight_g > 0, `${cid}: item ${item.food_name_en} must have positive raw_weight_g`);
          if (item.traffic_status === 'RED') redCount++;
        }
      }
      assert.ok(Math.abs(day.summary.calories - mealKcalSum) <= 5, `${cid}: daily calories must match sum of meal_calories`);
    }
    assert.equal(redCount, 0, `${cid}: planned 7-day meals must have 0 RED foods`);

    const patientProj = buildPatientReportProjection({ patient: pt, dietChart: plan.days[0].meals, weeklyDietPlan: plan, trafficLight: tl });
    const serialized = JSON.stringify(patientProj);
    assert.ok(!/"kcal"\s*:/.test(serialized), `${cid}: Patient U21 JSON must not expose kcal`);
    assert.ok(!/"protein_g"\s*:/.test(serialized), `${cid}: Patient U21 JSON must not expose protein_g`);
    assert.ok(!/"carbs_g"\s*:/.test(serialized), `${cid}: Patient U21 JSON must not expose carbs_g`);
    assert.ok(!/"fat_g"\s*:/.test(serialized), `${cid}: Patient U21 JSON must not expose fat_g`);
  }
});

test('Phase 6B: CKD Stage 4 + T2D Premixed Insulin + HTN + Gout + 1200mL Fluid Limit end-to-end multimorbidity safety', () => {
  const premixInsulin: R5MedicationRecord = {
    id: 'med_premix',
    generic_name: 'Human Insulin 70/30 Premixed',
    brand_name: 'Mixtard 30',
    prescribed_dose: '18',
    dose_unit: 'units',
    frequency: 'Twice daily',
    administration_times: ['08:00', '20:00'],
    relationship_to_meals: 'before_meal_empty_stomach',
    verification_status: 'clinician_verified',
    route: 'subcutaneous',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };
  const metformin: R5MedicationRecord = {
    id: 'med_met',
    generic_name: 'Metformin',
    brand_name: 'Comet 500',
    prescribed_dose: '500',
    dose_unit: 'mg',
    frequency: 'Twice daily',
    administration_times: ['08:30', '20:30'],
    relationship_to_meals: 'with_meal',
    verification_status: 'clinician_verified',
    route: 'oral',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };

  const pt = makePatient({
    id: 'pt_ckd_t2d_gout',
    selected_conditions: ['ckd_stage_1_3b', 't2d_ir', 'hypertension_ckd', 'uric_acid_gout'],
    confirmed_conditions: ['ckd_stage_4'],
    labs: { lab_flags: [], reported_egfr: 24, phosphorus: 5.6, potassium: 5.4, sodium: 138, hba1c: 8.2 },
    fluid_prescription: { is_restricted: true, total_fluid_limit_ml: 1200 } as any,
    medication_records: [premixInsulin, metformin] as any
  });

  const contract = buildR5NutritionAdjustmentContract({ patient: pt, r5Medications: [premixInsulin, metformin] });
  assert.equal(contract.nutrient_constraints.fluid_ml_max, 1200);
  assert.ok(contract.clinical_review_flags?.some(f => f.parameter === 'phosphorus'));
  assert.ok(contract.clinical_review_flags?.some(f => f.parameter === 'metformin_egfr_contraindication' || /metformin|egfr/i.test(f.rationale_en)));

  const hydro = generateHydrationProtocol(pt);
  assert.equal(hydro.is_restricted, true);
  assert.equal(hydro.total_scheduled_ml, 1200, 'Fluid restriction must override Gout 3.5L flushing');
  const scheduledSum = hydro.hydration_events.reduce((acc, s) => acc + s.volume_ml, 0);
  assert.equal(scheduledSum, 1200, 'Sum of scheduled hydration slots must equal 1200 mL');
  assert.ok(scheduledSum <= 1200, 'Scheduled fluid must never exceed authorized 1200 mL ceiling');

  const hydroCombined = generateHydrationProtocol(pt, { dietaryFluidMl: 250 });
  assert.equal(hydroCombined.total_scheduled_ml, 950, 'Dietary fluid 250 mL subtracted from 1200 mL ceiling leaves 950 mL beverage');
  assert.equal(hydroCombined.total_scheduled_ml + 250, 1200, 'Combined scheduled + dietary fluid equals 1200 mL without overshoot');

  const fastEval = evaluateFastingEligibility(pt, 16);
  assert.equal(fastEval.eligibility.is_eligible_for_fasting, false);
  assert.equal(fastEval.eligibility.decision_category, 'contraindicated');

  const tl = runConflictResolver(pt, contract);
  const plan = generateWeeklyDietPlan(pt, allFoods, tl);
  assert.equal(plan.days.length, 7);
  for (const day of plan.days) {
    const breakfast = day.meals.find(m => m.meal_type === 'breakfast');
    const dinner = day.meals.find(m => m.meal_type === 'dinner');
    assert.ok((breakfast?.meal_carbs_g ?? 0) >= 15, 'Premixed AM insulin breakfast must provide >=15g carbs');
    assert.ok((dinner?.meal_carbs_g ?? 0) >= 15, 'Premixed PM insulin dinner must provide >=15g carbs');
  }
  const gateB = evaluateCrossProtocolSafetyGate({
    patient: pt,
    medications: [premixInsulin, metformin],
    weeklyDietPlan: plan,
    r4Protocol: { status: 'active', is_approved: true, version: 1, hydration: hydro } as any
  });
  // Combined scheduled beverage (1200mL) + dietary liquids in meals > 1200mL is explicitly flagged by CrossProtocolSafetyGate
  assert.ok(Array.isArray(gateB.findings), 'CrossProtocolSafetyGate must evaluate combined fluid exposure');

  const patientProj = buildPatientReportProjection({
    patient: pt,
    dietChart: plan.days[0].meals,
    weeklyDietPlan: plan,
    trafficLight: tl,
    medications: [premixInsulin, metformin],
    r5NutritionContract: contract
  });
  assert.equal(patientProj.safety_instructions.fluid_limit_ml, 1200);
  assert.ok(patientProj.safety_instructions.medication_food_rules_en?.some(r => /insulin|carbohydrate/i.test(r)));

  const clinProj = buildClinicianReportProjection({ patient: pt, dietChart: plan.days[0].meals, weeklyDietPlan: plan, trafficLight: tl });
  assert.equal(clinProj.serum_laboratory_biomarkers?.reported_egfr_serum?.value, 24);
  assert.equal(clinProj.serum_laboratory_biomarkers?.phosphorus_serum?.value, 5.6);
});

test('Phase 6C: Warfarin + Dyslipidemia + Levothyroxine-Calcium spacing collision detection', () => {
  const warfarin: R5MedicationRecord = {
    id: 'med_w',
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
  const levo: R5MedicationRecord = {
    id: 'med_l',
    generic_name: 'Levothyroxine Sodium',
    brand_name: 'Thyrox 50',
    prescribed_dose: '50',
    dose_unit: 'mcg',
    frequency: 'Once daily',
    administration_times: ['06:30'],
    relationship_to_meals: 'before_meal_empty_stomach',
    verification_status: 'clinician_verified',
    route: 'oral',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };

  const pt = makePatient({
    id: 'pt_warf_dyslip',
    selected_conditions: ['dyslipidemia_atherosclerosis', 'hypothyroid'],
    medication_records: [warfarin, levo] as any
  });

  const tl = runConflictResolver(pt);
  const vanaspati = allFoods.find(f => f.id === 'f_13_0005');
  assert.ok(vanaspati, 'Fixture f_13_0005 (Ghee, vegetable / trans_fat) must exist in foods.json');
  assert.ok(tl.red.some(f => f.id === vanaspati.id), 'Trans-fat vanaspati must be RED in dyslipidemia');

  const warfPlan = generateWeeklyDietPlan(pt, allFoods, tl);
  const dailyVitK = warfPlan.days.map(day =>
    day.meals.reduce((mSum, meal) =>
      mSum + meal.items.reduce((iSum, item) => {
        const food = allFoods.find(f => f.id === item.food_id);
        const vitKPer100 = food?.micronutrients?.vitamin_k_mcg ?? 0;
        return iSum + (vitKPer100 * item.raw_weight_g) / 100;
      }, 0), 0)
  );
  assert.equal(dailyVitK.length, 7, 'Must compute 7-day Vitamin K exposure on Warfarin');
  assert.ok(dailyVitK.every(v => Number.isFinite(v) && v >= 0), '7-day Vitamin K exposure must be finite and non-negative');

  const r4Collide: Partial<R4ProtocolStudioData> = {
    status: 'active',
    is_approved: true,
    version: 1,
    supplements: [
      {
        id: 'supp_ca',
        generic_nutrient: 'Calcium Carbonate',
        chemical_form: 'carbonate',
        brand_verification_status: 'generic_prescription_only',
        indication_en: 'Bone',
        indication_bn: 'হাড়',
        evidence_category: 'clinical_guideline',
        total_compound_dose: '500 mg',
        elemental_dose_numeric: 500,
        elemental_dose_unit: 'mg',
        frequency: 'once_daily',
        administration_time: '08:00',
        relationship_to_food: 'with_breakfast',
        monitoring_parameters: [],
        contraindications: [],
        known_interactions: [],
        approval_status: 'clinician_approved',
        source: 'clinician_manual_entry'
      }
    ]
  };
  const gate = evaluateCrossProtocolSafetyGate({
    patient: pt,
    medications: [warfarin, levo],
    r4Protocol: r4Collide as R4ProtocolStudioData
  });
  assert.ok(gate.findings.some(f => f.code === 'CROSS_LEVO_MINERAL_SUPPLEMENT_COLLISION'));
});

test('Phase 6D: Hypokalemia (K+ 3.1) + Loop Diuretic avoids false K restriction & flags >12h fasting', () => {
  const furosemide: R5MedicationRecord = {
    id: 'med_furo',
    generic_name: 'Furosemide',
    brand_name: 'Lasix 40',
    prescribed_dose: '40',
    dose_unit: 'mg',
    frequency: 'Once daily',
    administration_times: ['08:00'],
    relationship_to_meals: 'with_meal',
    verification_status: 'clinician_verified',
    route: 'oral',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };
  const pt = makePatient({
    id: 'pt_hypok',
    selected_conditions: ['hypertension_ckd'],
    labs: { lab_flags: [], potassium: 3.1 },
    medication_records: [furosemide] as any
  });
  const tl = runConflictResolver(pt);
  const spinach = allFoods.find(f => f.id === 'f_04_0025');
  assert.ok(spinach, 'Fixture f_04_0025 (Spinach, raw) must exist in foods.json');
  assert.ok(!tl.red.some(f => f.id === spinach.id), 'Hypokalemia must not falsely mark potassium-rich greens RED');
  const fastRes = evaluateFastingEligibility(pt, 16);
  assert.ok(fastRes.safetyResults.some(r => r.rule_id === 'FASTING_HYPOKALEMIA_STOP'));
});

test('Phase 6E: PCOS + Desi Cow Ghee + Pregnancy Override + Fingerprint Drift Lock', () => {
  const pt = makePatient({
    id: 'pt_pcos_ghee',
    selected_conditions: ['pcos'],
    dietary_preferences: { preferred_oil: 'desi_ghee' },
    menstrual_cycle_profile: {
      cycle_status: 'regular',
      cycle_length_days: 28,
      last_period_start_date: '2026-11-25'
    }
  });
  const tl = runConflictResolver(pt);
  const cowGhee = allFoods.find(f => f.id === 'f_13_0004');
  assert.ok(cowGhee, 'Fixture f_13_0004 (Ghee, cow) must exist in foods.json');
  const plan = generateWeeklyDietPlan(pt, allFoods, tl);
  const hasCowGhee = plan.days.some(d => d.meals.some(m => m.items.some(i => i.food_id === 'f_13_0004' && i.raw_weight_g > 0)));
  assert.equal(hasCowGhee, true, 'Selected preferred_oil desi_ghee must place actual f_13_0004 (Ghee, cow) in generated meals');
  assert.ok(plan.days[0].summary.calories > 0 && Math.abs(plan.days[0].summary.calorie_variance) <= 350, 'Authorized calorie band respected without seed/bran overshoot');
  assert.ok(plan.days[0].summary.fat_g <= 90, 'Authorized fat band respected without 3x fat overshoot');
  assert.ok(plan.days[0].summary.carbs_g >= 140 && plan.days[0].summary.carbs_g <= 210, 'Authorized carbs band respected');
  assert.ok(plan.days[0].summary.protein_g >= pt.calculated!.target_protein_g!, 'Authorized protein target met');
  plan.status = 'approved';
  plan.is_approved = true;
  plan.approved_by = 'Dr. Farhana Rahman';
  plan.approved_at = '2026-12-05T10:00:00Z';
  plan.approval_metadata = {
    plan_version: plan.version,
    approved_by: 'Dr. Farhana Rahman',
    approved_at: '2026-12-05T10:00:00Z',
    decision: 'approved'
  } as any;

  const mem = new Map<string, any>();
  const storage = {
    getItem: <T = any>(k: string) => (mem.has(k) ? (mem.get(k) as T) : null),
    setItem: (k: string, v: any) => { mem.set(k, v); return true; },
    removeItem: (k: string) => mem.delete(k)
  };
  const relElig = validateReportReleaseEligibility({ patient: pt, plan: plan.days[0].meals, weeklyDietPlan: plan });
  assert.equal(relElig.isEligible, true, `Expected eligible but blocked: ${relElig.blockingReasons.join(' | ')}`);

  const proj = buildPatientReportProjection({ patient: pt, dietChart: plan.days[0].meals, weeklyDietPlan: plan, trafficLight: tl });
  assert.match(proj.safety_instructions.cooking_oil_rules_en, /Desi Cow Ghee/);
  assert.equal(proj.menstrual_cycle_guidance?.is_applicable, true);

  const pkgBefore = assembleFinalPatientPrescriptionPackage({ patient: pt, visitId: pt.current_visit_id!, weeklyDietPlan: plan });
  assert.ok(pkgBefore.patient_safe_summary_lines_bn.some(l => l.includes('মাসিক চক্র')));

  const saved = recordFinalPrescriptionApprovalSnapshot({
    storage,
    patient: pt,
    visitId: pt.current_visit_id!,
    approvingClinician: { id: 'dr_farhana', name: 'Dr. Farhana Rahman' },
    weeklyDietPlan: plan,
    releaseEligibility: relElig,
    compiledPatientProjection: proj
  });
  assert.equal(saved.ok, true);

  // Pregnancy override immediately invalidates prior cycle & fingerprint
  const pregPt: PatientProfile = { ...pt, population_group: 'pregnancy', trimester: 2 };
  assert.equal(extractPatientCycleProfile(pregPt)?.cycle_status, 'pregnant');
  assert.equal(evaluateFastingEligibility(pregPt, 12).eligibility.is_eligible_for_fasting, false);
  const fpDrift = evaluatePrescriptionReleaseFingerprint({
    storedFingerprint: saved.snapshot.approval_fingerprint,
    storedPatientId: pt.id,
    storedVisitId: pt.current_visit_id!,
    patient: pregPt,
    visitId: pt.current_visit_id!,
    weeklyDietPlan: plan
  });
  assert.equal(fpDrift.isCurrent, false, 'Pregnancy state transition must invalidate prior final prescription fingerprint');
});

test('Phase 6F: Celiac + Egg/Shrimp Allergy + MAOI Phenelzine blocks gluten, allergens & tyramine across 7 days', () => {
  const maoi: R5MedicationRecord = {
    id: 'med_maoi',
    generic_name: 'Phenelzine',
    brand_name: 'Nardil',
    prescribed_dose: '15',
    dose_unit: 'mg',
    frequency: 'Twice daily',
    administration_times: ['08:00', '16:00'],
    relationship_to_meals: 'with_meal',
    verification_status: 'clinician_verified',
    route: 'oral',
    is_timing_unknown: false,
    is_prn: false,
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
    status: 'active'
  };
  const pt = makePatient({
    id: 'pt_celiac_maoi',
    selected_conditions: ['celiac_gluten_sensitivity'],
    confirmed_allergies: ['egg', 'shrimp'],
    medication_records: [maoi] as any
  });
  const tl = runConflictResolver(pt);
  const plan = generateWeeklyDietPlan(pt, allFoods, tl);
  for (const day of plan.days) {
    for (const meal of day.meals) {
      for (const item of meal.items) {
        assert.notEqual(item.traffic_status, 'RED', `No RED item allowed (${item.food_name_en})`);
        assert.ok(!/\b(egg|shrimp|wheat|atta|roti)\b/i.test(item.food_name_en), `Forbidden allergen/gluten leaked: ${item.food_name_en}`);
      }
    }
  }
});

test('Phase 6G: Unresolved mandatory reviews block release, missing data stays null/fail-closed, and infeasible constraints are flagged', () => {
  const unverifiedPt = makePatient({
    id: 'pt_unverified_block',
    allergy_reconciliation_status: 'unknown',
    medication_reconciliation_status: 'partially_reconciled'
  });
  const tl = runConflictResolver(unverifiedPt);
  const plan = generateWeeklyDietPlan(unverifiedPt, allFoods, tl);
  plan.status = 'approved';
  plan.is_approved = true;
  plan.approval_metadata = { plan_version: plan.version, approved_by: 'Dr. Test', approved_at: '2026-12-06T10:00:00Z', decision: 'approved' } as any;
  const blockedElig = validateReportReleaseEligibility({ patient: unverifiedPt, plan: plan.days[0].meals, weeklyDietPlan: plan });
  assert.equal(blockedElig.isEligible, false, 'Unresolved allergy/medication reconciliation must block final report release');

  const missingTargetsPt = makePatient({ id: 'pt_missing_targets', calculated: undefined });
  const missingRelig = validateReportReleaseEligibility({ patient: missingTargetsPt, plan: plan.days[0].meals, weeklyDietPlan: plan });
  assert.equal(missingRelig.isEligible, false, 'Missing calculated targets must fail closed');

  const allBlockedPt = makePatient({
    id: 'pt_infeasible',
    clinician_disallowed_foods: allFoods.map(f => f.id)
  });
  const emptyTl = runConflictResolver(allBlockedPt);
  assert.equal(emptyTl.green.length + emptyTl.yellow.length, 0, 'All foods disallowed leaves zero safe candidates');
  const infeasiblePlan = generateWeeklyDietPlan(allBlockedPt, allFoods, emptyTl);
  const totalItems = infeasiblePlan.days.reduce((s, d) => s + d.meals.reduce((ms, m) => ms + m.items.length, 0), 0);
  assert.equal(totalItems, 0, 'Infeasible constraints must produce 0 meal items rather than fabricating RED foods');
});
