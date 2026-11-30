/**
 * SHUDDHO PHASE R9 — HYBRID BANGLADESH FOOD PRICE INTELLIGENCE, FLEXIBLE PRESCRIPTION & FAMILY KITCHEN SUITE
 * Covers Sections 39–43 & Addendum Section 61.
 */

import assert from 'node:assert/strict';
import { FoodItem, PatientProfile, WeeklyDietPlan } from '../src/types';
import { R8_BASELINE_FOODS } from '../src/engine/r8/foodFoundation';
import { ALL_REVIEWED_BD_RECIPES, R8_REPRESENTATIVE_RECIPES } from '../src/data/r8RecipesData';
import {
  applyRecipeToMealSafely,
  approvePatientRecipeSnapshot,
  authorizeAndApprovePatientRecipe,
  clearRecipeRecoveryState,
  computeDietChartSignature,
  computeRecipeClinicalContextSignature,
  computeRecipeContentFingerprint,
  deriveRecipesFromDietChart,
  executeAtomicRecipeApplicationTransaction,
  getRecipeRecoveryFlagKey,
  getWeeklyPlanStorageKey,
  hasUnresolvedRecipeRecoveryState,
  markStalePatientRecipesForDietChange,
  PENDING_RECIPE_TX_KEY,
  RECIPE_HISTORY_STORAGE_KEY,
  RecipeStorageAdapter,
  recommendPersonalizedRecipes,
  reconcileApprovedRecipesOnPlanApproval,
  recoverPendingRecipeTransaction,
  upsertPatientRecipeRecord,
  validatePatientRecipeAuthorization,
} from '../src/engine/r9/personalizedRecipeIntelligence';
import { buildR5NutritionAdjustmentContract } from '../src/engine/r5NutritionContract';
import { resolveConflicts } from '../src/engine/conflictResolver';
import {
  buildPatientReportProjection,
  evaluateFlexiblePrescriptionReleaseAuth,
  validateReportReleaseEligibility,
} from '../src/engine/reports/dualReportEngine';
import { approveWeeklyDietPlan } from '../src/engine/weeklyPlanner';
import { calculateServingCostFromPrice, normalizePricePerUnit } from '../src/engine/r9/priceNormalization';
import {
  canPublishCentralPriceChanges,
  exportPriceSnapshotCsv,
  getInitialR9PriceSnapshot,
  mergeObservationsIdempotently,
  publishCentralPriceSnapshot,
  validatePriceObservation,
} from '../src/engine/r9/priceRegistry';
import { evaluatePriceFreshness, resolveFoodMarketPrice } from '../src/engine/r9/priceResolution';
import {
  classifyDynamicAffordability,
  computeRelativePriceIndex,
  evaluatePersistentReclassificationCandidates,
} from '../src/engine/r9/affordabilityClassification';
import { computeFoodHistoricalSummary, computeGroupPlanningPriceIndices } from '../src/engine/r9/historicalPriceIntelligence';
import { computeNutrientAffordabilityForFood, rankFoodsByNutrientAffordability } from '../src/engine/r9/nutrientAffordability';
import {
  approveFlexiblePrescriptionSnapshot,
  buildFlexibleMealConstructionGuide,
  buildFlexiblePrescriptionDraft,
  buildProposalSubmissionFromOptResult,
  buildProposalSubmissionFromWeeklyOptResult,
  calculateDayPlanMarketCost,
  calculateWeeklyPlanMarketCost,
  computeFlexibleRulesFingerprint,
  computeFlexibleSnapshotContentFingerprint,
  optimizeDietAffordability,
  optimizeWeeklyDietAffordability,
  validateAndApplyProposalToWeeklyPlan,
  validateFlexibleSelectionSpace,
} from '../src/engine/r9/affordabilityOptimizer';
import {
  aggregateHouseholdRecipeIngredients,
  buildHouseholdMemberFromPatient,
  createInitialHouseholdForPatient,
  planHouseholdSharedRecipe,
} from '../src/engine/r9/familyKitchenEngine';
import { buildMealPrepSchedule, buildSmartGroceryPlan, exportGroceryPlanCsv } from '../src/engine/r9/groceryPlanner';
import { buildProposalSubmissionFromWhatIf, simulateWhatIfScenario } from '../src/engine/r9/scenarioSimulator';
import {
  applySyncResultsToSnapshot,
  parseAgoraHtmlToObservations,
  parseBazarDorRscToObservations,
  parseHtmlTableToObservations,
  parseMarketPriceCsv,
} from '../scripts/market-prices/adapters';

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const basePatient = {
  id: 'p_r9_01',
  schema_version: 2,
  name: 'Mrs. R9 Test Patient',
  age: 45,
  gender: 'female',
  weight_kg: 62,
  height_cm: 158,
  current_phase: 2,
  visit_date: '2026-11-28',
  current_visit_id: 'vis_r9_01',
  confirmed_allergies: ['shrimp'],
  clinician_disallowed_foods: ['beef'],
  selected_conditions: ['t2d_ir' as any],
} as unknown as PatientProfile;

console.log('\n=== PHASE R9 AFFORDABILITY, SYNC, FAMILY KITCHEN & WHAT-IF TEST SUITE ===\n');

check('R9-A1..A4: Normalization, single edible_fraction application, liquid/package guards & retail/wholesale separation', () => {
  const kgNorm = normalizePricePerUnit({ reference_price: 135, purchase_unit: 'kg', purchase_quantity: 1 });
  assert.equal(kgNorm.ok, true);
  assert.equal(kgNorm.bdt_per_g, 0.135);

  // Liquid without explicit density cannot assume 1 mL = 1 g
  const liquidNoDensity = normalizePricePerUnit({ reference_price: 180, purchase_unit: 'L', purchase_quantity: 1 });
  assert.equal(liquidNoDensity.bdt_per_g, null);

  // Packet without known_unit_weight_g remains unresolved
  const pktNoWeight = normalizePricePerUnit({ reference_price: 50, purchase_unit: 'packet', purchase_quantity: 1 });
  assert.equal(pktNoWeight.ok, false);

  const snap = getInitialR9PriceSnapshot();
  const rohu = R8_BASELINE_FOODS.find(f => f.id === 'f_09_0005')!;
  const res = resolveFoodMarketPrice({ food_id: rohu.id, division: 'Dhaka', snapshot: snap, price_type: 'retail' });
  const sc = calculateServingCostFromPrice({ food: rohu, prescribed_edible_g: 100, resolved_price: res });
  assert.equal(sc.is_available, true);
  assert.ok(sc.required_purchase_g >= 100); // Edible fraction applied ONCE

  // Wholesale observation must NOT be returned for retail optimization
  const wsSnap = {
    ...snap,
    observations: [
      {
        ...snap.observations[0],
        price_observation_id: 'ws_only_item',
        food_id: 'f_01_0099',
        price_type: 'wholesale' as const,
        normalized_price: 40,
      },
    ],
  };
  const retailLookup = resolveFoodMarketPrice({ food_id: 'f_01_0099', division: 'Dhaka', snapshot: wsSnap, price_type: 'retail' });
  assert.equal(retailLookup.resolved_price_bdt_per_kg_or_unit, null);
});

check('R9-B1..B5: Uniform inflation preserves relative ordering; single spike does not alter baseline tier; persistent shift suggests review', () => {
  const snap = getInitialR9PriceSnapshot();
  const rpi1 = computeRelativePriceIndex(65, 72.5);
  // Uniform 20% inflation on both food and group median preserves exact ratio
  const rpi2 = computeRelativePriceIndex(65 * 1.2, 72.5 * 1.2);
  assert.equal(rpi1, rpi2);

  // Single spike yields dynamic temporarily_expensive without changing baseline tier
  const spikedSnap = {
    ...snap,
    observations: snap.observations.map(o =>
      o.food_id === 'f_01_0012' && o.division === 'Dhaka' ? { ...o, normalized_price: 110 } : o
    ),
  };
  const dyn = classifyDynamicAffordability({
    food_id: 'f_01_0012',
    comparison_group: 'grain',
    current_price: 110,
    baseline_tier: 'economy',
    snapshot: spikedSnap,
  });
  assert.equal(dyn, 'temporarily_expensive');
  assert.equal(snap.baseline_tiers.find(b => b.food_id === 'f_01_0012')?.baseline_tier, 'economy');

  // Unclassified food without tier stays unclassified
  const unclass = resolveFoodMarketPrice({ food_id: 'f_99_unclassified', division: 'Dhaka', snapshot: snap });
  assert.equal(unclass.baseline_tier, 'unclassified');

  // Persistent shift (>=3 history entries) triggers suggestion
  const persistentSnap = {
    ...snap,
    observations: snap.observations.map(o =>
      o.food_id === 'f_01_0012' ? { ...o, normalized_price: 130 } : o
    ),
    historical_series: [
      { ...snap.observations[0], price_observation_id: 'h1', normalized_price: 125 },
      { ...snap.observations[0], price_observation_id: 'h2', normalized_price: 130 },
      { ...snap.observations[0], price_observation_id: 'h3', normalized_price: 135 },
    ],
  };
  const suggestions = evaluatePersistentReclassificationCandidates(persistentSnap, 3);
  assert.ok(suggestions.some(s => s.food_id === 'f_01_0012'));
});

check('R9-C1..C7: Admin override precedence, expiry, freshness, role-gated publishing & historical medians', () => {
  const snap = getInitialR9PriceSnapshot();
  assert.equal(canPublishCentralPriceChanges('CLINICAL_DIRECTOR'), true);
  assert.equal(canPublishCentralPriceChanges('TREATING_NUTRITIONIST'), false);
  assert.equal(canPublishCentralPriceChanges('ASSISTANT_DIETITIAN'), false);
  assert.equal(publishCentralPriceSnapshot({ snapshot: snap, role: 'ASSISTANT_DIETITIAN', clinicianId: 'u1' }).ok, false);

  const withOverride = {
    ...snap,
    manual_overrides: [
      {
        override_id: 'ov1',
        food_id: 'f_01_0012',
        division: 'Dhaka',
        override_value_bdt: 55,
        purchase_unit: 'kg' as const,
        purchase_quantity: 1,
        reason: 'Subsidy check',
        source: 'Admin',
        created_at: '2026-11-28T00:00:00Z',
        effective_from: '2026-11-25',
        effective_until: '2026-12-05',
        admin_id: 'DIR_1',
        is_active: true,
      },
      {
        override_id: 'ov_expired',
        food_id: 'f_02_0008',
        division: 'Dhaka',
        override_value_bdt: 99,
        purchase_unit: 'kg' as const,
        purchase_quantity: 1,
        reason: 'Old expired',
        source: 'Admin',
        created_at: '2026-10-01T00:00:00Z',
        effective_from: '2026-10-01',
        effective_until: '2026-10-15',
        admin_id: 'DIR_1',
        is_active: true,
      },
    ],
  };

  const ovRes = resolveFoodMarketPrice({ food_id: 'f_01_0012', division: 'Dhaka', snapshot: withOverride, reference_now_iso: '2026-11-28T12:00:00Z' });
  assert.equal(ovRes.resolution_tier, 'active_admin_override');
  assert.equal(ovRes.resolved_price_bdt_per_kg_or_unit, 55);

  const expRes = resolveFoodMarketPrice({ food_id: 'f_02_0008', division: 'Dhaka', snapshot: withOverride, reference_now_iso: '2026-11-28T12:00:00Z' });
  assert.notEqual(expRes.resolution_tier, 'active_admin_override');

  assert.equal(evaluatePriceFreshness('2026-11-26', '2026-11-28T12:00:00Z'), 'fresh');
  assert.equal(evaluatePriceFreshness('2026-11-22', '2026-11-28T12:00:00Z'), 'recent');
  assert.equal(evaluatePriceFreshness('2026-11-10', '2026-11-28T12:00:00Z'), 'stale');
  assert.equal(evaluatePriceFreshness('2026-09-01', '2026-11-28T12:00:00Z'), 'very_stale');

  const hist = computeFoodHistoricalSummary('f_01_0012', snap);
  assert.ok(hist.observation_count >= 3);
  assert.ok(computeGroupPlanningPriceIndices(snap).length >= 3);
});

check('R9-D1..D6: Source adapters (TCB Dhaka isolation, negative rejection, ambiguous staging, idempotency, offline fallback)', () => {
  const snap = getInitialR9PriceSnapshot();
  const csv = [
    'commodity,division,district,price_type,unit,quantity,price_min,price_max,reference_price,observation_date',
    'Lentil / Masoor Dal (Small grain),Chattogram,Chattogram,retail,kg,1,132,138,,2026-11-27',
    'Mixed Small Indigenous Fish,Dhaka,Dhaka,retail,kg,1,,,310,2026-11-27',
    'Coarse Rice (Swarna/BR-11),Dhaka,Dhaka,retail,kg,1,,,-25,2026-11-27',
  ].join('\n');

  // TCB must enforce Dhaka scope rather than mislabeling as Chattogram
  const parsedTcb = parseMarketPriceCsv({
    csv_text: csv,
    source_name: 'TCB',
    mappings: snap.commodity_mappings,
    existing_observations: snap.observations,
  });
  assert.equal(parsedTcb.accepted.length, 1);
  assert.equal(parsedTcb.accepted[0].division, 'Dhaka');
  assert.equal(parsedTcb.accepted[0].is_midpoint_estimate, true);
  assert.equal(parsedTcb.staged_for_review.length, 1);
  assert.equal(parsedTcb.rejected.length, 1);

  // Idempotent duplicate merge
  const m1 = mergeObservationsIdempotently(snap.observations, parsedTcb.accepted);
  const m2 = mergeObservationsIdempotently(m1.merged, parsedTcb.accepted);
  assert.equal(m2.added, 0);

  // Failed HTML parse preserves existing snapshot
  const emptyHtml = parseHtmlTableToObservations({
    html: '<html><body>No table</body></html>',
    source_name: 'DAM',
    source_url: 'https://market.dam.gov.bd/',
    observation_date: '2026-11-28',
    mappings: snap.commodity_mappings,
  });
  const afterFail = applySyncResultsToSnapshot(snap, emptyHtml);
  assert.equal(afterFail.snapshot.observations.length, snap.observations.length);
  assert.equal(validatePriceObservation({ food_id: 'f_01_0012', division: 'Dhaka', price_type: 'retail', reference_price: -5 }).valid, false);
});

check('R9-E1..E3: Nutrient affordability ranking & missing/zero nutrient unavailability', () => {
  const snap = getInitialR9PriceSnapshot();
  const ranked = rankFoodsByNutrientAffordability({
    nutrient_key: 'protein',
    target_amount: 10,
    target_unit: 'g',
    division: 'Dhaka',
    snapshot: snap,
    patient: basePatient,
    only_clinically_eligible: true,
  });
  assert.ok(ranked.some(r => r.is_available && (r.cost_for_target_bdt || 0) > 0));

  // Food with 0 protein -> unavailable rather than divide by zero
  const zeroProtFood: FoodItem = {
    ...(R8_BASELINE_FOODS[0] as any),
    id: 'f_zero_prot',
    name_en: 'Zero Protein Oil',
    per_100g: { kcal: 900, protein_g: 0, carbs_g: 0, fat_g: 100, fiber_g: 0 },
  };
  const zeroRes = computeNutrientAffordabilityForFood({
    food: zeroProtFood,
    nutrient_key: 'protein',
    target_amount: 10,
    target_unit: 'g',
    division: 'Dhaka',
    snapshot: snap,
  });
  assert.equal(zeroRes.is_available, false);
  assert.equal(zeroRes.cost_for_target_bdt, null);
});

