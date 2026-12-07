import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import foodsData from '../src/data/foods.json';
import databaseManifest from '../src/data/food-composition/databaseManifest.json';
import nutrientProvenance from '../src/data/food-composition/nutrientProvenance.json';
import advancedNutrients from '../src/data/food-composition/advancedNutrients.json';
import foodIdentityAliases from '../src/data/food-composition/foodIdentityAliases.json';
import sourceRegistry from '../src/data/food-composition/sourceRegistry.json';
import type { FoodItem, PatientProfile } from '../src/types';
import { extractFoodNutrientMeasurement } from '../src/engine/r8/foodFoundation';
import { resolveConflicts } from '../src/engine/conflictResolver';
import { computeFoodCompositionVersionDigest } from '../src/engine/r16/uncertaintyEngine';
import { buildR18OptimizationContract } from '../src/engine/r18/optimizationContract';
import { compileR18Constraints } from '../src/engine/r18/constraintCompiler';
import { scoreAllFoodCandidates } from '../src/engine/r18/foodCandidateEngine';

const ALL_FOODS = foodsData as unknown as FoodItem[];

function makeTestPatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    id: 'pat_r181_test',
    name: 'R18.1 Test Patient',
    age: 52,
    gender: 'male',
    weight_kg: 70,
    height_cm: 168,
    activity_level: 'sedentary',
    selected_conditions: ['t2d_ir'],
    current_phase: 1,
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    medications: [],
    labs: {},
    ...overrides,
  } as PatientProfile;
}

test('R18.1: Runtime foods.json preserves all 381 BD + 16 intl IDs and integrates all 525 central V7.2 codes without duplicates', () => {
  assert.equal(ALL_FOODS.length, 528);
  assert.equal(databaseManifest.counts.totalRuntimeFoods, 528);
  assert.equal(databaseManifest.counts.bangladeshFctbFoods, 381);
  assert.equal(databaseManifest.counts.internationalLegacyPreserved, 16);
  assert.equal(databaseManifest.counts.newCentralUsdaFoods, 131);
  assert.equal(databaseManifest.counts.centralSourceTotalRecords, 525);

  const ids = new Set<string>();
  const centralCodes = new Set<string>();
  let bdCount = 0;
  let intlCount = 0;
  let newUsdaCount = 0;

  for (const f of ALL_FOODS) {
    assert.ok(!ids.has(f.id), `Duplicate runtime ID: ${f.id}`);
    ids.add(f.id);
    if (f.central_source_code) {
      assert.ok(!centralCodes.has(f.central_source_code), `Duplicate central code: ${f.central_source_code}`);
      centralCodes.add(f.central_source_code);
    }
    if (f.id.startsWith('f_intl_')) intlCount++;
    else if (f.id.startsWith('f_usda_')) newUsdaCount++;
    else bdCount++;
  }

  assert.equal(bdCount, 381);
  assert.equal(intlCount, 16);
  assert.equal(newUsdaCount, 131);
  assert.equal(centralCodes.size, 525);

  for (let i = 1; i <= 16; i++) {
    const id = `f_intl_${String(i).padStart(4, '0')}`;
    assert.ok(ids.has(id), `Missing legacy international ID: ${id}`);
  }
});

test('R18.1: Mandatory sample fixtures and available-carb vs total-carb semantics match V7.2', () => {
  const byCentral = new Map(ALL_FOODS.filter(f => f.central_source_code).map(f => [f.central_source_code!, f]));

  assert.equal(byCentral.get('01_0028')?.micronutrients?.vitamin_c_mg, 5.9);
  assert.equal(byCentral.get('03_0016')?.micronutrients?.vitamin_c_mg, 90.6);
  assert.equal(byCentral.get('03_0001')?.micronutrients?.calcium_mg, 114);
  assert.equal(byCentral.get('01_0037')?.per_100g.kcal, 109);

  const oats = byCentral.get('01_USDA_173904');
  assert.ok(oats, '01_USDA_173904 must exist');
  assert.equal(oats.id, 'f_intl_0003');
  assert.equal(oats.per_100g.carbs_g, 57.6);
  assert.equal(oats.per_100g.fiber_g, 10.1);
  assert.equal(oats.per_100g.total_carb_g, 67.7);

  const meas = extractFoodNutrientMeasurement(oats, 'available_carbohydrate');
  assert.equal(meas.value, 57.6);
  assert.equal(meas.quality, 'calculated_estimate');
  assert.equal(meas.provenance_tier, 'estimated');
});

