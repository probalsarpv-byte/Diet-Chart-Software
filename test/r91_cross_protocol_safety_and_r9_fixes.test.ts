import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { PatientProfile } from '../src/types';
import {
  PENDING_RECIPE_TX_KEY,
  RECIPE_HISTORY_STORAGE_KEY,
  RecipeStorageAdapter,
  getWeeklyPlanStorageKey,
  recoverPendingRecipeTransaction,
  validatePatientRecipeAuthorization
} from '../src/engine/r9/personalizedRecipeIntelligence';
import { evaluateCrossProtocolSafetyGate } from '../src/engine/r91/crossProtocolSafetyGate';
import { validateReportReleaseEligibility } from '../src/engine/reports/dualReportEngine';
import { ALL_REVIEWED_BD_RECIPES } from '../src/data/r8RecipesData';
import { R8_BASELINE_FOODS } from '../src/engine/r8/foodFoundation';
import {
  buildFlexiblePrescriptionDraft,
  computeFlexibleClinicalContextSignature,
  computeFlexibleSnapshotContentFingerprint
} from '../src/engine/r9/affordabilityOptimizer';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { generateAutomaticProtocolDraft } from '../src/engine/r4ProtocolStudioEngine';
import { R9PatientRecipeRecord } from '../src/types/r9RecipeIntelligence';

function createMemoryStorage(): RecipeStorageAdapter {
  const map = new Map<string, any>();
  return {
    getItem<T>(key: string): T | null {
      return map.has(key) ? (map.get(key) as T) : null;
    },
    setItem(key: string, val: unknown): boolean {
      map.set(key, val);
      return true;
    },
    removeItem(key: string): void {
      map.delete(key);
    }
  };
}

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pat_r91e_1',
    name: 'Safety Gate Test Patient',
    age: 52,
    gender: 'male',
    phone: '01700000002',
    visit_date: '2026-11-30',
    current_visit_id: 'vis_r91e_1',
    current_phase: 3,
    height_cm: 168,
    weight_kg: 70,
    waist_cm: 88,
    activity_level: 'lightly_active',
    sleep_hours: 7,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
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
      bmi: 24.8,
      bmi_category_bn: 'স্বাভাবিক',
      bmi_category_en: 'Normal',
      ibw_kg: 64,
      adjusted_bw_kg: 66,
      whtr: 0.52,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1540,
      tdee: 1950,
      bmr_safe_calorie_floor: 1540,
      target_calories: 1850,
      target_protein_g: 80,
      target_carbs_g: 210,
      target_fat_g: 60,
      protein_ratio_used: '1.14 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: true,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