check('R9-F1..F6: U09 Budget optimizer enforces clinical safety, locked foods, infeasible budget & qualitative mode', () => {
  const snap = getInitialR9PriceSnapshot();
  const duckEgg = R8_BASELINE_FOODS.find(f => f.id === 'f_11_0004')!;
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const plan: WeeklyDietPlan = {
    plan_id: 'plan_r9_opt',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
    days: [
      {
        day_number: 1,
        day_name_bn: '১ম দিন',
        day_name_en: 'Day 1',
        safety_decision: 'SAFE',
        summary: { total_kcal: 1500, total_protein_g: 55, total_carbs_g: 200, total_fat_g: 45, total_fiber_g: 20 } as any,
        meals: [
          {
            id: 'm1',
            meal_type: 'breakfast',
            title_bn: 'নাস্তা',
            title_en: 'Breakfast',
            target_time: '08:00',
            meal_calories: 400,
            meal_protein_g: 15,
            meal_carbs_g: 50,
            meal_fat_g: 12,
            items: [
              { id: 'i_egg', food_id: duckEgg.id, food_name_bn: duckEgg.name_bn, food_name_en: duckEgg.name_en, category: 'protein', raw_weight_g: 65, cooked_weight_g: 65, cooked_display_bn: '১টি', cooked_display_en: '1 egg', kcal: 120, protein_g: 8, carbs_g: 1, fat_g: 9, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', alternatives: [] },
              { id: 'i_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '১ বাটি', cooked_display_en: '1 bati', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: true, alternatives: [] },
            ] as any,
          } as any,
        ],
      },
    ],
  };

  const dayCost = calculateDayPlanMarketCost({ day: plan.days[0], division: 'Dhaka', snapshot: snap });
  assert.ok(dayCost.known_cost_bdt > 0);

  // Relative economy mode works qualitatively without fabricated BDT savings
  const relRes = optimizeDietAffordability({
    request: { plan, mode: 'relative_economy', division: 'Dhaka' },
    patient: basePatient,
    snapshot: snap,
  });
  assert.equal(relRes.is_qualitative_only, true);
  assert.equal(relRes.estimated_daily_savings_bdt, null);
  // Locked rice item must never be swapped
  assert.equal(relRes.proposed_swaps.some(s => s.item_id === 'i_rice'), false);

  // Infeasible 1 BDT budget reported honestly
  const infRes = optimizeDietAffordability({
    request: { plan, mode: 'exact_budget', daily_budget_bdt: 1, division: 'Dhaka' },
    patient: basePatient,
    snapshot: snap,
  });
  assert.equal(infRes.strict_budget_satisfied, false);
  assert.ok(Boolean(infRes.conflict_message_en));
});

check('R9-G1..G5: U10 Family Kitchen allergy cross-contact & U12 Smart Grocery single-count recipes + pantry deduction', () => {
  const snap = getInitialR9PriceSnapshot();
  const sesameRecipe = R8_REPRESENTATIVE_RECIPES.find(r => r.recipe_id === 'rec_bd_cauliflower_sesame_steam')!;
  const hhAlloc = planHouseholdSharedRecipe({
    household: {
      household_id: 'hh1',
      household_name: 'Rahman Family',
      division: 'Dhaka',
      members: [
        { member_id: 'm1', name: 'Allergic Member', relationship: 'Mother', is_pediatric: false, confirmed_allergies: ['sesame'], disallowed_foods: [], portion_servings: 1, is_clinically_authorized: true },
        { member_id: 'm2', name: 'Child', relationship: 'Son', is_pediatric: true, age_years: 7, clinical_needs_unknown: true, confirmed_allergies: [], disallowed_foods: [], portion_servings: 0.75, is_clinically_authorized: false },
      ],
    },
    recipe: sesameRecipe,
    snapshot: snap,
  });
  assert.equal(hhAlloc.prep_mode, 'separate_meal');
  assert.ok(Boolean(hhAlloc.cross_contact_warning_en));
  assert.equal(hhAlloc.member_allocations[1].clinical_status, 'review_required');

  const dalRecipe = R8_REPRESENTATIVE_RECIPES.find(r => r.recipe_id === 'rec_bd_masoor_dal')!;
  const planWithRecipe: WeeklyDietPlan = {
    plan_id: 'plan_groc',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'draft',
    is_approved: false,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
    days: [
      {
        day_number: 1,
        day_name_bn: '১ম দিন',
        day_name_en: 'Day 1',
        safety_decision: 'SAFE',
        summary: {} as any,
        meals: [
          {
            id: 'm1',
            meal_type: 'lunch',
            title_bn: 'দুপুর',
            title_en: 'Lunch',
            target_time: '13:00',
            meal_calories: 300,
            meal_protein_g: 15,
            meal_carbs_g: 40,
            meal_fat_g: 5,
            items: [
              {
                id: 'rec_1',
                food_id: dalRecipe.recipe_id,
                food_name_bn: dalRecipe.name_bn,
                food_name_en: dalRecipe.name_en,
                category: 'protein',
                raw_weight_g: 150,
                cooked_weight_g: 300,
                cooked_display_bn: '১ বাটি',
                cooked_display_en: '1 bati',
                kcal: 200,
                protein_g: 12,
                carbs_g: 30,
                fat_g: 3,
                fiber_g: 4,
                prep_note_bn: '',
                prep_note_en: '',
                traffic_status: 'GREEN',
                is_recipe_item: true,
                recipe_reference: {
                  recipe_id: dalRecipe.recipe_id,
                  version: dalRecipe.version,
                  recipe_servings_base: dalRecipe.servings,
                  prescribed_servings: 1,
                  ingredients_snapshot: dalRecipe.ingredients.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g })),
                },
                // Hypothetical alternative MUST NOT be included in mandatory grocery list!
                alternatives: [{ food_id: 'f_09_0005', name_bn: 'সরপুঁটি', name_en: 'Olive barb', raw_weight_g: 200, cooked_display_bn: '২০০g', cooked_display_en: '200g', kcal: 200, protein_g: 30, traffic_status: 'GREEN' }],
              },
            ],
          } as any,
        ],
      },
    ],
  };

  const groc = buildSmartGroceryPlan({
    plans: [planWithRecipe],
    division: 'Dhaka',
    snapshot: snap,
    pantry_stock_g: { f_02_0008: 10 },
  });
  assert.equal(groc.is_draft_derived, true);
  assert.equal(groc.items.some(i => i.food_id === 'f_09_0005'), false);
  const lentilItem = groc.items.find(i => i.food_id === 'f_02_0008')!;
  assert.ok(lentilItem.remaining_to_purchase_g < lentilItem.as_purchased_required_g);
  assert.ok(exportGroceryPlanCsv(groc).includes('DRAFT_DERIVED'));
});

check('R9-H1..H5: U13 What-If isolation/inflation & Addendum Flexible/Hybrid Modes + U21 Privacy', () => {
  const snap = getInitialR9PriceSnapshot();
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const plan: WeeklyDietPlan = {
    plan_id: 'plan_sim',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 2,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 350, protein_g: 7, carbs_g: 75, fat_g: 2 },
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
    days: [
      {
        day_number: 1,
        day_name_bn: '১ম দিন',
        day_name_en: 'Day 1',
        safety_decision: 'SAFE',
        summary: {} as any,
        meals: [
          {
            id: 'm1',
            meal_type: 'lunch',
            title_bn: 'দুপুর',
            title_en: 'Lunch',
            target_time: '13:00',
            meal_calories: 344,
            meal_protein_g: 6.5,
            meal_carbs_g: 76,
            meal_fat_g: 0.4,
            items: [
              { id: 'i1', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '১ বাটি', cooked_display_en: '1 bati', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', alternatives: [] },
            ],
          } as any,
        ],
      },
    ],
  };

  // +10% inflation scenario does not mutate real snapshot
  const sim = simulateWhatIfScenario({
    scenario: {
      scenario_id: 's1',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      plan_id: 'plan_sim',
      plan_version: 2,
      price_snapshot_version: snap.snapshot_version,
      label_en: '+10% Inflation',
      created_at: '2026-11-28T00:00:00Z',
      price_inflation_pct: 10,
    },
    plan,
    patient: basePatient,
    visitId: 'vis_r9_01',
    snapshot: snap,
    division: 'Dhaka',
  });
  assert.equal(sim.is_valid_context, true);
  assert.ok((sim.simulated_cost_bdt || 0) > (sim.baseline_cost_bdt || 0));
  assert.equal(snap.observations.find(o => o.food_id === rice.id && o.division === 'Dhaka')?.normalized_price, 65);

  // Stale plan_version scenario rejected
  const staleSim = simulateWhatIfScenario({
    scenario: {
      scenario_id: 's2',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      plan_id: 'plan_sim',
      plan_version: 1, // stale!
      price_snapshot_version: snap.snapshot_version,
      label_en: 'Stale',
      created_at: '2026-11-28T00:00:00Z',
    },
    plan,
    patient: basePatient,
    visitId: 'vis_r9_01',
    snapshot: snap,
    division: 'Dhaka',
  });
  assert.equal(staleSim.is_valid_context, false);

  // Flexible Meal Guide respects confirmed allergies & U21 privacy
  const flex = buildFlexibleMealConstructionGuide({
    patient: basePatient,
    snapshot: snap,
    division: 'Dhaka',
    include_affordability_labels: true,
    r5_contract: buildR5NutritionAdjustmentContract({ patient: basePatient }),
  });
  assert.equal(flex.length, 3);
  assert.equal(flex.some(s => s.authorized_options.some(o => o.name_en.toLowerCase().includes('shrimp'))), false);

  // R9-A Authoritative Flexible Prescription Workflow: authorize canonical draft rather than generating at render time!
  const standaloneFlexPatient = {
    ...basePatient,
    calculated: {
      target_calories: 1650,
      target_protein_g: 62,
      target_carbs_g: 210,
      target_fat_g: 50,
      is_unmeasured: false,
    },
  } as unknown as PatientProfile;
  const r5C = buildR5NutritionAdjustmentContract({ patient: standaloneFlexPatient });
  const baseTrafficLight = resolveConflicts(
    R8_BASELINE_FOODS,
    standaloneFlexPatient.selected_conditions,
    [],
    standaloneFlexPatient.confirmed_allergies,
    standaloneFlexPatient.clinician_disallowed_foods,
    [],
    2,
    r5C
  );
  const flexDraft = buildFlexiblePrescriptionDraft({
    patient: { ...standaloneFlexPatient, exploratory_sensitivity_notes: ['Mild IgG papaya screen'] } as any,
    visitId: 'vis_r9_01',
    mode: 'flexible',
    weeklyDietPlan: null,
    trafficLight: baseTrafficLight as any,
    r5_contract: r5C,
    snapshot: snap,
    division: 'Dhaka',
    include_affordability_labels: true,
  });
  assert.equal(flexDraft.safety_compliant, true);
  assert.equal(flexDraft.requires_reconciliation, false);
  // Missing anthropometrics & no target plan MUST require reconciliation (never fabricate 60/100/50g!)
  const missingReqDraft = buildFlexiblePrescriptionDraft({
    patient: { id: 'p_no_wt', name: 'Missing Metrics', confirmed_allergies: [], clinician_disallowed_foods: [] } as any,
    visitId: 'vis_empty',
    mode: 'flexible',
  });
  assert.equal(missingReqDraft.requires_reconciliation, true);
  assert.equal(missingReqDraft.safety_compliant, false);
  assert.equal(approveFlexiblePrescriptionSnapshot({ draft: missingReqDraft, clinicianId: 'DR_1' }).ok, false);

  const approvedFlex = approveFlexiblePrescriptionSnapshot({ draft: flexDraft, clinicianId: 'DR_R9_FLEX' });
  assert.equal(approvedFlex.ok, true);
  if (!approvedFlex.ok) throw new Error('Expected flexible rx approval');

  // Unapproved draft flexible Rx must NOT render or release
  const blockedFlexReport = buildPatientReportProjection({
    patient: standaloneFlexPatient,
    dietChart: [],
    weeklyDietPlan: null,
    trafficLight: baseTrafficLight as any,
    r9Config: {
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'flexible',
      enable_r9_intelligence: true,
      show_affordability_classification: true,
      use_regional_market_prices: true,
      enable_nutrient_cost_intelligence: true,
      enable_budget_optimization: true,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: true,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: false,
        flexible_food_selection_guide: true,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: true,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
      },
      created_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
    },
    r9PriceSnapshot: snap,
    flexiblePrescription: flexDraft, // unapproved draft!
  });
  assert.equal(blockedFlexReport.is_released, false);
  assert.equal(blockedFlexReport.r9_flexible_meal_guide, undefined);

  // Authorized standalone Flexible Rx releases cleanly WITHOUT requiring a fixed 7-day weeklyDietPlan!
  const reportFlex = buildPatientReportProjection({
    patient: standaloneFlexPatient,
    dietChart: [],
    weeklyDietPlan: null,
    trafficLight: baseTrafficLight as any,
    r9Config: {
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'flexible',
      enable_r9_intelligence: true,
      show_affordability_classification: true,
      use_regional_market_prices: true,
      enable_nutrient_cost_intelligence: true,
      enable_budget_optimization: true,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: true,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: false,
        flexible_food_selection_guide: true,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: true,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
      },
      created_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
    },
    r9PriceSnapshot: snap,
    flexiblePrescription: approvedFlex.approved,
  });
  assert.equal(reportFlex.is_released, true);
  assert.equal(reportFlex.r9_prescription_mode, 'flexible');
  assert.ok((reportFlex.r9_flexible_meal_guide || []).length > 0);
  const reportJson = JSON.stringify(reportFlex);
  assert.equal(/\b\d+\s*kcal\b/i.test(reportJson), false);
  assert.equal(reportJson.includes('"protein_g"'), false);

  // R9-B Atomic Proposal Mutation Boundary Checks
  const chira = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0010')!;
  const badStaleProp = validateAndApplyProposalToWeeklyPlan({
    proposal: {
      proposal_id: 'prop_stale',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      baseline_plan_id: 'plan_sim',
      baseline_plan_version: 1, // stale version!
      created_at: '2026-11-29T00:00:00Z',
      changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 }],
    },
    weeklyDietPlan: plan,
    patient: basePatient,
    activeVisitId: 'vis_r9_01',
  });
  assert.equal(badStaleProp.ok, false);

  const atomicRejectMulti = validateAndApplyProposalToWeeklyPlan({
    proposal: {
      proposal_id: 'prop_atomic_fail',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      baseline_plan_id: 'plan_sim',
      baseline_plan_version: 2,
      created_at: '2026-11-29T00:00:00Z',
      changes: [
        { day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 },
        { day_number: 1, meal_id: 'm1', item_id: 'NONEXISTENT_ID', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 50 },
      ],
    },
    weeklyDietPlan: plan,
    patient: basePatient,
    activeVisitId: 'vis_r9_01',
  });
  assert.equal(atomicRejectMulti.ok, false);

  const validOptRes = optimizeDietAffordability({ request: { plan, mode: 'exact_budget', division: 'Dhaka' }, patient: basePatient, snapshot: snap });
  const sub = buildProposalSubmissionFromOptResult(validOptRes);
  assert.equal(sub.baseline_plan_id, 'plan_sim');
  const validApply = validateAndApplyProposalToWeeklyPlan({
    proposal: {
      ...sub,
      changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 98 }],
    },
    weeklyDietPlan: plan,
    patient: basePatient,
    activeVisitId: 'vis_r9_01',
  });
  assert.equal(validApply.ok, true);
  if (validApply.ok) {
    assert.equal(validApply.updatedPlan.status, 'requires_review');
    assert.equal(validApply.updatedPlan.is_approved, false);
  }
});

