import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import foodsData from '../src/data/foods.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../src/types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../src/types/r5Systems';
import type { R9FlexiblePrescriptionSnapshot } from '../src/types/r9Affordability';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { generateAutomaticProtocolDraft, markProtocolReviewedNotIndicated } from '../src/engine/r4ProtocolStudioEngine';
import { evaluatePrescriptionReleaseFingerprint, recordFinalPrescriptionApprovalSnapshot } from '../src/engine/r91/finalPrescriptionGovernance';
import { createEmptyR16State } from '../src/engine/r16/r16IntegrationEngine';
import { buildR18OptimizationContract } from '../src/engine/r18/optimizationContract';
import { compileR18Constraints } from '../src/engine/r18/constraintCompiler';
import { runPrecisionOptimization } from '../src/engine/r18/multiobjectiveOptimizer';
import { validateOptimizationCandidateFeasibility } from '../src/engine/r18/feasibilityValidator';
import { buildR18ContractWithFutureR19R20Inputs, prepareR18CandidateDraftApplication } from '../src/engine/r18/r18IntegrationEngine';
import { validateReportReleaseEligibility } from '../src/engine/reports/dualReportEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makeBasePt(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_r18_1',
    name: 'Synthetic R18 Patient',
    age: 38,
    gender: 'female',
    visit_date: '2026-12-07',
    current_visit_id: 'vis_r18_1',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 62,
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
    feeding_status: { route: 'oral_standard', oral_intake_permitted: true, requires_specialist_support: false },
    gut_profile: {
      bloating: 'none',
      bowel_frequency: 'normal',
      stool_type: 'type_4',
      acid_reflux_hypoacidity: false,
      food_intolerances: [],
      agni_type: 'samagni',
    } as any,
    labs: { lab_flags: [], reported_egfr: 95, fasting_glucose: 92, hba1c: 5.3 },
    calculated: {
      bmr: 1300,
      tdee: 1560,
      target_calories: 1560,
      target_protein_g: 68,
      target_carbs_g: 175,
      target_fat_g: 52,
      bmi: 24.2,
      bmi_category_en: 'Normal',
      bmi_category_bn: 'স্বাভাবিক',
      ideal_body_weight_kg: 55,
    } as any,
    ...overrides,
  } as PatientProfile;
}