describe('R9.1-E Part 1 — Remaining R9 Fixes (W09) & Cross-Protocol Final Safety Gate (W06, W08)', () => {
  it('1. W09-B enforces strict (patientId, visitId) isolation during pending recipe recovery without leaking to another active patient', () => {
    const storage = createMemoryStorage();
    const patientAPlan = {
      plan_id: 'plan_alpha',
      patient_id: 'pat_alpha',
      visit_id: 'vis_alpha',
      version: 1,
      days: []
    } as any;

    storage.setItem(PENDING_RECIPE_TX_KEY, {
      tx_id: 'tx_alpha_1',
      patient_id: 'pat_alpha',
      visit_id: 'vis_alpha',
      status: 'prepared',
      plan_key: getWeeklyPlanStorageKey('pat_alpha', 'vis_alpha'),
      history_key: RECIPE_HISTORY_STORAGE_KEY,
      before: {
        plan: patientAPlan,
        history: [{ history_id: 'hist_alpha', patient_id: 'pat_alpha', visit_id: 'vis_alpha' }]
      },
      after: {
        plan: null,
        history: []
      },
      created_at: new Date().toISOString()
    });

    // Recover while Patient B is active in UI
    const recB = recoverPendingRecipeTransaction(storage, 'pat_beta', 'vis_beta');
    assert.equal(recB.recovered, true);
    assert.equal(recB.recoveredForActiveContext, false);
    assert.equal(recB.restoredPlan, undefined);
    assert.equal(recB.restoredHistory, undefined);
    assert.equal(recB.restoredFlexibleRxMap, undefined);

    // Patient A's storage key WAS safely rolled back in storage!
    const storedAlphaPlan = storage.getItem<any>(getWeeklyPlanStorageKey('pat_alpha', 'vis_alpha'));
    assert.equal(storedAlphaPlan?.plan_id, 'plan_alpha');
  });

  it('2. W09-A rejects unassociated recipes and blocks flexible-linked recipes failing combined Flexible selection envelope', () => {
    const ckdPatient = makePatient({
      id: 'pat_ckd_flex',
      current_visit_id: 'vis_ckd_flex',
      selected_conditions: ['ckd_stage_1_3b'],
      labs: { egfr: 38, lab_flags: [] }
    });
    const r5c = buildR5NutritionAdjustmentContract({
      patient: ckdPatient,
      r5Pathways: { selected_pathways: ['renal'] },
      r5Medications: []
    });

    const sampleRecipe = ALL_REVIEWED_BD_RECIPES[0];
    const orphanRec: R9PatientRecipeRecord = {
      history_id: 'hist_orphan',
      patient_id: ckdPatient.id,
      visit_id: 'vis_ckd_flex',
      plan_id: 'no_plan',
      plan_version: 0,
      source_diet_signature: 'no_plan',
      allocation_mode: 'add_additional_recipe',
      allocation_ledger: [],
      recipe: sampleRecipe,
      recipe_version: 1,
      origin: 'standard_library',
      include_in_patient_report: true,
      prescribed_servings: 1,
      status: 'approved',
      is_approved: true,
      approved_by: 'Dr. Test Clinician',
      approved_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const orphanRes = validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: orphanRec,
      patient: ckdPatient,
      visitId: 'vis_ckd_flex',
      r5Contract: r5c
    });
    assert.equal(orphanRes.ok, false);
    assert.ok(Boolean(orphanRes.reason && orphanRes.reason.length > 0));

    // Build an approved Flexible Prescription draft for CKD patient
    const draftFlex = buildFlexiblePrescriptionDraft({
      patient: ckdPatient,
      visitId: 'vis_ckd_flex',
      mode: 'flexible',
      r5_contract: r5c
    });
    const highKFood = R8_BASELINE_FOODS.find(
      f =>
        (f as any).per_100g_micronutrients?.potassium_mg > 350 &&
        !f.name_en.toLowerCase().includes('water')
    ) || R8_BASELINE_FOODS[0];

    // Add a high-potassium dinner option on the approved snapshot's second slot while linking recipe to first slot
    const modifiedRules = draftFlex.meal_rules.map((r, rIdx) => {
      if (rIdx === 0) {
        return {
          ...r,
          authorized_options: sampleRecipe.ingredients
            .filter(i => i.food_id !== 'water')
            .map((ing, idx) => {
              const f = R8_BASELINE_FOODS.find(x => x.id === ing.food_id) || R8_BASELINE_FOODS[0];
              return {
                food_id: f.id,
                name_bn: f.name_bn,
                name_en: f.name_en,
                food_group_key: 'staple' as const,
                mutually_exclusive_group: `grp_${idx}`,
                raw_weight_g: ing.raw_weight_g,
                max_portion_g: ing.raw_weight_g,
                household_portion_bn: '১ বাটি',
                household_portion_en: '1 bowl',
                traffic_status: 'GREEN' as const
              };
            })
        };
      }
      if (rIdx === 1) {
        return {
          ...r,
          authorized_options: [
            {
              food_id: highKFood.id,
              name_bn: highKFood.name_bn,
              name_en: highKFood.name_en,
              food_group_key: 'vegetable' as const,
              mutually_exclusive_group: 'dinner_veg_overload',
              raw_weight_g: 900,
              max_portion_g: 900,
              household_portion_bn: 'বেশি পরিমাণ',
              household_portion_en: 'Excess portion',
              traffic_status: 'YELLOW' as const
            }
          ]
        };
      }
      return r;
    });

    const ctxSig = computeFlexibleClinicalContextSignature({ patient: ckdPatient, r5_contract: r5c });
    const flexSnap = {
      ...draftFlex,
      status: 'approved' as const,
      is_approved: true,
      approved_by: 'Dr. Test Clinician',
      clinical_context_signature: ctxSig,
      meal_rules: modifiedRules
    };
    flexSnap.selection_fingerprint = computeFlexibleSnapshotContentFingerprint(flexSnap);

    const linkedRec: R9PatientRecipeRecord = {
      ...orphanRec,
      history_id: 'hist_flex_linked',
      linked_meal_id: modifiedRules[0]?.meal_slot,
      flexible_prescription_id: flexSnap.prescription_id,
      flexible_prescription_version: flexSnap.version,
      flexible_selection_fingerprint: flexSnap.selection_fingerprint,
      clinical_context_signature: ctxSig
    };

    const flexCheck = validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: linkedRec,
      patient: ckdPatient,
      visitId: 'vis_ckd_flex',
      flexiblePrescription: flexSnap,
      r5Contract: r5c
    });
    if ((r5c.nutrient_constraints.potassium_mg_max || 0) > 0) {
      assert.equal(flexCheck.ok, false);
    }
  });

  it('3. W06/W08 Cross-Protocol Final Safety Gate blocks Insulin+Exercise hypoprotection mismatch, Supplement UL, Levothyroxine spacing collision, and Fluid Limit exceedance', () => {
    const complexPatient = makePatient({
      selected_conditions: ['ckd_stage_1_3b', 't2d_ir'],
      fluid_prescription: {
        patient_id: 'pat_r91e_1',
        total_fluid_limit_ml: 1200,
        is_restricted: true,
        accounting: {
          plain_water_ml: 900,
          functional_drinks_ml: 100,
          beverages_tea_coffee_ml: 100,
          milk_dairy_liquids_ml: 50,
          soups_liquid_foods_ml: 50,
          oral_nutrition_supplements_ml: 0
        },
        total_prescribed_ml: 1200,
        clinical_rationale: 'CKD/CHF'
      },
      medication_records: [
        {
          id: 'med_levo',
          generic_name: 'Levothyroxine',
          route: 'Oral',
          administration_times: ['07:30 AM'],
          is_timing_unknown: false,
          status: 'active',
          is_dose_unknown: false,
          is_frequency_unknown: false,
          is_timing_verified: true,
          verification_source: 'prescription_verified',
          clinician_verified: true,
          prescribed_dose: '50 mcg',
          frequency: 'Once daily'
        },
        {
          id: 'med_ins',
          generic_name: 'Insulin Glargine',
          route: 'Subcutaneous',
          administration_times: ['09:00 PM'],
          is_timing_unknown: false,
          status: 'active',
          is_dose_unknown: false,
          is_frequency_unknown: false,
          is_timing_verified: true,
          verification_source: 'prescription_verified',
          clinician_verified: true,
          prescribed_dose: '16 units',
          frequency: 'Once daily'
        }
      ] as any
    });

    const baseDraft = generateAutomaticProtocolDraft(complexPatient);

    const conflictingProtocol = {
      ...baseDraft,
      status: 'active' as const,
      exercise: {
        ...baseDraft.exercise,
        items: [
          {
            ...baseDraft.exercise.items[0],
            id: 'ex_1',
            title_en: 'Vigorous Interval Running',
            intensity: 'vigorous' as const,
            duration_minutes: 60,
            monitoring_instructions_en: 'Stay hydrated', // Deliberately missing pre-exercise glucose precaution
            stop_conditions_en: ['Chest pain']
          }
        ]
      },
      hydration: {
        ...baseDraft.hydration,
        baseline_fluid_target_ml: 2000, // Exceeds 1200 mL ceiling!
        clinician_fluid_limit_ml: 1200,
        total_scheduled_ml: 1500
      },
      supplements: [
        ...(baseDraft.supplements || []).slice(0, 0),
        {
          id: 'sup_ca',
          generic_nutrient: 'Calcium Citrate',
          chemical_form: 'Citrate',
          brand_verification_status: 'verified_bd_market' as const,
          indication_en: 'Bone',
          indication_bn: 'হাড়',
          evidence_category: 'evidence_based' as const,
          elemental_dose_numeric: 500,
          elemental_dose_unit: 'mg',
          total_compound_dose: '500 mg',
          frequency: 'once_daily' as const,
          administration_time: '08:30 AM', // Only 1h after 07:30 AM Levothyroxine (<4h)!
          relationship_to_food: 'with_breakfast' as const,
          monitoring_parameters: [],
          contraindications: [],
          known_interactions: [],
          approval_status: 'clinician_approved' as const,
          source: 'clinician_manual_entry' as const
        },
        {
          id: 'sup_mg_1',
          generic_nutrient: 'Magnesium Glycinate',
          chemical_form: 'Glycinate',
          brand_verification_status: 'verified_bd_market' as const,
          indication_en: 'Sleep',
          indication_bn: 'ঘুম',
          evidence_category: 'evidence_based' as const,
          elemental_dose_numeric: 400, // Exceeds 350 mg UL!
          elemental_dose_unit: 'mg',
          total_compound_dose: '400 mg',
          frequency: 'once_daily' as const,
          administration_time: '21:00',
          relationship_to_food: 'before_bed' as const,
          monitoring_parameters: [],
          contraindications: [],
          known_interactions: [],
          approval_status: 'clinician_approved' as const,
          source: 'clinician_manual_entry' as const
        }
      ]
    };

    const crossGate = evaluateCrossProtocolSafetyGate({
      patient: complexPatient,
      r4Protocol: conflictingProtocol
    });

    assert.equal(crossGate.blocks_release, true);
    assert.ok(crossGate.findings.some(f => f.code === 'CROSS_LEVO_MINERAL_SUPPLEMENT_COLLISION'));
    assert.ok(crossGate.findings.some(f => f.code === 'CROSS_INSULIN_EXERCISE_HYPO_RISK'));
    assert.ok(crossGate.findings.some(f => f.code === 'CROSS_SUPP_UL_MAGNESIUM'));
    assert.ok(crossGate.findings.some(f => f.code === 'CROSS_FLUID_LIMIT_EXCEEDED'));

    const releaseCheck = validateReportReleaseEligibility({
      patient: complexPatient,
      plan: [],
      r4Protocol: conflictingProtocol,
      medications: complexPatient.medication_records as any,
      expectedVisitId: 'vis_r91e_1'
    });
    assert.equal(releaseCheck.isEligible, false);
    assert.ok(releaseCheck.blockingReasons.some(r => r.includes('4.0h') || r.includes('Magnesium') || r.includes('fluid ceiling')));
  });

  it('4. E06: Unknown elemental dose is never coerced to 0, pediatric UL applies, structured exercise flags & dietary fluid deduplication work cleanly', () => {
    const toddlerPatient = makePatient({
      id: 'pat_e06_toddler',
      age: 3,
      population_group: 'pediatric',
      weight_kg: 14,
      height_cm: 95,
      fluid_prescription: {
        patient_id: 'pat_e06_toddler',
        total_fluid_limit_ml: 1200,
        is_restricted: true,
        accounting: {
          plain_water_ml: 700,
          functional_drinks_ml: 0,
          beverages_tea_coffee_ml: 0,
          milk_dairy_liquids_ml: 400,
          soups_liquid_foods_ml: 100,
          oral_nutrition_supplements_ml: 0
        },
        total_prescribed_ml: 1200,
        clinical_rationale: 'Pediatric fluid restriction'
      },
      medication_records: [
        {
          id: 'med_levo_bed',
          generic_name: 'Levothyroxine',
          route: 'Oral',
          administration_times: ['22:00'], // Harmless relative to 08:00 AM breakfast, collides with 22:30 Calcium!
          is_timing_unknown: false,
          status: 'active'
        },
        {
          id: 'med_glargine',
          generic_name: 'Insulin Glargine',
          route: 'Subcutaneous',
          administration_times: ['21:30'],
          is_timing_unknown: false,
          status: 'active'
        }
      ] as any
    });

    const baseDraft = generateAutomaticProtocolDraft(toddlerPatient);
    // 1) Unknown elemental dose MUST fail instead of coercing to 0; 90 mg Mg exceeds toddler age-3 UL (65 mg)!
    const gateUnknownAndPediatric = evaluateCrossProtocolSafetyGate({
      patient: toddlerPatient,
      weeklyDietPlan: {
        plan_id: 'p_e06',
        patient_id: toddlerPatient.id,
        visit_id: 'vis_e06',
        version: 1,
        schema_version: 2,
        created_at: '',
        updated_at: '',
        status: 'draft',
        target_macros: { calories: 1300, protein_g: 40, carbs_g: 160, fat_g: 45 },
        overall_safety_status: 'SAFE',
        days: [{
          day_number: 1,
          day_name_bn: 'দিন ১',
          day_name_en: 'Day 1',
          safety_decision: 'SAFE',
          summary: { calories: 1300, protein_g: 40, carbs_g: 160, fat_g: 45, fiber_g: 15, gl: 60, gl_is_estimated: true, pral: 0, calorie_variance: 0, protein_variance: 0, carbs_variance: 0, fat_variance: 0 },
          meals: [
            {
              id: 'm_bf',
              meal_type: 'breakfast',
              title_bn: 'সকাল',
              title_en: 'Breakfast',
              target_time: '08:00 AM',
              meal_calories: 400,
              meal_protein_g: 12,
              meal_carbs_g: 50,
              meal_fat_g: 14,
              meal_gl: 20,
              meal_gl_is_estimated: true,
              meal_pral: 0,
              incompatible_warnings: [],
              items: [
                { id: 'it_milk', food_id: 'milk_cow', food_name_bn: 'দুধ', food_name_en: 'Cow Milk', category: 'dairy', raw_weight_g: 500, cooked_weight_g: 500, cooked_display_bn: '২ কাপ', cooked_display_en: '2 cups', kcal: 300, protein_g: 15, carbs_g: 22, fat_g: 16, fiber_g: 0, prep_note_bn: 'স্বাভাবিক', prep_note_en: 'Standard', alternatives: [], traffic_status: 'GREEN' }
              ]
            }
          ]
        }]
      },
      r4Protocol: {
        ...baseDraft,
        hydration: {
          ...baseDraft.hydration,
          baseline_fluid_target_ml: 800,
          total_scheduled_ml: 800 // 800mL + 500mL dietary milk = 1300mL > 1200mL ceiling!
        },
        exercise: {
          ...baseDraft.exercise,
          items: [{
            ...baseDraft.exercise.items[0],
            id: 'ex_structured_false',
            title_en: 'Post-meal walk with blood sugar monitoring instructions',
            monitoring_instructions_en: 'Contains glucose keyword in unrelated sentence',
            hypoglycemia_rescue_precaution_verified: false
          }]
        },
        supplements: [
          {
            id: 'sup_unknown',
            generic_nutrient: 'Multivitamin Proprietary Blend',
            chemical_form: 'Proprietary Blend',
            brand_verification_status: 'catalog_unverified' as const,
            indication_en: 'Support',
            indication_bn: 'সহায়তা',
            evidence_category: 'evidence_based' as const,
            total_compound_dose: 'UNKNOWN',
            is_dose_unknown: true,
            frequency: 'once_daily' as const,
            administration_time: '12:00 PM',
            relationship_to_food: 'with_lunch' as const,
            monitoring_parameters: [],
            contraindications: [],
            known_interactions: [],
            approval_status: 'clinician_approved' as const,
            source: 'clinician_manual_entry' as const
          },
          {
            id: 'sup_mg_toddler',
            generic_nutrient: 'Magnesium Oxide',
            chemical_form: 'Oxide',
            brand_verification_status: 'catalog_unverified' as const,
            indication_en: 'Regularity',
            indication_bn: 'সাপ্লিমেন্ট',
            evidence_category: 'evidence_based' as const,
            elemental_dose_numeric: 90, // >65mg pediatric age-3 UL!
            elemental_dose_unit: 'mg',
            total_compound_dose: '90 mg',
            frequency: 'once_daily' as const,
            administration_time: '10:00 AM, 22:30', // 2nd timing collides with bedtime Levo (22:00)!
            relationship_to_food: 'before_bed' as const,
            monitoring_parameters: [],
            contraindications: [],
            known_interactions: [],
            approval_status: 'clinician_approved' as const,
            source: 'clinician_manual_entry' as const
          }
        ]
      },
      isDietPlanDirty: true
    });

    assert.equal(gateUnknownAndPediatric.blocks_release, true);
    assert.ok(!gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_LEVO_MEAL_COLLISION'), 'Bedtime Levothyroxine + 08:00 AM Breakfast is 10h apart — must NOT false trigger');
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_LEVO_MINERAL_SUPPLEMENT_COLLISION'), 'Second Magnesium dose at 22:30 must collide with 22:00 Levothyroxine');
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_SUPP_UNKNOWN_ELEMENTAL_DOSE'));
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_SUPP_UL_MAGNESIUM'), '90mg Mg exceeds toddler age-3 UL (65mg)');
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_INSULIN_EXERCISE_HYPO_RISK'), 'Structured false flag must override keyword match');
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_FLUID_TOTAL_UNVERIFIED'), 'Unmeasured milk mass is not fluid volume; unverified total remains blocked');
    assert.ok(gateUnknownAndPediatric.findings.some(f => f.code === 'CROSS_DIET_DIRTY_STATE'));
  });

  it('5. E07: Repeated recipe ingredients respect max_portion_g sum, mutual exclusivity holds, and clean trailing tx markers do not roll back committed data', () => {
    const patient = makePatient({ id: 'pat_e07', current_visit_id: 'vis_e07' });
    const r5c = buildR5NutritionAdjustmentContract({ patient, r5Pathways: { selected_pathways: [] }, r5Medications: [] });
    const baseRule = buildFlexiblePrescriptionDraft({ patient, visitId: 'vis_e07', mode: 'flexible', r5_contract: r5c });

    const foodA = R8_BASELINE_FOODS[0];
    const foodB = R8_BASELINE_FOODS[1] || R8_BASELINE_FOODS[0];
    const rules = [
      {
        ...baseRule.meal_rules[0],
        authorized_options: [
          {
            food_id: foodA.id,
            name_bn: foodA.name_bn,
            name_en: foodA.name_en,
            food_group_key: 'staple' as const,
            mutually_exclusive_group: 'excl_staple_group',
            raw_weight_g: 60,
            max_portion_g: 80,
            household_portion_bn: '১টি',
            household_portion_en: '1 serving',
            traffic_status: 'GREEN' as const
          },
          {
            food_id: foodB.id,
            name_bn: foodB.name_bn,
            name_en: foodB.name_en,
            food_group_key: 'staple' as const,
            mutually_exclusive_group: 'excl_staple_group',
            raw_weight_g: 60,
            max_portion_g: 80,
            household_portion_bn: '১টি',
            household_portion_en: '1 serving',
            traffic_status: 'GREEN' as const
          }
        ]
      }
    ];
    const ctxSig = computeFlexibleClinicalContextSignature({ patient, r5_contract: r5c });
    const flexSnap = {
      ...baseRule,
      status: 'approved' as const,
      is_approved: true,
      approved_by: 'Dr. Test',
      clinical_context_signature: ctxSig,
      meal_rules: rules
    };
    flexSnap.selection_fingerprint = computeFlexibleSnapshotContentFingerprint(flexSnap);

    // Repeated same ingredient exceeding max_portion_g in sum (50g + 50g = 100g > 80g max)
    const repeatedSumRec: R9PatientRecipeRecord = {
      history_id: 'hist_e07_sum',
      patient_id: patient.id,
      visit_id: 'vis_e07',
      plan_id: 'no_plan',
      plan_version: 0,
      source_diet_signature: 'no_plan',
      linked_meal_id: rules[0].meal_slot,
      flexible_prescription_id: flexSnap.prescription_id,
      flexible_prescription_version: flexSnap.version,
      flexible_selection_fingerprint: flexSnap.selection_fingerprint,
      clinical_context_signature: ctxSig,
      allocation_mode: 'add_additional_recipe',
      allocation_ledger: [],
      recipe: {
        ...ALL_REVIEWED_BD_RECIPES[0],
        servings: 1,
        ingredients: [
          { food_id: foodA.id, raw_weight_g: 50 },
          { food_id: foodA.id, raw_weight_g: 50 }
        ]
      },
      recipe_version: 1,
      origin: 'standard_library',
      include_in_patient_report: true,
      prescribed_servings: 1,
      status: 'approved',
      is_approved: true,
      approved_by: 'Dr. Test',
      approved_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const sumAuth = validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: repeatedSumRec,
      patient,
      visitId: 'vis_e07',
      flexiblePrescription: flexSnap,
      r5Contract: r5c
    });
    assert.equal(sumAuth.ok, false, 'Repeated identical ingredient summing > max_portion_g must be rejected');

    // Mutually exclusive foods combined in one recipe
    if (foodA.id !== foodB.id) {
      const mutexRec: R9PatientRecipeRecord = {
        ...repeatedSumRec,
        history_id: 'hist_e07_mutex',
        recipe: {
          ...repeatedSumRec.recipe,
          ingredients: [
            { food_id: foodA.id, raw_weight_g: 40 },
            { food_id: foodB.id, raw_weight_g: 40 }
          ]
        }
      };
      const mutexAuth = validatePatientRecipeAuthorization({
        mode: 'report_projection',
        record: mutexRec,
        patient,
        visitId: 'vis_e07',
        flexiblePrescription: flexSnap,
        r5Contract: r5c
      });
      assert.equal(mutexAuth.ok, false, 'Combining mutually exclusive group options in one recipe must be rejected');
    }

    // Stale journal cleanup after verified commit must NOT destroy already-committed storage data
    const storage = createMemoryStorage();
    const committedHist = [repeatedSumRec];
    storage.setItem(RECIPE_HISTORY_STORAGE_KEY, committedHist);
    storage.setItem(PENDING_RECIPE_TX_KEY, {
      tx_id: 'tx_stale_cleanup',
      patient_id: patient.id,
      visit_id: 'vis_e07',
      status: 'prepared',
      plan_key: getWeeklyPlanStorageKey(patient.id, 'vis_e07', 'ws_auto'),
      history_key: RECIPE_HISTORY_STORAGE_KEY,
      before: { plan: null, history: [] },
      after: { plan: null, history: committedHist },
      created_at: new Date().toISOString()
    });
    const rec = recoverPendingRecipeTransaction(storage, patient.id, 'vis_e07');
    assert.equal(rec.recovered, true);
    assert.equal(storage.getItem(PENDING_RECIPE_TX_KEY), null);
    assert.equal((storage.getItem<R9PatientRecipeRecord[]>(RECIPE_HISTORY_STORAGE_KEY) || []).length, 1, 'Already-committed data must be preserved when only marker cleanup remained');
  });

  it('6. D01 / F05: Unresolved mandatory clinical review blocks release, context drift invalidates resolution, and acknowledgment never overrides HARD_STOP', () => {
    const ppiPatient = makePatient({
      selected_conditions: ['gerd_reflux_esophagitis'],
      medication_records: [
        {
          id: 'med_ppi',
          generic_name: 'Omeprazole',
          route: 'oral',
          administration_times: ['07:00'],
          relationship_to_meals: 'before_meal_empty_stomach',
          is_timing_unknown: false,
          status: 'active',
          verification_status: 'clinician_verified',
          prescribed_dose: '20',
          dose_unit: 'mg',
          frequency: 'Once daily',
          is_prn: false,
          rule_coverage: 'fully_covered',
          source: 'clinician_entry'
        } as any
      ]
    });
    const baseProto = generateAutomaticProtocolDraft(ppiPatient);
    const protoWithCalCarb = {
      ...baseProto,
      supplements: [
        {
          id: 'supp_cal_carb',
          generic_nutrient: 'Calcium Carbonate',
          chemical_form: 'carbonate',
          brand_verification_status: 'generic_prescription_only' as const,
          indication_en: 'Bone',
          indication_bn: 'হাড়',
          evidence_category: 'clinical_guideline' as const,
          total_compound_dose: '500 mg',
          elemental_dose_numeric: 500,
          elemental_dose_unit: 'mg',
          frequency: 'once_daily' as const,
          administration_time: '12:00',
          relationship_to_food: 'with_lunch' as const,
          monitoring_parameters: [],
          contraindications: [],
          known_interactions: [],
          approval_status: 'clinician_approved' as const,
          source: 'clinician_manual_entry' as const
        }
      ]
    };

    const gateUnresolved = evaluateCrossProtocolSafetyGate({
      patient: ppiPatient,
      r4Protocol: protoWithCalCarb,
      contextFingerprint: 'fp_v1'
    });
    assert.equal(gateUnresolved.blocks_release, true, 'Unresolved CLINICAL_REVIEW_REQUIRED must block release');
    assert.equal(gateUnresolved.unresolved_mandatory_reviews.length, 1);
    assert.equal(gateUnresolved.unresolved_mandatory_reviews[0].navigation_target?.tab, 'assessment');

    // Resolving with matching contextFingerprint unblocks
    const gateResolved = evaluateCrossProtocolSafetyGate({
      patient: ppiPatient,
      r4Protocol: protoWithCalCarb,
      contextFingerprint: 'fp_v1',
      clinicalReviewResolutions: [
        {
          finding_id: gateUnresolved.unresolved_mandatory_reviews[0].finding_id!,
          code: 'CROSS_PPI_CALCIUM_CARBONATE_REVIEW',
          clinical_reason: 'PPI + Calcium Carbonate',
          affected_components: ['medication_meal_timing'],
          clinician_decision: 'acknowledged_and_mitigated',
          resolution_rationale: 'Switched to post-meal monitoring / calcium citrate alternative discussed.',
          clinician_id: 'dr_farhana',
          resolved_at: '2026-12-06T09:00:00Z',
          context_fingerprint: 'fp_v1'
        }
      ]
    });
    assert.equal(gateResolved.blocks_release, false, 'Valid resolution matching context_fingerprint unblocks release');

    // Context drift invalidates prior review resolution
    const gateDrifted = evaluateCrossProtocolSafetyGate({
      patient: ppiPatient,
      r4Protocol: protoWithCalCarb,
      contextFingerprint: 'fp_v2',
      clinicalReviewResolutions: gateResolved.resolved_reviews
    });
    assert.equal(gateDrifted.blocks_release, true, 'Clinical context drift must invalidate prior review resolution');

    // Resolution acknowledgment NEVER overrides a true HARD_STOP (dirty diet plan)
    const gateHardStop = evaluateCrossProtocolSafetyGate({
      patient: ppiPatient,
      r4Protocol: protoWithCalCarb,
      isDietPlanDirty: true,
      contextFingerprint: 'fp_v1',
      clinicalReviewResolutions: [
        ...gateResolved.resolved_reviews,
        {
          finding_id: 'CROSS_DIET_DIRTY_STATE_2',
          code: 'CROSS_DIET_DIRTY_STATE',
          clinical_reason: 'Dirty diet',
          affected_components: ['module_governance'],
          clinician_decision: 'clinically_justified_override',
          resolution_rationale: 'Attempt override',
          clinician_id: 'dr_farhana',
          resolved_at: '2026-12-06T09:00:00Z',
          context_fingerprint: 'fp_v1'
        }
      ]
    });
    assert.equal(gateHardStop.blocks_release, true, 'Review acknowledgment must never override HARD_STOP');
  });
});