check('R9-C, R9-D, R9-E: Family Kitchen CRUD, Report Section Toggles, True Weekly Cost/Optimizer & Extended What-If', () => {
  const snap = getInitialR9PriceSnapshot();
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const fish = R8_BASELINE_FOODS.find(f => f.id === 'f_10_0006')!;
  const potato = R8_BASELINE_FOODS.find(f => f.id === 'f_03_0001') || R8_BASELINE_FOODS[2];

  // R9-C: Family Kitchen initial household + linked patient + ingredient batch aggregation
  const hh = createInitialHouseholdForPatient(basePatient, 'Dhaka');
  assert.equal(hh.members[0].linked_patient_id, basePatient.id);
  assert.equal(hh.members[1].clinical_needs_unknown, true);
  const childLinked: PatientProfile = { ...basePatient, id: 'child_99', name: 'Ayan', age: 6 };
  const linkedMem = buildHouseholdMemberFromPatient(childLinked, 'Child', 0.5);
  assert.equal(linkedMem.clinical_needs_unknown, true);
  assert.equal(linkedMem.is_clinically_authorized, false);
  const batchIng = aggregateHouseholdRecipeIngredients({
    household: hh,
    recipes: [R8_REPRESENTATIVE_RECIPES[0]],
  });
  assert.ok(Object.keys(batchIng).length > 0);

  // R9-E: Multi-day distinct plan cost sums actual days (not Day 1 * 2)
  const twoDayPlan: WeeklyDietPlan = {
    plan_id: 'plan_2d',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    days: [
      {
        day_number: 1,
        day_name_bn: '১ম দিন',
        day_name_en: 'Day 1',
        safety_decision: 'SAFE',
        summary: {} as any,
        meals: [{
          id: 'm1', meal_type: 'lunch', title_bn: 'দুপুর', title_en: 'Lunch', target_time: '13:00',
          meal_calories: 300, meal_protein_g: 10, meal_carbs_g: 60, meal_fat_g: 1, meal_gl: 20, meal_gl_is_estimated: false, meal_pral: 1, incompatible_warnings: [],
          items: [{ id: 'd1_i1', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'cereal', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 300, protein_g: 7, carbs_g: 60, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any],
        }],
      },
      {
        day_number: 2,
        day_name_bn: '২য় দিন',
        day_name_en: 'Day 2',
        safety_decision: 'SAFE',
        summary: {} as any,
        meals: [{
          id: 'm1', meal_type: 'lunch', title_bn: 'দুপুর', title_en: 'Lunch', target_time: '13:00',
          meal_calories: 400, meal_protein_g: 25, meal_carbs_g: 60, meal_fat_g: 4, meal_gl: 20, meal_gl_is_estimated: false, meal_pral: 3, incompatible_warnings: [],
          items: [
            { id: 'd2_i1', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'cereal', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 300, protein_g: 7, carbs_g: 60, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'd2_i2', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 150, cooked_weight_g: 120, cooked_display_bn: '', cooked_display_en: '', kcal: 150, protein_g: 25, carbs_g: 0, fat_g: 4, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        }],
      },
    ],
  };

  const d1Cost = calculateDayPlanMarketCost({ day: twoDayPlan.days[0], division: 'Dhaka', snapshot: snap });
  const d2Cost = calculateDayPlanMarketCost({ day: twoDayPlan.days[1], division: 'Dhaka', snapshot: snap });
  const wkCost = calculateWeeklyPlanMarketCost({ plan: twoDayPlan, division: 'Dhaka', snapshot: snap });
  assert.ok(Math.abs(wkCost.total_weekly_known_cost_bdt - (d1Cost.known_cost_bdt + d2Cost.known_cost_bdt)) < 0.05);
  assert.ok(Math.abs(wkCost.total_weekly_known_cost_bdt - d1Cost.known_cost_bdt * 2) > 5); // distinct Day 2!

  const wkOpt = optimizeWeeklyDietAffordability({
    plan: twoDayPlan,
    mode: 'balanced',
    division: 'Dhaka',
    patient: basePatient,
    snapshot: snap,
  });
  assert.equal(wkOpt.evaluated_day_numbers.length, 2);
  const wkSub = buildProposalSubmissionFromWeeklyOptResult(wkOpt);
  assert.equal(wkSub.baseline_plan_id, 'plan_2d');

  // R9-E: Meal prep schedule + day-range grocery
  const grocDay1 = buildSmartGroceryPlan({ plans: [twoDayPlan], day_numbers: [1], division: 'Dhaka', snapshot: snap });
  assert.ok(grocDay1.items.every(i => i.food_id !== fish.id));
  const prepSched = buildMealPrepSchedule({ plans: [twoDayPlan] });
  assert.ok(prepSched.length >= 1);

  // R9-E: Extended What-If (item addition, removal, recipe swap, budget variance, proposal builder)
  const simExt = simulateWhatIfScenario({
    scenario: {
      scenario_id: 'sim_ext_1',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      plan_id: 'plan_2d',
      plan_version: 1,
      price_snapshot_version: snap.snapshot_version,
      label_en: 'Add potato + check budget',
      created_at: '2026-11-29T00:00:00Z',
      day_number: 1,
      item_additions: [{ day_number: 1, meal_id: 'm1', food_id: potato.id, raw_weight_g: 80 }],
      portion_changes: [{ day_number: 1, meal_id: 'm1', item_id: 'd1_i1', new_raw_g: 90 }],
      new_budget_bdt: 50,
    },
    plan: twoDayPlan,
    patient: basePatient,
    visitId: 'vis_r9_01',
    snapshot: snap,
    division: 'Dhaka',
  });
  assert.equal(simExt.is_valid_context, true);
  assert.equal(simExt.budget_target_bdt, 50);
  const simSub = buildProposalSubmissionFromWhatIf(
    {
      scenario_id: 'sim_ext_2',
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      plan_id: 'plan_2d',
      plan_version: 1,
      price_snapshot_version: snap.snapshot_version,
      label_en: 'Portion trim',
      created_at: '2026-11-29T00:00:00Z',
      day_number: 1,
      portion_changes: [{ day_number: 1, meal_id: 'm1', item_id: 'd1_i1', new_raw_g: 85 }],
    },
    twoDayPlan
  );
  assert.ok(simSub && simSub.changes.length === 1);

  // R9-D: Patient Report section toggles gate optional R9 outputs cleanly
  const r9OffReport = buildPatientReportProjection({
    patient: basePatient,
    dietChart: [],
    weeklyDietPlan: twoDayPlan,
    r9PriceSnapshot: snap,
    r9Household: hh,
    r9Config: {
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'structured',
      enable_r9_intelligence: false,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: true,
      enable_family_kitchen: true,
      generate_grocery_list: true,
      enable_meal_prep_planning: true,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: true,
        family_kitchen_instructions: true,
        grocery_list: true,
        meal_preparation_instructions: true,
      },
      created_at: '2026-11-29T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
    },
  });
  assert.equal(r9OffReport.r9_budget_guidance, undefined);
  assert.equal(r9OffReport.r9_family_kitchen_instructions, undefined);
  assert.equal(r9OffReport.r9_grocery_summary, undefined);
  assert.equal(r9OffReport.r9_meal_prep_instructions, undefined);

  const r9OnReport = buildPatientReportProjection({
    patient: basePatient,
    dietChart: [],
    weeklyDietPlan: twoDayPlan,
    r9PriceSnapshot: snap,
    r9Household: hh,
    r9Config: {
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      config_version: 2,
      prescription_mode: 'structured',
      enable_r9_intelligence: true,
      show_affordability_classification: true,
      use_regional_market_prices: true,
      enable_nutrient_cost_intelligence: true,
      enable_budget_optimization: true,
      enable_family_kitchen: true,
      generate_grocery_list: true,
      enable_meal_prep_planning: true,
      enable_what_if_simulator: true,
      include_affordability_in_patient_report: true,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: true,
        budget_guidance: true,
        family_kitchen_instructions: true,
        grocery_list: true,
        meal_preparation_instructions: true,
      },
      created_at: '2026-11-29T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
    },
  });
  assert.ok(Boolean(r9OnReport.r9_budget_guidance));
  assert.ok(Boolean(r9OnReport.r9_family_kitchen_instructions));
  assert.ok(Boolean(r9OnReport.r9_grocery_summary));
  assert.ok((r9OnReport.r9_meal_prep_instructions?.length || 0) > 0);
});

check('R9-F: Multi-Source Adapters (BazarDor RSC, Agora HTML, market_profile isolation, CSV export & 381-food tiers)', () => {
  const snap = getInitialR9PriceSnapshot();
  assert.equal(snap.baseline_tiers.length, 381);
  assert.ok(snap.observations.length >= 30);

  // Market profile filtering keeps supermarket_retail strictly separated from local_wet_market
  const dhakaSuper = resolveFoodMarketPrice({
    food_id: 'f_10_0002',
    division: 'Dhaka',
    preferred_market_profile: 'supermarket_retail',
    snapshot: snap,
  });
  assert.ok(dhakaSuper.resolved_price_bdt_per_kg_or_unit !== null);
  assert.equal(dhakaSuper.market_profile, 'supermarket_retail');

  const wetOnly = resolveFoodMarketPrice({
    food_id: 'f_10_0002',
    division: 'Dhaka',
    preferred_market_profile: 'local_wet_market',
    snapshot: snap,
  });
  assert.equal(wetOnly.resolved_price_bdt_per_kg_or_unit, null);

  // Deterministic BazarDor RSC fixture check (stages ambiguous Chinigura Rice, maps Beef Boneless)
  const payloadStr = JSON.stringify({
    deals: [
      { id: 15, name: 'Beef (Boneless)', nameBn: 'গরুর মাংস (হাড় ছাড়া)', unit: 'kg', prices: [{ shopName: 'Shwapno', price: 1255, perUnit: 1255 }] },
      { id: 8387, name: 'Chinigura Rice', nameBn: 'চিনিগুঁড়া চাল', unit: 'kg', prices: [{ shopName: 'Agora', price: 210, perUnit: 210 }] },
    ],
  });
  const fakeRscHtml = `<script>self.__next_f.push([1,${JSON.stringify(payloadStr)}])</script>`;
  const bdParsed = parseBazarDorRscToObservations({
    html: fakeRscHtml,
    source_url: 'https://bazardor.sourov.tech/',
    observation_date: '2026-11-29',
    mappings: snap.commodity_mappings,
  });
  assert.equal(bdParsed.accepted.length, 1);
  assert.equal(bdParsed.accepted[0].food_id, 'f_10_0002');
  assert.equal(bdParsed.accepted[0].market_profile, 'supermarket_retail');
  assert.equal(bdParsed.staged_for_review.length, 1);

  // Agora HTML unit-verification staging check (stages ambiguous non-kg pack cleanly)
  const agParsed = parseAgoraHtmlToObservations({
    html: '<div><h4>Rohu Fish 1 kg</h4><span>৳ 440</span></div><div><h4>Fish Slice Pack</h4><span>৳ 310</span></div>',
    source_url: 'https://agorasuperstores.com/products/fish',
    observation_date: '2026-11-29',
    mappings: snap.commodity_mappings,
  });
  assert.equal(agParsed.staged_for_review.length, 2);

  // CSV Export check
  const csvOut = exportPriceSnapshotCsv(snap);
  assert.ok(csvOut.includes('market_profile'));
  assert.ok(csvOut.includes('f_01_0012'));
});

check('R9-G: Personalized Clinical Recipe Intelligence, Diet Chart Derivation, Ledger, History & Report U21 Privacy', () => {
  const snap = getInitialR9PriceSnapshot();
  // 1) All 18 reviewed BD recipes reference real FCTB food IDs
  assert.equal(ALL_REVIEWED_BD_RECIPES.length, 18);
  const foodIdSet = new Set(R8_BASELINE_FOODS.map(f => f.id));
  for (const r of ALL_REVIEWED_BD_RECIPES) {
    for (const ing of r.ingredients) {
      assert.ok(foodIdSet.has(ing.food_id), `Missing FCTB food_id ${ing.food_id} in ${r.recipe_id}`);
    }
  }

  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const dal = R8_BASELINE_FOODS.find(f => f.id === 'f_02_0008')!;
  const pumpkin = R8_BASELINE_FOODS.find(f => f.id === 'f_03_0028')!;

  const dietPlan: WeeklyDietPlan = {
    plan_id: 'plan_r9g',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1600, protein_g: 60, carbs_g: 200, fat_g: 45 },
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    days: [
      {
        day_number: 1,
        day_name_bn: '১ম দিন',
        day_name_en: 'Day 1',
        safety_decision: 'SAFE',
        summary: {} as any,
        meals: [
          {
            id: 'breakfast',
            meal_type: 'breakfast',
            title_bn: 'সকাল',
            title_en: 'Breakfast',
            target_time: '08:00',
            meal_calories: 850,
            meal_protein_g: 25,
            meal_carbs_g: 165,
            meal_fat_g: 8,
            meal_gl: 30,
            meal_gl_is_estimated: false,
            meal_pral: 2,
            incompatible_warnings: [],
            items: [
              { id: 'it_bk_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 220, cooked_weight_g: 550, cooked_display_bn: '', cooked_display_en: '', kcal: 750, protein_g: 15, carbs_g: 165, fat_g: 2, fiber_g: 2, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
              { id: 'it_bk_egg', food_id: 'f_11_0001', food_name_bn: 'মুরগির ডিম', food_name_en: 'Eggs, chicken, farmed, raw', category: 'protein', raw_weight_g: 100, cooked_weight_g: 100, cooked_display_bn: '', cooked_display_en: '', kcal: 145, protein_g: 12, carbs_g: 1, fat_g: 10, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            ],
          },
          {
            id: 'lunch',
            meal_type: 'lunch',
            title_bn: 'দুপুর',
            title_en: 'Lunch',
            target_time: '13:00',
            meal_calories: 500,
            meal_protein_g: 22,
            meal_carbs_g: 95,
            meal_fat_g: 2,
            meal_gl: 25,
            meal_gl_is_estimated: false,
            meal_pral: 2,
            incompatible_warnings: [],
            items: [
              { id: 'it_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 340, protein_g: 7, carbs_g: 75, fat_g: 1, fiber_g: 1, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
              { id: 'it_dal', food_id: dal.id, food_name_bn: dal.name_bn, food_name_en: dal.name_en, category: 'protein', raw_weight_g: 40, cooked_weight_g: 140, cooked_display_bn: '', cooked_display_en: '', kcal: 135, protein_g: 10, carbs_g: 20, fat_g: 1, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
              { id: 'it_pump', food_id: pumpkin.id, food_name_bn: pumpkin.name_bn, food_name_en: pumpkin.name_en, category: 'vegetable', raw_weight_g: 80, cooked_weight_g: 75, cooked_display_bn: '', cooked_display_en: '', kcal: 25, protein_g: 1, carbs_g: 5, fat_g: 0, fiber_g: 1, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            ],
          },
        ],
      },
    ],
  };

  // 2) Derive recipes cleanly from Diet Chart with exact allocation ledger (no double counting!)
  const candidates = deriveRecipesFromDietChart({
    weeklyDietPlan: dietPlan,
    dayNumber: 1,
    patient: basePatient,
    snapshot: snap,
    division: 'Dhaka',
  });
  assert.ok(candidates.length >= 1);
  const c0 = candidates.find(c => c.meal_id === 'lunch')!;
  assert.ok(Boolean(c0));
  assert.equal(c0.safety.is_safe_for_patient, true);
  assert.ok(c0.allocation_ledger.length >= 2);

  // 3) Preparation-only mode NEVER mutates Diet Plan or duplicates calories (requires valid allocationLedger)
  const prepRes = applyRecipeToMealSafely({
    weeklyDietPlan: dietPlan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: c0.recipe,
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: c0.allocation_ledger,
    patient: basePatient,
  });
  assert.equal(prepRes.ok, true);
  if (prepRes.ok) assert.equal(prepRes.updatedPlan, null);

  // 4) Replace-meal-items mode swaps matched items into 1 composite recipe & invalidates approval
  const repRes = applyRecipeToMealSafely({
    weeklyDietPlan: dietPlan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: c0.recipe,
    prescribedServings: 1,
    mode: 'replace_meal_items',
    sourceItemIdsToReplace: c0.matched_item_ids,
    patient: basePatient,
  });
  assert.equal(repRes.ok, true);
  if (repRes.ok && repRes.updatedPlan) {
    assert.equal(repRes.updatedPlan.status, 'requires_review');
    assert.equal(repRes.updatedPlan.is_approved, false);
    const lunchMeal = repRes.updatedPlan.days[0].meals.find(m => m.id === 'lunch')!;
    assert.ok(lunchMeal.items.some(i => i.is_recipe_item && i.food_id === c0.recipe.recipe_id));
  }

  // 5) Locked meal item rejection
  const lockedPlan: WeeklyDietPlan = {
    ...dietPlan,
    days: [{
      ...dietPlan.days[0],
      meals: dietPlan.days[0].meals.map(m => ({ ...m, items: m.items.map(it => ({ ...it, is_locked: true })) })),
    }],
  };
  const lockReject = applyRecipeToMealSafely({
    weeklyDietPlan: lockedPlan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: c0.recipe,
    prescribedServings: 1,
    mode: 'replace_meal_items',
    sourceItemIdsToReplace: ['it_rice'],
    patient: basePatient,
  });
  assert.equal(lockReject.ok, false);

  // 6) Patient Recipe History deduplication, approval immutability & automatic staleness detection
  const sig1 = computeDietChartSignature(dietPlan);
  const up1 = upsertPatientRecipeRecord([], {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    plan_id: dietPlan.plan_id,
    plan_version: dietPlan.version,
    source_diet_signature: sig1,
    recipe: c0.recipe,
    origin: 'diet_chart_derived',
    allocation_mode: 'preparation_only',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    allocation_ledger: c0.allocation_ledger,
    prescribed_servings: 1,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });
  assert.equal(up1.deduplicated, false);
  const upDup = upsertPatientRecipeRecord(up1.list, {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    plan_id: dietPlan.plan_id,
    plan_version: dietPlan.version,
    source_diet_signature: sig1,
    recipe: c0.recipe,
    origin: 'diet_chart_derived',
    allocation_mode: 'preparation_only',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    allocation_ledger: c0.allocation_ledger,
    prescribed_servings: 1,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });
  assert.equal(upDup.deduplicated, true);
  assert.equal(upDup.list.length, 1);

  const authApproved = authorizeAndApprovePatientRecipe({
    record: up1.record,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: basePatient,
    visitId: 'vis_r9_01',
    weeklyDietPlan: dietPlan,
  });
  assert.equal(authApproved.ok, true);
  if (!authApproved.ok) throw new Error('Expected authorized recipe approval');
  const approvedRec = authApproved.record;
  assert.equal(approvedRec.is_approved, true);
  assert.equal(approvedRec.include_in_patient_report, true);

  // Personalized recommendations exclude allergen-containing sesame recipe for sesame-allergic patient
  const sesameAllergic: PatientProfile = { ...basePatient, confirmed_allergies: ['sesame'] };
  const recs = recommendPersonalizedRecipes({ patient: sesameAllergic, weeklyDietPlan: dietPlan, snapshot: snap });
  assert.ok(recs.every(r => r.recipe.recipe_id !== 'rec_bd_cauliflower_sesame_steam'));

  // Patient Report projects approved recipe WITHOUT leaking kcal/protein_g, and hides when stale
  const patRep = buildPatientReportProjection({
    patient: basePatient,
    dietChart: [],
    weeklyDietPlan: dietPlan,
    r9PriceSnapshot: snap,
    patientRecipeHistory: [approvedRec],
    r9Config: {
      patient_id: basePatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'structured',
      enable_r9_intelligence: true,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
        recipe_and_prep_guide: true,
      },
      created_at: '2026-11-29T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
    },
  });
  assert.equal(patRep.r9_patient_recipes_guide?.length, 1);
  const serializedRep = JSON.stringify(patRep.r9_patient_recipes_guide);
  assert.ok(!serializedRep.includes('kcal') && !serializedRep.includes('protein_g'));

  // Diet modification marks approved derived recipe stale & excludes it from patient report
  const modifiedPlan: WeeklyDietPlan = {
    ...dietPlan,
    days: [{ ...dietPlan.days[0], meals: [{ ...dietPlan.days[0].meals[0], items: dietPlan.days[0].meals[0].items.map(it => it.id === 'it_rice' ? { ...it, raw_weight_g: 130 } : it) }] }],
  };
  const staleList = markStalePatientRecipesForDietChange([approvedRec], basePatient.id, computeDietChartSignature(modifiedPlan), 'Portion changed');
  assert.equal(staleList[0].status, 'stale_needs_review');
  assert.equal(staleList[0].is_approved, false);
});

// ============================================================================
// DEFINITIVE CLINICAL SAFETY & NUMERICAL CLOSURE SUITE (F01..F08, R01..R10, N01..N12, M01..M09, P01..P07)
// ============================================================================

check('F01–F08: Flexible Prescription combination safety, limits, YELLOW metadata, signature & release gates', () => {
  const snap = getInitialR9PriceSnapshot();
  const ckdPatient = {
    ...basePatient,
    id: 'p_ckd_flex',
    current_visit_id: 'vis_ckd_1',
    selected_conditions: ['ckd_stage_3_4'] as any,
    labs: { potassium: 5.4, egfr: 38, lab_flags: [{ marker: 'K+', status: 'high' }] },
    calculated: { target_calories: 1550, target_protein_g: 48, target_carbs_g: 210, target_fat_g: 45, is_unmeasured: false },
  } as unknown as PatientProfile;
  const r5Ckd = buildR5NutritionAdjustmentContract({ patient: ckdPatient });
  const ckdTl = resolveConflicts(
    R8_BASELINE_FOODS,
    ckdPatient.selected_conditions,
    [],
    ckdPatient.confirmed_allergies,
    ckdPatient.clinician_disallowed_foods,
    [],
    2,
    r5Ckd,
    ckdPatient.labs
  );
  const kLimit = r5Ckd.nutrient_constraints.potassium_mg_max || 2000;

  // F01: When option[0] is safe low-K and option[1] causes combined exceedance across slots, validation narrows or rejects
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const proteinSafe = R8_BASELINE_FOODS.find(f => f.id === 'f_02_0001')!;
  const safeVeg = R8_BASELINE_FOODS.find(f => f.id === 'f_03_0012')!; // cucumber peeled raw (measured low potassium)
  const spinach = R8_BASELINE_FOODS.find(f => f.id === 'f_04_0025')!; // high potassium leafy
  const testRule = {
    meal_slot: 'lunch',
    title_bn: 'দুপুর',
    title_en: 'Lunch',
    allowed_food_groups_en: ['grain', 'protein', 'vegetable'],
    required_food_groups_en: ['staple', 'protein', 'vegetable'],
    optional_food_groups_en: [],
    min_selections_per_group: 1,
    max_selections_per_group: 1,
    portion_guidance_bn: '১টি',
    portion_guidance_en: 'Pick 1 per group',
    portion_basis_source: 'patient_clinical_requirement' as const,
    daily_group_cap_en: 'Stay under K cap',
    frequency_rule_en: 'Daily',
    preparation_rule_bn: 'কম পটাশিয়াম',
    preparation_rule_en: 'Low K prep',
    authorized_options: [
      { food_id: rice.id, name_bn: rice.name_bn, name_en: rice.name_en, food_group_key: 'staple' as const, raw_weight_g: 150, max_portion_g: 150, household_portion_bn: '১ বাটি', household_portion_en: '1 bowl', traffic_status: 'GREEN' as const, mutually_exclusive_group: 'lunch_staple' },
      { food_id: proteinSafe.id, name_bn: proteinSafe.name_bn, name_en: proteinSafe.name_en, food_group_key: 'protein' as const, raw_weight_g: 40, max_portion_g: 40, household_portion_bn: '১ কাপ', household_portion_en: '1 cup', traffic_status: 'GREEN' as const, mutually_exclusive_group: 'lunch_protein' },
      { food_id: safeVeg.id, name_bn: safeVeg.name_bn, name_en: safeVeg.name_en, food_group_key: 'vegetable' as const, raw_weight_g: 80, max_portion_g: 80, household_portion_bn: 'আধা কাপ', household_portion_en: '0.5 cup', traffic_status: 'GREEN' as const, mutually_exclusive_group: 'lunch_vegetable' },
      { food_id: spinach.id, name_bn: spinach.name_bn, name_en: spinach.name_en, food_group_key: 'vegetable' as const, raw_weight_g: 400, max_portion_g: 400, household_portion_bn: 'বড় বাটি', household_portion_en: 'Large bowl', traffic_status: 'YELLOW' as const, mutually_exclusive_group: 'lunch_vegetable' },
    ],
    combination_safety_status: 'validated_safe' as const,
    safety_compliant: true,
  };
  const spaceRes = validateFlexibleSelectionSpace({
    mealRules: [testRule],
    patient: ckdPatient,
    r5Contract: { ...r5Ckd, nutrient_constraints: { ...r5Ckd.nutrient_constraints, potassium_mg_max: Math.min(kLimit, 1500) } },
    foodPool: R8_BASELINE_FOODS,
  });
  assert.equal(spaceRes.narrowedExcludedFoods.some(e => e.food_id === spinach.id), true);

  // F02 & F03: Multi-group / full max_portion_g exceedance without safe fallback fails closed (never approves!)
  const singletonUnsafe = {
    ...testRule,
    authorized_options: testRule.authorized_options.filter(o => o.food_id !== safeVeg.id),
  };
  const blockedSpace = validateFlexibleSelectionSpace({
    mealRules: [singletonUnsafe],
    patient: ckdPatient,
    r5Contract: { ...r5Ckd, nutrient_constraints: { ...r5Ckd.nutrient_constraints, potassium_mg_max: Math.min(kLimit, 1200) } },
    foodPool: R8_BASELINE_FOODS,
  });
  assert.equal(blockedSpace.safetyCompliant, false);

  // F04: Missing clinician targets -> requires_reconciliation & no fabricated defaults
  const noTargetDraft = buildFlexiblePrescriptionDraft({
    patient: { id: 'p_missing_targets', name: 'No Targets', confirmed_allergies: [], clinician_disallowed_foods: [] } as any,
    visitId: 'vis_m1',
    mode: 'flexible',
  });
  assert.equal(noTargetDraft.requires_reconciliation, true);
  assert.equal(noTargetDraft.safety_compliant, false);
  assert.equal(noTargetDraft.meal_rules.some(r => r.portion_basis_source === 'reconciliation_required'), true);

  // F05: Distinct max_portion_g never inflated +25%, and YELLOW preserves prep/frequency notes
  const yellowDraft = buildFlexiblePrescriptionDraft({
    patient: ckdPatient,
    visitId: 'vis_ckd_1',
    mode: 'flexible',
    trafficLight: ckdTl as any,
    r5_contract: r5Ckd,
    snapshot: snap,
    division: 'Dhaka',
  });
  for (const r of yellowDraft.meal_rules) {
    for (const o of r.authorized_options) {
      assert.equal(o.max_portion_g, o.raw_weight_g);
      assert.ok(Boolean(o.mutually_exclusive_group));
    }
  }
  const anyYellow = yellowDraft.meal_rules.flatMap(r => r.authorized_options).find(o => o.traffic_status === 'YELLOW');
  if (anyYellow) {
    assert.ok(Boolean(anyYellow.conditional_note_en || anyYellow.preparation_condition_en));
  }

  // F06: Clinical context change after approval blocks release via signature mismatch
  const flexPatient = {
    ...basePatient,
    calculated: { target_calories: 1650, target_protein_g: 62, target_carbs_g: 210, target_fat_g: 50, is_unmeasured: false },
  } as unknown as PatientProfile;
  const r5Norm = buildR5NutritionAdjustmentContract({ patient: flexPatient });
  const tlNorm = resolveConflicts(R8_BASELINE_FOODS, flexPatient.selected_conditions, [], flexPatient.confirmed_allergies, flexPatient.clinician_disallowed_foods, [], 2, r5Norm);
  const draftOk = buildFlexiblePrescriptionDraft({
    patient: flexPatient,
    visitId: 'vis_r9_01',
    mode: 'flexible',
    trafficLight: tlNorm as any,
    r5_contract: r5Norm,
  });
  // Assistant dietitian rejected (F07)
  const asstReject = approveFlexiblePrescriptionSnapshot({
    draft: draftOk,
    clinicianId: 'Asst Nutritionist',
    clinicianRole: 'ASSISTANT_DIETITIAN',
    patient: flexPatient,
    visitId: 'vis_r9_01',
    r5_contract: r5Norm,
  });
  assert.equal(asstReject.ok, false);

  const mdApprove = approveFlexiblePrescriptionSnapshot({
    draft: draftOk,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: flexPatient,
    visitId: 'vis_r9_01',
    r5_contract: r5Norm,
  });
  assert.equal(mdApprove.ok, true);
  if (!mdApprove.ok) throw new Error('Expected approval');

  const changedAllergyPatient: PatientProfile = { ...flexPatient, confirmed_allergies: ['shrimp', 'egg'] };
  const sigGate = validateReportReleaseEligibility({
    patient: changedAllergyPatient,
    plan: [],
    weeklyDietPlan: null,
    r9Config: {
      patient_id: flexPatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'flexible',
      enable_r9_intelligence: false, // standalone Mode B independent of R9 price analytics!
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: { structured_diet_chart: false, flexible_food_selection_guide: true, food_sensitivity_tolerance_guide: true, traffic_light_guide: true, food_exchange_guide: true, individual_portion_guide: true, affordability_labels: false, budget_guidance: false, family_kitchen_instructions: false, grocery_list: false, meal_preparation_instructions: false },
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
    flexiblePrescription: mdApprove.approved,
  });
  assert.equal(sigGate.isEligible, false);

  // F07 & F08: Standalone releases when context matches; Hybrid blocks if structured plan dirty/unapproved
  const flexOkGate = validateReportReleaseEligibility({
    patient: flexPatient,
    plan: [],
    weeklyDietPlan: null,
    r9Config: {
      patient_id: flexPatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'flexible',
      enable_r9_intelligence: false,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: { structured_diet_chart: false, flexible_food_selection_guide: true, food_sensitivity_tolerance_guide: true, traffic_light_guide: true, food_exchange_guide: true, individual_portion_guide: true, affordability_labels: false, budget_guidance: false, family_kitchen_instructions: false, grocery_list: false, meal_preparation_instructions: false },
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
    flexiblePrescription: mdApprove.approved,
  });
  assert.equal(flexOkGate.isEligible, true);

  const hybridDirtyGate = validateReportReleaseEligibility({
    patient: flexPatient,
    plan: [],
    weeklyDietPlan: null,
    isDietPlanDirty: true,
    r9Config: {
      patient_id: flexPatient.id,
      visit_id: 'vis_r9_01',
      config_version: 1,
      prescription_mode: 'hybrid',
      enable_r9_intelligence: true,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: { structured_diet_chart: true, flexible_food_selection_guide: true, food_sensitivity_tolerance_guide: true, traffic_light_guide: true, food_exchange_guide: true, individual_portion_guide: true, affordability_labels: false, budget_guidance: false, family_kitchen_instructions: false, grocery_list: false, meal_preparation_instructions: false },
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
    flexiblePrescription: mdApprove.approved,
  });
  assert.equal(hybridDirtyGate.isEligible, false);
});

check('R01–R10 & N01–N12: Scoped recipe authorization, cumulative oil ledger, exact servings & yield truthfulness', () => {
  const snap = getInitialR9PriceSnapshot();
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const oil = R8_BASELINE_FOODS.find(f => f.category === 'fat_oil')!;
  const fish = R8_BASELINE_FOODS.find(f => f.id === 'f_09_0005')!;
  const plan: WeeklyDietPlan = {
    plan_id: 'plan_rn',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1500, protein_g: 55, carbs_g: 190, fat_g: 40 },
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
    days: [{
      day_number: 1,
      day_name_bn: '১ম দিন',
      day_name_en: 'Day 1',
      safety_decision: 'SAFE',
      summary: {} as any,
      meals: [{
        id: 'lunch',
        meal_type: 'lunch',
        title_bn: 'দুপুর',
        title_en: 'Lunch',
        target_time: '13:00',
        meal_calories: 500,
        meal_protein_g: 25,
        meal_carbs_g: 75,
        meal_fat_g: 6,
        items: [
          { id: 'it_r', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          { id: 'it_f', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 18, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          { id: 'it_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 5, cooked_weight_g: 5, cooked_display_bn: '', cooked_display_en: '', kcal: 45, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
        ],
      } as any],
    }],
  };

  // N08: Partial match renames explicitly & sets final_cooked_yield_g: 0 (no 1.4x fabricated yield)
  const partialCands = deriveRecipesFromDietChart({ weeklyDietPlan: plan, dayNumber: 1, patient: basePatient, snapshot: snap });
  assert.ok(partialCands.length >= 1);
  assert.equal(partialCands.some(c => c.recipe.final_cooked_yield_g === 0), true);

  // N05: Invalid prescribedServings strictly rejected
  const batchRecipe = {
    ...ALL_REVIEWED_BD_RECIPES[0],
    recipe_id: 'rec_4srv_200g',
    servings: 4,
    final_cooked_yield_g: 0,
    ingredients: [{ food_id: fish.id, raw_weight_g: 200, edible_portion_applied: true }],
  };
  for (const badS of [0, -1, NaN, Infinity]) {
    const inv = applyRecipeToMealSafely({ weeklyDietPlan: plan, dayNumber: 1, mealId: 'lunch', recipe: batchRecipe, prescribedServings: badS, mode: 'preparation_only', patient: basePatient });
    assert.equal(inv.ok, false);
  }

  // N02: Unprescribed added oil in preparation_only rejected
  const unprescribedPrep = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: { ...batchRecipe, servings: 1, ingredients: [{ food_id: oil.id, raw_weight_g: 15, edible_portion_applied: true }] },
    prescribedServings: 1,
    mode: 'preparation_only',
    patient: basePatient,
  });
  assert.equal(unprescribedPrep.ok, false);

  // N01: Cumulative oil allocation cap (5g prescribed -> 3g first recipe OK, +3g second = 6g > 5g rejected!)
  const priorOilRec = upsertPatientRecipeRecord([], {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    plan_id: plan.plan_id,
    plan_version: 1,
    source_diet_signature: computeDietChartSignature(plan),
    recipe: { ...batchRecipe, servings: 1, ingredients: [{ food_id: oil.id, raw_weight_g: 3, edible_portion_applied: true }] },
    origin: 'diet_chart_derived',
    allocation_mode: 'preparation_only',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    allocation_ledger: [{ day_number: 1, meal_id: 'lunch', source_item_id: 'it_oil', food_id: oil.id, food_name_en: oil.name_en, prescribed_raw_g: 5, allocated_to_recipe_raw_g: 3 }],
    prescribed_servings: 1,
    status: 'approved',
    is_approved: true,
    include_in_patient_report: true,
  }).record;
  const secondOilExceed = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: { ...batchRecipe, recipe_id: 'rec_2nd_oil', servings: 1, ingredients: [{ food_id: oil.id, raw_weight_g: 3, edible_portion_applied: true }] },
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [{ day_number: 1, meal_id: 'lunch', source_item_id: 'it_oil', food_id: oil.id, food_name_en: oil.name_en, prescribed_raw_g: 5, allocated_to_recipe_raw_g: 3 }],
    existingHistory: [priorOilRec],
    patient: basePatient,
  });
  assert.equal(secondOilExceed.ok, false);

  // N03: replace_meal_items rejects nonexistent or duplicate IDs
  const badReplace = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: batchRecipe,
    prescribedServings: 1.5,
    mode: 'replace_meal_items',
    sourceItemIdsToReplace: ['nonexistent_id'],
    patient: basePatient,
  });
  assert.equal(badReplace.ok, false);
  const dupReplace = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: batchRecipe,
    prescribedServings: 1.5,
    mode: 'replace_meal_items',
    sourceItemIdsToReplace: ['it_f', 'it_f'],
    patient: basePatient,
  });
  assert.equal(dupReplace.ok, false);

  // R07: Apply add_additional_recipe and bind resulting_recipe_item_id; edited recipe creates new version
  const addApply = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: batchRecipe,
    prescribedServings: 1.5,
    mode: 'add_additional_recipe',
    patient: basePatient,
  });
  assert.equal(addApply.ok, true);
  if (!addApply.ok || !addApply.updatedPlan) throw new Error('Expected add_additional_recipe plan update');
  const planWithAdded = addApply.updatedPlan;
  const sig = computeDietChartSignature(planWithAdded);
  const recV1 = upsertPatientRecipeRecord([], {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    plan_id: planWithAdded.plan_id,
    plan_version: planWithAdded.version,
    source_diet_signature: sig,
    recipe: batchRecipe,
    origin: 'custom_builder',
    allocation_mode: 'add_additional_recipe',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    resulting_recipe_item_id: addApply.resultingRecipeItemId,
    prescribed_servings: 1.5,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });
  const editedBatchRecipe = { ...batchRecipe, ingredients: [{ food_id: fish.id, raw_weight_g: 240, edible_portion_applied: true }] };
  const recV2 = upsertPatientRecipeRecord(recV1.list, {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    plan_id: planWithAdded.plan_id,
    plan_version: planWithAdded.version,
    source_diet_signature: sig,
    recipe: editedBatchRecipe,
    origin: 'custom_builder',
    allocation_mode: 'add_additional_recipe',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    resulting_recipe_item_id: addApply.resultingRecipeItemId,
    prescribed_servings: 1.5,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });
  assert.equal(recV2.deduplicated, false);
  assert.equal(recV2.record.recipe_version, 2);

  // R01..R06: Wrong-patient, wrong-visit, stale, assistant dietitian, newly introduced allergy rejected!
  assert.equal(authorizeAndApprovePatientRecipe({ record: recV1.record, clinicianId: 'Dr. A. Karim, MD', clinicianRole: 'CLINICAL_DIRECTOR', patient: { ...basePatient, id: 'other_p' }, visitId: 'vis_r9_01', weeklyDietPlan: planWithAdded }).ok, false);
  assert.equal(authorizeAndApprovePatientRecipe({ record: recV1.record, clinicianId: 'Dr. A. Karim, MD', clinicianRole: 'CLINICAL_DIRECTOR', patient: basePatient, visitId: 'wrong_vis', weeklyDietPlan: planWithAdded }).ok, false);
  assert.equal(authorizeAndApprovePatientRecipe({ record: { ...recV1.record, status: 'stale_needs_review' }, clinicianId: 'Dr. A. Karim, MD', clinicianRole: 'CLINICAL_DIRECTOR', patient: basePatient, visitId: 'vis_r9_01', weeklyDietPlan: planWithAdded }).ok, false);
  assert.equal(authorizeAndApprovePatientRecipe({ record: recV1.record, clinicianId: 'Asst User', clinicianRole: 'ASSISTANT_DIETITIAN', patient: basePatient, visitId: 'vis_r9_01', weeklyDietPlan: planWithAdded }).ok, false);
  assert.equal(authorizeAndApprovePatientRecipe({ record: recV1.record, clinicianId: 'Dr. A. Karim, MD', clinicianRole: 'CLINICAL_DIRECTOR', patient: { ...basePatient, confirmed_allergies: ['sarpunti'] }, visitId: 'vis_r9_01', weeklyDietPlan: planWithAdded }).ok, false);

  const authRec = authorizeAndApprovePatientRecipe({
    record: recV1.record,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: basePatient,
    visitId: 'vis_r9_01',
    weeklyDietPlan: planWithAdded,
  });
  assert.equal(authRec.ok, true);
  if (!authRec.ok) throw new Error('Expected valid recipe authorization');

  // N06: Patient report renders EXACT prescribed portion: (200g / 4 servings) * 1.5 prescribedServings = 75g (and hides cooked_yield_g when 0)
  const reportCfg = {
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    config_version: 1,
    prescription_mode: 'structured' as const,
    enable_r9_intelligence: true,
    show_affordability_classification: false,
    use_regional_market_prices: false,
    enable_nutrient_cost_intelligence: false,
    enable_budget_optimization: false,
    enable_family_kitchen: false,
    generate_grocery_list: false,
    enable_meal_prep_planning: false,
    enable_what_if_simulator: false,
    include_affordability_in_patient_report: false,
    clinician_only_analysis_mode: false,
    selected_division: 'Dhaka',
    report_sections: {
      structured_diet_chart: true,
      flexible_food_selection_guide: false,
      food_sensitivity_tolerance_guide: true,
      traffic_light_guide: true,
      food_exchange_guide: true,
      individual_portion_guide: true,
      affordability_labels: false,
      budget_guidance: false,
      family_kitchen_instructions: false,
      grocery_list: false,
      meal_preparation_instructions: false,
      recipe_and_prep_guide: true,
    },
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
  };
  const exactRep = buildPatientReportProjection({
    patient: basePatient,
    dietChart: [],
    weeklyDietPlan: planWithAdded,
    r9PriceSnapshot: snap,
    r9Config: reportCfg,
    patientRecipeHistory: [
      authRec.record,
      { ...authRec.record, history_id: 'wrong_vis_rec', visit_id: 'vis_old' },
      { ...authRec.record, history_id: 'draft_rec', status: 'draft', is_approved: false },
    ],
  });
  assert.equal(exactRep.r9_patient_recipes_guide?.length, 1);
  assert.equal(exactRep.r9_patient_recipes_guide?.[0].ingredients_display[0].raw_g, 75);
  assert.equal((exactRep.r9_patient_recipes_guide?.[0] as any).cooked_yield_g, undefined);

  // R08: Visit-scoped staleness leaves Visit 1 snapshot intact when editing Visit 2 plan
  const vis1Snap = { ...authRec.record, visit_id: 'vis_1', origin: 'diet_chart_derived' as const };
  const vis2Snap = { ...authRec.record, history_id: 'h_vis2', visit_id: 'vis_2', origin: 'diet_chart_derived' as const };
  const scopedStale = markStalePatientRecipesForDietChange([vis1Snap, vis2Snap], basePatient.id, 'changed_sig_v2', 'Visit 2 edited', { visitId: 'vis_2' });
  assert.equal(scopedStale.find(r => r.visit_id === 'vis_1')?.status, 'approved');
  assert.equal(scopedStale.find(r => r.visit_id === 'vis_2')?.status, 'stale_needs_review');
});

