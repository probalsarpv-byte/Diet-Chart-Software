import assert from 'node:assert';
import test, { describe } from 'node:test';
import foodsData from '../src/data/foods.json';
import medsData from '../src/data/medicines.json';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { resolveMultimorbidityConflicts } from '../src/engine/r5MultimorbidityEngine';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { evaluateDailyPlanConstraints } from '../src/engine/r8/substitutionEngine';
import { FoodItem, MedicineItem, PatientProfile } from '../src/types';
import { R5MedicationRecord } from '../src/types/r5Systems';

const allFoods = foodsData as FoodItem[];
const allMeds = medsData as MedicineItem[];

function makeMed(id: string, generic_name: string, administration_times: string[] = ['08:00']): R5MedicationRecord {
  return {
    id,
    generic_name,
    route: 'Oral',
    administration_times,
    is_timing_unknown: administration_times.length === 0,
    relationship_to_meals: 'independent_of_meals',
    is_prn: false,
    verification_status: 'clinician_verified',
    status: 'active',
    rule_coverage: 'fully_covered',
    source: 'clinician_entry',
  };
}

function makeBasePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    id: 'pat_phase2_test',
    schema_version: 2,
    name: 'Phase 2 Verification Patient',
    age: 52,
    gender: 'male',
    weight_kg: 68,
    height_cm: 168,
    activity_level: 'light',
    selected_conditions: [],
    confirmed_allergies: [],
    current_medications: [],
    current_phase: 1,
    population_group: 'adult',
    bmi: 24.1,
    bmr: 1500,
    tdee: 1850,
    target_calories: 1700,
    calculated: {
      bmi: 24.1,
      bmi_category: 'Normal',
      bmr: 1500,
      tdee: 1850,
      target_calories: 1700,
      target_protein_g: 75,
      target_carbs_g: 170,
      target_fat_g: 65,
    },
    ...overrides,
  } as PatientProfile;
}

