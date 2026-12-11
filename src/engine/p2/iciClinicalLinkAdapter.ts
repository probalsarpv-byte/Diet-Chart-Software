/** Adapter only: translates native P2/R7 and reconciled medication records to advisory evidence. */
import type {ICIResponseReview} from './iciAdaptiveResponse';
import type {PatientProfile} from '../../types';
import type {ClinicalObservation,DietaryPatternAnalysisResult} from './types';
import type {R7LabIntelligenceSummary} from '../../types/r7Laboratory';
import type {R4ProtocolStudioData} from '../../types/r4Protocol';
import {resolveUnifiedPatientMedications} from '../canonicalMedicationReconciliation';
import {calculateR7SupplementExposure,extractItemIngredients,canonicalizeNutrientId} from '../r7/supplementIntelligence';
import {usableLab,fn03Verified,fn03ExploratoryDirection,fn03ReviewOnlyRows,fn03ValidCollection} from '../r7/iciLabContext';
import {ICI_REVIEW_MARKERS} from '../r7/iciExtendedLabIntake';
import {ATM_KEY,readATM,temporalReview,validDay} from './iciTimeline';
import {matchICIClinicalLinks,medicalSignals,reportedAnswerSignals,validObservationValue,verifiedStatus,type ICIEvidence,type ICIDomain} from './iciClinicalLinks';
const dietTags=new Set(['low_fiber_diet','low_vegetable_intake','low_protein_food_frequency','inadequate_protein','low_fluid_intake','high_sodium_diet','high_sodium_exposure','low_food_group_variety','low_dietary_diversity','meal_skipping','dairy_intake','dairy_consumer','high_refined_carbs','low_red_meat_intake','low_b12_food_intake','low_iron_food_intake','restricted_energy_intake']);
const lifestyleTags=new Set(['low_sleep_hours','poor_sleep_quality','shift_worker','sedentary_activity_level','irregular_meal_timing','stress_reported','limited_sun_exposure']);
const gutTags=new Set(['bloating','constipation','diarrhea','loose_stool','loose_stool_post_dairy','acid_reflux']);
export function buildICIClinicalLinks(args:{patient:PatientProfile;visitId:string;observations:ClinicalObservation[];answers:Record<string,unknown>;labSummary:R7LabIntelligenceSummary;dietaryPattern?:DietaryPatternAnalysisResult;response?:ICIResponseReview;protocol?:R4ProtocolStudioData|null}){
 const {patient,visitId,observations,answers,labSummary,protocol}=args;const atoms:ICIEvidence[]=[];
 const add=(a:ICIEvidence)=>{if(a.signals.length)atoms.push(a);};
 const represented=new Set<string>();
 for(const o of observations){if(o.patientId!==patient.id||o.visitId!==visitId||o.isMissing||!validObservationValue(o.observedValue)||o.category==='lab'||o.category==='medication'||o.category==='supplement')continue;
  if((patient.is_sleep_unentered&&(o.tags||[]).includes('low_sleep_hours'))||(patient.is_activity_unentered&&(o.tags||[]).includes('sedentary_activity_level')))continue;
  const tags=[...new Set((o.tags||[]).map(t=>t.replace(/^obs_/,'')))];if(!tags.length)continue;
  // Never turn an explicitly negative response into positive evidence.
  if(o.observedValue===false||(typeof o.observedValue==='string'&&/^(no|none|never|negative|unknown|not_sure)$/i.test(o.observedValue.trim())))continue;
  const domain:ICIDomain=tags.some(t=>gutTags.has(t))?'gut':tags.some(t=>dietTags.has(t))?'diet':tags.some(t=>lifestyleTags.has(t))?'lifestyle':o.category==='anthropometric'?'anthropometry':o.category==='dietary'?'diet':o.category==='lifestyle'?'lifestyle':o.category==='history'||o.category==='exposure'?'history':'symptom';
  if(o.sourceQuestionId)represented.add(o.sourceQuestionId);
  const aliases=tags.includes('weight_loss')&&tags.includes('unintentional')?['unintentional_weight_loss']:[];
  if(tags.includes('low_food_group_variety'))aliases.push('low_dietary_diversity');if(tags.includes('high_sodium_exposure'))aliases.push('high_sodium_diet');if(tags.includes('antibiotic_exposure'))aliases.push('recent_antibiotic');
  add({id:o.sourceQuestionId?`answer:${o.sourceQuestionId}`:`obs:${o.id}`,domain,signals:[...tags,...aliases],sourceIds:[o.id],date:o.date,reliability:o.dataSource==='patient_reported'?'reported':verifiedStatus(o.verificationStatus)&&o.dataSource!=='calculated'?'verified':'unverified'});
 }
 for(const [key,v] of Object.entries(answers)){if(represented.has(key))continue;const result=reportedAnswerSignals(key,v);if(result)add({id:`answer:${key}`,...result,sourceIds:[`functional_answers.${key}`],reliability:'reported'});}
 // Use reported family history only as a review signal, never as a confirmed diagnosis.
 const scoped=labSummary.patient_id===patient.id&&labSummary.visit_id===visitId;
 if(scoped){
  for(const e of labSummary.evaluations){const o=e.observation;if(!usableLab(o)||o.patient_id!==patient.id||o.visit_id!==visitId||labSummary.observations[o.canonical_marker_id]?.observation_id!==o.observation_id)continue;
   const dir=e.reference_status==='below_reference_interval'?'low':e.reference_status==='above_reference_interval'?'high':null;
   add({id:`lab:${o.observation_id}`,domain:'lab',signals:[`lab:${o.canonical_marker_id}:recorded`,...(dir?[`lab:${o.canonical_marker_id}:${dir}`]:[])],sourceIds:[o.observation_id],date:o.collection_datetime,reliability:fn03Verified(o)&&fn03ValidCollection(o.collection_datetime)&&!['derived_calculation','legacy_patient_profile'].includes(o.source_type)&&!o.data_quality_flags.some(f=>/legacy|cached|specimen|fasting|review_required/.test(f))?'verified':'unverified'});
  }
  // FN-03 signals are kept separate from reference low/high and existing hypothesis triggers.
  for(const e of labSummary.evaluations){const o=e.observation;if(!fn03Verified(o)||o.patient_id!==patient.id||o.visit_id!==visitId||labSummary.observations[o.canonical_marker_id]?.observation_id!==o.observation_id)continue;
   const dir=fn03ExploratoryDirection(o,e.layer3_exploratory_functional,e.exploratory_functional_status);
   const review=e.contextual_nutrition_review;
   const signals=[...(dir?[`fn03:optimal:${o.canonical_marker_id}:${dir}`]:[]),...(review?[`fn03:context:${o.canonical_marker_id}:${review.direction}`]:[])];
   if(o.canonical_marker_id==='hba1c'&&(labSummary.patterns.some(p=>p.pattern_id==='glycemic_measurement_reliability')||answers.family_history_thalassemia==='yes'||answers.family_history_thalassemia===true))continue;
   add({id:`fn03:range:${o.observation_id}`,domain:'lab',signals,sourceIds:[o.observation_id],date:o.collection_datetime,reliability:'derived_review'});
  }
  for(const o of Object.values(fn03ReviewOnlyRows(labSummary.recorded_observations||[],patient.id,visitId))){
   const evaluation=labSummary.evaluations.find(e=>e.observation.observation_id===o.observation_id);
   const review=evaluation?.contextual_nutrition_review;
   add({id:`fn03:recorded:${o.observation_id}`,domain:'lab',signals:[`fn03:recorded:${o.canonical_marker_id}`,...(review?.source==='laboratory_provided'?[`fn03:report_interval:${o.canonical_marker_id}:${review.direction}`]:[])],sourceIds:[o.observation_id],date:o.collection_datetime,reliability:'derived_review'});
  }
  // Catalog-wide reviewed-report context, not a scalar interpretation. No numeric/diagnostic parsing.
  const catalog=new Map(ICI_REVIEW_MARKERS.map(([id,,panel])=>[id,panel] as const));
  const currentRows=(labSummary.recorded_observations||[]).filter(o=>o.patient_id===patient.id&&o.visit_id===visitId&&o.availability==='available');
  const counts=new Map<string,number>();for(const o of currentRows)counts.set(o.canonical_marker_id,(counts.get(o.canonical_marker_id)||0)+1);
  for(const o of currentRows){
   const panel=catalog.get(o.canonical_marker_id);if(!panel||counts.get(o.canonical_marker_id)!==1||!o.observation_id||!['clinician_verified','lab_document_reviewed'].includes(o.verification_status)||['derived_calculation','legacy_patient_profile'].includes(o.source_type)||o.data_quality_flags.some(f=>f!=='manual_marker_review_required')||!fn03ValidCollection(o.collection_datetime))continue;
   const value=o.original_value??o.qualitative_result;if(!validObservationValue(value))continue;
   add({id:`fn03:report:${o.observation_id}`,domain:'lab',signals:[`fn03:report:${o.canonical_marker_id}`,`fn03:panel:${panel}`],sourceIds:[o.observation_id],date:o.collection_datetime,reliability:'derived_review'});
  }
  if(answers.family_history_thalassemia==='yes'||answers.family_history_thalassemia===true){const a=atoms.find(x=>x.signals.includes('lab:hba1c:recorded'));if(a)add({...a,id:'review:a1c-family',signals:['pattern:glycemic_measurement_reliability'],reliability:'derived_review'});}
  for(const p of labSummary.patterns){const ids=[...new Set(p.supporting_observation_ids)].filter(id=>atoms.some(a=>a.domain==='lab'&&a.sourceIds.includes(id)));if(ids.length&&(!p.pattern_id.startsWith('fn03_')||ids.length===new Set(p.supporting_observation_ids).size))add({id:`pattern:${p.pattern_id}`,domain:'lab',signals:[`pattern:${p.pattern_id}`],sourceIds:ids,reliability:'derived_review'});}
 }
 for(const c of patient.confirmed_conditions||[]){if(typeof c==='string'&&c.trim())add({id:`condition:${c}`,domain:'history',signals:[`condition:${c}`],sourceIds:[`confirmed_conditions.${c}`],reliability:'reported'});}
 // Selected conditions are review context, NOT verified diagnoses.
 for(const c of patient.selected_conditions||[]){if(!patient.confirmed_conditions?.includes(c))add({id:`selected:${c}`,domain:'history',signals:[`condition:${c}`],sourceIds:[`selected_conditions.${c}`],reliability:'unverified'});}
 const meds=resolveUnifiedPatientMedications(patient);for(const m of meds.active_records){const id=String(m.id||m.generic_name);add({id:`med:${id}`,domain:'medication',signals:medicalSignals(String(m.generic_name||'').replace(/[_-]/g,' ')),sourceIds:[`medication.${id}`],reliability:'unverified'});}
 // Read only the current, patient/visit-scoped native protocol. Draft is proposed, not measured exposure.
 if(protocol&&protocol.patient_id===patient.id&&protocol.visit_id===visitId&&['draft','active'].includes(protocol.status)&&!protocol.invalidated_at){
  const items=protocol.supplements.filter(s=>s.approval_status!=='rejected'&&s.approval_status!=='discontinued');
  for(const item of items){const ids=extractItemIngredients(item).map(i=>canonicalizeNutrientId(i.nutrient_id));const signals=ids.filter(Boolean).map(id=>`supp:${id}`);add({id:`supp:${item.id}`,domain:'supplement',signals,sourceIds:[`protocol.${protocol.id}.supplements.${item.id}`],reliability:'unverified',exposure_state:item.is_current_baseline_intake?'recorded_current_needs_review':'proposed'});}
  if(items.length){const exp=calculateR7SupplementExposure({patient,supplements:items,labSummary:scoped?labSummary:undefined});add({id:`supp-exposure:${protocol.id}`,domain:'supplement',signals:[...(exp.overlaps.length?['supp:overlap']:[]),...(exp.incomplete_items.length?['supp:incomplete']:[])],sourceIds:items.map(i=>`protocol.${protocol.id}.supplements.${i.id}`),reliability:'derived_review'});}
 }
 // FN-04 explicit reported context is not verified, a dose, or a diagnosis.
 const fn04Questions:Record<string,[ICIDomain,string]>={"fn04_food_access":["diet","food_access_barrier"],"fn04_cooking_access":["diet","cooking_barrier"],"fn04_low_appetite":["symptom","low_appetite"],"fn04_early_satiety":["symptom","early_satiety"],"fn04_food_avoidance":["diet","food_avoidance"],"fn04_fatty_stool":["gut","fatty_stool_reported"],"fn04_gi_surgery":["history","gi_surgery_reported"],"fn04_edema":["symptom","edema_reported"],"fn04_muscle_loss":["anthropometry","muscle_loss_reported"],"fn04_exercise_intolerance":["symptom","exercise_intolerance"],"fn04_shift_work":["lifestyle","shift_schedule_reported"],"fn04_alcohol":["history","alcohol_reported"],"fn04_smoking":["history","smoking_reported"],"fn04_reproductive_context":["physiology","reproductive_change_reported"],"fn04_family_metabolic":["history","family_metabolic_reported"],"fn04_supplement_adverse":["supplement","supplement_adverse_reported"],"fn04_diet_adverse":["diet","diet_adverse_reported"],"fn04_ayurveda_preference":["diet","ayurveda_preference_reported"],"fn04_food_preference":["diet","food_preference_constraint"],"fn04_medication_change":["medication","medication_change_reported"]};
 for(const [key,[domain,signal]] of Object.entries(fn04Questions)){
  const value=answers[key];if(value!==true&&value!==false&&value!=='yes'&&value!=='no')continue;
  const id=`answer:${key}`;const tag=value===true||value==='yes'?signal:`no_${signal}`;
  const prior=atoms.find(a=>a.id===id);
  if(prior){
   // Same answer source is never two independent observations. If existing domain disagrees, use explicit reported context only.
   prior.domain=domain;prior.reliability='reported';prior.signals=[...new Set([tag,...prior.signals.filter(s=>s!==signal&&s!==`no_${signal}`)])];
   continue;
  }
  add({id,domain,signals:[tag],sourceIds:[`functional_answers.${key}`],reliability:'reported'});
 }
 // FN04 actual longitudinal observations: do not attribute a nonspecific adverse event to a supplement.
 const history=args.response;
 if(history?.schema==='ici-e.v1'&&history.authorization==='review_only'&&history.patientId===patient.id&&history.visitId===visitId&&history.status==='available'){
  for(const row of history.foodResponses){if(row.patientId!==patient.id||row.outcome!=='worse'||!row.id||!validDay(row.date))continue;
   add({id:`fn04:food-response:${row.id}`,domain:'diet',signals:['diet_adverse_reported','actual_food_response_review'],sourceIds:[`r10.food_response.${row.id}`],date:row.date,reliability:'reported'});
  }
  const adverse=history.historicalAdverse||[];
  for(const row of adverse){if(!row.exposureId||!row.reports.length||!validDay(row.date))continue;
   add({id:`fn04:adverse:${row.exposureId}`,domain:'history',signals:['historical_adverse_review'],sourceIds:[`r10.exposure.${row.exposureId}`],date:row.date,reliability:'reported'});
  }
  const e=history.exposure;
  if(e?.id&&validDay(e.date)&&e.mealCompletion!==null&&Number.isFinite(e.mealCompletion)&&e.mealCompletion>=0&&e.mealCompletion<100){
   add({id:`fn04:meal-completion:${e.id}`,domain:'diet',signals:['reported_incomplete_meals'],sourceIds:[`r10.exposure.${e.id}`],date:e.date,reliability:'reported'});
  }
 }
 const matched=matchICIClinicalLinks(atoms);
 // Preserve chronology separately from supporting evidence: date order is not causality.
 const events=validDay(patient.visit_date)?readATM(answers[ATM_KEY],patient.visit_date):[];
 for(const link of matched){
  const signals=new Set(link.supporting.flatMap(a=>a.signals));
  for(const event of events){if(!event.topic||!signals.has(event.topic)||event.kind==='symptom_onset')continue;
   const order=temporalReview(event,events);if(order.status==='unknown')continue;
   link.reviewRequirements=[...new Set([...link.reviewRequirements,`Timeline ${event.kind} / ${event.topic}: ${order.status}; recorded dates, not proof of cause.`])];
   if(order.status==='followed_onset'&&event.role==='trigger_candidate')link.alternativeExplanations=[...new Set([...link.alternativeExplanations,'Reported candidate trigger occurred after symptom onset; it cannot explain initial onset on the recorded timeline.'])];
  }
 }
 return matched;
}