check('M01–M09 & P01–P07: Atomic proposal versioning, previous_approval integrity & Bangladesh price provenance', () => {
  const snap = getInitialR9PriceSnapshot();
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const chira = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0010')!;
  const approvedPlan: WeeklyDietPlan = {
    plan_id: 'plan_m1',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 2,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    approved_by: 'Dr. Tariqul Islam, MD',
    approval_metadata: { clinician_name: 'Dr. Tariqul Islam, MD', clinician_id: 'DR_1', plan_version: 2, approval_date: '2026-11-28T00:00:00Z' } as any,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 350, protein_g: 7, carbs_g: 75, fat_g: 2 },
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
    days: [{
      day_number: 1,
      day_name_bn: '১ম দিন',
      day_name_en: 'Day 1',
      safety_decision: 'SAFE',
      summary: {} as any,
      meals: [{
        id: 'm1',
        meal_type: 'lunch',
        title_bn: 'দুপুর',
        title_en: 'Lunch',
        target_time: '13:00',
        meal_calories: 344,
        meal_protein_g: 6.5,
        meal_carbs_g: 76,
        meal_fat_g: 0.4,
        items: [{ id: 'i1', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', alternatives: [] } as any],
      } as any],
    }],
  };

  // M01..M05: Wrong patient, wrong visit, duplicate target, no-op, missing created_at, nonfinite quantity all fail
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: { proposal_id: 'p1', patient_id: 'wrong', visit_id: 'vis_r9_01', baseline_plan_id: 'plan_m1', baseline_plan_version: 2, created_at: '2026-11-30T00:00:00Z', changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 }] }, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: { proposal_id: 'p2', patient_id: basePatient.id, visit_id: 'vis_r9_01', baseline_plan_id: 'plan_m1', baseline_plan_version: 2, created_at: '2026-11-30T00:00:00Z', changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 }, { day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 90 }] }, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: { proposal_id: 'p3', patient_id: basePatient.id, visit_id: 'vis_r9_01', baseline_plan_id: 'plan_m1', baseline_plan_version: 2, created_at: '2026-11-30T00:00:00Z', changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: rice.id, proposed_raw_g: 100 }] }, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: { proposal_id: 'p4', patient_id: basePatient.id, visit_id: 'vis_r9_01', baseline_plan_id: 'plan_m1', baseline_plan_version: 2, created_at: '', changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 }] }, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: { proposal_id: 'p5', patient_id: basePatient.id, visit_id: 'vis_r9_01', baseline_plan_id: 'plan_m1', baseline_plan_version: 2, created_at: '2026-11-30T00:00:00Z', changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: NaN }] }, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);

  // M06–M09: Valid mutation bumps version 2 -> 3, preserves previous_approval (v2), stale v2 rejected, reapproval passes!
  const propOk = {
    proposal_id: 'prop_valid_v2',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    baseline_plan_id: 'plan_m1',
    baseline_plan_version: 2,
    created_at: '2026-11-30T00:00:00Z',
    changes: [{ day_number: 1, meal_id: 'm1', item_id: 'i1', original_food_id: rice.id, original_raw_g: 100, proposed_food_id: chira.id, proposed_raw_g: 95 }],
  };
  const mutRes = validateAndApplyProposalToWeeklyPlan({ proposal: propOk, weeklyDietPlan: approvedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' });
  assert.equal(mutRes.ok, true);
  if (!mutRes.ok) throw new Error('Expected valid mutation');
  assert.equal(mutRes.updatedPlan.version, 3);
  assert.equal(mutRes.updatedPlan.status, 'requires_review');
  assert.equal(mutRes.updatedPlan.previous_approval?.version, 2);
  assert.equal(validateAndApplyProposalToWeeklyPlan({ proposal: propOk, weeklyDietPlan: mutRes.updatedPlan, patient: basePatient, activeVisitId: 'vis_r9_01' }).ok, false);
  const reapproved = approveWeeklyDietPlan(mutRes.updatedPlan, 'DR_REAPP', 'Dr. Tariqul Islam, MD');
  assert.equal(reapproved.status, 'approved');
  assert.equal(reapproved.version, 4);
  assert.equal(reapproved.approval_metadata?.plan_version, 4);
  assert.equal(reapproved.previous_approval?.version, 2);

  // P01–P02: Honest provenance labels & missing observation_date NOT forged as today's retrieved_at!
  const seedObs = snap.observations.filter(o => o.created_by === 'system_seed');
  assert.ok(seedObs.every(o => o.verification_status === 'provisional_seed'));
  const aggObs = snap.observations.filter(o => o.source_name.includes('BazarDor'));
  assert.ok(aggObs.every(o => o.verification_status === 'aggregator_sourced'));

  const csvNoDate = 'commodity,division,price_type,unit,quantity,reference_price\nLentil / Masoor Dal (Small grain),Dhaka,retail,kg,1,135';
  const csvParsed = parseMarketPriceCsv({
    csv_text: csvNoDate,
    source_name: 'TCB',
    source_url: 'https://tcb.gov.bd/pages/daily-rmps',
    mappings: snap.commodity_mappings,
  });
  assert.equal(csvParsed.accepted.length, 1);
  assert.equal(csvParsed.accepted[0].verification_status, 'govt_official_verified');
  assert.equal(csvParsed.accepted[0].source_observation_date, '');
  assert.equal(csvParsed.accepted[0].freshness_status, 'unpriced');

  const agoraParsed = parseAgoraHtmlToObservations({
    html: '<h3>Beef (Boneless) Per Kg</h3><span>৳1255.00</span>',
    source_url: 'https://agorasuperstores.com/products/beef',
    observation_date: '2026-11-30',
    mappings: snap.commodity_mappings,
  });
  assert.ok(agoraParsed.accepted.length === 1 && agoraParsed.accepted[0].verification_status === 'direct_retailer_verified');
});

