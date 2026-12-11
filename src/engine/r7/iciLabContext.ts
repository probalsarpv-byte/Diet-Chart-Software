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
 return typeof p.age==='number'&&Number.isFinite(p.age)&&p.age>=18&&!p.is_age_unentered&&!p.pregnancy?.active&&!p.lactation?.active&&!['infant','child','adolescent','unknown','not_yet_assessed'].includes(p.life_stage||'');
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
// FN-03 — context-specific nutrition review boundaries, never a diagnostic or treatment target.
export interface FN03Lab extends LabContextValue {
 original_value?:number|string; original_unit?:string; specimen_type?:string;
 fasting_status?:string; source_type?:string; lab_ref_low?:number; lab_ref_high?:number;
 ref_interval_provenance?:string;
}
export interface FN03RangeReview { marker:string; direction:'low'|'high'|'indeterminate'; boundary:string; source:string; note_en:string; note_bn:string; }
const FN03_B12='https://www.nice.org.uk/guidance/ng239/chapter/Recommendations';
const FN03_ODS_B12='https://ods.od.nih.gov/factsheets/VitaminB12-HealthProfessional/';
const FN03_FOLATE='https://ods.od.nih.gov/factsheets/Folate-HealthProfessional/';
const FN03_D='https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/';
const FN03_AHA='https://www.heart.org/en/health-topics/metabolic-syndrome/symptoms-and-diagnosis-of-metabolic-syndrome/';
const FN03_WHO='https://www.who.int/publications/i/item/9789240000124';
export function fn03Verified(o:FN03Lab|undefined):o is FN03Lab & {normalized_value:number} {
 return !!o&&o.source_type!=='derived_calculation'&&o.source_type!=='legacy_patient_profile'&&['clinician_verified','lab_document_reviewed'].includes(o.verification_status||'')&&!!o.patient_id&&!!o.visit_id&&usableLab(o);
}
export function fn03ValidCollection(s:string|undefined):boolean {
 if(!s||!/^\d{4}-\d{2}-\d{2}(?:$|[T ]\d{2}:\d{2})/.test(s)||!Number.isFinite(Date.parse(s)))return false;
 const day=s.slice(0,10),d=new Date(day+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===day;
}
export function fn03Episode(a:FN03Lab|undefined,b:FN03Lab|undefined):boolean {
 return fn03Verified(a)&&fn03Verified(b)&&a.patient_id===b.patient_id&&a.visit_id===b.visit_id&&!(a.lab_report_id&&b.lab_report_id&&a.lab_report_id!==b.lab_report_id)&&(!a.collection_datetime||fn03ValidCollection(a.collection_datetime))&&(!b.collection_datetime||fn03ValidCollection(b.collection_datetime))&&comparableLabs(a,b);
}
export function fn03NutritionRange(o:FN03Lab,p:PopulationContext,obs:Record<string,FN03Lab|undefined>,refs:Record<string,RefBounds>):FN03RangeReview|undefined {
 if(!adultReviewContext(p)||!fn03Verified(o))return undefined;
 const v=o.normalized_value,u=o.canonical_unit,m=o.canonical_marker_id;
 const serum=['serum','plasma'].includes(o.specimen_type||'');
 if(!serum)return undefined;
 const result=(direction:FN03RangeReview['direction'],boundary:string,source:string,note_en:string,note_bn:string):FN03RangeReview=>({marker:m,direction,boundary,source,note_en,note_bn});
 if(m==='vitamin_b12'&&u==='pg/mL'&&v>=180&&v<=350)return result('indeterminate','180–350 pg/mL',FN03_B12,'Indeterminate total B12; review symptoms, supplementation, assay and MMA when indicated. Not a universal optimal range.','মোট বি১২ অনির্ধারিত সীমায়; উপসর্গ, সাপ্লিমেন্ট, পরীক্ষা ও প্রয়োজনে এমএমএ যাচাই করুন।');
 if(m==='folate'&&u==='ng/mL'&&v<=3)return result('low','>3 ng/mL adequacy indicator',FN03_FOLATE,'Serum folate adequacy review; recent intake and B12 status matter.','সিরাম ফোলেটের পর্যাপ্ততা, সাম্প্রতিক খাদ্য ও বি১২ যাচাই করুন।');
 if(m==='homocysteine'&&u==='µmol/L'&&v>15)return result('high','>15 µmol/L review',FN03_ODS_B12,'Nonspecific; review B12, folate and kidney function together.','বি১২, ফোলেট ও কিডনির কার্যকারিতা একসঙ্গে যাচাই করুন।');
 if(m==='methylmalonic_acid'&&u==='nmol/L'&&v>271)return result('high','>271 nmol/L review',FN03_ODS_B12,'MMA may rise with reduced renal function and age; not proof of B12 deficiency.','কিডনির কার্যকারিতা ও বয়সের প্রভাব যাচাই করুন; বি১২ ঘাটতি নিশ্চিত নয়।');
 if(m==='vitamin_d3'&&u==='ng/mL'&&v<20)return result('low','25(OH)D <20 ng/mL adequacy review',FN03_D,'NASEM population adequacy context only; verify 25(OH)D assay and calcium/renal context, no automatic dose.','২৫(ওএইচ)ডি, ক্যালসিয়াম ও কিডনির অবস্থা যাচাই করুন; স্বয়ংক্রিয় ডোজ নয়।');
 if(m==='hdl'&&u==='mg/dL'&&((p.sex==='male'&&v<40)||(p.sex==='female'&&v<50)))return result('low',p.sex==='male'?'<40 mg/dL (men)':'<50 mg/dL (women)',FN03_AHA,'Metabolic risk context; HDL is not an isolated treatment target.','মেটাবলিক ঝুঁকির প্রেক্ষাপট; শুধু এইচডিএল চিকিৎসার লক্ষ্য নয়।');
 if(m==='triglycerides'&&u==='mg/dL'&&o.fasting_status==='fasting'&&v>=150)return result('high','≥150 mg/dL fasting risk review',FN03_AHA,'Review dietary pattern, glucose and lipid risk; not an individualized target.','খাদ্যাভ্যাস, গ্লুকোজ ও লিপিড ঝুঁকি যাচাই করুন।');
 if(m==='ferritin'&&u==='ng/mL'&&v<70&&fn03Episode(o,obs.crp)&&referenceDirection(obs.crp,refs.crp)==='high')return result('low','<70 ng/mL with inflammation (conditional)',FN03_WHO,'Inflammation can mask iron depletion; WHO conditional low-certainty context, not confirmation or iron-dose authorization.','প্রদাহে ফেরিটিন বিভ্রান্তিকর হতে পারে; আয়রন ঘাটতি বা ডোজ নিশ্চিত নয়।');
 if(m==='zinc'&&u==='µg/dL'&&o.specimen_type==='serum'&&((p.sex==='female'&&v<70)||(p.sex==='male'&&v<74)))return result('low',p.sex==='female'?'<70 µg/dL (women)':'<74 µg/dL (men)','https://ods.od.nih.gov/factsheets/Zinc-HealthProfessional/','Zinc context: collection time, inflammation, albumin, intake and supplementation influence interpretation; no inferred dose.','জিংক, সংগ্রহের সময়, প্রদাহ, অ্যালবুমিন ও খাদ্য যাচাই করুন।');
 if(m==='magnesium'&&u==='mg/dL'&&o.specimen_type==='serum'&&v/2.4305<0.75)return result('low','<0.75 mmol/L serum (~1.82 mg/dL)','https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/','Review serum magnesium, renal function, medications and losses; serum level is not total-body magnesium.','সিরাম ম্যাগনেসিয়াম, কিডনি, ওষুধ ও তরল ক্ষয় যাচাই করুন।');
 if(m==='lpa'&&((u==='nmol/L'&&v>=125)||(u==='mg/dL'&&v>=50)))return result('high',u==='nmol/L'?'≥125 nmol/L risk review':'≥50 mg/dL risk review','https://www.lipid.org/resource/a-focused-update-to-the-2019-nla-scientific-statement-on-use-of-lipoproteina-in-clinical-practice/','Lp(a) risk context, not a nutritional deficiency or direct dietary lowering target. No mass/molar conversion.','এলপি(এ) ঝুঁকির প্রেক্ষাপট; পুষ্টির ঘাটতি নয়, একক রূপান্তর নয়।');
 return undefined;
}
/** Existing exploratory zone is a distinct advisory signal, never the lab-low/high signal. */
export function fn03ExploratoryDirection(o:FN03Lab,zone:RefBounds|undefined,status:string|undefined):'low'|'high'|undefined {
 if(!fn03Verified(o)||status!=='outside_exploratory_zone'||!zone||!validReferenceBounds(zone)||zone.unit!==o.canonical_unit)return undefined;
 if(['fasting_glucose','fasting_insulin'].includes(o.canonical_marker_id)&&o.fasting_status!=='fasting')return undefined;
 if(zone.low!==undefined&&o.normalized_value<zone.low)return 'low';
 if(zone.high!==undefined&&o.normalized_value>zone.high)return 'high';
 return undefined;
}
// Selected extended markers: retain review-only status in R7. Only read exact, reviewed,
// same-visit raw values with explicit specimen and laboratory-provided reference bounds.
const FN03_EXTENDED:Record<string,{unit:string;specimens:string[];max?:number}>={
 pth:{unit:'pg/mL',specimens:['serum','plasma']},cystatin_c:{unit:'mg/L',specimens:['serum','plasma']},
 measured_tsat:{unit:'%',specimens:['serum','plasma'],max:100},hba2:{unit:'%',specimens:['whole_blood'],max:100},
 hbf:{unit:'%',specimens:['whole_blood'],max:100},ceruloplasmin:{unit:'mg/dL',specimens:['serum','plasma']},
 // Additional exact report-unit/specimen allowlist. Report interval required; no universal target.
 total_t3:{unit:'ng/dL',specimens:['serum','plasma']},total_t4:{unit:'µg/dL',specimens:['serum','plasma']},
 trab:{unit:'IU/L',specimens:['serum']},fructosamine:{unit:'µmol/L',specimens:['serum']},glycated_albumin:{unit:'%',specimens:['serum'],max:100},
 apoa1:{unit:'mg/dL',specimens:['serum','plasma']},direct_ldl:{unit:'mg/dL',specimens:['serum','plasma']},
 egfr_cystatin_c:{unit:'mL/min/1.73m²',specimens:['serum','plasma']},urine_protein_24h:{unit:'mg/24h',specimens:['urine_24h']},urine_protein_creatinine_ratio:{unit:'mg/g',specimens:['urine_spot']},
 serum_osmolality:{unit:'mOsm/kg',specimens:['serum','plasma']},urine_osmolality:{unit:'mOsm/kg',specimens:['urine_spot']},
 globulin:{unit:'g/dL',specimens:['serum']},indirect_bilirubin:{unit:'mg/dL',specimens:['serum','plasma']},
 reticulocyte_abs:{unit:'10^9/L',specimens:['whole_blood']},reticulocyte_hb:{unit:'pg',specimens:['whole_blood']},transferrin:{unit:'mg/dL',specimens:['serum']},uibc:{unit:'µg/dL',specimens:['serum']},soluble_transferrin_receptor:{unit:'mg/L',specimens:['serum']},
 monocytes_abs:{unit:'10^9/L',specimens:['whole_blood']},eosinophils_abs:{unit:'10^9/L',specimens:['whole_blood']},basophils_abs:{unit:'10^9/L',specimens:['whole_blood']},
 vitamin_a:{unit:'µg/dL',specimens:['serum','plasma']},vitamin_e:{unit:'mg/L',specimens:['serum','plasma']},vitamin_c:{unit:'µmol/L',specimens:['plasma']},vitamin_b6:{unit:'nmol/L',specimens:['plasma']},selenium:{unit:'µg/L',specimens:['serum','plasma']},rbc_folate:{unit:'ng/mL',specimens:['whole_blood']},active_b12:{unit:'pmol/L',specimens:['serum']},
 total_iga:{unit:'mg/dL',specimens:['serum']},ttg_iga:{unit:'U/mL',specimens:['serum']},ttg_igg:{unit:'U/mL',specimens:['serum']},
 total_testosterone:{unit:'ng/dL',specimens:['serum']},shbg:{unit:'nmol/L',specimens:['serum']},prolactin:{unit:'ng/mL',specimens:['serum']},
 chloride:{unit:'mmol/L',specimens:['serum','plasma']},reticulocyte_pct:{unit:'%',specimens:['whole_blood'],max:100}
};
export function fn03ReviewOnlyRows(rows:readonly FN03Lab[],patientId:string,visitId:string|undefined):Record<string,FN03Lab & {normalized_value:number}> {
 const out:Record<string,FN03Lab & {normalized_value:number}>=Object.create(null);
 if(!patientId||!visitId)return out;
 for(const [id,spec] of Object.entries(FN03_EXTENDED)){
  const matched=rows.filter(o=>o.canonical_marker_id===id&&o.patient_id===patientId&&o.visit_id===visitId&&o.availability==='available');
  if(matched.length!==1)continue;
  const o=matched[0];const raw=o.original_value;
  const value=typeof raw==='number'?raw:typeof raw==='string'&&/^[+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim())?Number(raw):NaN;
  if(!o.observation_id||!['clinician_verified','lab_document_reviewed'].includes(o.verification_status||'')||o.source_type==='legacy_patient_profile'||o.source_type==='derived_calculation'||o.inequality_operator||o.data_quality_flags.some(f=>f!=='manual_marker_review_required')||o.original_unit!==spec.unit||!spec.specimens.includes(o.specimen_type||'')||!Number.isFinite(value)||value<0||(spec.max!==undefined&&value>spec.max)||o.ref_interval_provenance!=='laboratory_provided'||!validReferenceBounds({low:o.lab_ref_low,high:o.lab_ref_high})||(o.lab_ref_low!==undefined&&o.lab_ref_low<0)||(o.lab_ref_high!==undefined&&o.lab_ref_high<0)||!fn03ValidCollection(o.collection_datetime))continue;
  // Local copy exclusively for contextual comparison. Never add to native normalized registry, calculations or safety thresholds.
  out[id]={...o,normalized_value:value,canonical_unit:spec.unit,is_exact_measurement:true,is_interpretable:true,data_quality_flags:[]};
 }
 return out;
}
/** Only reports reviewed through the narrow allowlist are compared against their own interval. */
export function fn03ExtendedReferenceReview(o:FN03Lab,p:PopulationContext):FN03RangeReview|undefined {
 if(!adultReviewContext(p)||!fn03Verified(o)||o.ref_interval_provenance!=='laboratory_provided')return undefined;
 const b={low:o.lab_ref_low,high:o.lab_ref_high,unit:o.canonical_unit,provenance:o.ref_interval_provenance};
 const d=referenceDirection(o,b);if(d!=='low'&&d!=='high')return undefined;
 return {marker:o.canonical_marker_id,direction:d,boundary:`Reported interval ${b.low??'unspecified'} – ${b.high??'unspecified'} ${b.unit||''}`,source:'laboratory_provided',note_en:'Verified report value is outside its own interval. Review assay, population and clinical context; not a functional optimal range, diagnosis or dose.',note_bn:'যাচাইকৃত রিপোর্টের নিজস্ব সীমার বাইরে; পরীক্ষা ও রোগীর প্রেক্ষাপট যাচাই করুন। এটি অপটিমাল সীমা বা ডোজ নয়।'};
}
export interface FN03PairReview {id:string;ids:string[];missing:string[];en:string;bn:string;source:string;}
export function fn03CrossPanel(native:Record<string,FN03Lab|undefined>,extended:Record<string,FN03Lab|undefined>,refs:Record<string,RefBounds>,p:PopulationContext):FN03PairReview[]{
 if(!adultReviewContext(p))return [];
 const all={...native,...extended};const bounds={...refs};
 for(const [id,o] of Object.entries(extended))if(o)bounds[id]={low:o.lab_ref_low,high:o.lab_ref_high,unit:o.canonical_unit,provenance:o.ref_interval_provenance};
 const dir=(id:string)=>fn03Verified(all[id])?referenceDirection(all[id],bounds[id]):'unknown';
 const reviews:FN03PairReview[]=[];
 const add=(id:string,a:string,b:string,other:string[],en:string,bn:string,source:string)=>{
  if(!fn03Episode(all[a],all[b]))return;
  const keys=[a,b,...other.filter(k=>k!==a&&k!==b&&fn03Episode(all[a],all[k]))];
  reviews.push({id,ids:[...new Set(keys.map(k=>all[k]!.observation_id))],missing:other.filter(k=>!keys.includes(k)),en,bn,source});
 };
 if(dir('hemoglobin')==='low'&&(dir('creatinine')==='high'||dir('reported_egfr')==='low'))add('fn03_renal_anemia','hemoglobin',dir('creatinine')==='high'?'creatinine':'reported_egfr',['ferritin','crp','mcv','measured_tsat','reticulocyte_pct','cystatin_c'],'Anemia with renal marker concern: distinguish iron availability, inflammation, RBC turnover and renal contributors.','অ্যানিমিয়া ও কিডনি সূচক: আয়রন, প্রদাহ ও রক্তকণিকার পরিবর্তন একসঙ্গে যাচাই করুন।','https://kdigo.org/guidelines/anemia-in-ckd/');
 if(dir('pth')==='high'&&(dir('phosphorus')==='high'||['low','high'].includes(dir('total_calcium'))))add('fn03_mineral_pth','pth',dir('phosphorus')==='high'?'phosphorus':'total_calcium',['vitamin_d3','reported_egfr','creatinine','cystatin_c','magnesium'],'PTH and mineral discordance: review serial calcium/phosphate/PTH, renal function and vitamin D; no inferred restriction.','পিটিএইচ, ক্যালসিয়াম, ফসফরাস, কিডনি ও ভিটামিন ডি যাচাই করুন।','https://kdigo.org/guidelines/ckd-mbd/');
 if(dir('mcv')==='low'&&(dir('hba2')==='high'||dir('hbf')==='high'))add('fn03_hemoglobin_fraction','mcv',dir('hba2')==='high'?'hba2':'hbf',['hemoglobin','rbc','rdw','ferritin','measured_tsat','crp','reticulocyte_pct'],'Microcytosis and hemoglobin fraction outside reported range: review HPLC/electrophoresis, iron status and family history; not a trait diagnosis.','এমসিভি কম ও হিমোগ্লোবিন ফ্র্যাকশন অস্বাভাবিক: এইচপিএলসি, আয়রন ও পারিবারিক ইতিহাস যাচাই করুন।','https://arupconsult.com/content/thalassemias');
 if(dir('copper')==='low'&&(dir('zinc')==='high'||dir('ceruloplasmin')==='low'))add('fn03_trace_minerals','copper',dir('zinc')==='high'?'zinc':'ceruloplasmin',['hemoglobin','ferritin','crp','neutrophils_abs'],'Copper concern with zinc or ceruloplasmin finding; assess supplementation, inflammation, liver context and intake. No automatic replacement.','কপার, জিংক, প্রদাহ, লিভার ও সাপ্লিমেন্টের ইতিহাস যাচাই করুন।','https://ods.od.nih.gov/factsheets/Copper-HealthProfessional/');
 if((dir('alt')==='high'||dir('ggt')==='high')&&(dir('triglycerides')==='high'||(dir('fasting_glucose')==='high'&&all.fasting_glucose?.fasting_status==='fasting')))add('fn03_hepatic_metabolic',dir('alt')==='high'?'alt':'ggt',dir('triglycerides')==='high'?'triglycerides':'fasting_glucose',['ast','hdl','hba1c'],'Hepatic and metabolic markers coexist; review intake, alcohol/medications, disease context and glucose reliability; no steatosis diagnosis.','লিভার ও মেটাবলিক সূচক একসঙ্গে যাচাই করুন; ফ্যাটি লিভার নিশ্চিত নয়।','https://www.aasld.org/practice-guidelines/clinical-assessment-and-management-metabolic-dysfunction-associated-steatotic');
 if(dir('ft3')==='low'&&['within','high'].includes(dir('ft4'))&&fn03Episode(all.ft3,all.ft4)&&dir('ferritin')==='low')add('fn03_thyroid_iron','ft3','ferritin',['ft4','tsh','hemoglobin','crp'],'Low FT3 and iron-store concern: review thyroid test context, illness, intake and iron status; does not establish impaired conversion or causal iron deficiency.','এফটি৩ ও আয়রনের অবস্থা, খাদ্য ও অসুস্থতার প্রেক্ষাপট যাচাই করুন।','https://www.thyroid.org/thyroid-function-tests/');
 if(['low','high'].includes(dir('chloride'))&&['low','high'].includes(dir('bicarbonate')))add('fn03_electrolyte_context','chloride','bicarbonate',['sodium','potassium','creatinine'],'Chloride and bicarbonate abnormality: clinician review of acid-base, hydration, losses and medication context; do not infer fluid or salt prescription.','ক্লোরাইড, বাইকার্বোনেট, তরল ক্ষয় ও ওষুধের প্রেক্ষাপট যাচাই করুন।','https://medlineplus.gov/lab-tests/electrolyte-panel/');
 // Further reference-based review patterns. No new diagnostic or nutrient cut-offs.
 if(dir('cystatin_c')==='high'&&(dir('creatinine')==='high'||dir('uacr')==='high'||dir('egfr_cystatin_c')==='low'))add('fn03_renal_comparison','cystatin_c',dir('creatinine')==='high'?'creatinine':dir('uacr')==='high'?'uacr':'egfr_cystatin_c',['reported_egfr','urine_protein_creatinine_ratio','urine_protein_24h'],'Renal markers merit comparison; confirm chronicity, assay, urine context and authorized nutrition limits. No new eGFR equation or CKD stage.','কিডনি সূচকের সময়কাল, পরীক্ষা ও অনুমোদিত পুষ্টি সীমা যাচাই করুন।','https://kdigo.org/guidelines/ckd-evaluation-and-management/');
 if(dir('mcv')==='high'&&(dir('active_b12')==='low'||dir('rbc_folate')==='low'))add('fn03_rbc_vitamin','mcv',dir('active_b12')==='low'?'active_b12':'rbc_folate',['vitamin_b12','folate','methylmalonic_acid','homocysteine','creatinine','reticulocyte_abs'],'Red-cell and vitamin report discordance requires intake, absorption, kidney and assay review; no automatic replacement dose.','রক্তকণিকা, ভিটামিন, শোষণ ও কিডনি যাচাই করুন।','https://www.nice.org.uk/guidance/ng239/chapter/Recommendations');
 if(dir('hemoglobin')==='low'&&(dir('reticulocyte_hb')==='low'||dir('measured_tsat')==='low'))add('fn03_iron_availability','hemoglobin',dir('reticulocyte_hb')==='low'?'reticulocyte_hb':'measured_tsat',['ferritin','crp','transferrin','uibc','soluble_transferrin_receptor','reticulocyte_abs'],'Review iron availability, inflammation, blood loss and red-cell response; distinguish coexistence of iron deficiency and other causes.','আয়রনের প্রাপ্যতা, প্রদাহ ও রক্তক্ষয় যাচাই করুন।','https://www.who.int/publications/i/item/9789240000124');
 if(dir('ttg_iga')==='high'&&(dir('ferritin')==='low'||dir('folate')==='low'||dir('vitamin_b12')==='low'))add('fn03_gi_serology','ttg_iga',dir('ferritin')==='low'?'ferritin':dir('folate')==='low'?'folate':'vitamin_b12',['total_iga','ttg_igg','hemoglobin','vitamin_d3'],'Coeliac serology and nutrient concern: review total IgA, testing while consuming gluten and clinician-directed confirmation; no automatic gluten elimination.','সিলিয়াক পরীক্ষা, মোট আইজিএ ও পুষ্টি যাচাই করুন; নিজে থেকে গ্লুটেন বাদ নয়।','https://www.nice.org.uk/guidance/ng20/chapter/recommendations');
 if(p.sex==='female'&&dir('total_testosterone')==='high'&&(dir('shbg')==='low'||dir('triglycerides')==='high'))add('fn03_reproductive_metabolic','total_testosterone',dir('shbg')==='low'?'shbg':'triglycerides',['prolactin','tsh','fasting_glucose','hdl'],'Review assay, cycle, contraceptive/medication history and metabolic context; no PCOS diagnosis or hormonal treatment.','হরমোন পরীক্ষা, মাসিক, ওষুধ ও মেটাবলিক প্রেক্ষাপট যাচাই করুন।','https://doi.org/10.1210/clinem/dgad463');
 if(dir('fructosamine')==='high'&&dir('albumin')==='low')add('fn03_glycated_protein_reliability','fructosamine','albumin',['glycated_albumin','fasting_glucose','hba1c','creatinine','total_protein'],'Glycated protein result may be affected by protein concentration/turnover; review measured glucose before modifying diet.','প্রোটিনের পরিবর্তনে ফল প্রভাবিত হতে পারে; গ্লুকোজ যাচাই করুন।','https://www.niddk.nih.gov/health-information/diagnostic-tests/a1c-test');
 if(dir('vitamin_a')==='low'&&dir('vitamin_e')==='low')add('fn03_fat_soluble_context','vitamin_a','vitamin_e',['vitamin_d3','albumin','crp','total_cholesterol'],'Fat-soluble vitamin results require assay, lipid, inflammation, intake and assimilation review; do not infer malabsorption or high-dose need.','চর্বিতে দ্রবণীয় ভিটামিন, লিপিড, প্রদাহ ও শোষণ যাচাই করুন।','https://ods.od.nih.gov/factsheets/VitaminA-HealthProfessional/');
 if(dir('total_t3')==='low'&&dir('total_t4')==='high')add('fn03_total_thyroid_context','total_t3','total_t4',['ft3','ft4','tsh','albumin'],'Total thyroid hormone discordance may reflect binding proteins, illness or medicines; compare free hormones and TSH, not a conversion diagnosis.','মোট থাইরয়েড হরমোন, বাইন্ডিং প্রোটিন ও ওষুধ যাচাই করুন।','https://www.thyroid.org/thyroid-function-tests/');
 return reviews;
}

