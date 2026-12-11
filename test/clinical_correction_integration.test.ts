/** Synthetic integration cases. Numerical values are test fixtures, not prescribing recommendations. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {FoodItem, PatientProfile, WeeklyDietPlan} from '../src/types';
import type {R5NutritionAdjustmentContract} from '../src/types/r5Systems';
import {R8_BASELINE_FOODS, aggregateMealItemsNutrients, extractFoodNutrientMeasurement} from '../src/engine/r8/foodFoundation';
import {resolveConflicts} from '../src/engine/conflictResolver';
import {generateWeeklyDietPlan} from '../src/engine/weeklyPlanner';
import {buildR18OptimizationContract} from '../src/engine/r18/optimizationContract';
import {compileR18Constraints} from '../src/engine/r18/constraintCompiler';
import {validateOptimizationCandidateFeasibility} from '../src/engine/r18/feasibilityValidator';
import {evaluateCrossProtocolSafetyGate} from '../src/engine/r91/crossProtocolSafetyGate';

const patient={schema_version:2,id:'clinical-test-synthetic',name:'Synthetic test',age:38,gender:'female',visit_date:'2026-12-01',current_visit_id:'clinical-test-visit',current_phase:1,height_cm:160,weight_kg:62,activity_level:'sedentary',population_group:'adult_standard',bmr_floor_strategy:'clamped_to_bmr',confirmed_allergies:[],allergy_reconciliation_status:'none_confirmed',clinician_disallowed_foods:[],selected_conditions:[],active_medications:[],medication_records:[],medication_reconciliation_status:'fully_reconciled',feeding_status:{route:'oral_standard',oral_intake_permitted:true,requires_specialist_support:false},gut_profile:{bloating:'none',bowel_frequency:'normal',stool_type:'type_4',acid_reflux_hypoacidity:false,food_intolerances:[],agni_type:'samagni'},labs:{lab_flags:[],reported_egfr:95,fasting_glucose:92,hba1c:5.3},calculated:{bmr:1300,tdee:1560,target_calories:1560,target_protein_g:68,target_carbs_g:175,target_fat_g:52,bmi:24.2,bmi_category_en:'Normal',bmi_category_bn:'স্বাভাবিক',ideal_body_weight_kg:55}} as unknown as PatientProfile;
const foods=R8_BASELINE_FOODS;
function fixturePlan():WeeklyDietPlan {
  const p=generateWeeklyDietPlan(patient,foods,resolveConflicts(foods,patient.selected_conditions,[],[],[],[],1));
  assert.ok(p.days[0]?.meals[0]?.items[0], 'Expected actual generated plan fixture');
  return {...p,patient_id:patient.id,visit_id:patient.current_visit_id!};
}
function testFood():FoodItem {
  const f=foods.find(f=>{const m=extractFoodNutrientMeasurement(f,'iron');return f.review_status!=='unreviewed_import'&&f.review_status!=='flagged_for_review'&&m.value!==null&&m.value>0});
  assert.ok(f,'At least one reviewed direct-source iron food is required');return f;
}
function recipeRef(food:FoodItem) {return {recipe_id:'synthetic-recipe',version:1,recipe_servings_base:2,prescribed_servings:1,ingredients_snapshot:[{food_id:food.id,raw_weight_g:200}]};}

test('Canonical aggregation rejects missing recipe serving denominator',()=>{
  const f=testFood();
  const a=aggregateMealItemsNutrients([{food_id:'synthetic-recipe',raw_weight_g:100,is_recipe_item:true,recipe_reference:{...recipeRef(f),recipe_servings_base:undefined}} as any],['iron'],foods).iron;
  assert.equal(a.is_incomplete,true);assert.equal(a.contributing_foods_count,0);
});
test('Canonical aggregation respects actual prescribed recipe fraction',()=>{
  const f=testFood();const m=extractFoodNutrientMeasurement(f,'iron');
  const a=aggregateMealItemsNutrients([{food_id:'synthetic-recipe',raw_weight_g:100,is_recipe_item:true,recipe_reference:recipeRef(f)} as any],['iron'],foods).iron;
  assert.equal(a.is_incomplete,false);assert.ok(Math.abs(a.known_total-m.value!)<=0.011);
});
test('R18 validates non-electrolyte daily minimum using canonical portions rather than cached summary',()=>{
  const base=testFood(),f={...base,id:'synthetic_iron_direct_food',raw_vs_cooked_state:'raw' as const},localFoods=[...foods,f],p=fixturePlan(),day=p.days[0],meal=day.meals[0];
  const item={...meal.items[0],food_id:f.id,raw_weight_g:100,is_recipe_item:false,recipe_reference:undefined};
  p.days=[{...day,meals:[{...meal,items:[item]}]}];
  const c=buildR18OptimizationContract({patient,visitId:patient.current_visit_id!,foods:localFoods});
  const compiled=compileR18Constraints({contract:c,patient});
  // Synthetic minimum 1 mg above this independently sourced per-100g value.
  compiled.daily_nutrient_min={iron:{limit:extractFoodNutrientMeasurement(f,'iron').value!+1,source:'test-only',unit:'mg'}};
  compiled.daily_nutrient_max={};
  const v=validateOptimizationCandidateFeasibility({candidatePlan:p,contract:c,compiled,patient,foods:localFoods});
  assert.ok(v.violations.some(x=>x.code==='DAILY_IRON_MINIMUM_NOT_MET'));
  assert.equal(v.feasibility_status,'infeasible_hard_constraints');
});
test('R18 rejects a recipe with an excluded ingredient even if wrapper is not excluded',()=>{
  const f=testFood(),p=fixturePlan(),day=p.days[0],meal=day.meals[0];
  const item={...meal.items[0],food_id:'synthetic-recipe',is_recipe_item:true,recipe_reference:recipeRef(f)} as any;
  p.days=[{...day,meals:[{...meal,items:[item]}]}];
  const c=buildR18OptimizationContract({patient,visitId:patient.current_visit_id!,foods});
  const compiled=compileR18Constraints({contract:c,patient});compiled.excluded_food_ids.add(f.id);
  const v=validateOptimizationCandidateFeasibility({candidatePlan:p,contract:c,compiled,patient,foods});
  assert.ok(v.violations.some(x=>x.code==='EXCLUDED_FOOD_IN_CANDIDATE'&&x.nutrient_or_rule===f.id));
});
test('Cross-protocol release blocks restricted fluid exposure that cannot be verified',()=>{
  const contract={nutrient_constraints:{fluid_ml_max:1000}} as R5NutritionAdjustmentContract;
  const gate=evaluateCrossProtocolSafetyGate({patient,r5NutritionContract:contract});
  assert.ok(gate.blocks_release);assert.ok(gate.findings.some(x=>x.code==='CROSS_FLUID_TOTAL_UNVERIFIED'));
});
