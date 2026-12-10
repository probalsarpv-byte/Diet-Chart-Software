/** Adapter only: translates native P2/R7 and reconciled medication records to advisory evidence. */
import type {PatientProfile} from '../../types';
import type {ClinicalObservation,DietaryPatternAnalysisResult} from './types';
import type {R7LabIntelligenceSummary} from '../../types/r7Laboratory';
import type {R4ProtocolStudioData} from '../../types/r4Protocol';
import {resolveUnifiedPatientMedications} from '../canonicalMedicationReconciliation';
import {calculateR7SupplementExposure,extractItemIngredients,canonicalizeNutrientId} from '../r7/supplementIntelligence';
import {usableLab} from '../r7/iciLabContext';
import {matchICIClinicalLinks,medicalSignals,reportedAnswerSignals,validObservationValue,verifiedStatus,type ICIEvidence,type ICIDomain} from './iciClinicalLinks';
const dietTags=new Set(['low_fiber_diet','low_vegetable_intake','low_protein_food_frequency','inadequate_protein','low_fluid_intake','high_sodium_diet','high_sodium_exposure','low_food_group_variety','low_dietary_diversity','meal_skipping','dairy_intake','dairy_consumer','high_refined_carbs','low_red_meat_intake','low_b12_food_intake','low_iron_food_intake','restricted_energy_intake']);
const lifestyleTags=new Set(['low_sleep_hours','poor_sleep_quality','shift_worker','sedentary_activity_level','irregular_meal_timing','stress_reported','limited_sun_exposure']);
const gutTags=new Set(['bloating','constipation','diarrhea','loose_stool','loose_stool_post_dairy','acid_reflux']);
export function buildICIClinicalLinks(args:{patient:PatientProfile;visitId:string;observations:ClinicalObservation[];answers:Record<string,unknown>;labSummary:R7LabIntelligenceSummary;dietaryPattern?:DietaryPatternAnalysisResult;protocol?:R4ProtocolStudioData|null}){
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
   add({id:`lab:${o.observation_id}`,domain:'lab',signals:[`lab:${o.canonical_marker_id}:recorded`,...(dir?[`lab:${o.canonical_marker_id}:${dir}`]:[])],sourceIds:[o.observation_id],date:o.collection_datetime,reliability:verifiedStatus(o.verification_status)?'verified':'unverified'});
  }
  if(answers.family_history_thalassemia==='yes'||answers.family_history_thalassemia===true){const a=atoms.find(x=>x.signals.includes('lab:hba1c:recorded'));if(a)add({...a,id:'review:a1c-family',signals:['pattern:glycemic_measurement_reliability'],reliability:'derived_review'});}
  for(const p of labSummary.patterns){const ids=[...new Set(p.supporting_observation_ids)].filter(id=>atoms.some(a=>a.domain==='lab'&&a.sourceIds.includes(id)));if(ids.length)add({id:`pattern:${p.pattern_id}`,domain:'lab',signals:[`pattern:${p.pattern_id}`],sourceIds:ids,reliability:'derived_review'});}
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
 return matchICIClinicalLinks(atoms);
}
