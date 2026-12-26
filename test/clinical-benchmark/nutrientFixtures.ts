import assert from 'node:assert/strict';
import type { FoodItem } from '../../src/types';
import { R8_BASELINE_FOODS, fn05PortionPresentation, extractFoodNutrientMeasurement } from '../../src/engine/r8/foodFoundation';

/**
 * Exact arithmetic inputs for the benchmark only. The central table's reported
 * values are not analytically verified; never relabel an imported record to
 * exercise the direct-input branch. These are test numbers, not food data.
 */
export const nutrientFixtures: readonly FoodItem[] = [{
  id: 'cb-arithmetic-control',
  name_en: 'Synthetic arithmetic control, raw',
  name_bn: 'গণনা পরীক্ষার নমুনা',
  source_reference: 'CB arithmetic test inputs only — not a food composition record',
  category: 'grain',
  exchange_group: 'grain',
  raw_vs_cooked_state: 'raw',
  // FN08 synthetic food A in r8_food_nutrition_intelligence.test.ts
  raw_to_cooked_ratio: 2,
  per_100g: { kcal: 200, protein_g: 20, carbs_g: 25, fat_g: 5, fiber_g: 4 },
  micronutrients: {
    potassium_mg: 358, // r7_lab_supplement_intelligence.test.ts
    sodium_mg: 2360,   // p0_clinical_safety.test.ts, discretionary accounting
    iron_mg: 4,        // icide_response.test.ts, priority ordering
  },
  tags: [],
  prep_note_bn: '',
  prep_note_en: '',
}];

/** Identity, timing and fluid tests use the actual gate's food pool. */
export function knownBaselineFood(): FoodItem {
  const food = R8_BASELINE_FOODS.find(f =>
    f.review_status === 'verified_legacy' && f.raw_vs_cooked_state === 'raw' &&
    fn05PortionPresentation(f, 100).known
  );
  assert.ok(food, 'Expected a known baseline food with a usable portion basis');
  return food;
}

// Report production-data gaps independently; no synthetic row enters this count.
export function sourceCoverage() {
  const ids=['available_carbohydrate','protein','sodium','potassium','iron'];
  const counts=Object.fromEntries(ids.map(id=>[id,R8_BASELINE_FOODS.filter(food=>{
    const m=extractFoodNutrientMeasurement(food,id);
    return food.review_status!=='unreviewed_import' && food.review_status!=='flagged_for_review'
      && m.value!==null && m.value>1 && m.provenance_tier==='direct_source'
      && ['measured_numeric','measured_zero','documented_absence'].includes(m.quality);
  }).length]));
  return { baseline_rows:R8_BASELINE_FOODS.length, eligible_direct_inputs_above_one:counts,
    note:'Arithmetic probes use synthetic test controls, not proof of production nutrient coverage.' };
}