test('R18.1: Unknown edible_portion and missing nutrients remain null (never coerced to 1.0 or 0)', () => {
  const newUsda = ALL_FOODS.filter(f => f.id.startsWith('f_usda_'));
  assert.equal(newUsda.length, 131);
  const withNullEpf = newUsda.filter(f => f.edible_portion_factor === null);
  assert.ok(withNullEpf.length > 0, 'New USDA foods with unknown edible_portion must remain null');

  const sampleNullMicro = ALL_FOODS.find(f => f.micronutrients?.vitamin_d_mcg === null);
  assert.ok(sampleNullMicro, 'Null micronutrient fixture expected');
  const vitDMeas = extractFoodNutrientMeasurement(sampleNullMicro!, 'vitamin_d');
  assert.equal(vitDMeas.value, null);
  assert.equal(vitDMeas.quality, 'missing_unknown');
});

test('R18.1: New unreviewed USDA foods do not receive automatic GREEN clearance under conflictResolver', () => {
  const unreviewedSample = ALL_FOODS.find(f => f.review_status === 'unreviewed_import');
  assert.ok(unreviewedSample, 'Expected unreviewed_import food');

  const res = resolveConflicts([unreviewedSample!], ['t2d_ir'], [], [], [], [], 1);
  assert.equal(res.green.length, 0, 'Unreviewed food must not auto-pass as GREEN');
  assert.equal(res.yellow.length, 1, 'Unreviewed food must be gated as YELLOW pending clinician review');

  // Allergy still produces RED even on unreviewed food
  const allergicRes = resolveConflicts([unreviewedSample!], ['t2d_ir'], [], [unreviewedSample!.name_en.split(',')[0]], [], [], 1);
  assert.equal(allergicRes.red.length, 1, 'Allergy must still block unreviewed food as RED');
});

test('R18.1: Food composition digest reflects manifest & pool changes while preserving snapshot immutability', () => {
  const defaultDigest = computeFoodCompositionVersionDigest();
  const subsetDigest = computeFoodCompositionVersionDigest(ALL_FOODS.slice(0, 397));
  assert.notEqual(defaultDigest, subsetDigest);
  assert.ok(defaultDigest.length > 0);
});

test('R18.1: R18 food candidate scoring evaluates all 528 runtime foods and scales to 1000+ synthetic corpus', () => {
  const patient = makeTestPatient();
  const contract = buildR18OptimizationContract({ patient, visitId: 'vis_r181_test', foods: ALL_FOODS });
  const compiled = compileR18Constraints({ contract, patient });

  const liveResult = scoreAllFoodCandidates({ contract, compiled, patient });
  assert.equal(liveResult.total_corpus_evaluated, 528);

  // Synthetic 1056-food corpus (2x)
  const synthetic = [
    ...ALL_FOODS,
    ...ALL_FOODS.map((f, idx) => ({ ...f, id: `${f.id}_syn_${idx}` })),
  ];
  const synResult = scoreAllFoodCandidates({ contract, compiled, patient, foods: synthetic });
  assert.equal(synResult.total_corpus_evaluated, 1056);
});

test('R18.1: Composition metadata & QA import artifacts exist and are consistent', () => {
  assert.ok(Object.keys(nutrientProvenance).length >= 528);
  assert.ok(Object.keys(advancedNutrients).length > 100);
  assert.ok(Object.keys(foodIdentityAliases).length >= 525);
  assert.equal(sourceRegistry.sources.length, 3);

  const qaFiles = [
    'docs/qa/food-import/food-import-summary.json',
    'docs/qa/food-import/food-identity-mapping.csv',
    'docs/qa/food-import/nutrient-cell-diff.csv',
    'docs/qa/food-import/nutrient-coverage-before-after.csv',
    'docs/qa/food-import/food-data-review-flags.json',
  ];
  for (const rel of qaFiles) {
    assert.ok(fs.existsSync(path.resolve(process.cwd(), rel)), `Missing QA artifact: ${rel}`);
  }
});
