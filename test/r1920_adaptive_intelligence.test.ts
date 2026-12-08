import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTIONS, activeSpecialties, visibleQuestions, summarizeR1920, buildR1920Handover, appendR1920Context, acceptedAnswer } from '../src/engine/r1920/adaptiveIntelligence';
import { reviewSupplements } from '../src/engine/r1920/supplementReview';
const patient={id:'synthetic-p1',population_group:'adult_standard',selected_conditions:['t2d_ir','ckd_stage_1_3b','pcos']};
const p={id:'synthetic-p2',population_group:'adult_standard',selected_conditions:[]};
const visit='synthetic-v1';
const ids=(qs:ReturnType<typeof visibleQuestions>)=>qs.map(q=>q.id);
const source=(answers:Record<string,unknown>)=>({patient_id:patient.id,visit_id:visit,assessment_id:'synthetic-a1',functional_answers:answers});

test('R19 registry has unique namespaced IDs and bilingual answer choices',()=>{
 assert.equal(new Set(QUESTIONS.map(q=>q.id)).size,QUESTIONS.length);
 for(const q of QUESTIONS){assert.match(q.id,/^r(19|20)_/);assert.ok(q.title.en&&q.title.bn);assert.equal(new Set(q.options.map(o=>o.value)).size,q.options.length);for(const o of q.options)assert.ok(o.en&&o.bn);}
});
test('Healthy positive control has no automatically diagnosed specialties',()=>{
 assert.deepEqual(activeSpecialties(p,[],{}),[]);
 assert.ok(!ids(visibleQuestions(p,[],{},'specialty')).includes('r19_renal_team_plan_available'));
});
test('Multi-disease lenses activate concurrently, without duplicate questions',()=>{
 const specialties=activeSpecialties(patient,['renal_electrolyte','metabolic_endocrine'],{}).map(x=>x.id);
 assert.ok(specialties.includes('metabolic'));assert.ok(specialties.includes('renal'));assert.ok(specialties.includes('reproductive'));
 const qs=ids(visibleQuestions(patient,['renal_electrolyte'],{}));assert.equal(qs.length,new Set(qs).size);
});
test('Population and pathway lenses are not new disease diagnoses',()=>{
 assert.ok(activeSpecialties({...p,population_group:'pregnancy'},[],{}).some(s=>s.id==='maternal'));
 assert.ok(activeSpecialties({...p,population_group:'pediatric'},[],{}).some(s=>s.id==='pediatric'));
 assert.ok(activeSpecialties(p,['oncology'],{}).some(s=>s.id==='oncology'));
 assert.deepEqual(p.selected_conditions,[]);
});
test('Sports and anemia review activate by explicit context, not symptoms',()=>{
 assert.ok(activeSpecialties(p,[],{r19_sports_context:'yes',r19_anemia_review_requested:'yes'}).some(s=>s.id==='sports'));
 assert.ok(!activeSpecialties(p,[],{hb:9}).some(s=>s.id==='anemia'));
});
test('Branch toggles preserve stored answers but omit hidden stale observations',()=>{
 const raw={r20_primary_barrier:'cost',r20_barrier_cost_detail:'no',r19_renal_team_plan_available:'yes'};
 assert.ok(ids(visibleQuestions(patient,[],raw)).includes('r20_barrier_cost_detail'));
 const changed={...raw,r20_primary_barrier:'work'};
 const s=summarizeR1920(p,[],changed);assert.equal(s.answers.r20_barrier_cost_detail,undefined);assert.equal(s.answers.r19_renal_team_plan_available,undefined);assert.equal(raw.r20_barrier_cost_detail,'no');
});
test('Unknown, declined and invalid answers never become a negative response',()=>{
 const s=summarizeR1920(p,[],{r20_food_access_worry:'declined',r20_food_access_reduced:'no',r20_prep_time:'-5'});
 assert.equal(s.foodAccess,'unknown');assert.equal(s.answers.r20_prep_time,undefined);assert.ok(s.unresolved.includes('r20_food_access_worry'));
 const q=QUESTIONS.find(q=>q.id==='r20_food_access_worry')!;assert.equal(acceptedAnswer(q,true),undefined);
});
test('Food access flags are explicitly nonvalidated, not clinical severity',()=>{
 assert.equal(summarizeR1920(p,[],{r20_food_access_worry:'no',r20_food_access_reduced:'no'}).foodAccess,'no_barrier_reported');
 const h=buildR1920Handover(patient,visit,[],source({r20_food_access_reduced:'yes'}))!;
 assert.equal(h.food_access_screen,'reported_barrier');assert.equal(h.food_insecurity_risk,'unknown');assert.ok(h.adherence_barriers.includes('access'));
});
test('R18 input is scoped to the exact patient and visit',()=>{
 const a=source({r20_patient_priority:'budget_priority'});
 assert.equal(buildR1920Handover(p,visit,[],a),undefined);assert.equal(buildR1920Handover(patient,'other',[],a),undefined);
 assert.equal(buildR1920Handover(patient,visit,[],undefined),undefined);assert.equal(buildR1920Handover(patient,visit,[],source({})),undefined);
});
test('Handover contains advisory preferences only and stable context signature',()=>{
 const a=source({r20_patient_priority:'budget_priority',r20_prep_time:'15',r20_routine:'night_shift',r20_kitchen:'no_kitchen'});
 const h=buildR1920Handover(patient,visit,[],a)!;assert.equal(h.preferred_candidate_profile,'budget_priority');assert.equal(h.preferred_routine,'night_shift');assert.equal(h.preparation_time_limit_minutes,15);assert.equal(h.cooking_facilities,'no_kitchen');
 assert.equal('specialty_nutrient_requirements' in h,false);assert.equal('authorized_nutrient_ranges' in h,false);
 assert.equal(appendR1920Context('base',undefined),'base');assert.equal(appendR1920Context('base',h),appendR1920Context('base',buildR1920Handover(patient,visit,[],a)));
 assert.notEqual(appendR1920Context('base',h),appendR1920Context('base',buildR1920Handover(patient,visit,[],source({...a.functional_answers,r20_prep_time:'30'}))));
});
const empty={exposures_by_nutrient:{},physical_duplicates:[],incomplete_items:[],safety_blocks:[],safety_reviews:[]};
test('Supplement review does not invent thresholds, diagnoses, or discontinuations',()=>{
 const products=[{id:'a',generic_nutrient:'Zinc',approval_status:'clinician_approved',is_dose_unknown:true},{id:'b',generic_nutrient:'Zinc',approval_status:'draft_candidate'},{id:'c',generic_nutrient:'Zinc',approval_status:'discontinued'}];
 const before=JSON.stringify(products);const r=reviewSupplements(products,empty);assert.equal(r.products.length,2);assert.equal(r.excludedCount,1);assert.ok(r.issues.some(i=>i.id==='a:dose'));assert.equal(r.products[0].quality,'needs_verification');assert.equal(JSON.stringify(products),before);
});
test('R7 exposure is reused without conflating actual and proposed intake',()=>{
 const ps=[{id:'a',generic_nutrient:'Zinc'},{id:'b',generic_nutrient:'Zinc'}];
 const b={nutrient_id:'zinc',nutrient_name:'Zinc',unit:'mg',current_approved_daily:15,proposed_candidate_daily:25,fortified_diet_daily:10,combined_daily:50,exceeds_ul:true,exceeds_single_dose_threshold:false,is_incomplete_exposure:true,contributing_items:[{item_id:'a',label:'A',daily_contribution:15,is_incomplete:false},{item_id:'b',label:'B',daily_contribution:25,is_incomplete:true}]};
 const r=reviewSupplements(ps,{...empty,exposures_by_nutrient:{zinc:b}});assert.equal(r.exposures[0].current_approved_daily,15);assert.equal(r.exposures[0].proposed_candidate_daily,25);assert.ok(r.issues.some(i=>i.id==='overlap:zinc'));assert.ok(r.issues.some(i=>i.id==='limit:zinc'));assert.ok(r.issues.some(i=>i.id==='incomplete:zinc'));
});
