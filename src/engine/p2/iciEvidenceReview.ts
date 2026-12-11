/** ICI-C: evidence reconciliation helpers for the existing P2 hypothesis/matrix engines.
 * Clinical observations remain authoritative. No causal proof, risk score or treatment authorization.
 */
export type EvidenceLevel='sufficient'|'some'|'limited'|'insufficient'|'not_applicable';
export interface ReviewObservation {id:string;patientId:string;visitId:string;category:string;sourceQuestionId?:string;sourceLabMarker?:string;observedValue:string|number|boolean;unit?:string;date:string;severity?:'none'|'mild'|'moderate'|'severe';dataSource:string;verificationStatus:string;isMissing?:boolean;associatedDomains:readonly string[];tags?:readonly string[];provenance?:string;}
export interface ReviewRule {ruleId:string;requiredObservations:readonly string[];optionalObservations:readonly string[];inclusionCriteria:readonly string[];exclusionCriteria:readonly string[];contradictoryFindings:readonly string[];}
export const unique=<T>(x:readonly T[]):T[]=>Array.from(new Set(x));
export const canonicalTag=(s:string):string=>s.trim().toLowerCase().replace(/^obs_/,'');
const missingText=/^(?:unknown|unassessed|not_assessed|not_applicable|not_tested|not_sure|uninterpretable(?:\s*\/.*)?|pending|pending_result|declined|declined_unavailable|unentered|n\/a|invalid|undefined|null|none reported)$/i;
const unsafeTags=new Set(['lab_review_required','conflicting_results','unsupported_unit','missing_unit','uninterpretable_glucose_value','adult_interval_not_applicable_pediatric','unknown_marker_review_required','review_only_marker','hba1c_reliability_review']);
export function isExplicitNegative(t:string):boolean {return /^(?:normal_|no_|adequate_|regular_menstrual_cycle$|active_lifestyle$)/.test(canonicalTag(t));}
export function evidenceUsable(o:ReviewObservation):boolean {
 if(o.isMissing||!o.id||!o.patientId||!o.visitId)return false;
 if(typeof o.observedValue==='number'&&!Number.isFinite(o.observedValue))return false;
 if(typeof o.observedValue==='string'&&(!o.observedValue.trim()||missingText.test(o.observedValue.trim())))return false;
 if(o.category==='lab'&&(typeof o.observedValue!=='number'||o.tags?.some(t=>unsafeTags.has(canonicalTag(t)))))return false;
 if((o.observedValue===false||(typeof o.observedValue==='string'&&/^(no|none|never|negative)$/i.test(o.observedValue.trim())))&&!o.tags?.some(isExplicitNegative))return false;
 return true;
}
export function verifiedEvidence(o:ReviewObservation):boolean {
 return evidenceUsable(o)&&['lab_confirmed','clinician_verified'].includes(o.verificationStatus)&&o.dataSource!=='patient_reported'&&o.dataSource!=='calculated'&&!/legacy_unprovenanced|legacy_scalar_migration/.test(o.provenance||'');
}
export function matchesEvidenceTag(o:ReviewObservation,t:string):boolean {
 if(!evidenceUsable(o))return false;
 const k=canonicalTag(t);if((o.observedValue===false||(typeof o.observedValue==='string'&&/^(no|none|never|negative)$/i.test(o.observedValue.trim())))&&!isExplicitNegative(k))return false;
 return canonicalTag(o.id)===k||Boolean(o.tags?.some(x=>canonicalTag(x)===k));
}
const LAB_ALIASES:Record<string,string>={fbs:'fasting_glucose',fpg:'fasting_glucose',fbg:'fasting_glucose',ppbs:'postprandial_glucose',two_hour_post_prandial:'postprandial_glucose',hb:'hemoglobin',hgb:'hemoglobin',serum_ferritin:'ferritin',b12:'vitamin_b12',free_t3:'ft3',free_t4:'ft4',a1c:'hba1c',hb_a1c:'hba1c',serum_creatinine:'creatinine',egfr:'reported_egfr',serum_potassium:'potassium',serum_phosphorus:'phosphorus',sgpt_alt:'alt'};
export function independentSource(o:ReviewObservation):string {
 const scope=`${o.patientId}|${o.visitId}|`;
 if(o.category==='lab'&&o.sourceLabMarker){const k=canonicalTag(o.sourceLabMarker);return scope+'lab:'+(LAB_ALIASES[k]||k);}
 if(o.sourceQuestionId)return scope+'question:'+o.sourceQuestionId;
 return scope+o.category+':'+o.id;
}
/** Conservative independent evidence groups: overlapping rule signals or same source cannot inflate confidence.
 * A derived lab observation is not independent corroboration of the measured inputs.
 */