// ══════════════════════════════════════════════════════════════════════════════
// FINAL SAFETY & DATA INTEGRITY CLOSURE TESTS (FINDINGS VI–IX)
// ══════════════════════════════════════════════════════════════════════════════

check('VI-01..VI-06: Flexible Prescription selection_fingerprint, no-silent-narrowing approval & release binding', () => {
  const snap = getInitialR9PriceSnapshot();
  const ckdPatient = {
    ...basePatient,
    id: 'p_vi_01',
    selected_conditions: ['t2d_ir' as any],
    confirmed_allergies: ['shrimp'],
    clinician_disallowed_foods: ['beef'],
    calculated: {
      bmr: 1350,
      tdee: 1650,
      target_calories: 1600,
      target_protein_g: 55,
      target_carbs_g: 200,
      target_fat_g: 50,
      is_unmeasured: false,
    },
  } as unknown as PatientProfile;
  const r5Base = buildR5NutritionAdjustmentContract({ patient: ckdPatient });
  const r5c = {
    ...r5Base,
    nutrient_constraints: {
      ...r5Base.nutrient_constraints,
      potassium_mg_max: 3500,
    },
  };
  const tlVi = resolveConflicts(
    R8_BASELINE_FOODS,
    ckdPatient.selected_conditions,
    [],
    ckdPatient.confirmed_allergies,
    ckdPatient.clinician_disallowed_foods,
    [],
    2,
    r5c
  );

  // VI-01: Draft narrows unsafe options, records selection_fingerprint & approves cleanly
  const draft = buildFlexiblePrescriptionDraft({
    patient: ckdPatient,
    visitId: 'vis_r9_01',
    mode: 'flexible',
    trafficLight: tlVi as any,
    r5_contract: r5c,
    snapshot: snap,
    division: 'Dhaka',
  });
  assert.ok(draft.selection_fingerprint && draft.selection_fingerprint.length > 10);
  const appOk = approveFlexiblePrescriptionSnapshot({
    draft,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: ckdPatient,
    visitId: 'vis_r9_01',
    r5_contract: r5c,
  });
  assert.equal(appOk.ok, true);
  if (!appOk.ok) throw new Error('Expected clean flexible draft approval');
  assert.equal(appOk.approved.is_approved, true);
  assert.equal(appOk.approved.selection_fingerprint, computeFlexibleSnapshotContentFingerprint(appOk.approved));

  const relOk = evaluateFlexiblePrescriptionReleaseAuth({
    flexRx: appOk.approved,
    patient: ckdPatient,
    effectiveVisitId: 'vis_r9_01',
    r5NutritionContract: r5c,
  });
  assert.equal(relOk.authorized, true);

  // VI-02: Tampered draft requiring silent modification MUST reject with requires_clinician_reauthorization + corrected_draft
  const banana = R8_BASELINE_FOODS.find(f => f.name_en.toLowerCase().includes('spinach') || f.name_en.toLowerCase().includes('banana')) || R8_BASELINE_FOODS[0];
  const tamperedRules = draft.meal_rules.map((r, idx) =>
    idx === 0
      ? {
          ...r,
          authorized_options: [
            ...r.authorized_options,
            {
              ...r.authorized_options[0],
              food_id: banana.id,
              name_bn: banana.name_bn,
              name_en: banana.name_en,
              raw_weight_g: 1500,
              max_portion_g: 2000,
              traffic_light: 'GREEN' as const,
            },
          ],
        }
      : r
  );
  const tamperedDraft = {
    ...draft,
    meal_rules: tamperedRules,
    rules_fingerprint: computeFlexibleRulesFingerprint(tamperedRules),
  };
  tamperedDraft.selection_fingerprint = computeFlexibleSnapshotContentFingerprint(tamperedDraft);

  const appReject = approveFlexiblePrescriptionSnapshot({
    draft: tamperedDraft,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: ckdPatient,
    visitId: 'vis_r9_01',
    r5_contract: r5c,
  });
  assert.equal(appReject.ok, false);
  if (appReject.ok) throw new Error('Expected tampered draft rejection');
  assert.equal(appReject.requires_clinician_reauthorization, true);
  assert.ok(appReject.corrected_draft);
  assert.equal(appReject.corrected_draft.is_approved, false);
  assert.equal(appReject.corrected_draft.status, 'draft');

  // VI-03 & VI-04: Forging is_approved=true or excessive carb load blocks evaluateFlexiblePrescriptionReleaseAuth
  const forgedApproved = { ...tamperedDraft, status: 'approved' as const, is_approved: true };
  const relTampered = evaluateFlexiblePrescriptionReleaseAuth({
    flexRx: forgedApproved,
    patient: ckdPatient,
    effectiveVisitId: 'vis_r9_01',
    r5NutritionContract: r5c,
  });
  assert.equal(relTampered.authorized, false);

  const highCarbRice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const carbExcessRules = draft.meal_rules.map((r, idx) =>
    idx === 0
      ? {
          ...r,
          carbohydrate_consistency_required: true,
          authorized_options: [
            {
              ...r.authorized_options[0],
              food_id: highCarbRice.id,
              name_bn: highCarbRice.name_bn,
              name_en: highCarbRice.name_en,
              raw_weight_g: 220,
              max_portion_g: 250,
              traffic_light: 'GREEN' as const,
            },
          ],
        }
      : r
  );
  const carbSpace = validateFlexibleSelectionSpace({
    patient: ckdPatient,
    mealRules: carbExcessRules,
    r5Contract: r5c,
    allowNarrowing: false,
  });
  assert.equal(carbSpace.safetyCompliant, false);

  // VI-05: Resubmitting explicit corrected_draft passes approval & release
  const appCorrected = approveFlexiblePrescriptionSnapshot({
    draft: appReject.corrected_draft,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: ckdPatient,
    visitId: 'vis_r9_01',
    r5_contract: r5c,
  });
  assert.equal(appCorrected.ok, true);

  // VI-06: Missing selection_fingerprint fails evaluateFlexiblePrescriptionReleaseAuth
  const noFp = { ...appOk.approved, selection_fingerprint: undefined };
  assert.equal(
    evaluateFlexiblePrescriptionReleaseAuth({
      flexRx: noFp,
      patient: ckdPatient,
      effectiveVisitId: 'vis_r9_01',
      r5NutritionContract: r5c,
    }).authorized,
    false
  );
});

