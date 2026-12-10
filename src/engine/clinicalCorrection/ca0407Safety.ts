/** CA04–07: deterministic engineering safety checks. No prescription authorizations or clinical diagnoses. */
export const validAge = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
export const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
export function canonicalClinicalJSON(value: unknown): string {
  const canonical = (v: any): any => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])]));
    if (typeof v === 'number' && !Number.isFinite(v)) return {invalid_numeric:String(v)};
    return v;
  };
  return JSON.stringify(canonical(value)) ?? 'null';
}
/** Change detector, not a cryptographic signature or access control. */
export function clinicalChangeFingerprint(value: unknown): string {
  const s=canonicalClinicalJSON(value);let a=2166136261,b=5381;
  for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b,33)^s.charCodeAt(i);}
  return `ca04_${(a>>>0).toString(16).padStart(8,'0')}${(b>>>0).toString(16).padStart(8,'0')}`;
}
export function matchesLiveFingerprint(candidate: string, live: string, expected?: string): boolean {
  return Boolean(candidate && live && candidate===live && (expected===undefined || expected===live));
}
interface LockItem {id:string;food_id:string;raw_weight_g:number;is_locked?:boolean;recipe_reference?:unknown;cooked_weight_g?:number}
interface LockMeal {id:string;meal_type?:string;target_time?:string;scheduled_time?:string;is_locked?:boolean;items:LockItem[]}
interface LockDay {day_number:number;is_locked?:boolean;meals:LockMeal[];fasting_schedule?:unknown}
interface LockPlan {days:LockDay[]}
const itemContent=(i:LockItem)=>({id:i.id,food_id:i.food_id,raw_weight_g:i.raw_weight_g,cooked_weight_g:i.cooked_weight_g,recipe_reference:i.recipe_reference??null});
const mealContent=(m:LockMeal)=>({id:m.id,type:m.meal_type,time:m.scheduled_time||m.target_time,items:m.items.map(itemContent)});
const dayContent=(d:LockDay)=>({day:d.day_number,fasting:d.fasting_schedule,meals:d.meals.map(mealContent)});
export function lockedPlanProblems(baseline: LockPlan|null|undefined,candidate: LockPlan|null|undefined): string[] {
  if(!baseline)return [];
  const issues:string[]=[];
  for(const day of baseline.days||[]){
    const ds=(candidate?.days||[]).filter(d=>d.day_number===day.day_number),d=ds[0];
    if(day.is_locked && (ds.length!==1||!d.is_locked||canonicalClinicalJSON(dayContent(day))!==canonicalClinicalJSON(dayContent(d)))) issues.push(`locked_day:${day.day_number}`);
    for(const meal of day.meals||[]){
      const ms=(d?.meals||[]).filter(m=>m.id===meal.id),m=ms[0];
      if(meal.is_locked && (ds.length!==1||ms.length!==1||!m.is_locked||canonicalClinicalJSON(mealContent(meal))!==canonicalClinicalJSON(mealContent(m))))issues.push(`locked_meal:${day.day_number}:${meal.id}`);
      for(const item of meal.items||[]){
        const xs=(m?.items||[]).filter(i=>i.id===item.id),x=xs[0];
        if(item.is_locked&&(ds.length!==1||ms.length!==1||xs.length!==1||!x.is_locked||canonicalClinicalJSON(itemContent(item))!==canonicalClinicalJSON(itemContent(x))))issues.push(`locked_item:${day.day_number}:${meal.id}:${item.id}`);
      }
    }
  }
  return issues;
}
interface PopulationInput {age?:number|null;height_cm?:number;weight_kg?:number;population_group?:string;trimester?:number;selected_conditions?:readonly string[];clinical_safety?:unknown}
export function populationInputProblems(p:PopulationInput):string[]{
  const out:string[]=[];
  if(!validAge(p.age))out.push('Age is absent or invalid; confirm life stage.');
  if(!positive(p.height_cm))out.push('Height/length is absent or invalid; reconcile anthropometry.');
  if(!positive(p.weight_kg))out.push('Weight is absent or invalid; reconcile anthropometry.');
  const conditions=p.selected_conditions||[];
  const safety=p.clinical_safety as {pregnancy_active?:boolean;lactation_active?:boolean}|undefined;
  const trimesters=[1,2,3].filter((n)=>conditions.includes(['pregnancy_first_trimester','pregnancy_second_trimester','pregnancy_third_trimester'][n-1]));
  const pregnancy=p.population_group==='pregnancy'||safety?.pregnancy_active||trimesters.length>0;
  const lactation=p.population_group==='lactation'||safety?.lactation_active||conditions.some(c=>c==='lactation_0_6m'||c==='lactation_7_12m');
  if(pregnancy){
    if(trimesters.length>1||(p.trimester!==undefined&&![1,2,3].includes(p.trimester))||(p.trimester!==undefined&&trimesters.length===1&&trimesters[0]!==p.trimester)||(![1,2,3].includes(p.trimester??0)&&trimesters.length!==1))out.push('Pregnancy trimester missing or conflicting; reconcile before release.');
  }
  if(lactation)out.push('Lactation feeding intensity and individualized requirements need a validated pathway; standard diet release not verified.');
  if(validAge(p.age)){
    // Local containment until separate age-in-months complementary feeding pathway is validated.
    if(p.age<2)out.push('Infant/young-child feeding requires a dedicated age-in-months feeding and growth pathway; standard meal plan is not validated.');
    else if(p.age<18&&!['pediatric','adolescent'].includes(p.population_group||''))out.push('Child/adolescent life stage does not match the selected planning group.');
    if(p.age>=18&&['pediatric','adolescent'].includes(p.population_group||''))out.push('Recorded age and pediatric/adolescent planning group conflict.');
  }
  return out;
}
interface Scope {patient_id?:string;visit_id?:string}
export function matchesScope(x:Scope|null|undefined,patientId:string,visitId:string):boolean{return Boolean(x&&patientId&&visitId&&x.patient_id===patientId&&x.visit_id===visitId);}
interface StructuredPlan extends Scope {is_approved?:boolean;status?:string;overall_safety_status?:string;unresolved_hard_stops?:unknown[];days?:{day_number:number;meals?:{items?:{raw_weight_g:number}[]}[]}[]}
interface FlexiblePlan extends Scope {is_approved?:boolean;status?:string;is_approved_by_clinician?:boolean;safety_compliant?:boolean;requires_reconciliation?:boolean;requires_structured_fallback?:boolean;combination_validation_mode?:string;meal_rules?:unknown[];invalidated_at?:string}
export function prescriptionStructureProblems(mode:string,patientId:string,visitId:string,plan?:StructuredPlan|null,flex?:FlexiblePlan|null):string[]{
  const out:string[]=[];
  if(!['structured','hybrid','flexible'].includes(mode))return ['Unsupported prescription mode.'];
  if(mode!=='flexible'){
    if(!matchesScope(plan,patientId,visitId))out.push('Structured plan patient/visit mismatch or missing plan.');
    if(!plan?.is_approved||plan.status!=='approved')out.push('Structured plan is not approved.');
    if(plan?.overall_safety_status==='HARD_STOP'||plan?.unresolved_hard_stops?.length)out.push('Structured plan contains unresolved hard stops.');
    const days=plan?.days||[];
    if(days.length!==7||new Set(days.map(d=>d.day_number)).size!==7||days.some(d=>!Number.isInteger(d.day_number)||d.day_number<1||d.day_number>7||!d.meals?.length||!d.meals.some(m=>m.items?.length)||d.meals.some(m=>m.items?.some(i=>!positive(i.raw_weight_g)))))out.push('Structured plan requires seven unique usable days and valid portions.');
  }
  if(mode!=='structured'){
    if(!matchesScope(flex,patientId,visitId))out.push('Flexible prescription patient/visit mismatch or missing guide.');
    if(!flex?.is_approved||flex.status!=='approved'||flex.invalidated_at||!flex.safety_compliant||flex.requires_reconciliation||flex.requires_structured_fallback||!flex.meal_rules?.length||!['complete_bounded_enumeration','conservative_envelope_and_narrowed'].includes(flex.combination_validation_mode||''))out.push('Flexible food choices are not verified and approved.');
  }
  return out;
}
export function authorizedFinalActor(actor:{id?:string;name?:string;role?:string}|null|undefined):boolean{
  return Boolean(actor?.id?.trim()&&actor?.name?.trim()&&['CLINICAL_DIRECTOR','TREATING_NUTRITIONIST'].includes(actor.role||''));
}
export function validPatientProjection(projection:unknown,patientId:string,visitId:string):boolean{
  const p=projection as {report_type?:string;patient_identity?:{id?:string;visit_id?:string}}|null;
  return Boolean(p?.report_type==='PATIENT_LIFESTYLE_PRESCRIPTION'&&p.patient_identity?.id===patientId&&p.patient_identity?.visit_id===visitId);
}
