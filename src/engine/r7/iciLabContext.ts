/** ICI-A: comparison and applicability helpers for the existing R7 engine.
 * No therapeutic targets, diagnosis, dose, or patient-release authority. */
export interface LabContextValue {
  observation_id:string; canonical_marker_id:string; normalized_value?:number;
  canonical_unit?:string; is_interpretable:boolean; is_exact_measurement:boolean;
  availability:string; inequality_operator?:string; data_quality_flags:string[];
  patient_id?:string; visit_id?:string; lab_report_id?:string; collection_datetime?:string;
  verification_status?:string;
}
export interface PopulationContext {age?:number; is_age_unentered?:boolean; life_stage?:string; sex?:string; pregnancy?:{active:boolean}; lactation?:{active:boolean}}
export interface RefBounds {low?:number; high?:number; provenance?:string; unit?:string}
export function adultReviewContext(p:PopulationContext):boolean {
 return typeof p.age==='number'&&Number.isFinite(p.age)&&p.age>=18&&!p.is_age_unentered&&!p.pregnancy?.active&&!p.lactation?.active&&!['infant','child','adolescent','unknown'].includes(p.life_stage||'');
}
export function validReferenceBounds(b:RefBounds):boolean {
 const {low,high}=b;return (low!==undefined||high!==undefined)&&(low===undefined||Number.isFinite(low))&&(high===undefined||Number.isFinite(high))&&(low===undefined||high===undefined||low<=high);
}
export function exploratoryRangeApplicable(p:PopulationContext, applicability:string|undefined,b:RefBounds, exact:boolean):boolean {
 return exact&&adultReviewContext(p)&&validReferenceBounds(b)&&(!['sex_specific_ref'].includes(applicability||'')||['male','female'].includes(p.sex||''));
}
export function usableLab(o:LabContextValue|undefined):o is LabContextValue & {normalized_value:number} {
 return !!o&&o.availability==='available'&&o.is_interpretable&&o.is_exact_measurement&&!o.inequality_operator&&typeof o.normalized_value==='number'&&Number.isFinite(o.normalized_value)&&o.normalized_value>=0&&!o.data_quality_flags.some(f=>/conflicting|mismatch|unsupported_unit|missing_unit|malformed|implausible|non_exact/.test(f));
}
/** Conservative pairing: require known matching collection day or accession, no conflicting scope. */
export function comparableLabs(a:LabContextValue|undefined,b:LabContextValue|undefined):boolean {
 if(!usableLab(a)||!usableLab(b))return false;
 if(a.patient_id&&b.patient_id&&a.patient_id!==b.patient_id)return false;
 if(a.visit_id&&b.visit_id&&a.visit_id!==b.visit_id)return false;
 const x=a.collection_datetime?.trim(),y=b.collection_datetime?.trim();
 if(x&&y){const t=Date.parse(x),u=Date.parse(y);if(!Number.isFinite(t)||!Number.isFinite(u)||x.slice(0,10)!==y.slice(0,10))return false; if(/[T ]\d\d:\d\d/.test(x)&&/[T ]\d\d:\d\d/.test(y)&&Math.abs(t-u)>7200000)return false;return true;}
 return !!a.lab_report_id&&a.lab_report_id===b.lab_report_id;
}
export function referenceDirection(o:LabContextValue|undefined,b:RefBounds|undefined):'low'|'high'|'within'|'unknown' {
 if(!usableLab(o)||!b||!validReferenceBounds(b)||b.provenance==='unavailable'||(b.unit&&o.canonical_unit!==b.unit))return 'unknown';
 if(b.low!==undefined&&o.normalized_value<b.low)return 'low';
 if(b.high!==undefined&&o.normalized_value>b.high)return 'high';
 return b.low!==undefined&&b.high!==undefined?'within':'unknown';
}
export function thyroidDiscordance(t3:LabContextValue|undefined,t4:LabContextValue|undefined,tsh:LabContextValue|undefined,refs:Record<string,RefBounds>,p:PopulationContext):'discordant'|'timing_review'|'none' {
 if(!adultReviewContext(p)||referenceDirection(t3,refs.ft3)!=='low'||!['within','high'].includes(referenceDirection(t4,refs.ft4)))return 'none';
 if(!comparableLabs(t3,t4)||!comparableLabs(t3,tsh))return 'timing_review';
 return 'discordant';
}
export function a1cReliabilityReasons(obs:Record<string,LabContextValue|undefined>,p:PopulationContext,refs:Record<string,RefBounds>,history:readonly string[]=[]):string[] {
 if(!usableLab(obs.hba1c))return [];
 const reasons:string[]=[];
 if(history.some(x=>/thalass|hemoglobinopath|haemoglobinopath|sickle.cell|hemolytic.anemia|haemolytic.anaemia/i.test(x)))reasons.push('Documented hemoglobin/RBC disorder context; assay method and RBC lifespan review.');
 const hb=referenceDirection(obs.hemoglobin,refs.hemoglobin),mcv=referenceDirection(obs.mcv,refs.mcv);
 if(hb==='low'||mcv==='low'||mcv==='high')reasons.push('CBC abnormality may affect HbA1c interpretation; etiology and RBC turnover need review.');
 if(adultReviewContext(p)&&usableLab(obs.ferritin)&&obs.ferritin.normalized_value<15)reasons.push('Low ferritin: iron status may influence HbA1c; review actual glucose measurements.');
 return reasons;
}