check('VII-01..VII-08: Strict ingredient reconciliation, zero trace-spice exemption, water fluid-limit & seasoning allowance', () => {
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const fish = R8_BASELINE_FOODS.find(f => f.id === 'f_09_0005')!;
  const oil = R8_BASELINE_FOODS.find(f => f.id === 'f_13_0008') || R8_BASELINE_FOODS.find(f => f.category === 'fat_oil')!;
  const saltedButter = R8_BASELINE_FOODS.find(f => f.id === 'f_13_0001')!;
  const cumin = R8_BASELINE_FOODS.find(f => f.id === 'f_07_0008')!;
  const chilli = R8_BASELINE_FOODS.find(f => f.id === 'f_07_0003')!;
  const water = R8_BASELINE_FOODS.find(f => f.id === 'f_14_0010')!;

  const plan: WeeklyDietPlan = {
    plan_id: 'plan_vii',
    patient_id: basePatient.id,
    visit_id: 'vis_r9_01',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1500, protein_g: 55, carbs_g: 190, fat_g: 40 },
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
    days: [{
      day_number: 1,
      day_name_bn: '১ম দিন',
      day_name_en: 'Day 1',
      safety_decision: 'SAFE',
      summary: {} as any,
      meals: [{
        id: 'lunch',
        meal_type: 'lunch',
        title_bn: 'দুপুর',
        title_en: 'Lunch',
        target_time: '13:00',
        meal_calories: 500,
        meal_protein_g: 25,
        meal_carbs_g: 75,
        meal_fat_g: 6,
        items: [
          { id: 'it_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          { id: 'it_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 18, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          { id: 'it_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 5, cooked_weight_g: 5, cooked_display_bn: '', cooked_display_en: '', kcal: 45, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
        ],
      } as any],
    }],
  };

  // VII-01: Unprescribed spice / salted butter strictly rejected in preparation_only + offers add_additional_recipe draft
  for (const unprescribed of [saltedButter, cumin, chilli]) {
    const res = applyRecipeToMealSafely({
      weeklyDietPlan: plan,
      dayNumber: 1,
      mealId: 'lunch',
      recipe: {
        ...ALL_REVIEWED_BD_RECIPES[0],
        recipe_id: `rec_unp_${unprescribed.id}`,
        servings: 1,
        final_cooked_yield_g: 0,
        ingredients: [
          { food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true },
          { food_id: unprescribed.id, raw_weight_g: 2, edible_portion_applied: true },
        ],
      },
      prescribedServings: 1,
      mode: 'preparation_only',
      allocationLedger: [
        { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
      ],
      patient: basePatient,
    });
    assert.equal(res.ok, false);
    if (res.ok) throw new Error('Expected rejection');
    assert.equal(res.suggestedModifiedDraft?.mode, 'add_additional_recipe');
  }

  // VII-02: Plain non-nutritive drinking water allowed when NO fluid limit, REJECTED under fluid restriction
  const waterRecipe = {
    ...ALL_REVIEWED_BD_RECIPES[0],
    recipe_id: 'rec_water_fish',
    servings: 1,
    final_cooked_yield_g: 0,
    ingredients: [
      { food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true },
      { food_id: water.id, raw_weight_g: 120, edible_portion_applied: true },
    ],
  };
  const waterOk = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: waterRecipe,
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
    ],
    patient: basePatient,
  });
  assert.equal(waterOk.ok, true);

  const fluidRestrictedPatient = {
    ...basePatient,
    selected_conditions: ['ckd_stage_4' as any],
    fluid_restriction_ml: 1000,
  } as unknown as PatientProfile;
  const r5FluidBase = buildR5NutritionAdjustmentContract({ patient: fluidRestrictedPatient });
  const r5Fluid = {
    ...r5FluidBase,
    nutrient_constraints: {
      ...r5FluidBase.nutrient_constraints,
      fluid_ml_max: 1000,
    },
  };
  const waterBlocked = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: waterRecipe,
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
    ],
    patient: fluidRestrictedPatient,
    r5Contract: r5Fluid,
  });
  assert.equal(waterBlocked.ok, false);

  // VII-03, VII-04, VII-05: Missing ledger, partial ledger, or imprecise weight rejected
  const noLedger = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: { ...ALL_REVIEWED_BD_RECIPES[0], servings: 1, final_cooked_yield_g: 0, ingredients: [{ food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true }] },
    prescribedServings: 1,
    mode: 'preparation_only',
    patient: basePatient,
  });
  assert.equal(noLedger.ok, false);

  const partialLedger = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: {
      ...ALL_REVIEWED_BD_RECIPES[0],
      servings: 1,
      final_cooked_yield_g: 0,
      ingredients: [
        { food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true },
        { food_id: oil.id, raw_weight_g: 5, edible_portion_applied: true },
      ],
    },
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
    ],
    patient: basePatient,
  });
  assert.equal(partialLedger.ok, false);

  const wrongWeightLedger = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: { ...ALL_REVIEWED_BD_RECIPES[0], servings: 1, final_cooked_yield_g: 0, ingredients: [{ food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true }] },
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 95 },
    ],
    patient: basePatient,
  });
  assert.equal(wrongWeightLedger.ok, false);

  // VII-06 & VII-07 & VII-08: Explicit clinician seasoning allowance passes up to cumulative limit; wrong day/meal rejected
  const allowanceOk = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: {
      ...ALL_REVIEWED_BD_RECIPES[0],
      recipe_id: 'rec_cumin_allow',
      servings: 1,
      final_cooked_yield_g: 0,
      ingredients: [
        { food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true },
        { food_id: cumin.id, raw_weight_g: 1.5, edible_portion_applied: true },
      ],
    },
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
      { day_number: 1, meal_id: 'lunch', source_item_id: 'allow_cumin', clinician_seasoning_allowance_id: 'allow_cumin', food_id: cumin.id, food_name_en: cumin.name_en, prescribed_raw_g: 2, allocated_to_recipe_raw_g: 1.5 },
    ],
    authorizedSeasoningAllowances: [{ allowance_id: 'allow_cumin', food_id: cumin.id, food_name_en: cumin.name_en, max_raw_g: 2 }],
    patient: basePatient,
  });
  assert.equal(allowanceOk.ok, true);

  const wrongMealLedger = applyRecipeToMealSafely({
    weeklyDietPlan: plan,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: { ...ALL_REVIEWED_BD_RECIPES[0], servings: 1, final_cooked_yield_g: 0, ingredients: [{ food_id: fish.id, raw_weight_g: 100, edible_portion_applied: true }] },
    prescribedServings: 1,
    mode: 'preparation_only',
    allocationLedger: [
      { day_number: 1, meal_id: 'dinner', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
    ],
    patient: basePatient,
  });
  assert.equal(wrongMealLedger.ok, false);
});

