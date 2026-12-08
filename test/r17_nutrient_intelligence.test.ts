import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../src/types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../src/types/r5Systems';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { createEmptyLongitudinalRecord, createProvenanceObservation } from '../src/engine/r10/longitudinalFoundation';
import { evaluateClinicalUncertainty } from '../src/engine/r16/uncertaintyEngine';
import { buildClinicalDependencyGraph } from '../src/engine/r17/clinicalDependencyGraph';
import { evaluateNutrientPriorities, validatePriorityOverride } from '../src/engine/r17/nutrientPriorityEngine';
import { evaluateNutrientInteractions } from '../src/engine/r17/nutrientInteractionEngine';
import {
  evaluateFoodMatrixProfile,
  evaluateWeeklyPlanFoodMatrix,
  getCanonicalFoodDatabaseStats,
} from '../src/engine/r17/foodMatrixEngine';
import {
  buildR17IntegratedNutritionContract,
  buildR17TemporalHandoverReference,
  buildR17ToR18OptimizationHandover,
  buildR17ToR19AssessmentReadiness,
  loadR17DecisionsState,
  saveR17DecisionsState,
} from '../src/engine/r17/r17IntegrationEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r17_1',
    name: 'Synthetic R17 Patient',
    age: 42,
    gender: 'female',
    visit_date: '2026-12-07',
    current_visit_id: 'vis_r17_1',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 64,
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
    feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
    gut_profile: {
      bloating: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux_hypoacidity: false,
      food_intolerances: [],
      agni_type: 'samagni',
      energy_score: 7,
    } as any,
    labs: { lab_flags: [], reported_egfr: 92, fasting_glucose: 120, hba1c: 6.9 },
    calculated: {
      bmr: 1320,
      tdee: 1584,
      target_calories: 1584,
      target_protein_g: 70,
      target_carbs_g: 175,
      target_fat_g: 52,
      bmi: 25.0,
      bmi_category_en: 'Normal',
      bmi_category_bn: 'স্বাভাবিক',
      ideal_body_weight_kg: 55,
    } as any,
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R17 — Advanced Nutrient Intelligence (U36–U39 & Integration)', () => {
  it('Checks 6–8: Confirmed deficiency vs symptom-only suspicion, null missing target preservation, and estimated vs verified intake', () => {
    const symptomOnlyPt = makePatient({
      gut_profile: {
        bloating: 'mild',
        bowel_frequency: 'normal',
        stool_type: 'type_4',
        acid_reflux_hypoacidity: false,
        food_intolerances: [],
        agni_type: 'samagni',
        energy_score: 3, // Fatigue symptom WITHOUT lab ferritin/Hb deficiency
      } as any,
      calculated: {
        bmr: 1320,
        tdee: 1584,
        target_calories: undefined as any, // Missing target
        target_protein_g: 70,
        target_carbs_g: 175,
        target_fat_g: 52,
        bmi: 25,
        bmi_category_en: 'Normal',
        bmi_category_bn: 'স্বাভাবিক',
        ideal_body_weight_kg: 55,
      } as any,
    });
    const priSymptom = evaluateNutrientPriorities({ patient: symptomOnlyPt, visitId: 'vis_r17_1' });
    const ironRec = priSymptom.records.find(r => r.nutrient_id === 'iron')!;
    const energyRec = priSymptom.records.find(r => r.nutrient_id === 'energy_kcal')!;
    assert.notEqual(ironRec.priority_category, 'confirmed_deficiency_priority');
    assert.equal(ironRec.priority_category, 'monitoring_required');
    assert.equal(energyRec.applicable_target, null);
    assert.equal(energyRec.priority_category, 'insufficient_information');

    // Verified lab ferritin < 15 => confirmed_deficiency_priority
    const verifiedDefPt = makePatient({
      labs: {
        lab_flags: [],
        structured_entries: {
          ferritin: {
            marker_id: 'ferritin',
            value: 9,
            unit: 'ng/mL',
            verification_status: 'clinician_verified',
            collection_date: '2026-12-06',
          },
        },
      } as any,
    });
    const priDef = evaluateNutrientPriorities({ patient: verifiedDefPt, visitId: 'vis_r17_1' });
    assert.equal(priDef.records.find(r => r.nutrient_id === 'iron')?.priority_category, 'confirmed_deficiency_priority');

    // Estimated nutrient value not treated as verified
    const plan = generateWeeklyDietPlan(
      verifiedDefPt,
      ALL_FOODS,
      resolveConflicts(ALL_FOODS, verifiedDefPt.selected_conditions, [], [], [], [], 1)
    );
    const unc = evaluateClinicalUncertainty({ patient: verifiedDefPt, visitId: 'vis_r17_1', weeklyDietPlan: plan, foodPool: ALL_FOODS });
    const kPriority = evaluateNutrientPriorities({
      patient: verifiedDefPt,
      visitId: 'vis_r17_1',
      weeklyDietPlan: plan,
      uncertaintyAssessment: unc,
    }).records.find(r => r.nutrient_id === 'potassium')!;
    assert.notEqual(kPriority.intake_provenance, 'measured_only');
  });

  it('Checks 9–10 & 17: Same-count medication change, same-count longitudinal correction, and dependency cycle prevention', () => {
    const medA: R5MedicationRecord = {
      id: 'm1',
      generic_name: 'Metformin',
      medication_name: 'Metformin',
      dose: '500mg',
      frequency: 'OD',
      timing: '08:00',
      relationship_to_meals: 'with_meal',
      administration_times: ['08:00'],
      status: 'active',
    } as any;
    const pt1 = makePatient({ medication_records: [medA] as any });
    const long1 = createEmptyLongitudinalRecord(pt1.id);
    long1.observations.push(
      createProvenanceObservation({
        observation_id: 'obs_1',
        patient_id: pt1.id,
        visit_id: 'vis_r17_1',
        domain: 'metabolic_glycemic',
        metric_key: 'fasting_glucose',
        label_en: 'Fasting Glucose',
        label_bn: 'ফাস্টিং গ্লুকোজ',
        value: 130,
        unit: 'mg/dL',
        observation_date: '2026-12-01',
        source: 'clinician_measured',
        author_identity: 'Dr. Rahman',
      })
    );

    const g1 = buildClinicalDependencyGraph({
      patient: pt1,
      visitId: 'vis_r17_1',
      medications: [medA],
      longitudinalRecord: long1,
    });

    // Same count (1 med, 1 observation) but different medication timing/dose & corrected observation value
    const medB: R5MedicationRecord = {
      ...medA,
      generic_name: 'Glimepiride',
      medication_name: 'Glimepiride',
      dose: '2mg',
      timing: '07:30',
      relationship_to_meals: 'before_meal',
      administration_times: ['07:30'],
    } as any;
    const long2 = createEmptyLongitudinalRecord(pt1.id);
    long2.observations.push(
      createProvenanceObservation({
        observation_id: 'obs_1',
        patient_id: pt1.id,
        visit_id: 'vis_r17_1',
        domain: 'metabolic_glycemic',
        metric_key: 'fasting_glucose',
        label_en: 'Fasting Glucose',
        label_bn: 'ফাস্টিং গ্লুকোজ',
        value: 64,
        unit: 'mg/dL',
        observation_date: '2026-12-01',
        source: 'clinician_measured',
        author_identity: 'Dr. Rahman',
      })
    );

    const cycleEdge = {
      edge_id: 'edge:cycle_guard_test',
      source_id: 'target:intervention',
      destination_id: 'target:meal_timing',
      relationship_type: 'biological_hypothesis' as const,
      applicability_condition_en: 'Synthetic cycle test',
      applicability_condition_bn: 'সাইকেল পরীক্ষা',
      evidence_reference: 'Test',
      verification_status: 'exploratory_hypothesis' as const,
      clinical_impact: 'uncertain' as const,
      required_reassessment_action: ['meal_timing_and_cho' as const],
    };

    const g2 = buildClinicalDependencyGraph({
      patient: makePatient({ medication_records: [medB] as any }),
      visitId: 'vis_r17_1',
      medications: [medB],
      longitudinalRecord: long2,
      previousSignature: g1.snapshot_signature,
      extraEdgesForCycleCheck: [cycleEdge],
    });

    assert.ok(g2.reassessment_triggers.some(t => t.changed_domain === 'medication_content'));
    assert.ok(g2.reassessment_triggers.some(t => t.changed_domain === 'longitudinal_observation'));
    assert.ok(g2.reassessment_triggers.every(t => t.auto_mutates_prescription === false));
    assert.ok(g2.cycle_prevented_count >= 1);
  });

  it('Checks 11–14: Warfarin+VitK, Iron meal-combinations, cumulative supplement UL & unverified interaction guard', () => {
    const pt = makePatient({ selected_conditions: ['t2d_ir', 'iron_deficiency_anemia' as any] });
    const meds: R5MedicationRecord[] = [
      { id: 'w1', generic_name: 'Warfarin', status: 'active' } as any,
      { id: 's1', generic_name: 'Atorvastatin', status: 'active' } as any,
    ];
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.supplements = [
      {
        id: 'sup_mg_1',
        generic_nutrient: 'Magnesium',
        chemical_form: 'Glycinate',
        brand_verification_status: 'verified_bd_market',
        indication_en: 'Test',
        indication_bn: 'টেস্ট',
        evidence_category: 'B',
        total_compound_dose: '250mg',
        elemental_dose_numeric: 250,
        elemental_dose_unit: 'mg',
        frequency: 'OD',
        administration_time: '21:00',
        relationship_to_food: 'with_meal',
        monitoring_parameters: [],
        contraindications: [],
        known_interactions: [],
        approval_status: 'clinician_approved',
        source: 'clinician_manual_entry',
        ingredients: [{ nutrient: 'Magnesium', form: 'Glycinate', elemental_dose: 250, unit: 'mg' }],
      } as any,
      {
        id: 'sup_mg_2',
        generic_nutrient: 'Magnesium',
        chemical_form: 'Oxide',
        brand_verification_status: 'verified_bd_market',
        indication_en: 'Test',
        indication_bn: 'টেস্ট',
        evidence_category: 'B',
        total_compound_dose: '200mg',
        elemental_dose_numeric: 200,
        elemental_dose_unit: 'mg',
        frequency: 'OD',
        administration_time: '09:00',
        relationship_to_food: 'with_meal',
        monitoring_parameters: [],
        contraindications: [],
        known_interactions: [],
        approval_status: 'clinician_approved',
        source: 'clinician_manual_entry',
        ingredients: [{ nutrient: 'Magnesium', form: 'Oxide', elemental_dose: 200, unit: 'mg' }],
      } as any,
    ];

    const interactions = evaluateNutrientInteractions({ patient: pt, medications: meds, r4Protocol: r4 });
    assert.ok(interactions.some(i => i.interaction_id === 'INT_R17_WARFARIN_VITK'));
    assert.ok(interactions.some(i => i.interaction_id === 'INT_R17_FE_VITC'));
    assert.ok(interactions.some(i => i.interaction_id === 'INT_R17_CUMULATIVE_MINERAL_UL'));
    const statinUnverified = interactions.find(i => i.interaction_id === 'INT_R17_STATIN_COQ10_EXPLORATORY')!;
    assert.equal(statinUnverified.evidence_verified, false);
    assert.equal(statinUnverified.action_classification, 'informational');
    assert.ok(interactions.every(i => i.causes_food_exclusion === false));
  });

  it('Checks 15–16: Food matrix whole vs refined/liquid vs missing food metadata without altering FCTB nutrients', () => {
    const stats = getCanonicalFoodDatabaseStats(ALL_FOODS);
    assert.equal(stats.total_foods, ALL_FOODS.length);
    assert.ok(stats.baseline_bangladesh_foods >= 381);

    const redRice = ALL_FOODS.find(f => f.id === 'f_01_0002')!;
    const whiteRice = ALL_FOODS.find(f => f.id === 'f_01_0001')!;
    const mRed = evaluateFoodMatrixProfile(redRice);
    const mWhite = evaluateFoodMatrixProfile(whiteRice);
    assert.equal(mRed.whole_food_structure, 'whole_intact_food');
    assert.equal(mWhite.processing_level, 'refined_milled');

    const pt = makePatient();
    const dummyPlan: WeeklyDietPlan = {
      patient_id: pt.id,
      visit_id: 'vis_r17_1',
      workspace_id: 'ws_auto',
      status: 'draft',
      is_approved: false,
      days: [
        {
          day_number: 1,
          day_name_en: 'Day 1',
          day_name_bn: 'দিন ১',
          meals: [
            {
              id: 'm_1',
              meal_type: 'lunch',
              title_en: 'Lunch',
              title_bn: 'দুপুরের খাবার',
              target_time: '13:30',
              items: [
                {
                  id: 'it_missing',
                  food_id: 'nonexistent_food_id',
                  food_name_en: 'Unknown Item',
                  food_name_bn: 'অজানা',
                  category: 'other',
                  raw_weight_g: 50,
                  kcal: 0,
                  protein_g: 0,
                  carbs_g: 0,
                  fat_g: 0,
                } as any,
              ],
            } as any,
          ],
          summary: { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 } as any,
        } as any,
      ],
    } as any;
    const mealEvals = evaluateWeeklyPlanFoodMatrix({ patient: pt, weeklyDietPlan: dummyPlan, foods: ALL_FOODS });
    assert.equal(mealEvals[0].item_profiles[0].profile.matrix_data_status, 'missing_matrix_metadata');
  });

  it('Checks 18–20 & 23–25: Cross-patient/visit isolation, hard-constraint override rejection, locked foods, R18/R19/R21 handovers & standalone Flexible', () => {
    const storeMap = new Map<string, string>();
    const storage = {
      getItem: <T = any>(k: string): T | null => (storeMap.has(k) ? JSON.parse(storeMap.get(k)!) : null),
      setItem: (k: string, v: any): boolean => {
        storeMap.set(k, JSON.stringify(v));
        return true;
      },
    };

    const ptA = makePatient({ id: 'pt_A', current_visit_id: 'vis_A1' });
    const r5CKD: R5NutritionAdjustmentContract = {
      nutrient_constraints: {
        potassium_mg_max: 2000,
        potassium_mg_max_provenance: 'clinician_approved',
        phosphorus_mg_max: 800,
        phosphorus_mg_max_provenance: 'clinician_approved',
        sodium_mg_max: 2000,
        sodium_mg_max_provenance: 'clinician_approved',
        carbohydrate_consistency_required: false,
      },
    } as any;
    const planA = generateWeeklyDietPlan(ptA, ALL_FOODS, resolveConflicts(ALL_FOODS, ptA.selected_conditions, [], [], [], [], 1));
    planA.days[0].meals[0].items[0].is_locked = true;

    const r4Clean = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(ptA), 'Dr. Rahman', ['supplements']);
    const contractA = buildR17IntegratedNutritionContract({
      patient: ptA,
      visitId: 'vis_A1',
      r5Contract: r5CKD,
      r4Protocol: r4Clean,
      weeklyDietPlan: planA,
      foods: ALL_FOODS,
    });

    // Hard-constraint override rejection
    const kRec = contractA.nutrient_priorities.records.find(r => r.nutrient_id === 'potassium')!;
    const blockedOverride = validatePriorityOverride(kRec, 'routine_nutritional_adequacy', 'Try relaxing K+', 'Dr. Rahman');
    assert.equal(blockedOverride.ok, false);

    // Cross-patient & cross-visit isolation
    saveR17DecisionsState(
      {
        schema_version: 1,
        patient_id: 'pt_A',
        visit_id: 'vis_A1',
        priority_overrides: {},
        conflict_resolutions: {
          c1: { clinician_id: 'Dr. Rahman', rationale: 'Approved', resolved_at: '2026-12-07T00:00:00Z', status: 'clinician_reconciled' },
        },
        acknowledged_reassessment_ids: [],
        review_history: [],
        updated_at: '2026-12-07T00:00:00Z',
      },
      storage
    );
    const loadedOtherVisit = loadR17DecisionsState('pt_A', 'vis_A2', storage);
    const loadedOtherPt = loadR17DecisionsState('pt_B', 'vis_A1', storage);
    assert.equal(Object.keys(loadedOtherVisit.state.conflict_resolutions).length, 0);
    assert.equal(Object.keys(loadedOtherPt.state.conflict_resolutions).length, 0);

    // R18, R19, R21 handovers & locked food preservation
    const r18 = buildR17ToR18OptimizationHandover({ contract: contractA, patient: ptA, weeklyDietPlan: planA, foods: ALL_FOODS });
    assert.equal(r18.handover_version, 'r17_to_r18.v1');
    assert.ok(r18.locked_prescription_components.length >= 1);
    assert.ok(JSON.stringify(r18).includes('POTASSIUM') || r18.protected_hard_constraints.some(s => s.includes('potassium')));
    const r19 = buildR17ToR19AssessmentReadiness(contractA);
    assert.equal(r19.patient_id, 'pt_A');
    const r21 = buildR17TemporalHandoverReference(contractA);
    assert.equal(r21.causal_inference_prohibited, true);

    // Standalone Flexible Prescription compatibility (no weeklyDietPlan)
    const flexContract = buildR17IntegratedNutritionContract({
      patient: ptA,
      visitId: 'vis_A_flex',
      weeklyDietPlan: null,
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    assert.equal(flexContract.contract_version, 'r17.v1');
    assert.equal(flexContract.meal_matrix_evaluations.length, 0);
  });

  it('Stage 0 Entry Gate (S01–S04): Constraint auth metadata, Hb-only non-iron-deficiency, stale/missing conflict guard & pre-opt feasibility', () => {
    // S01: Non-renal protein_g_per_kg must NOT become a maximum protein ceiling
    const ptNonRenal = makePatient({ selected_conditions: ['t2d_ir'], weight_kg: 60 });
    const r5NonRenal: R5NutritionAdjustmentContract = {
      nutrient_constraints: { protein_g_per_kg: 1.2, carbohydrate_consistency_required: true },
    } as any;
    const r4Safe = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(ptNonRenal), 'Dr. Rahman', ['supplements']);
    const cNonRenal = buildR17IntegratedNutritionContract({
      patient: ptNonRenal,
      visitId: 'vis_s01',
      r5Contract: r5NonRenal,
      r4Protocol: r4Safe,
      foods: ALL_FOODS,
    });
    const hNonRenal = buildR17ToR18OptimizationHandover({ contract: cNonRenal, patient: ptNonRenal, foods: ALL_FOODS });
    assert.equal(hNonRenal.authorized_nutrient_ranges.protein.max, null);
    assert.equal(hNonRenal.authorized_nutrient_ranges.protein.target, 72);
    assert.equal(hNonRenal.authorized_nutrient_ranges.protein.authorization_kind, 'authorized_target_or_range');

    // S02: Low Hb alone does NOT establish confirmed iron deficiency
    const ptLowHbOnly = makePatient({
      labs: { lab_flags: [], hemoglobin: 9.8 } as any,
    });
    const priHb = evaluateNutrientPriorities({ patient: ptLowHbOnly, visitId: 'vis_s02' });
    const ironHb = priHb.records.find(r => r.nutrient_id === 'iron')!;
    assert.notEqual(ironHb.priority_category, 'confirmed_deficiency_priority');
    assert.equal(ironHb.deficiency_classification, 'anemia_of_unresolved_cause');

    // S03: Stale fingerprint invalidates conflict resolution, and generic rationale cannot resolve missing_information
    const ptCkd = makePatient({ selected_conditions: ['t2d_ir', 'ckd_stage_1_3b'] });
    const cMissingK = buildR17IntegratedNutritionContract({
      patient: ptCkd,
      visitId: 'vis_s03',
      r4Protocol: r4Safe,
      decisionsState: {
        schema_version: 1,
        patient_id: ptCkd.id,
        visit_id: 'vis_s03',
        priority_overrides: {},
        conflict_resolutions: {
          R17_CONFLICT_T2D_CKD: {
            clinician_id: 'Dr. Rahman',
            rationale: 'Generic dismissal without K+ data',
            resolved_at: '2026-12-07T00:00:00Z',
            status: 'clinician_reconciled',
            patient_id: ptCkd.id,
            visit_id: 'vis_s03',
            workspace_id: 'ws_auto',
            context_fingerprint: 'stale_fp_old',
          },
        },
        acknowledged_reassessment_ids: [],
        review_history: [],
        updated_at: '2026-12-07T00:00:00Z',
      },
      foods: ALL_FOODS,
    });
    const ckdConflict = cMissingK.clinical_conflicts.conflicts.find(c => c.conflict_id === 'R17_CONFLICT_T2D_CKD')!;
    assert.equal(ckdConflict.stale_reconciliation_invalidated, true);
    assert.equal(ckdConflict.resolution_status, 'unresolved_review_required');

    // S04: Pre-optimization R17 contract never returns feasible_verified
    assert.notEqual(cNonRenal.feasibility_status, 'feasible_verified');
    assert.ok(
      ['constraints_ready_for_optimization', 'feasible_with_monitoring', 'unresolved_review_required'].includes(
        cNonRenal.feasibility_status
      )
    );
  });
});