export function countIndependentSources(obs:readonly ReviewObservation[],signals:readonly string[]):number {
 const groups:{sources:Set<string>;tags:Set<string>}[]=[];
 for(const o of obs){if(!evidenceUsable(o)||o.dataSource==='calculated')continue;
  const tags=new Set(signals.filter(t=>matchesEvidenceTag(o,t)).map(canonicalTag));if(!tags.size)continue;
  const source=independentSource(o);const matches=groups.filter(g=>g.sources.has(source)||[...tags].some(t=>g.tags.has(t)));
  const merged={sources:new Set([source]),tags};
  for(const g of matches){for(const k of g.sources)merged.sources.add(k);for(const t of g.tags)merged.tags.add(t);groups.splice(groups.indexOf(g),1);}
  groups.push(merged);
 }
 return groups.length;
}
/** Same-source, same-episode discrepancies are review signals, never averaged. */
export function conflictingSourceIds(obs:readonly ReviewObservation[]):string[]{
 const groups=new Map<string,ReviewObservation[]>();for(const o of obs.filter(evidenceUsable)){const k=independentSource(o);const arr=groups.get(k)||[];arr.push(o);groups.set(k,arr);}
 const ids:string[]=[];for(const group of groups.values())for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++){
 const a=group[i],b=group[j];if(a.date&&b.date&&a.date!==b.date)continue;
 const positive=(o:ReviewObservation)=>Boolean(o.severity&&o.severity!=='none');const negative=(o:ReviewObservation)=>Boolean(o.tags?.some(isExplicitNegative));
 const lab=a.category==='lab'&&b.category==='lab'&&typeof a.observedValue==='number'&&typeof b.observedValue==='number'&&Boolean(a.unit)&&a.unit===b.unit&&a.observedValue!==b.observedValue;
 if(lab||(positive(a)&&negative(b))||(positive(b)&&negative(a))){ids.push(a.id,b.id);}
 }return unique(ids);
}
export interface RuleReview {matched:boolean;supportingTags:string[];contradictoryTags:string[];missingRequired:string[];missingOptional:string[];supportingIds:string[];contradictoryIds:string[];independentSources:number;verifiedSources:number;level:EvidenceLevel;}
export function reviewRuleEvidence(rule:ReviewRule,obs:readonly ReviewObservation[]):RuleReview {
 const hit=(t:string)=>obs.some(o=>matchesEvidenceTag(o,t));
 const supportingTags=unique([...rule.requiredObservations,...rule.optionalObservations].filter(hit));
 const contradictoryTags=unique(rule.contradictoryFindings.filter(hit));
 const supporting=obs.filter(o=>supportingTags.some(t=>matchesEvidenceTag(o,t)));
 const supportKeys=new Set(supporting.map(independentSource));
 const sourceConflicts=new Set(conflictingSourceIds(obs.filter(o=>supportKeys.has(independentSource(o)))));
 const contradictory=obs.filter(o=>contradictoryTags.some(t=>matchesEvidenceTag(o,t))||sourceConflicts.has(o.id));
 const missingRequired=rule.requiredObservations.filter(t=>!hit(t));const missingOptional=rule.optionalObservations.filter(t=>!hit(t));
 const independentSources=countIndependentSources(supporting,supportingTags),verifiedSources=countIndependentSources(supporting.filter(verifiedEvidence),supportingTags);
 const included=rule.inclusionCriteria.some(hit),excluded=rule.exclusionCriteria.some(hit);
 const matched=included&&!excluded&&supportingTags.length>0;
 let level:EvidenceLevel='insufficient';
 if(excluded)level='not_applicable';
 else if(matched){
  if(contradictory.length||missingRequired.length||independentSources<2||verifiedSources===0)level='limited';
  else if(verifiedSources>=2&&rule.requiredObservations.length>0)level='sufficient';
  else level='some';
 }
 return {matched,supportingTags,contradictoryTags,missingRequired,missingOptional,supportingIds:unique(supporting.map(o=>o.id)),contradictoryIds:unique(contradictory.map(o=>o.id)),independentSources,verifiedSources,level};
}
export function capAggregateEvidence(level:EvidenceLevel,contradictoryIds:readonly string[],supporting:readonly ReviewObservation[],requiredMissing:readonly string[],tags:readonly string[]):EvidenceLevel {
 if(level==='not_applicable'||level==='insufficient')return level;
 if(contradictoryIds.length||requiredMissing.length||countIndependentSources(supporting,tags)<2||!supporting.some(verifiedEvidence))return 'limited';
 return level;
}
const REVIEW_ALTERNATIVES:Record<string,string[]>={
 hyp_lactose_intolerance:['Food quantity and timing; dairy allergy history; other GI causes'],hyp_fermentable_carb_sensitivity:['Other GI pathology, individual food tolerance, meal size or medication effects'],hyp_low_fiber_intake:['Actual fiber quantity, GI tolerance, prescribed restrictions or incomplete recall'],hyp_insulin_resistance_pattern:['Fasting/sample provenance, medication, acute illness, activity and sleep context'],hyp_glycemic_dysregulation:['Measurement timing, HbA1c reliability, medication, illness and meal pattern'],hyp_central_adiposity_risk:['Measurement method, body composition, fluid status and physiological stage'],hyp_inadequate_protein_intake:['Quantified intake, requirements, food access, assimilation and losses'],hyp_possible_iron_inadequacy:['Blood loss, inflammation, hemoglobinopathy, renal disease or mixed deficiency'],hyp_vitamin_d_nutritional_concern:['Assay, sunlight, intake, supplementation, absorption and renal context'],hyp_low_dietary_diversity:['Incomplete recall, preferences, availability, allergy or therapeutic exclusions'],hyp_persistent_inflammatory_burden:['Infection, inflammatory disease, tissue injury, medication or other causes'],hyp_confirmed_food_allergy_restriction:['Reconcile confirmed allergy versus intolerance; do not remove an existing safety restriction'],hyp_gut_dysbiosis_pattern:['Antibiotic history does not establish microbial composition; other GI causes'],hyp_established_thyroid_nutrition:['Illness, energy restriction, assay interference, medication timing and iron status'],hyp_menstrual_irregularity_assessment:['Physiological stage, pregnancy, energy availability, thyroid or other endocrine causes'],hyp_pcos_metabolic_pattern:['Diagnostic history, medication, reproductive stage and alternative endocrine causes'],hyp_elevated_liver_biomarkers:['Medication, alcohol, infection, muscle injury or other hepatic causes'],hyp_medication_hepatic_monitoring:['Underlying disease and other medication or exposures'],hyp_sleep_restriction_pattern:['Sleep schedule, sleep disorder, pain, stress, medication and illness'],hyp_circadian_misalignment:['Actual shift/meal/sleep schedule, medication and sleep disorders'],hyp_medication_gi_symptoms:['Pre-existing symptoms, dietary triggers, illness and other medicines'],hyp_medication_nutrient_depletion_risk:['Dose and duration, intake, absorption, losses and baseline laboratory status'],hyp_low_protein_muscle_health:['Disuse, inflammation, disease burden, energy intake and measured body composition'],hyp_reduced_physical_activity:['Physical capacity, pain, fatigue, work pattern and illness'],hyp_irregular_meal_patterns:['Work schedule, food access, appetite and prescribed regimen'],hyp_inadequate_hydration:['Fluid order, losses, renal/cardiac status and measured intake']};