describe('Phase 2: Disease Rules, Multimorbidity & Lab-Gated Clinical Safety', () => {
  test('1. Word-boundary matcher avoids false substring exclusions (Eggplant vs Egg, Soybean oil vs Soybean)', () => {
    const eggplant = allFoods.find(f => f.name_en.toLowerCase().includes('brinjal') || f.name_en.toLowerCase().includes('eggplant'));
    assert(eggplant, 'Brinjal/Eggplant exists in foods.json');
    const resEggAllergy = resolveConflicts([eggplant!], ['t2d_ir'], [], ['egg']);
    const hasEggAllergy = resEggAllergy.red.some(f => f.id === eggplant!.id && f.reasons.some(r => r.category === 'confirmed_allergy'));
    assert.strictEqual(hasEggAllergy, false, 'Confirmed egg allergy must NOT falsely ban Eggplant/Brinjal');

    const soybeanOil = allFoods.find(f => f.id === 'f_13_0012');
    assert(soybeanOil, 'Soybean oil exists');
    const resHypo = resolveConflicts([soybeanOil!], ['hypothyroid'], []);
    assert.strictEqual(resHypo.red.length, 0, 'Refined Soybean oil must NOT trigger whole-soy goitrogen RED block in hypothyroidism');
  });

  test('2. Hypokalemia (serum K < 3.5 mmol/L) prevents false potassium restriction in hypertension/CKD', () => {
    const coconutWater = allFoods.find(f => f.id === 'f_14_0001')!;
    const spin = allFoods.find(f => f.id === 'f_04_0025')!;
    const diureticMed = allMeds.find(m => m.id === 'med_diuretics')!;
    const resHypoK = resolveConflicts([coconutWater, spin], ['hypertension_ckd', 'ckd_stage_1_3b'], [diureticMed], [], [], [], 1, undefined, { potassium: 3.1, egfr: 65 });
    for (const f of [coconutWater, spin]) {
      const evalItem = [...resHypoK.green, ...resHypoK.yellow, ...resHypoK.red].find(x => x.id === f.id)!;
      assert(!evalItem.reasons.some(r => r.conditionId === 'POTASSIUM_REVIEW' || r.conditionId === 'HYPERKALEMIA_SAFETY'), `Hypokalemia should not restrict K-rich ${f.name_en}`);
    }
  });

  test('3. CKD quantitative phosphorus & sodium safety guards enforce additives RED and high-P YELLOW', () => {
    const bakingPowder = allFoods.find(f => f.id === 'f_15_0001')!;
    const tableSalt = allFoods.find(f => f.id === 'f_15_0007')!;
    const eggYolk = allFoods.find(f => f.id === 'f_11_0003')!;
    const wholeEgg = allFoods.find(f => f.id === 'f_11_0001')!;

    const resCKD = resolveConflicts([bakingPowder, tableSalt, eggYolk, wholeEgg], ['ckd_stage_1_3b', 'hypertension_ckd'], [], [], [], [], 1, undefined, { egfr: 38, phosphorus: 5.2, potassium: 4.5 });
    assert(resCKD.red.some(f => f.id === bakingPowder.id), 'Baking powder must be RED in CKD due to inorganic phosphate + Na');
    assert(resCKD.red.some(f => f.id === tableSalt.id), 'Table salt must be RED in Hypertension/CKD');
    assert(resCKD.yellow.some(f => f.id === eggYolk.id && f.reasons.some(r => r.conditionId === 'PHOSPHORUS_REVIEW')), 'Egg yolk (390mg P) gets YELLOW PHOSPHORUS_REVIEW');
    assert(resCKD.green.some(f => f.id === wholeEgg.id), 'Whole egg (198mg P) remains safe GREEN when below high-P threshold');
  });

  test('4. Dyslipidemia / MASLD saturated fat & trans-fat safety distinction (Mustard oil GREEN vs Ghee YELLOW vs Vanaspati RED)', () => {
    const mustardOil = allFoods.find(f => f.id === 'f_13_0008')!;
    const cowGhee = allFoods.find(f => f.id === 'f_13_0004')!;
    const vegGhee = allFoods.find(f => f.id === 'f_13_0005')!;

    const resLipid = resolveConflicts([mustardOil, cowGhee, vegGhee], ['dyslipidemia_atherosclerosis']);
    assert(resLipid.green.some(f => f.id === mustardOil.id), 'Mustard oil (11.6g sat fat) stays GREEN');
    assert(resLipid.yellow.some(f => f.id === cowGhee.id && f.reasons.some(r => r.conditionId === 'CARDIOMETABOLIC_SAT_FAT')), 'Cow ghee (61.9g sat fat) gets YELLOW saturated fat moderation advisory');
    assert(resLipid.red.some(f => f.id === vegGhee.id), 'Vanaspati / vegetable ghee stays RED (trans_fat)');
  });

  test('5. Warfarin Vitamin K consistency & R8 daily Vitamin K subtotal tracking', () => {
    const spinach = allFoods.find(f => f.id === 'f_04_0025')!;
    const bottleGourd = allFoods.find(f => f.id === 'f_03_0017')!;
    const warfarinMed = allMeds.find(m => m.id === 'med_warfarin')!;
    const patient = makeBasePatient({ selected_conditions: ['dyslipidemia_atherosclerosis'] });
    const contract = buildR5NutritionAdjustmentContract({
      patient,
      r5Medications: [makeMed('med_w1', 'Warfarin Sodium', ['20:00'])],
    });

    assert(contract.clinical_review_flags?.some(f => f.parameter === 'vitamin_k'), 'R5 contract emits Vitamin K consistency flag for Warfarin');

    const tl = resolveConflicts([spinach, bottleGourd], ['dyslipidemia_atherosclerosis'], [warfarinMed], [], [], [], 1, contract);
    assert(tl.yellow.some(f => f.id === spinach.id && f.reasons.some(r => r.conditionId === 'WARFARIN_VITAMIN_K_CONSISTENCY')), 'High-VitK spinach flagged YELLOW with consistency rule (not blanket RED)');
    assert(tl.green.some(f => f.id === bottleGourd.id), 'Low-VitK bottle gourd stays GREEN');

    const dailyEval = evaluateDailyPlanConstraints({
      daily_items: [{ food_id: spinach.id, raw_weight_g: 50 }, { food_id: bottleGourd.id, raw_weight_g: 150 }],
      patient,
      r5_nutrition_contract: contract,
      foodPool: allFoods,
    });
    assert((dailyEval.daily_totals.vitamin_k?.known_total ?? 0) > 200, 'R8 daily totals compute Vitamin K mcg');
    assert(dailyEval.review_advisories_en.some(a => a.includes('Warfarin active')), 'R8 daily constraint emits Warfarin Vit K consistency advisory');
  });

  test('6. MAOI tyramine hard stop and Loop/Thiazide diuretic sodium rule', () => {
    const shutki = allFoods.find(f => f.name_en.toLowerCase().includes('dried') && f.category === 'protein')!;
    const maoiContract = buildR5NutritionAdjustmentContract({
      patient: makeBasePatient(),
      r5Medications: [makeMed('med_maoi', 'Phenelzine')],
    });
    const resMaoi = resolveConflicts([shutki], [], [], [], [], [], 1, maoiContract);
    assert(resMaoi.red.some(f => f.id === shutki.id && f.reasons.some(r => r.conditionId === 'MAOI_TYRAMINE_CRISIS')), 'MAOI flags dried/fermented fish RED');

    const diureticMed = allMeds.find(m => m.id === 'med_diuretics')!;
    const salt = allFoods.find(f => f.id === 'f_15_0007')!;
    const resDiur = resolveConflicts([salt], [], [diureticMed]);
    assert(resDiur.yellow.some(f => f.id === salt.id && f.reasons.some(r => r.conditionId === 'DNI_INTERACTION')), 'Loop/Thiazide diuretics warn on excess salt');
  });

  test('7. Multimorbidity CKD+Diabetes (Metformin eGFR < 30 alert), Fluid Limit vs Gout, and CKD Phosphorus candidate', () => {
    const conflicts = resolveMultimorbidityConflicts({
      pathway_ids: ['renal_electrolyte', 'metabolic_endocrine'],
      medications: [makeMed('m1', 'Metformin', ['08:00', '20:00'])],
      lab_markers: { reported_egfr: 24, potassium: 5.3 },
      has_fluid_restriction: true,
      condition_ids: ['ckd_stage_1_3b', 't2d_ir', 'uric_acid_gout'],
    });
    assert(conflicts.some(c => c.conflict_id === 'CONFLICT_RENAL_DIABETES_MACROS' && c.resolved_priority_recommendation_en.includes('Metformin')), 'CKD+Diabetes Metformin eGFR < 30 conflict surfaced');
    assert(conflicts.some(c => c.conflict_id === 'CONFLICT_FLUID_RESTRICTION_VS_URATE_FLUSH'), 'Fluid restriction supersedes Gout 3.5L hydration conflict');

    const ckdPatient = makeBasePatient({
      selected_conditions: ['ckd_stage_1_3b', 'uric_acid_gout'],
      fluid_prescription: { total_fluid_limit_ml: 1200 } as any,
      labs: { reported_egfr: 36, phosphorus: 5.1 } as any,
    });
    const ckdContract = buildR5NutritionAdjustmentContract({ patient: ckdPatient });
    assert(ckdContract.adjustment_candidates?.some(a => a.id === 'adj_phosphorus_ckd_candidate'), 'CKD+high phosphorus generates phosphorus restriction candidate');
    assert(ckdContract.clinical_review_flags?.some(f => f.parameter === 'fluid'), 'CKD+Gout with fluid limit emits fluid override review flag');
  });
});
