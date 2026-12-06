/**
 * SHUDDHO Phase R9.1-E09 — Mandatory Independent Prescription Workspace & Protocol Isolation Tests (E09-01 .. E09-23)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';

import foodsData from '../src/data/foods.json';
import { FoodItem, PatientProfile, WeeklyDietPlan } from '../src/types';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { generateWeeklyDietPlan, regenerateDayInWeeklyPlan, approveWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { generateAutomaticProtocolDraft } from '../src/engine/r4ProtocolStudioEngine';
import {
  assertAutomaticGenerationAllowed,
  getAllWorkspaceStatusBadges,
  getLegacyWeeklyPlanKey,
  getScopedWeeklyPlanKey,
  getSelectedClinicalWorkspaceRecord,
  getVisitWorkspaceContainerKey,
  getWorkspaceJournalKey,
  getWorkspaceCommitMarkerKey,
  initializeHybridWorkspace,
  initializeManualAssistedWorkspace,
  loadOrMigrateVisitWorkspace,
  markAllWorkspacesStaleOnClinicalChange,
  recoverInterruptedWorkspaceWrite,
  recoverPreviousWorkspaceRevision,
  saveWorkspaceRecordDurably,
  selectPrescriptionWorkspace,
  switchVisitWorkspaceMode,
  WorkspaceStorageLike
} from '../src/engine/r91/prescriptionWorkspaceEngine';
import {
  applySectionDataToProtocol,
  loadOrInitializeProtocolSectionWorkspaces,
  saveSectionWorkspaceEntry,
  switchProtocolSectionAuthoringMode
} from '../src/engine/r91/protocolWorkspaceEngine';
import { addCandidateFoodToDayPlan, ClinicalAuthoringMode } from '../src/engine/r91/authoringEngine';
import { getWeeklyPlanStorageKey } from '../src/engine/r9/personalizedRecipeIntelligence';
import { runP2Analysis } from '../src/engine/p2';
import { calculateAnthropometrics } from '../src/engine/anthropometrics';
import { P3NutritionPlanningContext } from '../src/engine/p2/types';

const allFoods = foodsData as FoodItem[];

class InMemoryTestStorage implements WorkspaceStorageLike {
  public map = new Map<string, string>();
  public failWriteKeys = new Set<string>();
  public failRemoveKeys = new Set<string>();
  public failAllWrites = false;

  getItem<T = any>(key: string): T | null {
    const raw = this.map.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  setItem<T = any>(key: string, value: T): boolean {
    if (this.failAllWrites || this.failWriteKeys.has(key)) {
      return false;
    }
    this.map.set(key, JSON.stringify(value));
    return true;
  }

  removeItem(key: string): void {
    if (this.failRemoveKeys.has(key)) return;
    this.map.delete(key);
  }
}

function makePatient(id = 'pt_ws_1', visitId = 'vis_ws_1'): PatientProfile {
  return {
    schema_version: 2,
    id,
    name: `Workspace Patient ${id}`,
    age: 44,
    gender: 'male',
    phone: '01711111111',
    visit_date: '2026-12-01',
    current_visit_id: visitId,
    current_phase: 1,
    height_cm: 172,
    weight_kg: 76,
    waist_cm: 92,
    activity_level: 'lightly_active',
    sleep_hours: 7,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    allergy_reconciliation_status: 'allergies_confirmed',
    medication_reconciliation_status: 'no_medications',
    feeding_status: {
      route: 'oral_standard',
      oral_intake_permitted: true,
      requires_specialist_support: false
    },
    confirmed_allergies: ['shrimp'],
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
    calculated: calculateAnthropometrics(44, 'male', 172, 76, 92, 'lightly_active', [], 'adult_standard', undefined, 'clamped_to_bmr')
  };
}

function makeP3(patient: PatientProfile, visitId: string): P3NutritionPlanningContext {
  const ctx = runP2Analysis(patient).p3PlanningContext;
  return {
    ...ctx,
    clinicalAssessmentApproved: true,
    patientId: patient.id,
    visitId
  };
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function snapshotPlanContent(plan: WeeklyDietPlan) {
  return {
    plan_id: plan.plan_id,
    authoring_mode: plan.authoring_mode,
    delivery_mode: plan.delivery_mode,
    fasting: plan.fasting_schedule,
    days: plan.days.map(d => ({
      day: d.day_number,
      is_locked: Boolean(d.is_locked),
      locked_meals: d.locked_meals || {},
      locked_items: d.locked_items || {},
      meals: d.meals.map(m => ({
        id: m.id,
        time: m.scheduled_time,
        items: m.items.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g, cooked_weight_g: i.cooked_weight_g }))
      }))
    }))
  };
}

describe('R9.1-E09 — Independent Prescription Workspaces & Zero Data Loss (E09-01 .. E09-23)', () => {
  it('E09-01 .. E09-08: Three workspaces preserve exact food IDs, weights, times, fasting, locks across all 6 transitions and reload', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_ws_1', 'vis_ws_1');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    const p3 = makeP3(pt, 'vis_ws_1');
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_ws_1', null, storage);

    // Build Automatic plan with lock + custom time + fasting
    const autoRaw = generateWeeklyDietPlan(pt, allFoods, traffic, p3);
    autoRaw.days[0].is_locked = true;
    autoRaw.days[0].locked_meals = { [autoRaw.days[0].meals[0].id]: true };
    const autoFirstItem = autoRaw.days[0].meals[0].items[0];
    autoRaw.days[0].locked_items = { [autoFirstItem.id]: true };
    autoRaw.days[0].meals[0].scheduled_time = '07:45 AM';
    autoRaw.fasting_schedule = {
      is_fasting: true,
      fasting_type: 'time_restricted_14_10',
      proposed_fasting_hours: 14,
      actual_fasting_hours: 14,
      planned_fasting_hours: 14,
      eating_window_start: '07:45 AM',
      eating_window_end: '05:45 PM',
      eligibility_status: 'eligible',
      decision_status: 'fasting_proposed_draft',
      rationale_en: 'Test fasting preserved in auto',
      rationale_bn: 'টেস্ট'
    };

    const autoSaved = saveWorkspaceRecordDurably(container, 'automatic', autoRaw, { deliveryMode: 'structured' }, storage);
    assert.strictEqual(autoSaved.success, true, autoSaved.error);
    container = autoSaved.container;
    const autoSnap = snapshotPlanContent(container.workspaces.automatic!.plan);

    // Switch Auto -> Manual Assisted (must preserve Auto) & create blank Manual + add custom food weight 137g
    const swToMan = switchVisitWorkspaceMode(container, 'manual_assisted', { currentInMemoryPlan: autoSaved.record!.plan }, storage);
    assert.strictEqual(swToMan.success, true);
    assert.strictEqual(swToMan.needsInitialization, true);
    container = swToMan.container;

    const manInit = initializeManualAssistedWorkspace(container, pt, p3, 'flexible', {}, storage);
    assert.strictEqual(manInit.success, true);
    container = manInit.container;
    const safeFood = traffic.green[0];
    const customDay = addCandidateFoodToDayPlan(manInit.record!.plan.days[0], 'lunch', safeFood, 137, allFoods, traffic);
    const manPlanModified: WeeklyDietPlan = {
      ...manInit.record!.plan,
      days: manInit.record!.plan.days.map(d => (d.day_number === 1 ? customDay : d))
    };
    manPlanModified.days[0].meals[1].scheduled_time = '01:15 PM';
    const manSaved = saveWorkspaceRecordDurably(container, 'manual_assisted', manPlanModified, { deliveryMode: 'flexible' }, storage);
    assert.strictEqual(manSaved.success, true);
    container = manSaved.container;
    const manSnap = snapshotPlanContent(container.workspaces.manual_assisted!.plan);

    // E09-01 / E09-02: Switch Manual -> Automatic and back; verify BOTH match exact snapshots!
    const swBackAuto = switchVisitWorkspaceMode(container, 'automatic', {}, storage);
    assert.strictEqual(swBackAuto.success, true);
    assert.deepStrictEqual(snapshotPlanContent(swBackAuto.activePlan!), autoSnap);
    container = swBackAuto.container;

    // Initialize Hybrid from Automatic & add custom 55g item (verify E09-03 & E09-13 independence)
    const swToHyb = switchVisitWorkspaceMode(container, 'hybrid', {}, storage);
    assert.strictEqual(swToHyb.success, true);
    container = swToHyb.container;

    const hybInit = initializeHybridWorkspace(container, 'copy_automatic', pt, allFoods, traffic, p3, 'hybrid', storage);
    assert.strictEqual(hybInit.success, true);
    container = hybInit.container;
    assert.notStrictEqual(container.workspaces.hybrid!.prescription_id, container.workspaces.automatic!.prescription_id);
    assert.strictEqual(container.workspaces.hybrid!.plan.is_approved, false);

    const hybDay = addCandidateFoodToDayPlan(hybInit.record!.plan.days[0], 'dinner', traffic.green[1] || safeFood, 55, allFoods, traffic);
    const hybModified: WeeklyDietPlan = {
      ...hybInit.record!.plan,
      days: hybInit.record!.plan.days.map(d => (d.day_number === 1 ? hybDay : d))
    };
    const hybSaved = saveWorkspaceRecordDurably(container, 'hybrid', hybModified, { deliveryMode: 'hybrid' }, storage);
    container = hybSaved.container;
    const hybSnap = snapshotPlanContent(container.workspaces.hybrid!.plan);

    // E09-04: All remaining directional mode transitions preserve exact content
    const transitions: ClinicalAuthoringMode[] = ['manual_assisted', 'hybrid', 'manual_assisted', 'automatic', 'hybrid', 'automatic'];
    for (const target of transitions) {
      const sw = switchVisitWorkspaceMode(container, target, {}, storage);
      assert.strictEqual(sw.success, true);
      container = sw.container;
      assert.strictEqual(container.active_authoring_mode, target);
      if (target === 'automatic') assert.deepStrictEqual(snapshotPlanContent(sw.activePlan!), autoSnap);
      if (target === 'manual_assisted') assert.deepStrictEqual(snapshotPlanContent(sw.activePlan!), manSnap);
      if (target === 'hybrid') assert.deepStrictEqual(snapshotPlanContent(sw.activePlan!), hybSnap);
    }

    // E09-08: Simulate fresh reload from storage -> all 3 survive identically
    const reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_ws_1', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoSnap);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.manual_assisted!.plan), manSnap);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.hybrid!.plan), hybSnap);
  });

  it('E09-09 & E09-10: Independent workspaces survive across patient switching and visit switching', () => {
    const storage = new InMemoryTestStorage();
    const pA1 = makePatient('pt_A', 'vis_A1');
    const tA = resolveConflicts(allFoods, pA1.selected_conditions, [], pA1.confirmed_allergies);
    let cA1 = loadOrMigrateVisitWorkspace('pt_A', 'vis_A1', null, storage);
    let cA2 = loadOrMigrateVisitWorkspace('pt_A', 'vis_A2', null, storage);
    let cB1 = loadOrMigrateVisitWorkspace('pt_B', 'vis_B1', null, storage);

    cA1 = saveWorkspaceRecordDurably(cA1, 'automatic', generateWeeklyDietPlan(pA1, allFoods, tA, makeP3(pA1, 'vis_A1')), {}, storage).container;
    cA1 = initializeManualAssistedWorkspace(cA1, pA1, makeP3(pA1, 'vis_A1'), 'structured', {}, storage).container;

    cA2 = initializeManualAssistedWorkspace(cA2, { ...pA1, current_visit_id: 'vis_A2' }, makeP3(pA1, 'vis_A2'), 'flexible', {}, storage).container;
    cB1 = saveWorkspaceRecordDurably(cB1, 'automatic', generateWeeklyDietPlan(makePatient('pt_B', 'vis_B1'), allFoods, tA, makeP3(makePatient('pt_B', 'vis_B1'), 'vis_B1')), {}, storage).container;

    const rA1 = loadOrMigrateVisitWorkspace('pt_A', 'vis_A1', null, storage);
    const rA2 = loadOrMigrateVisitWorkspace('pt_A', 'vis_A2', null, storage);
    const rB1 = loadOrMigrateVisitWorkspace('pt_B', 'vis_B1', null, storage);

    assert.ok(rA1.workspaces.automatic && rA1.workspaces.manual_assisted);
    assert.strictEqual(rA2.workspaces.automatic, undefined);
    assert.ok(rA2.workspaces.manual_assisted);
    assert.strictEqual(rB1.workspaces.manual_assisted, undefined);
    assert.ok(rB1.workspaces.automatic);
  });

  it('E09-11 & E09-12 & E09-13: Auto regeneration & Manual reset stay isolated, and Hybrid strips approvals without mutating source', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_iso', 'vis_iso');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    const p3 = makeP3(pt, 'vis_iso');
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_iso', null, storage);

    const autoApproved = approveWeeklyDietPlan(
      generateWeeklyDietPlan(pt, allFoods, traffic, p3),
      'DR_AUTH_101',
      'Approved Auto'
    );
    container = saveWorkspaceRecordDurably(container, 'automatic', autoApproved, { selectForPrescription: true }, storage).container;
    const autoSnapBefore = snapshotPlanContent(container.workspaces.automatic!.plan);

    // Manual initialization & reset archives previous revision cleanly and does NOT touch Auto
    container = initializeManualAssistedWorkspace(container, pt, p3, 'structured', {}, storage).container;
    assert.strictEqual(assertAutomaticGenerationAllowed('manual_assisted').allowed, false, 'E09-11: Manual mode blocks automatic generation');

    const manWithFood: WeeklyDietPlan = {
      ...container.workspaces.manual_assisted!.plan,
      days: container.workspaces.manual_assisted!.plan.days.map(d =>
        d.day_number === 1 ? addCandidateFoodToDayPlan(d, 'breakfast', traffic.green[0], 99, allFoods, traffic) : d
      )
    };
    container = saveWorkspaceRecordDurably(container, 'manual_assisted', manWithFood, {}, storage).container;
    container = initializeManualAssistedWorkspace(container, pt, p3, 'structured', { preservePreviousOnReset: true }, storage).container;
    assert.strictEqual(container.workspaces.manual_assisted!.plan.days[0].meals[0].items.length, 0);
    assert.strictEqual(container.workspaces.manual_assisted!.previous_revision?.days[0].meals[0].items[0].raw_weight_g, 99);
    assert.deepStrictEqual(snapshotPlanContent(container.workspaces.automatic!.plan), autoSnapBefore);

    // Recover previous manual revision
    const recoveredMan = recoverPreviousWorkspaceRevision(container, 'manual_assisted', storage);
    assert.strictEqual(recoveredMan.success, true);
    assert.strictEqual(recoveredMan.record!.plan.days[0].meals[0].items[0].raw_weight_g, 99);
    container = recoveredMan.container;

    // Regenerate Day 2 on Automatic -> Manual and Hybrid stay untouched
    const hybInit = initializeHybridWorkspace(container, 'copy_automatic', pt, allFoods, traffic, p3, 'hybrid', storage);
    container = hybInit.container;
    assert.strictEqual(container.workspaces.hybrid!.plan.is_approved, false, 'E09-13: Hybrid must NOT inherit Automatic approval');
    const hybBefore = snapshotPlanContent(container.workspaces.hybrid!.plan);
    const regenAuto = regenerateDayInWeeklyPlan(2, container.workspaces.automatic!.plan, pt, allFoods, traffic, p3, false);
    container = saveWorkspaceRecordDurably(container, 'automatic', regenAuto, {}, storage).container;
    assert.deepStrictEqual(snapshotPlanContent(container.workspaces.hybrid!.plan), hybBefore);
    assert.strictEqual(container.workspaces.manual_assisted!.plan.days[0].meals[0].items[0].raw_weight_g, 99);
  });

  it('E09-14 & E09-15: Recipe storage keys & flexible/delivery mappings remain scoped to workspace identity', () => {
    const kAuto = getWeeklyPlanStorageKey('pt_s', 'vis_s', 'ws_automatic_pt_s_vis_s');
    const kHyb = getWeeklyPlanStorageKey('pt_s', 'vis_s', 'ws_hybrid_pt_s_vis_s');
    assert.notStrictEqual(kAuto, kHyb);

    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_s', 'vis_s');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_s', null, storage);
    container = saveWorkspaceRecordDurably(container, 'automatic', generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_s')), { deliveryMode: 'structured', recipeIds: ['rec_auto_1'] }, storage).container;
    container = saveWorkspaceRecordDurably(container, 'hybrid', generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_s')), { deliveryMode: 'flexible', flexibleRxId: 'flex_hyb_1', recipeIds: ['rec_hyb_1'] }, storage).container;

    assert.strictEqual(container.workspaces.automatic!.delivery_mode, 'structured');
    assert.deepStrictEqual(container.workspaces.automatic!.recipe_ids, ['rec_auto_1']);
    assert.strictEqual(container.workspaces.hybrid!.delivery_mode, 'flexible');
    assert.strictEqual(container.workspaces.hybrid!.flexible_rx_id, 'flex_hyb_1');
  });

  it('E09-16 & E09-17: Failed persistence aborts mode switch cleanly and interrupted journal recovers verified data', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_fail', 'vis_fail');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_fail', null, storage);
    const autoPlan = generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_fail'));
    container = saveWorkspaceRecordDurably(container, 'automatic', autoPlan, {}, storage).container;

    // E09-16: Simulate storage failure on outgoing save during switch
    storage.failAllWrites = true;
    const failedSwitch = switchVisitWorkspaceMode(container, 'manual_assisted', { currentInMemoryPlan: autoPlan }, storage);
    assert.strictEqual(failedSwitch.success, false);
    assert.strictEqual(failedSwitch.abortedSwitch, true);
    assert.strictEqual(failedSwitch.container.active_authoring_mode, 'automatic');
    assert.strictEqual(failedSwitch.container.workspaces.automatic?.persistence_status, 'error');
    storage.failAllWrites = false;

    // E09-17: Simulate crashed mid-write 'preparing' journal -> verified Automatic survives
    const journalKey = getWorkspaceJournalKey(pt.id, 'vis_fail');
    storage.setItem(journalKey, {
      tx_id: 'tx_crashed',
      phase: 'preparing',
      patient_id: pt.id,
      visit_id: 'vis_fail',
      mode: 'automatic',
      workspace_id: 'ws_automatic_pt_fail_vis_fail',
      plan_key: getScopedWeeklyPlanKey(pt.id, 'vis_fail', 'ws_automatic_pt_fail_vis_fail'),
      plan: autoPlan,
      container,
      started_at: new Date().toISOString()
    });
    const recRes = recoverInterruptedWorkspaceWrite(pt.id, 'vis_fail', storage);
    assert.strictEqual(recRes.discardedIncomplete, true);
    assert.strictEqual(storage.getItem(journalKey), null);
    const afterCrash = loadOrMigrateVisitWorkspace(pt.id, 'vis_fail', null, storage);
    assert.strictEqual(afterCrash.workspaces.automatic?.plan.plan_id, container.workspaces.automatic?.plan.plan_id);
  });

  it('E09-18 .. E09-21: Legacy single-plan migration, stale marking without data loss, selection & released report isolation', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_mig', 'vis_mig');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    const legacyAuto = approveWeeklyDietPlan(generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_mig')), 'DR_MIG_1');
    const legacyKey = getLegacyWeeklyPlanKey(pt.id, 'vis_mig');
    storage.setItem(legacyKey, legacyAuto);

    // E09-18: Migrates recorded plan without fabricating Manual/Hybrid or deleting legacy key
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_mig', null, storage);
    assert.ok(container.workspaces.automatic);
    assert.strictEqual(container.workspaces.manual_assisted, undefined);
    assert.strictEqual(container.workspaces.hybrid, undefined);
    assert.ok(storage.getItem(legacyKey), 'Legacy record must remain preserved');

    // Mark explicit selection + released ID
    container = selectPrescriptionWorkspace(container, 'automatic', storage).container;
    container.released_prescription_id = container.workspaces.automatic!.prescription_id;
    storage.setItem(getVisitWorkspaceContainerKey(pt.id, 'vis_mig'), container);

    // E09-20 & E09-21: Switch to Manual Assisted draft -> selected clinical prescription stays pinned to Automatic & released_prescription_id untouched
    container = initializeManualAssistedWorkspace(container, pt, makeP3(pt, 'vis_mig'), 'structured', {}, storage).container;
    assert.strictEqual(container.active_authoring_mode, 'manual_assisted');
    const selected = getSelectedClinicalWorkspaceRecord(container);
    assert.strictEqual(selected?.authoring_mode, 'automatic');
    assert.strictEqual(container.released_prescription_id, selected?.prescription_id);

    // E09-19: Clinical change marks saved workspaces stale WITHOUT deleting items
    const staled = markAllWorkspacesStaleOnClinicalChange(container, 'HbA1c lab added', storage);
    assert.strictEqual(staled.workspaces.automatic!.status, 'stale_review_required');
    assert.strictEqual(staled.workspaces.automatic!.plan.status, 'requires_review');
    assert.ok(staled.workspaces.automatic!.plan.days[0].meals[0].items.length > 0);
    const badges = getAllWorkspaceStatusBadges(staled);
    assert.strictEqual(badges.automatic.status, 'stale_review_required');
    assert.strictEqual(badges.automatic.is_selected_for_clinical_rx, true);
    assert.strictEqual(badges.hybrid.status, 'not_created');
  });

  it('F01-01..F01-06: Journal, marker, corrupted content, interrupted write, scope mismatch and cleanup failures preserve the last valid workspace', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_f01', 'vis_f01');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01', null, storage);
    const autoBase = generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_f01'));
    const autoSaved = saveWorkspaceRecordDurably(container, 'automatic', autoBase, {}, storage);
    assert.strictEqual(autoSaved.success, true);
    container = autoSaved.container;
    const autoBefore = snapshotPlanContent(container.workspaces.automatic!.plan);

    const journalKey = getWorkspaceJournalKey(pt.id, 'vis_f01');
    const markerKey = getWorkspaceCommitMarkerKey(pt.id, 'vis_f01');

    // F01-01: Failed preparing journal write must leave the prior plan unchanged.
    const attemptedJournal = deepClone(autoBase);
    attemptedJournal.version = (attemptedJournal.version || 1) + 1;
    attemptedJournal.days[0].meals[0].scheduled_time = '99:99';
    storage.failWriteKeys.add(journalKey);
    const failedJournal = saveWorkspaceRecordDurably(container, 'automatic', attemptedJournal, {}, storage);
    assert.strictEqual(failedJournal.success, false);
    storage.failWriteKeys.delete(journalKey);
    let reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoBefore);

    // F01-02: Failed commit marker write must roll back the scoped plan and container.
    storage.failWriteKeys.add(markerKey);
    const failedMarker = saveWorkspaceRecordDurably(container, 'automatic', attemptedJournal, {}, storage);
    assert.strictEqual(failedMarker.success, false);
    storage.failWriteKeys.delete(markerKey);
    reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoBefore);

    // F01-03: Corrupted scoped content must not replace the last container-verified prescription.
    const scopedKey = getScopedWeeklyPlanKey(pt.id, 'vis_f01', container.workspaces.automatic!.workspace_id);
    storage.setItem(scopedKey, { ...deepClone(autoBase), plan_id: 'corrupted-plan', days: [] });
    reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoBefore);

    // F01-04: Preparing/interrupted transactions must never hydrate journal plans as committed.
    storage.setItem(journalKey, {
      tx_id: 'tx_preparing_f01',
      phase: 'preparing',
      patient_id: pt.id,
      visit_id: 'vis_f01',
      mode: 'automatic',
      workspace_id: container.workspaces.automatic!.workspace_id,
      plan_key: scopedKey,
      container_key: getVisitWorkspaceContainerKey(pt.id, 'vis_f01'),
      marker_key: markerKey,
      marker_fingerprint: 'uncommitted',
      plan: attemptedJournal,
      container,
      started_at: new Date().toISOString()
    });
    const interrupted = recoverInterruptedWorkspaceWrite(pt.id, 'vis_f01', storage);
    assert.strictEqual(interrupted.discardedIncomplete, true);
    reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoBefore);

    // F01-05: Wrong patient, visit or workspace scope must be rejected.
    const wrongPatientSave = saveWorkspaceRecordDurably(container, 'automatic', { ...autoBase, patient_id: 'another_patient' }, {}, storage);
    assert.strictEqual(wrongPatientSave.success, false);
    const wrongVisitSave = saveWorkspaceRecordDurably(container, 'automatic', { ...autoBase, visit_id: 'another_visit' }, {}, storage);
    assert.strictEqual(wrongVisitSave.success, false);
    const wrongWorkspaceSave = saveWorkspaceRecordDurably(container, 'automatic', { ...attemptedJournal, authoring_mode: 'manual_assisted', workspace_id: 'wrong_workspace' }, {}, storage);
    assert.strictEqual(wrongWorkspaceSave.success, false);

    // F01-06: Failed cleanup must not falsely report a clean transaction; recovery retains the committed state.
    storage.failRemoveKeys.add(journalKey);
    storage.failRemoveKeys.add(markerKey);
    const validRevision = deepClone(autoBase);
    validRevision.version = (validRevision.version || 1) + 1;
    validRevision.days[0].meals[0].scheduled_time = '08:05 AM';
    const failedCleanup = saveWorkspaceRecordDurably(container, 'automatic', validRevision, {}, storage);
    assert.strictEqual(failedCleanup.success, true, 'Verified commit remains successful when trailing cleanup cannot remove markers');
    storage.failRemoveKeys.delete(journalKey);
    storage.failRemoveKeys.delete(markerKey);
    const recoveredCleanup = recoverInterruptedWorkspaceWrite(pt.id, 'vis_f01', storage);
    assert.strictEqual(recoveredCleanup.recovered || recoveredCleanup.discardedIncomplete, true);
  });

  it('F01-07: Reload preserves verified Automatic, Manual Assisted and Hybrid workspaces independently', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_f01_all', 'vis_f01_all');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    const p3 = makeP3(pt, 'vis_f01_all');
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01_all', null, storage);

    const auto = saveWorkspaceRecordDurably(container, 'automatic', generateWeeklyDietPlan(pt, allFoods, traffic, p3), {}, storage);
    assert.strictEqual(auto.success, true);
    container = auto.container;
    const manual = initializeManualAssistedWorkspace(container, pt, p3, 'structured', {}, storage);
    assert.strictEqual(manual.success, true);
    container = manual.container;
    const hybrid = initializeHybridWorkspace(container, 'copy_automatic', pt, allFoods, traffic, p3, 'hybrid', storage);
    assert.strictEqual(hybrid.success, true);
    container = hybrid.container;

    const reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01_all', null, storage);
    assert.ok(reloaded.workspaces.automatic);
    assert.ok(reloaded.workspaces.manual_assisted);
    assert.ok(reloaded.workspaces.hybrid);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), snapshotPlanContent(container.workspaces.automatic!.plan));
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.manual_assisted!.plan), snapshotPlanContent(container.workspaces.manual_assisted!.plan));
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.hybrid!.plan), snapshotPlanContent(container.workspaces.hybrid!.plan));
  });

  it('F01-08: Unresolved recovery blocks all writes and out-of-scope journals are never processed or deleted', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_f01_block', 'vis_f01_block');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01_block', null, storage);
    const autoBase = generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_f01_block'));
    container = saveWorkspaceRecordDurably(container, 'automatic', autoBase, {}, storage).container;
    const autoBefore = snapshotPlanContent(container.workspaces.automatic!.plan);
    const workspaceId = container.workspaces.automatic!.workspace_id;

    const journalKey = getWorkspaceJournalKey(pt.id, 'vis_f01_block');
    const markerKey = getWorkspaceCommitMarkerKey(pt.id, 'vis_f01_block');
    const scopedKey = getScopedWeeklyPlanKey(pt.id, 'vis_f01_block', workspaceId);

    // F01-08a: A committed journal whose commit marker cannot be verified is an unresolved threat.
    storage.setItem(journalKey, {
      tx_id: 'tx_unresolved',
      phase: 'committed',
      patient_id: pt.id,
      visit_id: 'vis_f01_block',
      mode: 'automatic',
      workspace_id: workspaceId,
      plan_key: scopedKey,
      container_key: getVisitWorkspaceContainerKey(pt.id, 'vis_f01_block'),
      marker_key: markerKey,
      marker_fingerprint: 'broken',
      plan: autoBase,
      container,
      started_at: new Date().toISOString(),
      committed_at: new Date().toISOString()
    });
    const unresolved = recoverInterruptedWorkspaceWrite(pt.id, 'vis_f01_block', storage);
    assert.strictEqual(unresolved.unresolved, true);
    assert.strictEqual(unresolved.recovered, false);

    // F01-08b: Every write must be blocked while the unresolved threat persists.
    const blocked = saveWorkspaceRecordDurably(container, 'automatic', autoBase, {}, storage);
    assert.strictEqual(blocked.success, false, 'Writes are blocked during unresolved recovery');
    assert.ok(blocked.error && /recovery/i.test(blocked.error), 'Block cites unresolved recovery');

    // F01-08c: Verified content is untouched by the blocked write.
    const reloaded = loadOrMigrateVisitWorkspace(pt.id, 'vis_f01_block', null, storage);
    assert.deepStrictEqual(snapshotPlanContent(reloaded.workspaces.automatic!.plan), autoBefore);

    // F01-08d: A journal that violates workspace scope is an unresolved threat and is never deleted.
    storage.removeItem(journalKey);
    storage.setItem(journalKey, {
      tx_id: 'tx_wrong_scope',
      phase: 'preparing',
      patient_id: pt.id,
      visit_id: 'vis_f01_block',
      mode: 'automatic',
      workspace_id: 'ws_automatic_other_patient_other_visit',
      plan_key: scopedKey,
      plan: autoBase,
      container,
      started_at: new Date().toISOString()
    });
    const wrongScope = recoverInterruptedWorkspaceWrite(pt.id, 'vis_f01_block', storage);
    assert.strictEqual(wrongScope.unresolved, true, 'Out-of-scope journal is an unresolved threat');
    assert.strictEqual(wrongScope.discardedIncomplete, false);
    assert.ok(storage.getItem(journalKey), 'Out-of-scope journal must not be deleted');
    storage.removeItem(journalKey);
  });

  it('E09-22 & E09-23: Switching Protocol Studio Supplements mode preserves Exercise & Automatic Supplements across reload', () => {
    const storage = new InMemoryTestStorage();
    const basePt = makePatient('pt_proto', 'vis_proto');
    const pt: PatientProfile = {
      ...basePt,
      selected_conditions: ['t2d_ir'],
      labs: { lab_flags: [], vitamin_d3: 14, hba1c: 7.4 }
    };
    let proto = generateAutomaticProtocolDraft(pt);
    const originalExerciseCount = proto.exercise.items.length;
    const originalSuppsCount = proto.supplements.length;
    assert.ok(originalExerciseCount > 0);
    assert.ok(originalSuppsCount > 0);

    let ws = loadOrInitializeProtocolSectionWorkspaces(pt.id, 'vis_proto', proto, storage);

    // Switch ONLY supplements -> manual_assisted (blank)
    const swToMan = switchProtocolSectionAuthoringMode(
      ws,
      proto,
      'supplements',
      'manual_assisted',
      { initializeBlankIfMissing: true },
      storage
    );
    assert.strictEqual(swToMan.success, true);
    ws = swToMan.container;
    proto = swToMan.updatedProtocol;
    assert.strictEqual(proto.supplements.length, 0, 'Manual blank supplements starts empty');
    assert.strictEqual(proto.exercise.items.length, originalExerciseCount, 'E09-22: Exercise content MUST remain intact');

    // Edit manual supplement list & reload from storage
    const customManualSupps = [{
      id: 'man_supp_1',
      catalog_id: 'supp_custom',
      generic_nutrient: 'Vitamin D3 (Manual Test)',
      chemical_form: 'Cholecalciferol',
      total_compound_dose: '1000 IU',
      elemental_dose_value: 1000,
      elemental_dose_unit: 'IU',
      frequency: 'Once daily',
      administration_time: '09:00 AM',
      relation_to_meal: 'with_meal' as const,
      indication_en: 'Manual clinician addition',
      indication_bn: 'ম্যানুয়াল',
      duration_weeks: 8,
      evidence_grade: 'clinical_guideline' as const,
      approval_status: 'draft_candidate' as const,
      safety_warnings: []
    }];
    proto = applySectionDataToProtocol(proto, 'supplements', customManualSupps, 'manual_assisted');
    ws = saveSectionWorkspaceEntry(ws, 'supplements', 'manual_assisted', customManualSupps, 'saved_draft', storage).container;

    // Switch Supplements back to Automatic -> original automatic supplements restored!
    const swBackAuto = switchProtocolSectionAuthoringMode(ws, proto, 'supplements', 'automatic', {}, storage);
    assert.strictEqual(swBackAuto.success, true);
    assert.strictEqual(swBackAuto.updatedProtocol.supplements.length, originalSuppsCount);
    assert.strictEqual(swBackAuto.updatedProtocol.exercise.items.length, originalExerciseCount);

    // E09-23: Reload section workspace container from storage -> BOTH Manual and Automatic Supplements survive
    const reloadedWs = loadOrInitializeProtocolSectionWorkspaces(pt.id, 'vis_proto', swBackAuto.updatedProtocol, storage);
    assert.strictEqual(reloadedWs.sections.supplements?.automatic?.data.length, originalSuppsCount);
    assert.strictEqual(reloadedWs.sections.supplements?.manual_assisted?.data.length, 1);
    assert.strictEqual(reloadedWs.sections.supplements?.manual_assisted?.data[0].generic_nutrient, 'Vitamin D3 (Manual Test)');
  });

  it('B01: Malformed journal, orphaned commit marker, stale container protection, and unresolved recovery propagation', () => {
    const storage = new InMemoryTestStorage();
    const pt = makePatient('pt_b01_edge', 'vis_b01_edge');
    const traffic = resolveConflicts(allFoods, pt.selected_conditions, [], pt.confirmed_allergies);
    let container = loadOrMigrateVisitWorkspace(pt.id, 'vis_b01_edge', null, storage);
    const autoBase = generateWeeklyDietPlan(pt, allFoods, traffic, makeP3(pt, 'vis_b01_edge'));
    const save1 = saveWorkspaceRecordDurably(container, 'automatic', autoBase, {}, storage);
    assert.strictEqual(save1.success, true);
    assert.strictEqual(save1.cleanup_pending, false);
    const staleContainer = JSON.parse(JSON.stringify(save1.container));
    container = save1.container;

    // 1. Newer save on automatic makes staleContainer outdated
    const newerPlan = { ...autoBase, version: autoBase.version + 1 };
    const save2 = saveWorkspaceRecordDurably(container, 'automatic', newerPlan, { clinicianModified: true }, storage);
    assert.strictEqual(save2.success, true);
    const staleOverwrite = saveWorkspaceRecordDurably(staleContainer, 'automatic', autoBase, {}, storage);
    assert.strictEqual(staleOverwrite.success, false, 'Stale container must not overwrite newer verified save');

    // 2. Orphaned commit marker with unapplied fingerprint flags unresolved
    const markerKey = getWorkspaceCommitMarkerKey(pt.id, 'vis_b01_edge');
    storage.setItem(markerKey, {
      tx_id: 'tx_orphan',
      patient_id: pt.id,
      visit_id: 'vis_b01_edge',
      mode: 'automatic',
      workspace_id: container.workspaces.automatic!.workspace_id,
      plan_key: 'k1',
      container_key: 'c1',
      plan_fingerprint: 'fp1',
      container_fingerprint: 'unmatched_fp',
      committed_at: new Date().toISOString()
    });
    const orphanLoad = loadOrMigrateVisitWorkspace(pt.id, 'vis_b01_edge', null, storage);
    assert.strictEqual(orphanLoad.unresolved_recovery, true, 'Orphaned unmatched commit marker must propagate unresolved_recovery');
    const blockedSwitch = switchVisitWorkspaceMode(orphanLoad, 'manual_assisted', {}, storage);
    assert.strictEqual(blockedSwitch.success, false, 'Unresolved recovery must block mode switching');
    const blockedSelect = selectPrescriptionWorkspace(orphanLoad, 'automatic', storage);
    assert.strictEqual(blockedSelect.success, false, 'Unresolved recovery must block workspace selection');
    storage.removeItem(markerKey);

    // 3. Malformed journal flags unresolved
    const journalKey = getWorkspaceJournalKey(pt.id, 'vis_b01_edge');
    storage.setItem(journalKey, { corrupted: true } as any);
    const malRec = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', storage);
    assert.strictEqual(malRec.unresolved, true, 'Malformed journal must be flagged unresolved');
    storage.removeItem(journalKey);

    // 4. C02 Adversarial: Wrong patient/visit identity, invalid phase/mode, wrong keys & incomplete committed cleanup
    const validWsId = container.workspaces.automatic!.workspace_id;
    const validPlanKey = getScopedWeeklyPlanKey(pt.id, 'vis_b01_edge', validWsId);
    const validContKey = getVisitWorkspaceContainerKey(pt.id, 'vis_b01_edge');

    // 4a. Wrong patient identity in journal -> unresolved: true (never clean) and not deleted
    storage.setItem(journalKey, {
      tx_id: 'tx_wrong_pt',
      phase: 'preparing',
      patient_id: 'other_patient',
      visit_id: 'vis_b01_edge',
      mode: 'automatic',
      workspace_id: validWsId,
      plan_key: validPlanKey,
      container_key: validContKey,
      marker_key: markerKey,
      marker_fingerprint: '',
      plan: newerPlan,
      container: save2.container,
      started_at: new Date().toISOString()
    });
    const wrongPtRec = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', storage);
    assert.strictEqual(wrongPtRec.unresolved, true, 'C02: Wrong patient identity journal must be unresolved');
    assert.ok(storage.getItem(journalKey) !== null, 'C02: Wrong-identity journal must not be silently deleted');
    storage.removeItem(journalKey);

    // 4b. Wrong visit identity in journal -> unresolved: true
    storage.setItem(journalKey, {
      tx_id: 'tx_wrong_vis',
      phase: 'preparing',
      patient_id: pt.id,
      visit_id: 'other_visit',
      mode: 'automatic',
      workspace_id: validWsId,
      plan_key: validPlanKey,
      container_key: validContKey,
      marker_key: markerKey,
      marker_fingerprint: '',
      plan: newerPlan,
      container: save2.container,
      started_at: new Date().toISOString()
    });
    const wrongVisRec = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', storage);
    assert.strictEqual(wrongVisRec.unresolved, true, 'C02: Wrong visit identity journal must be unresolved');
    storage.removeItem(journalKey);

    // 4c. Invalid phase or authoring mode -> unresolved: true
    storage.setItem(journalKey, {
      tx_id: 'tx_bad_phase',
      phase: 'invalid_phase' as any,
      patient_id: pt.id,
      visit_id: 'vis_b01_edge',
      mode: 'automatic',
      workspace_id: validWsId,
      plan_key: validPlanKey,
      container_key: validContKey,
      marker_key: markerKey,
      marker_fingerprint: '',
      plan: newerPlan,
      container: save2.container,
      started_at: new Date().toISOString()
    });
    const badPhaseRec = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', storage);
    assert.strictEqual(badPhaseRec.unresolved, true, 'C02: Invalid journal phase must be unresolved');
    storage.removeItem(journalKey);

    // 4d. Incorrect storage key in journal -> unresolved: true
    storage.setItem(journalKey, {
      tx_id: 'tx_bad_key',
      phase: 'preparing',
      patient_id: pt.id,
      visit_id: 'vis_b01_edge',
      mode: 'automatic',
      workspace_id: validWsId,
      plan_key: 'tampered_plan_key',
      container_key: validContKey,
      marker_key: markerKey,
      marker_fingerprint: '',
      plan: newerPlan,
      container: save2.container,
      started_at: new Date().toISOString()
    });
    const badKeyRec = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', storage);
    assert.strictEqual(badKeyRec.unresolved, true, 'C02: Incorrect plan_key in journal must be unresolved');
    storage.removeItem(journalKey);

    // 4e. Committed transaction where cleanup fails -> unresolved: true via read-back verification
    const noCleanupStorage: WorkspaceStorageLike = {
      getItem: (k: string) => storage.getItem(k),
      setItem: (k: string, v: any) => storage.setItem(k, v),
      removeItem: () => { /* simulate failed cleanup */ },
    };
    const saveCleanupFail = saveWorkspaceRecordDurably(
      save2.container,
      'automatic',
      { ...newerPlan, version: newerPlan.version + 1 },
      { clinicianModified: true },
      noCleanupStorage
    );
    assert.strictEqual(saveCleanupFail.cleanup_pending, true, 'C02: Save reports cleanup_pending when removeItem fails');
    const recCleanupFail = recoverInterruptedWorkspaceWrite(pt.id, 'vis_b01_edge', noCleanupStorage);
    assert.strictEqual(recCleanupFail.recovered, true);
    assert.strictEqual(recCleanupFail.unresolved, true, 'C02: Failed committed cleanup must remain unresolved via read-back');
    storage.removeItem(journalKey);
    storage.removeItem(markerKey);
  });
});
