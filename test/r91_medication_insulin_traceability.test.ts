/**
 * SHUDDHO Phase R9.1-A — Unified Medication Reconciliation, Multi-Insulin,
 * Multi-Class Diabetes, DNI Unification, Disease Rule Audit & 14-Domain Traceability Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';

import { resolveUnifiedPatientMedications } from '../src/engine/canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '../src/engine/r5InsulinEngine';
import { evaluateMedicationNutritionInteractions } from '../src/engine/r5MedicationNutritionEngine';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { DISEASE_RULES } from '../src/engine/diseaseRules';
import { evaluateFunctionalMatrix } from '../src/engine/r5SystemsNetworkEngine';
import { evaluateWeeklyPlanClinicalSafety, generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { evaluateFastingEligibility } from '../src/clinical-safety/fastingSafetyEngine';
import { evaluateRealTimeDietFeedback } from '../src/engine/r91/authoringEngine';
import { evaluateFoodSubstitutions, previewSubstitutionImpact } from '../src/engine/r8/substitutionEngine';
import { FoodItem, PatientProfile, ReconciledMedicationRecord } from '../src/types';
import { R5MedicationRecord } from '../src/types/r5Systems';
import { canonicalToLegacyMedication } from '../src/engine/r5MedicationSearchEngine';
import foodsData from '../src/data/foods.json';

const allFoods = foodsData as FoodItem[];

function makeBasePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r91a_test',
    name: 'Test Patient',
    age: 48,
    gender: 'male',
    phone: '01711000000',
    visit_date: '2026-11-30',
    current_phase: 1,
    height_cm: 168,
    weight_kg: 72,
    waist_cm: 92,
    activity_level: 'lightly_active',
    sleep_hours: 7,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: ['t2d_ir'],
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
      bmi: 25.5,
      bmi_category_en: 'Overweight',
      bmi_category_bn: 'অতিরিক্ত ওজন',
      ibw_kg: 63,
      adjusted_bw_kg: 66,
      whtr: 0.55,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1560,
      tdee: 1950,
      bmr_safe_calorie_floor: 1560,
      target_calories: 1800,
      target_protein_g: 85,
      target_carbs_g: 190,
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

function makeR5Med(partial: Partial<R5MedicationRecord>): R5MedicationRecord & ReconciledMedicationRecord {
  const base: R5MedicationRecord = {
    id: partial.id || `med_${Math.random().toString(36).slice(2, 7)}`,
    generic_name: partial.generic_name || 'Metformin',
    brand_name: partial.brand_name,
    formulation: partial.formulation || 'Tablet',
    prescribed_dose: partial.prescribed_dose || '500 mg',
    dose_unit: partial.dose_unit || 'mg',
    frequency: partial.frequency || '1+0+1',
    route: partial.route || 'Oral',
    administration_times: partial.administration_times || ['08:00', '20:00'],
    is_timing_unknown: partial.is_timing_unknown ?? false,
    relationship_to_meals: partial.relationship_to_meals || 'with_meal',
    is_prn: partial.is_prn ?? false,
    verification_status: partial.verification_status || 'clinician_verified',
    status: partial.status || 'active',
    rule_coverage: partial.rule_coverage || 'fully_covered',
    source: partial.source || 'clinician_entry',
    ...partial
  };
  return {
    ...canonicalToLegacyMedication(base),
    ...base
  } as R5MedicationRecord & ReconciledMedicationRecord;
}

describe('R9.1-A — Unified Medication Reconciliation, Multi-Insulin, DNI & Traceability', () => {
  it('1. Canonical medication reconciliation prioritizes structured R5, splits combos, excludes inactive, and flags legacy fallback', () => {
    const structuredPatient = makeBasePatient({
      active_medications: ['med_metformin'], // stale legacy list ignored when structured records exist
      medication_records: [
        makeR5Med({ id: 'c1', generic_name: 'Empagliflozin + Linagliptin', brand_name: 'Glyxambi' }),
        makeR5Med({ id: 'c2', generic_name: 'Glimepiride + Metformin', brand_name: 'Amaryl M', status: 'discontinued' })
      ]
    });

    const resStructured = resolveUnifiedPatientMedications(structuredPatient);
    assert.strictEqual(resStructured.source_authority, 'structured_r5');
    assert.strictEqual(resStructured.legacy_fallback_used, false);
    assert.strictEqual(resStructured.active_records.length, 1);
    assert.strictEqual(resStructured.inactive_records.length, 1);
    assert.ok(resStructured.active_ingredient_tokens.includes('empagliflozin'));
    assert.ok(resStructured.active_ingredient_tokens.includes('linagliptin'));
    assert.strictEqual(resStructured.active_ingredient_tokens.includes('glimepiride'), false, 'Discontinued combo must not leak');

    const legacyPatient = makeBasePatient({
      medication_records: [],
      active_medications: ['Glimepiride + Metformin']
    });
    const resLegacy = resolveUnifiedPatientMedications(legacyPatient);
    assert.strictEqual(resLegacy.source_authority, 'legacy_unverified_fallback');
    assert.strictEqual(resLegacy.legacy_fallback_used, true);
    assert.strictEqual(resLegacy.active_records[0].verification_status, 'unverified');
    assert.ok(resLegacy.active_ingredient_tokens.includes('glimepiride'));
  });

  it('2. Multiple insulin regimen intelligence preserves every formulation & timestamp without inventing ICR/ISF', () => {
    const basalGlargine = makeR5Med({
      id: 'ins_basal',
      generic_name: 'Insulin Glargine',
      brand_name: 'Lantus',
      formulation: 'Injection',
      route: 'Subcutaneous',
      prescribed_dose: '18 U',
      prescribed_units: 18,
      frequency: '0+0+1',
      administration_times: ['22:00'],
      relationship_to_meals: 'bedtime'
    });
    const rapidAspart = makeR5Med({
      id: 'ins_rapid',
      generic_name: 'Insulin Aspart',
      brand_name: 'NovoRapid',
      formulation: 'Injection',
      route: 'Subcutaneous',
      prescribed_dose: '6+6+6 U',
      frequency: 'TID',
      administration_times: ['08:00', '13:30', '20:00'],
      relationship_to_meals: 'before_meal_empty_stomach'
    });

    const mdiResult = analyzeInsulinRegimen([basalGlargine, rapidAspart]);
    assert.strictEqual(mdiResult.has_insulin, true);
    assert.strictEqual(mdiResult.regimen_context.regimen_type, 'basal_bolus_multiple_daily_injections');
    assert.strictEqual(mdiResult.regimen_context.insulin_products?.length, 2);
    assert.strictEqual(mdiResult.regimen_context.administration_events?.length, 4, 'All 4 injection timestamps must be preserved');
    assert.strictEqual(mdiResult.regimen_context.prescriber_icr, undefined, 'Never invent ICR');
    assert.strictEqual(mdiResult.regimen_context.prescriber_isf, undefined, 'Never invent ISF');

    // Distinct NPH vs Basal+Regular vs Unknown classification
    const nphOnly = analyzeInsulinRegimen([
      makeR5Med({ generic_name: 'Isophane Insulin (NPH)', brand_name: 'Insulatard', route: 'Subcutaneous', administration_times: ['22:00'] })
    ]);
    assert.strictEqual(nphOnly.regimen_context.regimen_type, 'nph_only');

    const basalPlusRegular = analyzeInsulinRegimen([
      basalGlargine,
      makeR5Med({ generic_name: 'Human Insulin Regular', brand_name: 'Actrapid', route: 'Subcutaneous', administration_times: ['07:30', '19:30'] })
    ]);
    assert.strictEqual(basalPlusRegular.regimen_context.regimen_type, 'basal_plus_regular');

    const unknownInsulin = analyzeInsulinRegimen([
      makeR5Med({ generic_name: 'Insulin', administration_times: [], is_timing_unknown: true, prescribed_dose: '' })
    ]);
    assert.strictEqual(unknownInsulin.regimen_context.regimen_type, 'mixed_unknown_requires_reconciliation');
    assert.strictEqual(unknownInsulin.regimen_context.unknown_formulation_detected, true);
    assert.strictEqual(unknownInsulin.regimen_context.requires_clinical_reconciliation, true);
  });

  it('3. Multi-class diabetes pharmacotherapy evaluates SGLT2, GLP-1/GIP, DPP-4, TZD, AGI & Meglitinide across combos', () => {
    const meds: R5MedicationRecord[] = [
      makeR5Med({ id: 'd1', generic_name: 'Empagliflozin + Metformin', brand_name: 'Synjardy' }),
      makeR5Med({ id: 'd2', generic_name: 'Tirzepatide', brand_name: 'Mounjaro', route: 'Subcutaneous' }),
      makeR5Med({ id: 'd3', generic_name: 'Repaglinide', prescribed_dose: '1 mg' }),
      makeR5Med({ id: 'd4', generic_name: 'Pioglitazone', prescribed_dose: '15 mg' }),
      makeR5Med({ id: 'd5', generic_name: 'Acarbose', prescribed_dose: '50 mg' })
    ];

    const risk = analyzeCombinedDiabetesMedications(meds);
    assert.ok(risk.active_classes.includes('sglt2_inhibitor'));
    assert.ok(risk.active_classes.includes('biguanide_metformin'));
    assert.ok(risk.active_classes.includes('dual_gip_glp1_agonist'));
    assert.ok(risk.active_classes.includes('meglitinide'));
    assert.ok(risk.active_classes.includes('thiazolidinedione'));
    assert.ok(risk.active_classes.includes('alpha_glucosidase_inhibitor'));
    assert.strictEqual(risk.ketoacidosis_euglycemic_risk, true);
    assert.strictEqual(risk.agi_sucrose_rescue_warning, true);
    assert.strictEqual(risk.fluid_retention_caution, true);
    assert.strictEqual(risk.prolonged_fasting_contraindicated, true);

    const dni = evaluateMedicationNutritionInteractions(meds);
    assert.ok(dni.some(f => f.rule_id === 'RULE_SGLT2_HYDRATION_FASTING'));
    assert.ok(dni.some(f => f.rule_id === 'RULE_GLP1_GIP_APPETITE_HYDRATION'));
    assert.ok(dni.some(f => f.rule_id === 'RULE_MEGLITINIDE_MEAL_COORDINATED'));
    assert.ok(dni.some(f => f.rule_id === 'RULE_TZD_EDEMA_BONE_CAUTION'));
    assert.ok(dni.some(f => f.rule_id === 'RULE_AGI_CARB_HYPO_RESCUE'));
  });

  it('4. Selective CYP3A4 grapefruit rule avoids false restriction on Rosuvastatin while catching Atorvastatin', () => {
    const rosuMed = makeR5Med({ id: 's1', generic_name: 'Rosuvastatin', brand_name: 'Rasuva' });
    const atorMed = makeR5Med({ id: 's2', generic_name: 'Atorvastatin', brand_name: 'Atova' });

    const rosuDni = evaluateMedicationNutritionInteractions([rosuMed]);
    assert.ok(rosuDni.some(f => f.rule_id === 'RULE_STATIN_COQ10'));
    assert.strictEqual(rosuDni.some(f => f.rule_id === 'RULE_STATIN_CYP3A4_GRAPEFRUIT'), false, 'Rosuvastatin must NOT fire CYP3A4 grapefruit warning');

    const atorDni = evaluateMedicationNutritionInteractions([atorMed]);
    assert.ok(atorDni.some(f => f.rule_id === 'RULE_STATIN_CYP3A4_GRAPEFRUIT'), 'Atorvastatin must fire CYP3A4 grapefruit warning');

    // Verify conflictResolver honors reconciled Rosuvastatin vs Grapefruit/Pomelo
    const contractRosu = buildR5NutritionAdjustmentContract({
      patient: makeBasePatient(),
      r5Medications: [rosuMed]
    });
    const fakeStatinCatalog = {
      id: 'med_statin',
      generic_name: 'Atorvastatin / Rosuvastatin',
      brand_names_bd: ['Atova', 'Rasuva'],
      drug_class: 'Statin',
      mechanism_bn: '',
      mechanism_en: '',
      depletions: [],
      timing_rules: [],
      food_interactions: [
        { food_or_group: 'Grapefruit / বাতাবি লেবু', effect_bn: 'CYP3A4', effect_en: 'CYP3A4', action: 'strictly_avoid' as const }
      ]
    };
    const rosuTraffic = resolveConflicts(allFoods, ['dyslipidemia_atherosclerosis'], [fakeStatinCatalog], [], [], [], 1, contractRosu);
    const jamburaOnRosu = [...rosuTraffic.green, ...rosuTraffic.yellow, ...rosuTraffic.red].find(
      f => f.name_en.toLowerCase().includes('pomelo') || f.name_bn.includes('জাম্বুরা') || f.name_en.toLowerCase().includes('grapefruit')
    );
    if (jamburaOnRosu) {
      assert.strictEqual(jamburaOnRosu.reasons.some(r => r.conditionId === 'DNI_INTERACTION'), false, 'Rosuvastatin must not trigger grapefruit DNI exclusion');
    }
  });

  it('5. Unified Levothyroxine 60m food + 4h mineral buffers populate timing_buffers & diseaseRules avoid blanket IF', () => {
    const patient = makeBasePatient({ selected_conditions: ['t2d_ir', 'hypothyroid', 'fatty_liver'] });
    const meds = [
      makeR5Med({ id: 't1', generic_name: 'Levothyroxine Sodium', brand_name: 'Thyrox 50', administration_times: ['06:00'], relationship_to_meals: 'before_meal_empty_stomach' }),
      makeR5Med({ id: 's3', generic_name: 'Gliclazide', brand_name: 'Diamicron', administration_times: ['08:00'], relationship_to_meals: 'with_meal' })
    ];
    const contract = buildR5NutritionAdjustmentContract({ patient, r5Medications: meds });

    assert.ok(contract.meal_schedule_rules.timing_buffers.some(b => b.id === 'BUF_LEVOTHYROXINE_FOOD' && b.buffer_minutes === 60));
    assert.ok(contract.meal_schedule_rules.timing_buffers.some(b => b.id === 'BUF_LEVOTHYROXINE_MINERALS' && b.buffer_hours === 4));
    assert.ok(contract.meal_schedule_rules.timing_buffers.some(b => b.id === 'BUF_SECRETAGOGUE_MEAL_SYNC'));
    assert.strictEqual(contract.meal_schedule_rules.fasting_eligible, false);

    // Disease rules W04 audit check: no unqualified 12-14h fasting push in T2D/Fatty Liver
    const t2dText = DISEASE_RULES.t2d_ir.mealTimingRules.map(r => r.rule_en).join(' ');
    assert.ok(!t2dText.includes('Strictly eliminate inter-meal snacking'));
    assert.ok(!DISEASE_RULES.fatty_liver.mealTimingRules.some(r => r.rule_en.includes('maintain a 14-hour fasting window')));
  });

  it('6. W03 14-Domain Traceability: Newly wired domains generate observations for positive risks and stay clean on benign answers', () => {
    const positiveMatrix = evaluateFunctionalMatrix({
      pathway_ids: [],
      assessment_answers: {
        thyroid_condition_diagnosed: 'hypothyroid_primary',
        thyroid_medication_timing: 'with_calcium_iron_multivitamin',
        menstrual_regularity: 'irregular_pcos_pattern',
        fatty_liver_diagnosis: 'grade_2_moderate',
        shift_work_schedule: 'yes',
        perceived_stress_level: 'high_chronic',
        shakiness_if_meal_delayed: 'yes',
        nsaid_painkiller_frequency: 'daily_chronic',
        statin_myopathy_muscle_ache: 'yes',
        daily_sunlight_exposure: 'less_than_10_mins'
      }
    });
    assert.ok(positiveMatrix.domains.communication.some(o => o.id === 'OBS_COMM_THYROID_Q'));
    assert.ok(positiveMatrix.domains.communication.some(o => o.id === 'OBS_COMM_THYROID_CHELATION'));
    assert.ok(positiveMatrix.domains.communication.some(o => o.id === 'OBS_COMM_MENSTRUAL_Q'));
    assert.ok(positiveMatrix.domains.communication.some(o => o.id === 'OBS_COMM_SLEEP_Q'));
    assert.ok(positiveMatrix.domains.communication.some(o => o.id === 'OBS_COMM_STRESS_NEURO_Q'));
    assert.ok(positiveMatrix.domains.biotransformation.some(o => o.id === 'OBS_BIOTRANS_FATTY_LIVER_Q'));
    assert.ok(positiveMatrix.domains.energy.some(o => o.id === 'OBS_ENERGY_HYPO_SYMPTOM_Q'));
    assert.ok(positiveMatrix.domains.energy.some(o => o.id === 'OBS_ENERGY_STATIN_MYALGIA_Q'));
    assert.ok(positiveMatrix.domains.assimilation.some(o => o.id === 'OBS_ASSIM_NSAID_GASTRIC_Q'));
    assert.ok(positiveMatrix.domains.structural_integrity.some(o => o.id === 'OBS_STRUCT_ENV_LIFESTYLE_Q'));

    const benignMatrix = evaluateFunctionalMatrix({
      pathway_ids: [],
      assessment_answers: {
        thyroid_condition_diagnosed: 'no_thyroid_issue',
        thyroid_medication_timing: 'correct_empty_stomach_60m',
        menstrual_regularity: 'regular_28_32_days',
        fatty_liver_diagnosis: 'no_normal_liver',
        sleep_duration_hours: '7_to_8_hours',
        shift_work_schedule: 'no',
        perceived_stress_level: 'low_manageable',
        shakiness_if_meal_delayed: 'no',
        nsaid_painkiller_frequency: 'rarely_never',
        statin_myopathy_muscle_ache: 'no',
        daily_sunlight_exposure: 'over_45_outdoor',
        tobacco_smoking_usage: 'never_user'
      }
    });
    assert.strictEqual(benignMatrix.total_observations, 0, 'Benign/normal answers across newly wired domains must create 0 abnormalities');
  });

  it('7. Diabetes medication-to-diet propagation prevents unsafe fasting overrides on premixed/sulfonylurea patients', () => {
    const premixMed = makeR5Med({
      id: 'premix1',
      generic_name: 'Biphasic Isophane Insulin 70/30',
      brand_name: 'Mixtard 30',
      route: 'Subcutaneous',
      prescribed_dose: '20U + 12U',
      administration_times: ['07:30', '19:30']
    });
    const ptWithFastingPref = makeBasePatient({
      medication_records: [premixMed],
      dietary_preferences: {
        meal_structure: 'intermittent_fasting_16_8'
      } as any
    });

    const fastingCheck = evaluateFastingEligibility(ptWithFastingPref, 16);
    assert.ok(fastingCheck.safetyResults.some(r => r.decision === 'HARD_STOP'));

    const traffic = resolveConflicts(allFoods, ['t2d_ir']);
    const plan = generateWeeklyDietPlan(ptWithFastingPref, allFoods, traffic);
    assert.ok(plan.days.every(d => d.meal_structure !== 'intermittent_fasting_16_8'), 'Diet planner must override 16:8 fasting on ALL 7 days for premixed insulin');
    assert.ok(plan.days.every(d => d.meals.some(m => m.meal_type === 'breakfast')), 'Breakfast must be preserved across all 7 days for premixed insulin');

    const contract = buildR5NutritionAdjustmentContract({ patient: ptWithFastingPref, r5Medications: [premixMed] });
    const safetyEval = evaluateWeeklyPlanClinicalSafety(ptWithFastingPref, plan, allFoods, undefined, contract);
    const medFastingStops = safetyEval.unresolved_hard_stops.filter(s => s.includes('Fasting') || s.includes('Breakfast omitted'));
    assert.strictEqual(medFastingStops.length, 0, 'Overridden non-fasting regular plan must have 0 fasting/breakfast-omission hard stops');
  });

  it('8. E01: Clinician unequal meal CHO targets drive actual computed FCTB meal CHO and grain portions', () => {
    const pt = makeBasePatient({
      allergy_reconciliation_status: 'none_confirmed',
      medication_reconciliation_status: 'fully_reconciled',
      feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
      clinician_meal_carb_targets: {
        breakfast: { target_carbs_g: 25, min_carbs_g: 20, max_carbs_g: 32, provenance: 'clinician_approved' },
        lunch: { target_carbs_g: 95, min_carbs_g: 85, max_carbs_g: 105, provenance: 'clinician_approved' },
        dinner: { target_carbs_g: 35, min_carbs_g: 28, max_carbs_g: 42, provenance: 'clinician_approved' }
      }
    });

    const traffic = resolveConflicts(allFoods, ['t2d_ir']);
    const plan = generateWeeklyDietPlan(pt, allFoods, traffic);
    const day1 = plan.days[0];
    const bf = day1.meals.find(m => m.meal_type === 'breakfast')!;
    const lunch = day1.meals.find(m => m.meal_type === 'lunch')!;
    const dinner = day1.meals.find(m => m.meal_type === 'dinner')!;

    assert.strictEqual(bf.target_carbs_g, 25);
    assert.strictEqual(bf.target_provenance, 'clinician_approved');
    assert.strictEqual(lunch.target_carbs_g, 95);
    assert.strictEqual(dinner.target_carbs_g, 35);

    assert.ok(bf.meal_carbs_g < lunch.meal_carbs_g - 35, `Expected unequal breakfast (${bf.meal_carbs_g}g) vs lunch (${lunch.meal_carbs_g}g) CHO`);
    assert.ok(dinner.meal_carbs_g < lunch.meal_carbs_g - 30, `Expected unequal dinner (${dinner.meal_carbs_g}g) vs lunch (${lunch.meal_carbs_g}g) CHO`);
    assert.ok(Math.abs(bf.meal_carbs_g - 25) <= 10, `Breakfast CHO (${bf.meal_carbs_g}g) should align closely with 25g target`);
    assert.ok(Math.abs(lunch.meal_carbs_g - 95) <= 12, `Lunch CHO (${lunch.meal_carbs_g}g) should align closely with 95g target`);
  });

  it('9. E01: Basal-only insulin avoids forcing unnecessary snack, while Basal+Bolus coordinates every injection slot & glucose rules', () => {
    const basalOnly = makeR5Med({
      id: 'glargine1',
      generic_name: 'Insulin Glargine',
      brand_name: 'Lantus',
      route: 'Subcutaneous',
      prescribed_dose: '16U',
      frequency: '0+0+0+1',
      administration_times: ['22:00']
    });
    const ptBasal = makeBasePatient({
      medication_records: [basalOnly],
      dietary_preferences: { meal_structure: '3_meals' } as any
    });
    const basalContract = buildR5NutritionAdjustmentContract({ patient: ptBasal, r5Medications: [basalOnly] });
    assert.strictEqual(basalContract.meal_carbohydrate_targets?.evening_snack?.clinically_indicated_snack, false, 'Basal-only at bedtime must NOT force an unnecessary snack');
    const traffic = resolveConflicts(allFoods, ['t2d_ir']);
    const basalPlan = generateWeeklyDietPlan(ptBasal, allFoods, traffic);
    assert.ok(!basalPlan.days[0].meals.some(m => m.meal_type === 'evening_snack'), '3_meals basal-only patient retains 3 meals without forced snack');

    const rapidBf = makeR5Med({
      id: 'lispro_bf',
      generic_name: 'Insulin Lispro',
      brand_name: 'Humalog',
      route: 'Subcutaneous',
      prescribed_dose: '8U',
      administration_times: ['07:50', '13:20', '19:50'],
      relationship_to_meals: 'before_meal_empty_stomach'
    });
    const ptBasalBolus = makeBasePatient({
      medication_records: [basalOnly, rapidBf],
      dietary_preferences: { meal_structure: '3_meals_1_snack' } as any
    });
    const bbContract = buildR5NutritionAdjustmentContract({ patient: ptBasalBolus, r5Medications: [basalOnly, rapidBf] });
    assert.ok((bbContract.glucose_monitoring_requirements_en || []).length >= 1, 'Basal-bolus must generate SMBG/hypoglycemia monitoring requirements');
    assert.ok((bbContract.hypoglycemia_precautions_en || []).length >= 1, 'Basal-bolus must generate Rule of 15 hypoglycemia precautions');
    assert.strictEqual(bbContract.meal_carbohydrate_targets?.breakfast?.provenance, 'evidence_based_estimate', 'Without prescriber carb count, provenance stays explicit evidence_based_estimate');

    const bbPlan = generateWeeklyDietPlan(ptBasalBolus, allFoods, traffic);
    const bfMeal = bbPlan.days[0].meals.find(m => m.meal_type === 'breakfast')!;
    const lunchMeal = bbPlan.days[0].meals.find(m => m.meal_type === 'lunch')!;
    const dinnerMeal = bbPlan.days[0].meals.find(m => m.meal_type === 'dinner')!;
    assert.ok((bfMeal.coordinated_medication_events || []).length > 0, 'Breakfast links to morning Lispro event');
    assert.ok((lunchMeal.coordinated_medication_events || []).length > 0, 'Lunch links to midday Lispro event');
    assert.ok((dinnerMeal.coordinated_medication_events || []).length > 0, 'Dinner links to evening Lispro event');
    assert.ok(bfMeal.meal_carbs_g >= 20 && lunchMeal.meal_carbs_g >= 20 && dinnerMeal.meal_carbs_g >= 20);
  });

  it('10. E01: Low-CHO bolus meal (<15g) or unsafe timing gap triggers HARD_STOP in planner, authoring feedback & substitution safety', () => {
    const rapidMed = makeR5Med({
      id: 'aspart1',
      generic_name: 'Insulin Aspart',
      brand_name: 'NovoRapid',
      route: 'Subcutaneous',
      prescribed_dose: '10U',
      administration_times: ['07:50']
    });
    const pt = makeBasePatient({
      allergy_reconciliation_status: 'none_confirmed',
      medication_reconciliation_status: 'fully_reconciled',
      feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
      medication_records: [rapidMed]
    });
    const contract = buildR5NutritionAdjustmentContract({ patient: pt, r5Medications: [rapidMed] });
    const traffic = resolveConflicts(allFoods, ['t2d_ir']);
    const plan = generateWeeklyDietPlan(pt, allFoods, traffic, { r5NutritionConstraints: contract } as any);

    // Mutate Day 1 Breakfast to have almost zero CHO (<15g) and unsafe late time (11:30 AM, >45 min gap after 07:50 injection)
    const mutatedPlan = {
      ...plan,
      days: plan.days.map((d, i) => i !== 0 ? d : {
        ...d,
        meals: d.meals.map(m => m.meal_type !== 'breakfast' ? m : {
          ...m,
          target_time: '11:30 AM',
          scheduled_time: '11:30 AM',
          meal_carbs_g: 5,
          items: m.items.filter(it => !it.food_id.includes('rice') && !it.food_id.includes('ruti') && !it.food_id.includes('wheat')).map(it => ({ ...it, carbs_g: 2 }))
        })
      })
    };

    const safety = evaluateWeeklyPlanClinicalSafety(pt, mutatedPlan as any, allFoods, undefined, contract);
    assert.strictEqual(safety.overall_decision, 'HARD_STOP', 'Unsafe timing/low-CHO meal under rapid bolus must HARD_STOP');
    assert.ok(safety.unresolved_hard_stops.some(s => s.includes('<15g') || s.includes('timing gap')));

    const rtFeedback = evaluateRealTimeDietFeedback(mutatedPlan.days[0] as any, plan.target_macros, pt, allFoods, traffic, contract);
    assert.strictEqual(rtFeedback.overall_status, 'HARD_STOP', 'Real-time authoring feedback must also detect HARD_STOP for unsafe insulin meal');

    // Substitution check: replacing a high-carb grain at breakfast with cucumber (dropping meal CHO from ~45g to 5g) must be flagged/blocked
    const grain = allFoods.find(f => f.category === 'grain' && (f.per_100g.carbs_g ?? 0) > 50)!;
    const lowCarbVeg = allFoods.find(f => f.category === 'vegetable' && (f.per_100g.carbs_g ?? 0) < 10)!;
    const impact = previewSubstitutionImpact({
      original_food: grain,
      original_raw_grams: 60,
      candidate_food: lowCarbVeg,
      proposed_raw_grams: 80,
      patient: pt,
      meal_id: 'meal_breakfast_d1',
      meal_slot: 'breakfast',
      r5_nutrition_contract: contract,
      foodPool: allFoods
    });
    assert.ok(impact.hard_limit_violations_en.length > 0, 'Carb-breaking substitution under rapid bolus must trigger hard violation');

    // Combination drug FDC check (Glimepiride + Metformin -> sulfonylurea risk)
    const fdcMed = makeR5Med({
      id: 'amaryl_m',
      generic_name: 'Glimepiride 2 mg + Metformin 500 mg',
      brand_name: 'Amaryl M',
      administration_times: ['08:00']
    });
    const combinedRisk = analyzeCombinedDiabetesMedications([fdcMed]);
    assert.ok(combinedRisk.active_classes.includes('sulfonylurea'), 'FDC drug must expose sulfonylurea hypoglycemia risk');
    assert.ok(combinedRisk.active_classes.includes('biguanide_metformin'), 'FDC drug must expose metformin B12 risk');
  });

  it('11. F01 / F04: Missing interaction list without fully_covered status flags incomplete_rule_coverage rather than verified_no_interaction', () => {
    const unmappedMed = makeR5Med({
      id: 'med_unmapped',
      generic_name: 'Novel Herbal Compound X',
      brand_name: 'HerbalX',
      rule_coverage: 'identity_only',
      administration_times: ['08:00']
    });
    const res = resolveUnifiedPatientMedications(makeBasePatient({ medication_records: [unmappedMed] }));
    assert.equal(res.interaction_audit[0]?.status, 'incomplete_rule_coverage');
    assert.ok(res.missing_reconciliation_items.some(m => m.includes('incomplete food-interaction rule coverage')));
  });
});
