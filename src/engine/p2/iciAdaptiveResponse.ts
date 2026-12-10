/** ICI-E: read-only projection of existing R10 records. No inferred causality, doses or new clinical authority. */
import {validDay} from './iciTimeline';
export type FoodOutcome='worse'|'better'|'unchanged'|'uncertain';
export interface ICIFoodResponse {id:string;patientId:string;visitId:string;foodId:string;foodLabel:string;date:string;amountG?:number;preparation:string;symptom:string;outcome:FoodOutcome;note:string;source:'patient_reported';}
export interface ICIResponseReview {schema:'ici-e.v1';patientId:string;visitId:string;status:'available'|'missing'|'invalid';exposure?:{id:string;date:string;visitId:string;prescriptionLinked:boolean;dietAdherence:number|null;supplementAdherence:number|null;exerciseAdherence:number|null;hydrationAdherence:number|null;medicationAdherence:number|null;mealCompletion:number|null;actualFastingHours:number|null;actualFood:string;actualMedication:string;actualSupplements:string;actualExercise:string;barriers:string[];adverse:string[]};trends:{metric:string;label:string;unit:string;before:number;after:number;beforeDate:string;afterDate:string;sourceIds:string[];interpretation:'numeric_change_only'}[];foodResponses:ICIFoodResponse[];deprioritizeFoodIds:string[];reviewReasons:string[];historicalAdverse?:{exposureId:string;visitId:string;date:string;reports:string[]}[];exposureHistory?:{id:string;visitId:string;date:string;dietAdherence:number|null;mealCompletion:number|null;supplementAdherence:number|null;exerciseAdherence:number|null;medicationAdherence:number|null;hydrationAdherence:number|null;actualFastingHours:number|null;barriers:string[]}[];comparisonIssues?:string[];authorization:'review_only';}
const str=(x:unknown)=>typeof x==='string'?x.trim():'';
const record=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const arr=(x:unknown):unknown[]=>Array.isArray(x)?x:[];
const pct=(x:unknown):number|null=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=100?x:null;
const num=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const day=(x:unknown):string=>typeof x==='string'&&validDay(x.slice(0,10))&&(x.length===10||(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x)&&Number.isFinite(Date.parse(x))))?x.slice(0,10):'';
/** Active assessments may use a later explicit cutoff; historical calls retain their visit date. */
export function responseCutoff(visitDate:unknown,asOf:unknown):string{const v=day(visitDate);if(asOf===undefined)return v;return validDay(asOf)&&(!v||asOf>=v)?asOf:'';}
export function retainHardStop<T extends 'SAFE'|'CLINICAL_REVIEW_REQUIRED'|'HARD_STOP'>(status:T,review:boolean):T|'CLINICAL_REVIEW_REQUIRED'{return status==='HARD_STOP'||!review?status:'CLINICAL_REVIEW_REQUIRED';}
const strings=(x:unknown)=>arr(x).map(str).filter(Boolean);
export function parseFoodResponse(x:unknown,patientId:string,asOf:string):ICIFoodResponse|undefined{
 const r=record(x);const date=validDay(r.date)?r.date:'',amountG=r.amountG;
 if(!patientId||r.patientId!==patientId||!str(r.visitId)||!str(r.id)||!str(r.foodId)||!str(r.foodLabel)||!validDay(date)||!validDay(asOf)||date>asOf||r.source!=='patient_reported'||!['worse','better','unchanged','uncertain'].includes(str(r.outcome))||!str(r.symptom)|| (amountG!==undefined&&(!num(amountG)||amountG<=0)))return undefined;
 return {id:str(r.id),patientId,visitId:str(r.visitId),foodId:str(r.foodId),foodLabel:str(r.foodLabel),date,amountG:amountG as number|undefined,preparation:str(r.preparation),symptom:str(r.symptom),outcome:r.outcome as FoodOutcome,note:str(r.note),source:'patient_reported'};
}
export function buildICIResponseReview(raw:unknown,patientId:string,visitId:string,asOf:string):ICIResponseReview{
 const result:ICIResponseReview={schema:'ici-e.v1',patientId,visitId,status:'missing',trends:[],foodResponses:[],deprioritizeFoodIds:[],reviewReasons:[],authorization:'review_only'};
 if(!raw)return result;
 const r=record(raw);if(!patientId||!visitId||!validDay(asOf)||r.patient_id!==patientId||r.schema_version!==1||r.corruption_detected||!Array.isArray(r.observations)||!Array.isArray(r.exposures)||(r.ici_archived_exposures!==undefined&&!Array.isArray(r.ici_archived_exposures))||(r.ici_food_responses!==undefined&&!Array.isArray(r.ici_food_responses))){result.status='invalid';result.reviewReasons.push('Longitudinal record scope, integrity or current date requires review.');return result;}
 const allExposures=[...arr(r.exposures),...arr(r.ici_archived_exposures)];
 const relevant=(v:unknown)=>{const a=record(v);return a.patient_id===patientId&&!!str(a.visit_id);};
 if(arr(r.observations).some(x=>!relevant(x))||allExposures.some(x=>!relevant(x))){result.status='invalid';result.reviewReasons.push('Longitudinal record contains invalid patient/visit scope; no historical inference.');return result;}
 const idsUnique=(items:unknown[],key:string)=>{const ids=items.map(i=>str(record(i)[key]));return ids.every(Boolean)&&new Set(ids).size===ids.length;};
 if(!idsUnique(arr(r.observations),'observation_id')||!idsUnique(allExposures,'exposure_id')){result.status='invalid';result.reviewReasons.push('Missing or duplicate longitudinal source IDs; review required.');return result;}
 const exposures=allExposures.map(record).filter(e=>str(e.exposure_id)&&day(e.period_end)&&day(e.period_end)<=asOf&&(!e.period_start||!!day(e.period_start)&&day(e.period_start)<=day(e.period_end))).sort((a,b)=>day(b.period_end).localeCompare(day(a.period_end))||str(b.recorded_at).localeCompare(str(a.recorded_at))||str(a.exposure_id).localeCompare(str(b.exposure_id)));
 result.exposureHistory=exposures.map(e=>({id:str(e.exposure_id),visitId:str(e.visit_id),date:day(e.period_end),dietAdherence:pct(e.diet_adherence_pct),mealCompletion:pct(e.meal_completion_pct),supplementAdherence:pct(e.supplement_adherence_pct),exerciseAdherence:pct(e.exercise_adherence_pct),medicationAdherence:pct(e.medication_adherence_pct),hydrationAdherence:pct(e.hydration_adherence_pct),actualFastingHours:num(e.actual_completed_fasting_hours)&&e.actual_completed_fasting_hours>=0&&e.actual_completed_fasting_hours<=24?e.actual_completed_fasting_hours:null,barriers:strings(e.practical_barriers)}));
 result.historicalAdverse=exposures.filter(e=>strings(e.adverse_effects_reported).length>0).map(e=>({exposureId:str(e.exposure_id),visitId:str(e.visit_id),date:day(e.period_end),reports:strings(e.adverse_effects_reported)}));
 if(result.historicalAdverse.length)result.reviewReasons.push('Historical adverse responses remain reviewable even when the latest exposure has no reported adverse effect. No automatic re-challenge.');
 const currentIds=new Set(arr(r.exposures).map(e=>str(record(e).exposure_id)));
 const latest=exposures.find(e=>currentIds.has(str(e.exposure_id)));if(latest){const p=record(latest.prescription_link);const linked=p.patient_id===patientId&&!!str(p.visit_id)&&!!str(p.prescription_id)&&!!str(p.revision_id)&&!!str(p.content_fingerprint)&&!p.is_incomplete_legacy&&!!day(p.approved_at)&&day(p.approved_at)<=day(latest.period_end);
 result.exposure={id:str(latest.exposure_id),date:day(latest.period_end),visitId:str(latest.visit_id),prescriptionLinked:linked,dietAdherence:pct(latest.diet_adherence_pct),supplementAdherence:pct(latest.supplement_adherence_pct),exerciseAdherence:pct(latest.exercise_adherence_pct),hydrationAdherence:pct(latest.hydration_adherence_pct),medicationAdherence:pct(latest.medication_adherence_pct),mealCompletion:pct(latest.meal_completion_pct),actualFastingHours:num(latest.actual_completed_fasting_hours)&&latest.actual_completed_fasting_hours>=0&&latest.actual_completed_fasting_hours<=24?latest.actual_completed_fasting_hours:null,actualFood:str(latest.actual_reported_food_intake),actualMedication:str(latest.actual_reported_medication_use),actualSupplements:str(latest.actual_reported_supplement_use),actualExercise:str(latest.actual_completed_exercise_summary),barriers:strings(latest.practical_barriers),adverse:strings(latest.adverse_effects_reported)};
 if(!linked)result.reviewReasons.push('Previous exposure is not linked to a documented prescription revision; do not attribute outcomes to that plan.');
 if(result.exposure.dietAdherence===null)result.reviewReasons.push('Diet adherence is unknown; intervention effectiveness cannot be inferred.');
 else if(result.exposure.dietAdherence<100)result.reviewReasons.push('Reported diet adherence was incomplete; review feasibility and intake before judging effectiveness.');
 if(result.exposure.barriers.length)result.reviewReasons.push('Review documented practical barriers before changing the plan.');if(result.exposure.adverse.length)result.reviewReasons.push('Reported adverse effects require clinician review before repeating the intervention.');}
 // Only compare verified directly measured records of identical metric/unit/context on separate dates.
 const groups=new Map<string,Record<string,unknown>[]>();
 const issues=new Set<string>();
 const observedByMetric=new Map<string,Set<string>>();
 for(const o of arr(r.observations).map(record)){if(!day(o.observation_date)||day(o.observation_date)>asOf||!str(o.metric_key))continue;const metric=str(o.metric_key);const keys=observedByMetric.get(metric)||new Set<string>();keys.add(JSON.stringify([str(o.unit),str(o.measurement_context),str(o.source)]));observedByMetric.set(metric,keys);if(o.verification_status==='disputed'||o.source==='conflicting')issues.add(`${metric}: disputed or conflicting observation requires review.`);}
 for(const [metric,keys] of observedByMetric)if(keys.size>1)issues.add(`${metric}: different units, sources or measurement contexts must not be pooled.`);
 const obs=arr(r.observations).map(record).filter(o=>str(o.observation_id)&&str(o.metric_key)&&str(o.unit)&&num(o.value_numeric)&&day(o.observation_date)&&day(o.observation_date)<=asOf&&o.verification_status==='verified'&&['clinician_measured','laboratory_reported'].includes(str(o.source))&&!o.uncertainty_note&&!/edema|fluid|acute|unknown|non.?fasting/i.test(str(o.measurement_context)));
 for(const o of obs){if(/glucose|insulin/i.test(str(o.metric_key))&&!str(o.measurement_context))continue;const k=JSON.stringify([o.metric_key,o.unit,o.measurement_context||'',o.source]);const g=groups.get(k)||[];g.push(o);groups.set(k,g);}
 for(const g of groups.values()){const byDay=new Map<string,Record<string,unknown>[]>();for(const o of g){const d=day(o.observation_date);byDay.set(d,[...(byDay.get(d)||[]),o]);}const dates=[...byDay.keys()].sort();if(dates.length<2)continue;const a=byDay.get(dates[dates.length-2])!,b=byDay.get(dates[dates.length-1])!;if(new Set(a.map(o=>o.value_numeric)).size!==1||new Set(b.map(o=>o.value_numeric)).size!==1){issues.add(`${str(g[0].metric_key)}: same-day values conflict; trend withheld.`);continue;}const before=[...a].sort((x,y)=>str(x.observation_id).localeCompare(str(y.observation_id)))[0],after=[...b].sort((x,y)=>str(x.observation_id).localeCompare(str(y.observation_id)))[0];if(before.visit_id===after.visit_id)continue;result.trends.push({metric:str(after.metric_key),label:str(after.label_en)||str(after.metric_key),unit:str(after.unit),before:before.value_numeric as number,after:after.value_numeric as number,beforeDate:day(before.observation_date),afterDate:day(after.observation_date),sourceIds:[str(before.observation_id),str(after.observation_id)],interpretation:'numeric_change_only'});}
 result.comparisonIssues=[...issues].sort();if(issues.size)result.reviewReasons.push('Some longitudinal observations are conflicting or non-comparable; review before interpretation.');
 result.trends.sort((a,b)=>a.metric.localeCompare(b.metric)||a.unit.localeCompare(b.unit)||a.sourceIds.join('|').localeCompare(b.sourceIds.join('|')));
 const foodRows=arr(r.ici_food_responses);
 // Validate all row identities and formats before the historical cutoff filter. A future, valid row is not current evidence.
 if(!idsUnique(foodRows,'id')||foodRows.some(x=>!parseFoodResponse(x,patientId,'9999-12-31'))){
  return {...result,status:'invalid',foodResponses:[],deprioritizeFoodIds:[],reviewReasons:[...result.reviewReasons,'Malformed, duplicate or foreign food-response history; reconcile before use.']};
 }
 result.foodResponses=foodRows.map(x=>parseFoodResponse(x,patientId,asOf)).filter((x):x is ICIFoodResponse=>!!x).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 // Do not infer tolerance from later unspecified amount/preparation, or treat a symptom as an allergy.
 result.deprioritizeFoodIds=[...new Set(result.foodResponses.filter(f=>f.outcome==='worse').map(f=>f.foodId))].sort();
 if(result.deprioritizeFoodIds.length)result.reviewReasons.push('Prior reported food-associated symptoms: review amount and preparation; prefer already eligible alternatives, not permanent exclusion.');
 if(result.trends.length)result.reviewReasons.push('Measured change is temporal context only; do not infer treatment success or failure.');
 if(result.exposure||result.exposureHistory?.length||result.trends.length||result.foodResponses.length||result.comparisonIssues?.length)result.status='available';
 return result;
}
export function currentICIResponse(x:ICIResponseReview|undefined,patientId:string,visitId:string|undefined):ICIResponseReview|undefined{return x?.schema==='ici-e.v1'&&x.authorization==='review_only'&&x.patientId===patientId&&!!visitId&&x.visitId===visitId?x:undefined;}
export function responseSignature(x:ICIResponseReview|undefined):string{return JSON.stringify(x||null);}
/** Preserve the original safety tier. Avoiding reported intolerance never licenses a yellow/red replacement. */
export function preferPreviouslyTolerated<T extends {food?:{id:string}|null;trafficStatus?:string|null}>(original:T,avoided:readonly string[],selectAlternative:()=>T):T{
 if(!original.food||!['GREEN','YELLOW'].includes(original.trafficStatus||'')||!avoided.includes(original.food.id))return original;const candidate=selectAlternative();return candidate.food&&!avoided.includes(candidate.food.id)&&candidate.trafficStatus===original.trafficStatus?candidate:original;
}
export function pendingFoodReviewIds(foodIds:readonly string[],review:ICIResponseReview|undefined):string[]{return [...new Set(foodIds.filter(id=>review?.deprioritizeFoodIds.includes(id)))].sort();}
/** Arithmetic check of draft energy/macro targets, not a physiological prescription. */
export function macroTargetReview(target:{calories:number;protein_g:number;carbs_g:number;fat_g:number}):string|undefined{
 if(![target.calories,target.protein_g,target.carbs_g,target.fat_g].every(v=>Number.isFinite(v)&&v>=0)||target.calories<=0)return 'Draft energy/macronutrient targets missing or invalid; reconcile before planning.';
 const macroEnergy=4*target.protein_g+4*target.carbs_g+9*target.fat_g;
 // 5 kcal is an arithmetic rounding allowance, not a clinical adequacy threshold.
 if(!Number.isFinite(macroEnergy)||Math.abs(macroEnergy-target.calories)>5)return 'Draft macro energy and calorie target differ (4/4/9 arithmetic); review the intended targets, do not silently rescale therapeutic constraints.';
 return undefined;
}
export function responseNeedsReassessment(review:ICIResponseReview|undefined):boolean{return !!review&&(review.status==='invalid'||!!review.exposure?.adverse.length||!!review.historicalAdverse?.length||!!review.comparisonIssues?.length||review.deprioritizeFoodIds.length>0);}

/** Keep displaced exposure revisions as immutable review context; never replace native active exposure semantics. */
export function archiveDisplacedExposures<T extends {exposure_id:string;patient_id:string;visit_id:string}>(patientId:string,prior:readonly T[],archive:readonly T[],next:readonly T[]):T[]{
 const valid=(x:T)=>!!x&&x.patient_id===patientId&&!!x.exposure_id&&!!x.visit_id;
 if(![prior,archive,next].every(a=>Array.isArray(a)&&a.every(valid)&&new Set(a.map(x=>x.exposure_id)).size===a.length))throw Error('Invalid exposure scope or duplicate revision ID.');
 const active=new Map(next.map(x=>[x.exposure_id,x]));const out=new Map<string,T>();
 for(const x of archive){if(active.has(x.exposure_id))throw Error('Archived exposure cannot be reused as a current revision.');out.set(x.exposure_id,x);}
 for(const x of prior){if(out.has(x.exposure_id))throw Error('Duplicate active/archived exposure ID.');const current=active.get(x.exposure_id);if(current){if(JSON.stringify(x)!==JSON.stringify(current))throw Error('Use a new exposure revision ID when correcting a saved exposure.');}else out.set(x.exposure_id,x);}
 return [...out.values()];
}