export function alternativeReview(id:string):string[]{return REVIEW_ALTERNATIVES[id]||['Review other plausible clinical, dietary, medication and lifestyle explanations; cause is not established.'];}
export function confounderReview(obs:readonly ReviewObservation[],contradictions:readonly string[],missing:readonly string[]):string[]{
 const out:string[]=[];if(obs.some(o=>!verifiedEvidence(o)))out.push('Some supporting findings are reported, calculated or unverified; review source reliability.');
 if(contradictions.length)out.push('Contradictory findings are retained; reconcile timing, method and context before intervention.');
 if(missing.length)out.push('Required evidence is incomplete. Missing data is not evidence against a hypothesis.');
 if(obs.some(o=>!/^\d{4}-\d{2}-\d{2}/.test(o.date||'')))out.push('Collection or event timing is incomplete. Temporal order is not established.');
 out.push('Observation/visit dates are not necessarily symptom onset or exposure start dates. Association is not causation.');return out;
}
/** Matrix burden is a review descriptor, not a score. Normal and unknown findings do not accumulate disease burden. */
export function summarizeDomainEvidence(obs:readonly ReviewObservation[]){
 const valid=obs.filter(evidenceUsable),representatives=new Map<string,ReviewObservation>();
 for(const o of valid){const key=independentSource(o);const p=representatives.get(key);if(!p||(!verifiedEvidence(p)&&verifiedEvidence(o)))representatives.set(key,o);}
 const entries=[...representatives.values()];const concern=valid.filter(o=>o.severity!==undefined&&o.severity!=='none'&&!(o.tags?.length&&o.tags.every(isExplicitNegative)));
 const burden=concern.some(o=>o.severity==='severe')?'significant':concern.some(o=>o.severity==='moderate')?'moderate':concern.some(o=>o.severity==='mild')?'mild':'insufficient_data';
 const negatives=unique(valid.filter(verifiedEvidence).flatMap(o=>(o.tags||[]).filter(isExplicitNegative).map(canonicalTag)));
 const contradiction=valid.some(o=>valid.some(p=>p!==o&&independentSource(p)===independentSource(o)&&((o.tags?.some(isExplicitNegative)&&p.severity!==undefined&&p.severity!=='none')||(o.category==='lab'&&p.category==='lab'&&o.unit===p.unit&&o.date===p.date&&typeof o.observedValue==='number'&&typeof p.observedValue==='number'&&o.observedValue!==p.observedValue))));
 return {entries,concern,negatives,burden:burden as 'significant'|'moderate'|'mild'|'insufficient_data',contradiction,hasVerifiedLab:entries.some(o=>o.category==='lab'&&verifiedEvidence(o))};
}
export function linkReviewSources(obs:readonly ReviewObservation[],sourceIds:readonly string[],labSourceToCanonical:ReadonlyMap<string,string>):string[]{
 const src=new Set(sourceIds);const canonicalLabs=new Set(sourceIds.flatMap(id=>{const k=labSourceToCanonical.get(id);return k?[k]:[]}));
 return unique(obs.filter(o=>evidenceUsable(o)&&(src.has(o.id)||(o.sourceQuestionId&&src.has('functional_answers.'+o.sourceQuestionId))||(o.category==='lab'&&o.sourceLabMarker&&canonicalLabs.has(independentSource(o).split('|lab:').pop()||'')))).map(o=>o.id));
}
