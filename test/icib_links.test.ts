import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ICI_B_RULE_IDS,matchICIClinicalLinks,medicalSignals,reportedAnswerSignals,gutReviewState,classifyGlycemicReview,validObservationValue,type ICIEvidence,type ICIDomain} from '../src/engine/p2/iciClinicalLinks';
import {ICI_B_QUESTIONS} from '../src/engine/p2/iciStructuredQuestions';
const atom=(id:string,domain:ICIDomain,...signals:string[]):ICIEvidence=>({id,domain,signals,sourceIds:[id],reliability:'reported'});
const lab=(p:string)=>atom('lab-'+p,'lab','pattern:'+p);
const pairs:[string,ICIEvidence,ICIEvidence][]=[
 ['ICIB-01',lab('iron_anemia_review'),atom('fatigue','symptom','fatigue')],
 ['ICIB-02',lab('iron_anemia_review'),atom('diet','diet','low_iron_food_intake')],
 ['ICIB-03',atom('m','medication','med:metformin'),atom('b','lab','lab:vitamin_b12:low')],
 ['ICIB-04',atom('ppi','medication','med:ppi'),atom('b','lab','lab:vitamin_b12:low')],
 ['ICIB-05',atom('diarrhea','gut','diarrhea'),lab('b12_folate_review')],
 ['ICIB-06',lab('thyroid_laboratory'),atom('s','lifestyle','low_sleep_hours')],
 ['ICIB-07',lab('glycemic_dysregulation'),atom('c','diet','high_refined_carbs')],
 ['ICIB-08',lab('insulin_associated_metabolic'),atom('s','lifestyle','shift_worker')],
 ['ICIB-09',atom('m','medication','med:hypoglycemic'),atom('s','diet','meal_skipping')],
 ['ICIB-10',lab('glycemic_measurement_reliability'),atom('h','history','family_thalassemia_reported')],
 ['ICIB-11',atom('w','medication','med:warfarin'),atom('k','supplement','supp:vitamin_k')],
 ['ICIB-12',atom('t','medication','med:thyroxine'),atom('i','supplement','supp:iron')],
 ['ICIB-13',lab('renal_electrolyte_review'),atom('k','supplement','supp:potassium')],
 ['ICIB-14',atom('m','symptom','muscle_weakness_or_loss'),atom('p','diet','low_protein_food_frequency')],
 ['ICIB-15',atom('b','gut','bloating'),atom('d','diet','dairy_intake')],
 ['ICIB-16',lab('vitamin_d_mineral_review'),atom('d','supplement','supp:vitamin_d3')],
 ['ICIB-17',atom('p','history','condition:pcos'),lab('insulin_associated_metabolic')],
 ['ICIB-18',atom('s','supplement','supp:overlap'),lab('b12_folate_review')]
];
for(const [id,a,b] of pairs)test(id+' requires cross-domain evidence and remains review only',()=>{const link=matchICIClinicalLinks([a,b]).find(x=>x.ruleId===id);assert.ok(link);assert.equal(link.authorization,'review_only');assert.equal(link.temporal_status,'not_established');assert.ok(link.source_urls.length&&link.reviewRequirements.length&&link.alternativeExplanations.length);assert.ok(!matchICIClinicalLinks([a]).some(x=>x.ruleId===id));assert.ok(!matchICIClinicalLinks([b]).some(x=>x.ruleId===id));});
test('all 18 stable rule IDs have positive and negative tests',()=>{assert.equal(new Set(ICI_B_RULE_IDS).size,18);assert.deepEqual(new Set(pairs.map(x=>x[0])),new Set(ICI_B_RULE_IDS));});
test('same measurement cannot masquerade as independent sources',()=>{const a=lab('iron_anemia_review');assert.ok(!matchICIClinicalLinks([a,{...atom('fake','symptom','fatigue'),sourceIds:a.sourceIds}]).some(x=>x.ruleId==='ICIB-01'));});
test('duplicate IDs are not counted twice',()=>{const a=lab('iron_anemia_review'),b=atom('fatigue','symptom','fatigue');const x=matchICIClinicalLinks([a,a,b,b]).find(x=>x.ruleId==='ICIB-01')!;assert.equal(x.supporting.length,2);assert.equal(x.uniqueSourceIds.length,2);});
test('same symptom can support several review paths, not a single diagnosis',()=>{const x=matchICIClinicalLinks([lab('iron_anemia_review'),lab('thyroid_laboratory'),atom('f','symptom','fatigue')]);assert.ok(x.some(x=>x.ruleId==='ICIB-01')&&x.some(x=>x.ruleId==='ICIB-06'));});
test('reported adequate sleep is contradictory context, not silently discarded',()=>{const x=matchICIClinicalLinks([lab('glycemic_dysregulation'),atom('sleep','lifestyle','low_sleep_hours'),atom('adequate','lifestyle','adequate_sleep_reported')]).find(x=>x.ruleId==='ICIB-08')!;assert.equal(x.contradictory[0]?.id,'adequate');});
test('structured questions all have affirmative mappings; no/unknown do not trigger',()=>{assert.equal(ICI_B_QUESTIONS.length,12);for(const [id] of ICI_B_QUESTIONS){assert.ok(reportedAnswerSignals(id,'yes'),id);for(const value of ['no','unknown','not_applicable','',false])assert.equal(reportedAnswerSignals(id,value),null);}});
test('free text and unknown responses never turn into asserted clinical signals',()=>{assert.equal(reportedAnswerSignals('ici_context_IL-19','thalassemia'),null);assert.equal(reportedAnswerSignals('high_refined_carbs','possibly'),null);assert.ok(!validObservationValue('UNINTERPRETABLE'));assert.ok(!validObservationValue(NaN));});
test('medication ingredient matching includes combination names without substring false matches',()=>{assert.deepEqual(medicalSignals('metformin + sitagliptin'),['med:metformin']);assert.ok(medicalSignals('insulin glargine').includes('med:hypoglycemic'));assert.deepEqual(medicalSignals('notwarfarin'),[]);});
test('unknown or contradictory stool data not normal',()=>{assert.equal(gutReviewState(undefined,[]),'uncertain');assert.equal(gutReviewState('unknown',[]),'uncertain');assert.equal(gutReviewState('type_1_2',['diarrhea']),'uncertain');assert.equal(gutReviewState('type_3_4',[]),'normal');assert.equal(gutReviewState('type_5_6_7',[]),'rapid_diarrhea');});
test('symptoms alone do not confirm hypoglycemia or glycemic stability',()=>{assert.equal(classifyGlycemicReview({confirmedDiabetes:false,verifiedHigh:false,verifiedFastingNormal:false,verifiedA1cNormal:false,symptoms:true,reliabilityConcern:false}),'uncertain');});
test('HbA1c reliability concern prevents stable classification; confirmed disease still retained',()=>{const x={confirmedDiabetes:false,verifiedHigh:false,verifiedFastingNormal:true,verifiedA1cNormal:true,symptoms:false,reliabilityConcern:true};assert.equal(classifyGlycemicReview(x),'uncertain');assert.equal(classifyGlycemicReview({...x,confirmedDiabetes:true}),'dysglycemia_pattern');assert.equal(classifyGlycemicReview({...x,reliabilityConcern:false}),'stable');});