check('VIII-01..VIII-10: Mandatory authorization provenance, role validation, Check 15 release gate & scaled patient report', () => {
  const snap = getInitialR9PriceSnapshot();
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const fish = R8_BASELINE_FOODS.find(f => f.id === 'f_09_0005')!;
  const oil = R8_BASELINE_FOODS.find(f => f.id === 'f_13_0008') || R8_BASELINE_FOODS.find(f => f.category === 'fat_oil')!;
  const patientAuth = {
    ...basePatient,
    id: 'p_viii',
    current_visit_id: 'vis_viii',
    calculated: { bmr: 1200, tdee: 1650, target_calories: 1550, target_protein_g: 60, target_carbs_g: 230, target_fat_g: 25, is_unmeasured: false },
  } as unknown as PatientProfile;

  const planV1: WeeklyDietPlan = {
    plan_id: 'plan_viii',
    patient_id: patientAuth.id,
    visit_id: 'vis_viii',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    approved_by: 'Dr. Tariqul Islam, MD',
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1550, protein_g: 60, carbs_g: 230, fat_g: 25 },
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
    days: [{
      day_number: 1,
      day_name_bn: '১ম দিন',
      day_name_en: 'Day 1',
      safety_decision: 'SAFE',
      summary: { calories: 1587, protein_g: 60.5, carbs_g: 228, fat_g: 22 } as any,
      meals: [
        {
          id: 'breakfast',
          meal_type: 'breakfast',
          title_bn: 'সকাল',
          title_en: 'Breakfast',
          target_time: '08:00',
          meal_calories: 544,
          meal_protein_g: 18,
          meal_carbs_g: 76,
          meal_fat_g: 7,
          items: [
            { id: 'it_bk_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_bk_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 11.5, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_bk_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 10, cooked_weight_g: 10, cooked_display_bn: '', cooked_display_en: '', kcal: 90, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
        {
          id: 'lunch',
          meal_type: 'lunch',
          title_bn: 'দুপুর',
          title_en: 'Lunch',
          target_time: '13:00',
          meal_calories: 499,
          meal_protein_g: 24.5,
          meal_carbs_g: 76,
          meal_fat_g: 7.4,
          items: [
            { id: 'it_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 18, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 5, cooked_weight_g: 5, cooked_display_bn: '', cooked_display_en: '', kcal: 45, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
        {
          id: 'dinner',
          meal_type: 'dinner',
          title_bn: 'রাত',
          title_en: 'Dinner',
          target_time: '20:00',
          meal_calories: 544,
          meal_protein_g: 18,
          meal_carbs_g: 76,
          meal_fat_g: 7.4,
          items: [
            { id: 'it_dn_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_dn_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 11.5, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_dn_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 10, cooked_weight_g: 10, cooked_display_bn: '', cooked_display_en: '', kcal: 90, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
      ],
    }],
  };

  // VIII-01: Missing or invalid prescribed_servings is never coerced to ?? 1 and is blocked at approval & projection
  const noServingsUpsert = upsertPatientRecipeRecord([], {
    patient_id: patientAuth.id,
    visit_id: 'vis_viii',
    plan_id: planV1.plan_id,
    plan_version: 1,
    source_diet_signature: computeDietChartSignature(planV1),
    recipe: ALL_REVIEWED_BD_RECIPES[0],
    origin: 'custom_builder',
    allocation_mode: 'add_additional_recipe',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    prescribed_servings: undefined as any,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });
  assert.equal(noServingsUpsert.record.prescribed_servings, undefined);
  assert.equal(
    authorizeAndApprovePatientRecipe({
      record: noServingsUpsert.record,
      clinicianId: 'Dr. Tariqul Islam, MD',
      clinicianRole: 'CLINICAL_DIRECTOR',
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planV1,
    }).ok,
    false
  );
  assert.equal(
    validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: { ...noServingsUpsert.record, status: 'approved', is_approved: true, approved_by: 'Dr. Tariqul Islam, MD' },
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planV1,
    }).ok,
    false
  );

  // Build valid add_additional_recipe plan item + record
  const recBatch = {
    ...ALL_REVIEWED_BD_RECIPES[0],
    recipe_id: 'rec_viii_batch',
    servings: 4,
    final_cooked_yield_g: 0,
    ingredients: [{ food_id: fish.id, raw_weight_g: 200, edible_portion_applied: true }],
  };
  const addRes = applyRecipeToMealSafely({
    weeklyDietPlan: planV1,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: recBatch,
    prescribedServings: 1.5,
    mode: 'add_additional_recipe',
    patient: patientAuth,
  });
  assert.equal(addRes.ok, true);
  if (!addRes.ok || !addRes.updatedPlan) throw new Error('Expected addRes success');
  const planAddedApproved = approveWeeklyDietPlan(addRes.updatedPlan, 'Dr. Tariqul Islam, MD', 'Approve recipe item plan');
  const sigAdded = computeDietChartSignature(planAddedApproved);

  const recDraft = upsertPatientRecipeRecord([], {
    patient_id: patientAuth.id,
    visit_id: 'vis_viii',
    plan_id: planAddedApproved.plan_id,
    plan_version: planAddedApproved.version,
    source_diet_signature: sigAdded,
    recipe: recBatch,
    origin: 'custom_builder',
    allocation_mode: 'add_additional_recipe',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    resulting_recipe_item_id: addRes.resultingRecipeItemId,
    prescribed_servings: 1.5,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  }).record;

  // VIII-02 & VIII-06: Placeholder clinicians, ASSISTANT_DIETITIAN & legacy helper rejected
  for (const badId of ['CLINICIAN_VERIFIED', 'DR_RECIPE_MD', 'doctor', 'ab']) {
    const r = authorizeAndApprovePatientRecipe({
      record: recDraft,
      clinicianId: badId,
      clinicianRole: 'CLINICAL_DIRECTOR',
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planAddedApproved,
    });
    assert.equal(r.ok, false);
  }
  assert.equal(
    authorizeAndApprovePatientRecipe({
      record: recDraft,
      clinicianId: 'Assistant Demo User',
      clinicianRole: 'ASSISTANT_DIETITIAN',
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planAddedApproved,
    }).ok,
    false
  );
  const legacyRes = approvePatientRecipeSnapshot(recDraft, 'Dr. Tariqul Islam, MD');
  assert.equal(legacyRes.status, 'stale_needs_review');
  assert.equal(legacyRes.is_approved, false);

  // VIII-09 before recipe approval: Check 15 MUST block Patient Report when prescribed is_recipe_item lacks active approval
  const relBlockedNoRec = validateReportReleaseEligibility({
    patient: patientAuth,
    plan: planAddedApproved,
    weeklyDietPlan: planAddedApproved,
    patientRecipeHistory: [recDraft],
  });
  assert.equal(relBlockedNoRec.isEligible, false);

  // VIII-03 & VIII-04: Valid licensed clinician succeeds and stamps fingerprints
  const authOk = authorizeAndApprovePatientRecipe({
    record: recDraft,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: patientAuth,
    visitId: 'vis_viii',
    weeklyDietPlan: planAddedApproved,
  });
  assert.equal(authOk.ok, true);
  if (!authOk.ok) throw new Error('Expected valid authorization');
  assert.ok(authOk.record.authorized_recipe_fingerprint);
  assert.ok(authOk.record.clinical_context_signature);

  // VIII-04 missing resulting_recipe_item_id rejected
  assert.equal(
    authorizeAndApprovePatientRecipe({
      record: { ...recDraft, resulting_recipe_item_id: undefined },
      clinicianId: 'Dr. Tariqul Islam, MD',
      clinicianRole: 'CLINICAL_DIRECTOR',
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planAddedApproved,
    }).ok,
    false
  );

  // VIII-05: Flexible-linked recipe validates provenance & authorized options
  const r5Eight = buildR5NutritionAdjustmentContract({ patient: patientAuth });
  const tlEight = resolveConflicts(
    R8_BASELINE_FOODS,
    patientAuth.selected_conditions,
    [],
    patientAuth.confirmed_allergies,
    patientAuth.clinician_disallowed_foods,
    [],
    2,
    r5Eight
  );
  const flexDraft = buildFlexiblePrescriptionDraft({
    patient: patientAuth,
    visitId: 'vis_viii',
    mode: 'flexible',
    trafficLight: tlEight as any,
    r5_contract: r5Eight,
    snapshot: snap,
    division: 'Dhaka',
  });
  const flexApp = approveFlexiblePrescriptionSnapshot({
    draft: flexDraft,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: patientAuth,
    visitId: 'vis_viii',
    r5_contract: r5Eight,
  });
  assert.equal(flexApp.ok, true);
  if (!flexApp.ok) throw new Error('Expected flex approve');
  const firstFlexOpt = flexApp.approved.meal_rules[0].authorized_options[0];
  const flexLinkedRec = upsertPatientRecipeRecord([], {
    patient_id: patientAuth.id,
    visit_id: 'vis_viii',
    plan_id: 'no_plan',
    plan_version: 0,
    source_diet_signature: 'flexible_mode',
    flexible_prescription_id: flexApp.approved.prescription_id,
    flexible_prescription_version: flexApp.approved.version,
    flexible_selection_fingerprint: flexApp.approved.selection_fingerprint,
    recipe: {
      ...ALL_REVIEWED_BD_RECIPES[0],
      recipe_id: 'rec_flex_1',
      servings: 1,
      final_cooked_yield_g: 0,
      ingredients: [{ food_id: firstFlexOpt.food_id, raw_weight_g: Math.min(20, firstFlexOpt.max_portion_g), edible_portion_applied: true }],
    },
    origin: 'personalized_recommendation',
    allocation_mode: 'add_additional_recipe',
    linked_meal_id: flexApp.approved.meal_rules[0].meal_slot,
    prescribed_servings: 1,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  }).record;
  assert.equal(
    authorizeAndApprovePatientRecipe({
      record: flexLinkedRec,
      clinicianId: 'Dr. Tariqul Islam, MD',
      clinicianRole: 'CLINICAL_DIRECTOR',
      patient: patientAuth,
      visitId: 'vis_viii',
      flexiblePrescription: flexApp.approved,
    }).ok,
    true
  );
  assert.equal(
    authorizeAndApprovePatientRecipe({
      record: { ...flexLinkedRec, flexible_selection_fingerprint: 'tampered_fp' },
      clinicianId: 'Dr. Tariqul Islam, MD',
      clinicianRole: 'CLINICAL_DIRECTOR',
      patient: patientAuth,
      visitId: 'vis_viii',
      flexiblePrescription: flexApp.approved,
    }).ok,
    false
  );

  // VIII-07 & VIII-08: Post-approval tampering & clinical context change fail report_projection validation
  const tamperedApproved = {
    ...authOk.record,
    prescribed_servings: 2.5,
  };
  assert.equal(
    validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: tamperedApproved,
      patient: patientAuth,
      visitId: 'vis_viii',
      weeklyDietPlan: planAddedApproved,
    }).ok,
    false
  );
  const changedAllergyPatient = { ...patientAuth, confirmed_allergies: ['shrimp', 'rohu'] } as unknown as PatientProfile;
  assert.equal(
    validatePatientRecipeAuthorization({
      mode: 'report_projection',
      record: authOk.record,
      patient: changedAllergyPatient,
      visitId: 'vis_viii',
      weeklyDietPlan: planAddedApproved,
    }).ok,
    false
  );

  // VIII-10: Scaled fractional patient output exactness (200g / 4 servings * 1.5 = 75g) + 0 kcal leak
  const projOk = buildPatientReportProjection({
    patient: patientAuth,
    dietChart: planAddedApproved.days[0].meals,
    weeklyDietPlan: planAddedApproved,
    r9Config: {
      enable_r9_intelligence: true,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      prescription_mode: 'structured',
      use_regional_market_prices: false,
      show_affordability_classification: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
        recipe_and_prep_guide: true,
      },
      patient_id: patientAuth.id,
      visit_id: 'vis_viii',
      config_version: 1,
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
    patientRecipeHistory: [authOk.record],
  });
  assert.equal(projOk.is_released, true, projOk.release_eligibility.blocking_reasons_en.join(' | '));
  assert.equal(projOk.r9_patient_recipes_guide?.length, 1);
  assert.equal(projOk.r9_patient_recipes_guide?.[0].ingredients_display[0].raw_g, 75);
  assert.equal((projOk.r9_patient_recipes_guide?.[0] as any).kcal, undefined);
});

check('IX-01..IX-10: Two-phase atomic recipe persistence, rollback/crash recovery & replacement recipe lifecycle', () => {
  const rice = R8_BASELINE_FOODS.find(f => f.id === 'f_01_0012')!;
  const fish = R8_BASELINE_FOODS.find(f => f.id === 'f_09_0005')!;
  const oil = R8_BASELINE_FOODS.find(f => f.id === 'f_13_0008') || R8_BASELINE_FOODS.find(f => f.category === 'fat_oil')!;

  const createMemStorage = (opts?: { failWriteKey?: string; corruptReadKey?: string; failRollbackKey?: string }): RecipeStorageAdapter & { dump: Record<string, any> } => {
    const store: Record<string, string> = {};
    let rollbackPhase = false;
    return {
      dump: store,
      getItem<T = any>(key: string): T | null {
        const raw = store[key];
        if (!raw) return null;
        return JSON.parse(raw) as T;
      },
      setItem(key: string, value: any): boolean {
        const txActive = Boolean(store[PENDING_RECIPE_TX_KEY]);
        if (rollbackPhase && opts?.failRollbackKey === key) return false;
        if (txActive && !rollbackPhase && opts?.failWriteKey === key) {
          rollbackPhase = true;
          return false;
        }
        if (txActive && !rollbackPhase && opts?.corruptReadKey === key) {
          rollbackPhase = true;
          store[key] = JSON.stringify([]);
          return true;
        }
        store[key] = JSON.stringify(value);
        return true;
      },
      removeItem(key: string): boolean {
        delete store[key];
        return true;
      },
    };
  };

  const patientIx = {
    ...basePatient,
    id: 'p_ix',
    current_visit_id: 'vis_ix',
    calculated: { bmr: 1200, tdee: 1650, target_calories: 1550, target_protein_g: 60, target_carbs_g: 230, target_fat_g: 25, is_unmeasured: false },
  } as unknown as PatientProfile;

  const planV1: WeeklyDietPlan = {
    plan_id: 'plan_ix',
    patient_id: 'p_ix',
    visit_id: 'vis_ix',
    version: 1,
    schema_version: 2,
    status: 'approved',
    is_approved: true,
    approved_by: 'Dr. Tariqul Islam, MD',
    overall_safety_status: 'SAFE',
    target_macros: { calories: 1550, protein_g: 60, carbs_g: 230, fat_g: 25 },
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
    days: [{
      day_number: 1,
      day_name_bn: '১ম দিন',
      day_name_en: 'Day 1',
      safety_decision: 'SAFE',
      summary: { calories: 1587, protein_g: 60.5, carbs_g: 228, fat_g: 22 } as any,
      meals: [
        {
          id: 'breakfast',
          meal_type: 'breakfast',
          title_bn: 'সকাল',
          title_en: 'Breakfast',
          target_time: '08:00',
          meal_calories: 544,
          meal_protein_g: 18,
          meal_carbs_g: 76,
          meal_fat_g: 7,
          items: [
            { id: 'it_bk_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_bk_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 11.5, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_bk_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 10, cooked_weight_g: 10, cooked_display_bn: '', cooked_display_en: '', kcal: 90, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
        {
          id: 'lunch',
          meal_type: 'lunch',
          title_bn: 'দুপুর',
          title_en: 'Lunch',
          target_time: '13:00',
          meal_calories: 499,
          meal_protein_g: 24.5,
          meal_carbs_g: 76,
          meal_fat_g: 7.4,
          items: [
            { id: 'it_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 18, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 5, cooked_weight_g: 5, cooked_display_bn: '', cooked_display_en: '', kcal: 45, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
        {
          id: 'dinner',
          meal_type: 'dinner',
          title_bn: 'রাত',
          title_en: 'Dinner',
          target_time: '20:00',
          meal_calories: 544,
          meal_protein_g: 18,
          meal_carbs_g: 76,
          meal_fat_g: 7.4,
          items: [
            { id: 'it_dn_rice', food_id: rice.id, food_name_bn: rice.name_bn, food_name_en: rice.name_en, category: 'grain', raw_weight_g: 100, cooked_weight_g: 250, cooked_display_bn: '', cooked_display_en: '', kcal: 344, protein_g: 6.5, carbs_g: 76, fat_g: 0.4, fiber_g: 3, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_dn_fish', food_id: fish.id, food_name_bn: fish.name_bn, food_name_en: fish.name_en, category: 'protein', raw_weight_g: 100, cooked_weight_g: 80, cooked_display_bn: '', cooked_display_en: '', kcal: 110, protein_g: 11.5, carbs_g: 0, fat_g: 2, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
            { id: 'it_dn_oil', food_id: oil.id, food_name_bn: oil.name_bn, food_name_en: oil.name_en, category: 'fat_oil', raw_weight_g: 10, cooked_weight_g: 10, cooked_display_bn: '', cooked_display_en: '', kcal: 90, protein_g: 0, carbs_g: 0, fat_g: 5, fiber_g: 0, prep_note_bn: '', prep_note_en: '', traffic_status: 'GREEN', is_locked: false, alternatives: [] } as any,
          ],
        } as any,
      ],
    }],
  };

  const replaceRecipe = {
    ...ALL_REVIEWED_BD_RECIPES[0],
    recipe_id: 'rec_ix_fish_curry',
    servings: 2,
    final_cooked_yield_g: 0,
    ingredients: [
      { food_id: fish.id, raw_weight_g: 200, edible_portion_applied: true },
      { food_id: oil.id, raw_weight_g: 10, edible_portion_applied: true },
    ],
  };
  const repApply = applyRecipeToMealSafely({
    weeklyDietPlan: planV1,
    dayNumber: 1,
    mealId: 'lunch',
    recipe: replaceRecipe,
    prescribedServings: 1,
    mode: 'replace_meal_items',
    sourceItemIdsToReplace: ['it_fish', 'it_oil'],
    allocationLedger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_oil', food_id: oil.id, food_name_en: oil.name_en, prescribed_raw_g: 5, allocated_to_recipe_raw_g: 5 },
    ],
    patient: patientIx,
  });
  assert.equal(repApply.ok, true);
  if (!repApply.ok || !repApply.updatedPlan) throw new Error('Expected replace_meal_items success');
  const planV2 = repApply.updatedPlan;
  const sigV2 = computeDietChartSignature(planV2);
  const upV2 = upsertPatientRecipeRecord([], {
    patient_id: 'p_ix',
    visit_id: 'vis_ix',
    plan_id: planV2.plan_id,
    plan_version: planV2.version,
    source_diet_signature: sigV2,
    recipe: replaceRecipe,
    origin: 'diet_chart_derived',
    allocation_mode: 'replace_meal_items',
    linked_day_number: 1,
    linked_meal_id: 'lunch',
    linked_source_item_ids: ['it_fish', 'it_oil'],
    allocation_ledger: [
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_fish', food_id: fish.id, food_name_en: fish.name_en, prescribed_raw_g: 100, allocated_to_recipe_raw_g: 100 },
      { day_number: 1, meal_id: 'lunch', source_item_id: 'it_oil', food_id: oil.id, food_name_en: oil.name_en, prescribed_raw_g: 5, allocated_to_recipe_raw_g: 5 },
    ],
    prescribed_servings: 1,
    resulting_recipe_item_id: repApply.resultingRecipeItemId,
    original_plan_id: planV1.plan_id,
    original_plan_version: planV1.version,
    original_source_items_snapshot: repApply.originalSourceItemsSnapshot,
    status: 'draft',
    is_approved: false,
    include_in_patient_report: false,
  });

  // IX-01: Clean atomic tx commits both & removes journal
  const cleanStore = createMemStorage();
  cleanStore.setItem(getWeeklyPlanStorageKey('p_ix', 'vis_ix'), planV1);
  cleanStore.setItem(RECIPE_HISTORY_STORAGE_KEY, []);
  const txOk = executeAtomicRecipeApplicationTransaction({
    storage: cleanStore,
    patientId: 'p_ix',
    visitId: 'vis_ix',
    nextPlan: planV2,
    nextHistory: upV2.list,
    expectedRecordId: upV2.record.history_id,
  });
  assert.equal(txOk.ok, true);
  assert.equal(cleanStore.getItem(PENDING_RECIPE_TX_KEY), null);
  assert.equal(cleanStore.getItem<WeeklyDietPlan>(getWeeklyPlanStorageKey('p_ix', 'vis_ix'))?.version, planV2.version);
  assert.equal(cleanStore.getItem<any[]>(RECIPE_HISTORY_STORAGE_KEY)?.length, 1);

  // IX-02: History write failure rolls back planKey cleanly to pre-tx planV1
  const failHistStore = createMemStorage({ failWriteKey: RECIPE_HISTORY_STORAGE_KEY });
  failHistStore.setItem(getWeeklyPlanStorageKey('p_ix', 'vis_ix'), planV1);
  failHistStore.setItem(RECIPE_HISTORY_STORAGE_KEY, []);
  const txRb = executeAtomicRecipeApplicationTransaction({
    storage: failHistStore,
    patientId: 'p_ix',
    visitId: 'vis_ix',
    nextPlan: planV2,
    nextHistory: upV2.list,
    expectedRecordId: upV2.record.history_id,
  });
  assert.equal(txRb.ok, false);
  if (txRb.ok) throw new Error('Expected rollback');
  assert.equal(txRb.rolledBack, true);
  assert.equal(txRb.recoveryRequired, false);
  assert.equal(failHistStore.getItem<WeeklyDietPlan>(getWeeklyPlanStorageKey('p_ix', 'vis_ix'))?.version, 1);

  // IX-03: Corrupted history read-back also triggers atomic rollback
  const corruptStore = createMemStorage({ corruptReadKey: RECIPE_HISTORY_STORAGE_KEY });
  corruptStore.setItem(getWeeklyPlanStorageKey('p_ix', 'vis_ix'), planV1);
  const txCorrupt = executeAtomicRecipeApplicationTransaction({
    storage: corruptStore,
    patientId: 'p_ix',
    visitId: 'vis_ix',
    nextPlan: planV2,
    nextHistory: upV2.list,
    expectedRecordId: upV2.record.history_id,
  });
  assert.equal(txCorrupt.ok, false);
  if (txCorrupt.ok) throw new Error('Expected corrupt read-back rollback');
  assert.equal(txCorrupt.rolledBack, true);

  // IX-04: Crash recovery rolls back orphaned prepared journal cleanly on startup
  const crashStore = createMemStorage();
  crashStore.setItem(getWeeklyPlanStorageKey('p_ix', 'vis_ix'), planV2);
  crashStore.setItem(RECIPE_HISTORY_STORAGE_KEY, []);
  crashStore.setItem(PENDING_RECIPE_TX_KEY, {
    tx_id: 'tx_crash_1',
    patient_id: 'p_ix',
    visit_id: 'vis_ix',
    status: 'prepared',
    plan_key: getWeeklyPlanStorageKey('p_ix', 'vis_ix'),
    history_key: RECIPE_HISTORY_STORAGE_KEY,
    before: { plan: planV1, history: [] },
    after: { plan: planV2, history: upV2.list },
    created_at: '2026-11-30T00:00:00Z',
  });
  const crashedRec = recoverPendingRecipeTransaction(crashStore, 'p_ix', 'vis_ix');
  assert.equal(crashedRec.recovered, true);
  assert.equal(crashedRec.recoveryRequired, false);
  assert.equal(crashStore.getItem<WeeklyDietPlan>(getWeeklyPlanStorageKey('p_ix', 'vis_ix'))?.version, 1);
  assert.equal(crashStore.getItem(PENDING_RECIPE_TX_KEY), null);

  // IX-05: Failed rollback verification triggers recoveryRequired & blocks both tx & report release
  const brokenRbStore = createMemStorage({ failWriteKey: RECIPE_HISTORY_STORAGE_KEY, failRollbackKey: RECIPE_HISTORY_STORAGE_KEY });
  brokenRbStore.setItem(getWeeklyPlanStorageKey('p_ix', 'vis_ix'), planV1);
  const txCrit = executeAtomicRecipeApplicationTransaction({
    storage: brokenRbStore,
    patientId: 'p_ix',
    visitId: 'vis_ix',
    nextPlan: planV2,
    nextHistory: upV2.list,
    expectedRecordId: upV2.record.history_id,
  });
  assert.equal(txCrit.ok, false);
  if (txCrit.ok) throw new Error('Expected critical recovery block');
  assert.equal(txCrit.recoveryRequired, true);
  assert.equal(hasUnresolvedRecipeRecoveryState(brokenRbStore, 'p_ix', 'vis_ix'), true);
  assert.equal(
    validateReportReleaseEligibility({ patient: patientIx, plan: planV1, weeklyDietPlan: planV1, recipeRecoveryRequired: true }).isEligible,
    false
  );
  assert.equal(clearRecipeRecoveryState(brokenRbStore, 'p_ix', 'vis_ix'), true);
  assert.equal(Boolean(brokenRbStore.getItem(getRecipeRecoveryFlagKey('p_ix', 'vis_ix'))), false);

  // IX-06..IX-10: Replacement lifecycle -> approve v2 -> genuine plan v3 reapproval -> Check 15 release + multi-visit immutability
  const recApprovedV2 = authorizeAndApprovePatientRecipe({
    record: upV2.record,
    clinicianId: 'Dr. Tariqul Islam, MD',
    clinicianRole: 'CLINICAL_DIRECTOR',
    patient: patientIx,
    visitId: 'vis_ix',
    weeklyDietPlan: planV2,
  });
  assert.equal(recApprovedV2.ok, true);
  if (!recApprovedV2.ok) throw new Error('Expected v2 replacement approval');

  const priorVisitRec = {
    ...recApprovedV2.record,
    history_id: 'rec_prior_vis',
    visit_id: 'vis_prev',
    plan_id: 'plan_ix_prev',
    plan_version: 2,
  };
  const planV3 = approveWeeklyDietPlan(planV2, 'Dr. Tariqul Islam, MD', 'Genuine v3 reapproval');
  assert.equal(planV3.version, 3);
  assert.equal(planV3.is_approved, true);

  const reconciled = reconcileApprovedRecipesOnPlanApproval({
    records: [recApprovedV2.record, priorVisitRec],
    patientId: 'p_ix',
    visitId: 'vis_ix',
    previousPlanVersion: planV2.version,
    approvedPlan: planV3,
    patient: patientIx,
  });
  assert.equal(reconciled.reboundCount, 1);
  assert.equal(reconciled.staledCount, 0);
  const reboundV3 = reconciled.updatedRecords.find(r => r.history_id === recApprovedV2.record.history_id)!;
  assert.equal(reboundV3.plan_version, 3);
  assert.equal(reboundV3.original_plan_id, 'plan_ix');
  assert.equal(reboundV3.original_plan_version, 1);
  assert.equal(reconciled.updatedRecords.find(r => r.history_id === 'rec_prior_vis')?.plan_version, 2);

  // IX-08: Patient Report Check 15 + scaled gram quantities after genuine plan reapproval (200/2*1=100g fish, 10/2*1=5g oil)
  const projV3 = buildPatientReportProjection({
    patient: patientIx,
    dietChart: planV3.days[0].meals,
    weeklyDietPlan: planV3,
    r9Config: {
      enable_r9_intelligence: true,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      prescription_mode: 'structured',
      use_regional_market_prices: false,
      show_affordability_classification: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
        recipe_and_prep_guide: true,
      },
      patient_id: patientIx.id,
      visit_id: 'vis_ix',
      config_version: 1,
      created_at: '2026-11-30T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
    patientRecipeHistory: [reboundV3],
  });
  assert.equal(projV3.is_released, true, projV3.release_eligibility.blocking_reasons_en.join(' | '));
  assert.equal(projV3.r9_patient_recipes_guide?.[0].ingredients_display.find(i => i.name_en.includes('Rohu') || i.raw_g === 100)?.raw_g, 100);
  assert.equal(projV3.r9_patient_recipes_guide?.[0].ingredients_display.find(i => i.raw_g === 5)?.raw_g, 5);

  // IX-09: If meal item weights changed before v3 approval, reconcile marks recipe stale instead of rebinding
  const modifiedBeforeApprove = {
    ...planV3,
    days: planV3.days.map(d => ({
      ...d,
      meals: d.meals.map(m => ({
        ...m,
        items: m.items.map(it => (it.id === 'it_rice' ? { ...it, raw_weight_g: 150 } : it)),
      })),
    })),
  };
  const staleRecon = reconcileApprovedRecipesOnPlanApproval({
    records: [recApprovedV2.record],
    patientId: 'p_ix',
    visitId: 'vis_ix',
    previousPlanVersion: planV2.version,
    approvedPlan: modifiedBeforeApprove,
    patient: patientIx,
  });
  assert.equal(staleRecon.reboundCount, 0);
  assert.equal(staleRecon.staledCount, 1);
  assert.equal(staleRecon.updatedRecords[0].status, 'stale_needs_review');
  assert.equal(staleRecon.updatedRecords[0].is_approved, false);
});

console.log(`\nALL R9 UNIT & INTEGRATION CHECKS PASSED (${passed}/${passed})\n`);