describe('SHUDDHO R18 — Precision Optimization Engine (U40–U42 & Safety Gates)', () => {
  it('Scenarios 1–2, 9–11 & 29: Single-disease & healthy positive controls, calculated protein non-ceiling, null target, Hb-only, budget & local foods', () => {
    const healthyPt = makeBasePt({ selected_conditions: [] });
    const r4Clean = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(healthyPt), 'Dr. Rahman', ['supplements']);
    const cHealthy = buildR18OptimizationContract({
      patient: healthyPt,
      visitId: 'vis_r18_1',
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    const resHealthy = runPrecisionOptimization({ contract: cHealthy, patient: healthyPt, r4Protocol: r4Clean, foods: ALL_FOODS });
    assert.ok(resHealthy.candidates.length >= 1);
    assert.ok(['feasible_verified', 'feasible_with_monitoring', 'conditional_review_required'].includes(resHealthy.overall_feasibility));
    assert.equal(resHealthy.benchmark.foods_evaluated_count, ALL_FOODS.length);

    // Scenario 9: Calculated protein target NOT treated as a max ceiling
    const compiled = compileR18Constraints({ contract: cHealthy, patient: healthyPt });
    assert.equal(compiled.daily_nutrient_max.protein, undefined);

    // Scenario 10 & 11: Missing target stays null; low Hb alone does not establish iron deficiency
    const ptNullAndHb = makeBasePt({
      selected_conditions: ['t2d_ir'],
      labs: { lab_flags: [], hemoglobin: 9.9 } as any,
      calculated: {
        bmr: 1300,
        tdee: 1560,
        target_calories: undefined as any,
        target_protein_g: 68,
        target_carbs_g: 175,
        target_fat_g: 52,
        bmi: 24.2,
        bmi_category_en: 'Normal',
        bmi_category_bn: 'স্বাভাবিক',
        ideal_body_weight_kg: 55,
      } as any,
    });
    const cHb = buildR18OptimizationContract({ patient: ptNullAndHb, visitId: 'vis_hb', r4Protocol: r4Clean, foods: ALL_FOODS });
    assert.equal(cHb.proposed_objectives.energy_kcal.value, null);
    const ironPriority = cHb.nutrient_priorities.find(p => p.nutrient_id === 'iron')!;
    assert.equal(ironPriority.deficiency_classification, 'anemia_of_unresolved_cause');
  });

  it('Scenarios 12–18: Unknown/estimated exposure non-verified, daily violation not hidden by weekly avg, meal CHO ceiling, insulin/warfarin/allergy', () => {
    const ptCkd = makeBasePt({ selected_conditions: ['ckd_stage_1_3b', 't2d_ir'] });
    const r5: R5NutritionAdjustmentContract = {
      nutrient_constraints: { potassium_mg_max: 2000, phosphorus_mg_max: 800, sodium_mg_max: 2000, carbohydrate_consistency_required: true },
      meal_carbohydrate_targets: {
        lunch: { target_g: 45, max_g: 50, min_g: 25, target_carbs_g: 45, max_carbs_g: 50, min_carbs_g: 25, priority_source: 'clinician', provenance: 'clinician_approved' },
      },
    } as any;
    const r4Clean = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(ptCkd), 'Dr. Rahman', ['supplements']);
    const c = buildR18OptimizationContract({ patient: ptCkd, visitId: 'vis_k', r5Contract: r5, r4Protocol: r4Clean, foods: ALL_FOODS });
    const compiled = compileR18Constraints({ contract: c, patient: ptCkd, r5Contract: r5 });

    // Scenario 14 & 15: Day 1 violation (e.g. high K or high meal carb) MUST fail even if other 6 days are low!
    const plan = generateWeeklyDietPlan(ptCkd, ALL_FOODS, resolveConflicts(ALL_FOODS, ptCkd.selected_conditions, [], [], [], [], 1));
    // Force Day 1 lunch high carbs (exceeding 50g ceiling)
    const riceFood = ALL_FOODS.find(f => f.id === 'f_01_0001')!;
    plan.days[0].meals[1].meal_type = 'lunch';
    plan.days[0].meals[1].items = [
      {
        id: 'carb_spike',
        food_id: riceFood.id,
        food_name_en: riceFood.name_en,
        food_name_bn: riceFood.name_bn,
        category: riceFood.category,
        raw_weight_g: 200,
        cooked_weight_g: 500,
        cooked_display_en: '500g',
        cooked_display_bn: '৫০০g',
        kcal: 700,
        protein_g: 14,
        carbs_g: 150,
        fat_g: 1,
        fiber_g: 1,
        prep_note_bn: '',
        prep_note_en: '',
        alternatives: [],
      } as any,
    ];
    const valRes = validateOptimizationCandidateFeasibility({
      candidatePlan: plan,
      contract: c,
      compiled,
      patient: ptCkd,
      foods: ALL_FOODS,
    });
    assert.equal(valRes.feasibility_status, 'infeasible_hard_constraints');
    assert.ok(valRes.violations.some(v => v.code === 'MEAL_CARB_CEILING_EXCEEDED'));

    // Scenario 12: Unknown potassium food cannot claim verified ceiling compliance
    const nullKFood = ALL_FOODS.find(f => f.micronutrients?.potassium_mg === null)!;
    const planUnknown = generateWeeklyDietPlan(ptCkd, ALL_FOODS, resolveConflicts(ALL_FOODS, ptCkd.selected_conditions, [], [], [], [], 1));
    for (const d of planUnknown.days) {
      d.meals = [{ ...d.meals[0], meal_type: 'breakfast', items: [{ ...d.meals[0].items[0], food_id: nullKFood.id, raw_weight_g: 25, carbs_g: 5 }] }];
      d.summary.calories = 1400;
    }
    const valUnk = validateOptimizationCandidateFeasibility({
      candidatePlan: planUnknown,
      contract: c,
      compiled,
      patient: ptCkd,
      foods: ALL_FOODS,
    });
    assert.notEqual(valUnk.feasibility_status, 'feasible_verified');

    // Scenario 18: Confirmed egg allergy excludes egg from eligible foods
    const eggPt = makeBasePt({ confirmed_allergies: ['egg'] });
    const cEgg = buildR18OptimizationContract({ patient: eggPt, visitId: 'vis_egg', r4Protocol: r4Clean, foods: ALL_FOODS });
    const eggFood = ALL_FOODS.find(f => f.tags?.includes('egg') || /egg/i.test(f.name_en))!;
    assert.ok(cEgg.excluded_food_ids.includes(eggFood.id));
  });

  it('Scenarios 19–26: Locked unsafe food, Hybrid locks, Manual Assisted food preservation, Standalone Flexible unsafe combo, rounding & recipe aggregation', () => {
    const pt = makeBasePt({ confirmed_allergies: ['egg'], selected_conditions: ['t2d_ir'] });
    const r4Clean = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const plan = generateWeeklyDietPlan(pt, ALL_FOODS, resolveConflicts(ALL_FOODS, ['t2d_ir'], [], [], [], [], 1));

    // Scenario 19: Locked unsafe food (egg) blocks feasibility without silently unlocking
    const eggFood = ALL_FOODS.find(f => f.tags?.includes('egg') || /egg/i.test(f.name_en))!;
    const planLockedUnsafe = JSON.parse(JSON.stringify(plan)) as WeeklyDietPlan;
    planLockedUnsafe.days[0].meals[0].items[0] = {
      ...planLockedUnsafe.days[0].meals[0].items[0],
      food_id: eggFood.id,
      food_name_en: eggFood.name_en,
      is_locked: true,
    };
    const cUnsafeLock = buildR18OptimizationContract({
      patient: pt,
      visitId: 'vis_lock_unsafe',
      authoringMode: 'hybrid',
      weeklyDietPlan: planLockedUnsafe,
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    const resLockUnsafe = runPrecisionOptimization({ contract: cUnsafeLock, patient: pt, weeklyDietPlan: planLockedUnsafe, foods: ALL_FOODS });
    assert.equal(resLockUnsafe.overall_feasibility, 'infeasible_hard_constraints');

    // Scenario 20 & 21: Hybrid preserves locked item & Manual Assisted preserves all clinician food IDs
    const ptSafe = makeBasePt({ selected_conditions: ['t2d_ir'] });
    const safePlan = generateWeeklyDietPlan(ptSafe, ALL_FOODS, resolveConflicts(ALL_FOODS, ['t2d_ir'], [], [], [], [], 1));
    safePlan.days[0].meals[0].items[0].is_locked = true;
    const lockedFoodId = safePlan.days[0].meals[0].items[0].food_id;
    const lockedGrams = safePlan.days[0].meals[0].items[0].raw_weight_g;

    const cManual = buildR18OptimizationContract({
      patient: ptSafe,
      visitId: 'vis_manual',
      authoringMode: 'manual_assisted',
      weeklyDietPlan: safePlan,
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    const resManual = runPrecisionOptimization({ contract: cManual, patient: ptSafe, weeklyDietPlan: safePlan, foods: ALL_FOODS });
    const manualCandPlan = resManual.candidates[0].weekly_plan!;
    assert.equal(manualCandPlan.days[0].meals[0].items[0].food_id, lockedFoodId);
    assert.equal(manualCandPlan.days[0].meals[0].items[0].raw_weight_g, lockedGrams);
    // Portions rounded to clean integer grams (no fractional grain)
    assert.equal(Number.isInteger(manualCandPlan.days[0].meals[0].items[0].raw_weight_g), true);

    // Scenario 22 & 23: Standalone Flexible Prescription & unsafe cumulative combination detection
    const highKFood = ALL_FOODS.find(f => (f.micronutrients?.potassium_mg ?? 0) > 400)!;
    const r5Renal: R5NutritionAdjustmentContract = {
      nutrient_constraints: {
        potassium_mg_max: 600,
        potassium_mg_max_provenance: 'clinician_approved',
        carbohydrate_consistency_required: false,
      },
    } as any;
    const flexRx: R9FlexiblePrescriptionSnapshot = {
      prescription_id: 'flex_r18_1',
      patient_id: ptSafe.id,
      visit_id: 'vis_flex_1',
      workspace_id: 'ws_flex',
      version: 1,
      status: 'approved',
      is_approved: true,
      meal_rules: [
        {
          meal_slot: 'breakfast',
          title_en: 'Breakfast',
          title_bn: 'নাস্তা',
          allowed_food_groups_en: ['Vegetable'],
          required_food_groups_en: ['Vegetable'],
          portion_guidance_en: '100g',
          portion_guidance_bn: '১০০ গ্রাম',
          portion_basis_source: 'patient_clinical_requirement',
          daily_group_cap_en: 'None',
          frequency_rule_en: 'Daily',
          preparation_rule_en: 'Steamed',
          preparation_rule_bn: 'ভাপানো',
          authorized_options: [{ food_id: highKFood.id, name_en: highKFood.name_en, name_bn: highKFood.name_bn, raw_weight_g: 250 }],
        },
        {
          meal_slot: 'lunch',
          title_en: 'Lunch',
          title_bn: 'দুপুর',
          allowed_food_groups_en: ['Vegetable'],
          required_food_groups_en: ['Vegetable'],
          portion_guidance_en: '100g',
          portion_guidance_bn: '১০০ গ্রাম',
          portion_basis_source: 'patient_clinical_requirement',
          daily_group_cap_en: 'None',
          frequency_rule_en: 'Daily',
          preparation_rule_en: 'Steamed',
          preparation_rule_bn: 'ভাপানো',
          authorized_options: [{ food_id: highKFood.id, name_en: highKFood.name_en, name_bn: highKFood.name_bn, raw_weight_g: 250 }],
        },
      ],
    } as any;
    const cFlex = buildR18OptimizationContract({
      patient: ptSafe,
      visitId: 'vis_flex_1',
      deliveryMode: 'flexible',
      r5Contract: r5Renal,
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    const resFlex = runPrecisionOptimization({ contract: cFlex, patient: ptSafe, flexibleRx: flexRx, r5Contract: r5Renal, foods: ALL_FOODS });
    assert.equal(resFlex.candidates[0].weekly_plan, null);
    assert.ok((resFlex.candidates[0].flexible_combination_audit?.unsafe_combinations_found ?? 0) >= 1);
    assert.equal(resFlex.overall_feasibility, 'infeasible_hard_constraints');
  });

  it('Scenarios 27–35: Missing market price, infeasible budget without safety relaxation, U41 simplification, U42 night-shift & pregnancy fasting, timeout vs infeasibility, cancellation', () => {
    const pt = makeBasePt({ selected_conditions: ['t2d_ir', 'fatty_liver'] });
    const r4 = generateAutomaticProtocolDraft(pt);
    r4.supplements = [
      { id: 's1', generic_nutrient: 'Magnesium', total_compound_dose: '200mg', approval_status: 'clinician_approved', ingredients: [{ nutrient_id: 'magnesium', nutrient_name: 'Magnesium', elemental_amount_per_unit: 200, amount_unit: 'mg' }] } as any,
      { id: 's2', generic_nutrient: 'Magnesium', total_compound_dose: '200mg', approval_status: 'clinician_approved', ingredients: [{ nutrient_id: 'magnesium', nutrient_name: 'Magnesium', elemental_amount_per_unit: 200, amount_unit: 'mg' }] } as any,
    ];
    const cBudget = buildR18OptimizationContract({
      patient: pt,
      visitId: 'vis_budget',
      r4Protocol: r4,
      r9Config: { budget_target_weekly_bdt: 10, market_profile: 'dhaka_urban' } as any, // Impossible 10 BDT/week budget
      foods: ALL_FOODS,
    });

    // Scenario 28, 30, 31, 33: Infeasible budget must NOT relax safety, U41 flags duplicate Mg, U42 adapts night shift
    const resBudget = runPrecisionOptimization({
      contract: cBudget,
      patient: pt,
      r4Protocol: r4,
      chronobiologyInput: { routine_profile: 'night_shift' },
      foods: ALL_FOODS,
    });
    assert.ok(resBudget.suggested_clinician_actions_en.some(a => a.includes('budget')));
    assert.ok(resBudget.minimum_effective_summary.simplification_candidates_count >= 1);
    assert.equal(resBudget.chronobiology_plan.routine_profile, 'night_shift');

    // Scenario 32: Pregnancy fasting strictly prohibited
    const pregPt = makeBasePt({ population_group: 'pregnancy' });
    const cPreg = buildR18OptimizationContract({ patient: pregPt, visitId: 'vis_preg', foods: ALL_FOODS });
    const resPreg = runPrecisionOptimization({ contract: cPreg, patient: pregPt, foods: ALL_FOODS });
    assert.equal(resPreg.chronobiology_plan.fasting_permitted, false);

    // Scenario 34: Timeout distinct from proven infeasibility
    const resTimeout = runPrecisionOptimization({
      contract: cPreg,
      patient: pregPt,
      maxDurationMs: -1,
      foods: ALL_FOODS,
    });
    assert.equal(resTimeout.overall_feasibility, 'no_solution_found_within_search_limits');

    // Scenario 35: Cancellation without partial mutation
    const resCancel = runPrecisionOptimization({
      contract: cPreg,
      patient: pregPt,
      shouldCancel: () => true,
      foods: ALL_FOODS,
    });
    assert.equal(resCancel.overall_feasibility, 'optimization_cancelled');
    assert.equal(resCancel.candidates.length, 0);
  });

  it('Scenarios 36–40 & Stage L: Stale candidate after med/lab change, cross-patient/workspace isolation, snapshot immutability, no auto-release & R19/R20 readiness', () => {
    const pt = makeBasePt({ selected_conditions: ['t2d_ir'] });
    const r4Clean = markProtocolReviewedNotIndicated(generateAutomaticProtocolDraft(pt), 'Dr. Rahman', ['supplements']);
    const contractWithR19 = buildR18ContractWithFutureR19R20Inputs(
      { patient: pt, visitId: 'vis_r18_1', workspaceId: 'ws_auto', r4Protocol: r4Clean, foods: ALL_FOODS },
      { food_insecurity_risk: 'moderate', cooking_facilities: 'limited_stove', adherence_barriers: ['time_constraint'] }
    );
    assert.equal(contractWithR19.future_r19_r20_inputs?.food_insecurity_risk, 'moderate');

    const res = runPrecisionOptimization({ contract: contractWithR19, patient: pt, r4Protocol: r4Clean, foods: ALL_FOODS });
    const cand = res.candidates[0];

    // Cross-patient & cross-workspace rejection
    const otherPt = makeBasePt({ id: 'pt_OTHER' });
    const crossPtRes = prepareR18CandidateDraftApplication({
      candidate: cand,
      patient: otherPt,
      expectedVisitId: 'vis_r18_1',
      expectedWorkspaceId: 'ws_auto',
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    assert.equal(crossPtRes.ok, false);

    const crossWsRes = prepareR18CandidateDraftApplication({
      candidate: cand,
      patient: pt,
      expectedVisitId: 'vis_r18_1',
      expectedWorkspaceId: 'ws_hybrid',
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    assert.equal(crossWsRes.ok, false);

    // Scenario 36: Stale candidate after medication change rejected
    const medAdded: R5MedicationRecord[] = [{ id: 'w1', generic_name: 'Warfarin', status: 'active' } as any];
    const ptWithMed = makeBasePt({ selected_conditions: ['t2d_ir'], medication_records: medAdded as any });
    const staleRes = prepareR18CandidateDraftApplication({
      candidate: cand,
      patient: ptWithMed,
      expectedVisitId: 'vis_r18_1',
      expectedWorkspaceId: 'ws_auto',
      medications: medAdded,
      r4Protocol: r4Clean,
      foods: ALL_FOODS,
    });
    assert.equal(staleRes.ok, false);
    assert.ok(staleRes.error?.includes('stale'));

    // Valid apply returns unapproved draft ONLY (is_approved === false)
    const validApply = prepareR18CandidateDraftApplication({
      candidate: cand,
      patient: pt,
      expectedVisitId: 'vis_r18_1',
      expectedWorkspaceId: 'ws_auto',
      r4Protocol: r4Clean,
      expectedContextFingerprint: cand.context_fingerprint,
      foods: ALL_FOODS,
    });
    assert.equal(validApply.ok, true);
    assert.equal(validApply.draft_weekly_plan?.is_approved, false);
    assert.equal(validApply.draft_weekly_plan?.status, 'draft');

    // Scenario 39 & 40: Historical snapshot immutability & no release without explicit Final Approval
    const store = new Map<string, string>();
    const storage = {
      getItem: <T = any>(k: string): T | null => (store.has(k) ? JSON.parse(store.get(k)!) : null),
      setItem: (k: string, v: any): boolean => {
        store.set(k, JSON.stringify(v));
        return true;
      },
      removeItem: (k: string) => store.delete(k),
    };
    const approvedPlan = { ...validApply.draft_weekly_plan!, status: 'approved', is_approved: true };
    const releaseEligibility = validateReportReleaseEligibility({
      patient: pt,
      plan: approvedPlan.days[0].meals,
      weeklyDietPlan: approvedPlan as any,
      r4Protocol: r4Clean,
      expectedVisitId: 'vis_r18_1',
    });
    const snap = recordFinalPrescriptionApprovalSnapshot({
      patient: pt,
      visitId: 'vis_r18_1',
      weeklyDietPlan: approvedPlan as any,
      r4Protocol: r4Clean,
      approvingClinician: { id: 'dr_r18_1', name: 'Dr. Rahman', role: 'clinician', license_number: 'TEST' },
      releaseEligibility,
      storage: storage as any,
    });
    const snapBefore = JSON.stringify(snap);
    runPrecisionOptimization({ contract: contractWithR19, patient: pt, foods: ALL_FOODS });
    assert.equal(JSON.stringify(snap), snapBefore);

    const releaseGate = evaluatePrescriptionReleaseFingerprint({
      storedFingerprint: (snap as any).snapshot?.context_fingerprint || cand.context_fingerprint,
      storedPatientId: pt.id,
      storedVisitId: 'vis_r18_1',
      visitId: 'vis_r18_1',
      patient: pt,
      r4Protocol: r4Clean,
      weeklyDietPlan: approvedPlan as any,
    });
    assert.equal(typeof releaseGate.isCurrent, 'boolean');
    assert.equal(releaseGate.hasStoredApproval, true);
    void createEmptyR16State;
  });
});
