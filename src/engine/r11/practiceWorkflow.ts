/** R11: operational review only. No clinical prescriptions, approval or authority grants. */
export type Role = 'CLINICAL_DIRECTOR' | 'TREATING_NUTRITIONIST' | 'ASSISTANT_DIETITIAN';
export interface Actor { id:string; organization_id:string; role:Role; is_active:boolean }
export interface Scope { organization_id:string; patient_id:string; visit_id:string }
export interface Appointment { appointment_id:string; patient_id:string; scheduled_date:string; scheduled_time?:string; status:string; related_visit_id?:string }
export const ROLES: readonly Role[]=['CLINICAL_DIRECTOR','TREATING_NUTRITIONIST','ASSISTANT_DIETITIAN'];
export const CHECKS = [
 {id:'appointment_contact',en:'Confirm appointment / attendance',bn:'অ্যাপয়েন্টমেন্ট ও উপস্থিতি নিশ্চিত করুন',assistant:true,tab:'followup'},
 {id:'intake_documents',en:'Collect missing intake documents',bn:'অসম্পূর্ণ ইনটেক ডকুমেন্ট সংগ্রহ',assistant:true,tab:'assessment'},
 {id:'food_diary',en:'Collect reported food diary and barriers',bn:'রোগীর ফুড ডায়েরি ও বাধা সংগ্রহ',assistant:true,tab:'followup'},
 {id:'lab_documents',en:'Collect original laboratory reports (no interpretation)',bn:'মূল ল্যাব রিপোর্ট সংগ্রহ (ব্যাখ্যা নয়)',assistant:true,tab:'assessment'},
 {id:'medication_review',en:'Clinician medication reconciliation review',bn:'ক্লিনিশিয়ান দ্বারা ওষুধের তথ্য পর্যালোচনা',assistant:false,tab:'dni'},
 {id:'clinical_reassessment',en:'Clinician reassessment and safety review',bn:'ক্লিনিশিয়ান দ্বারা পুনর্মূল্যায়ন ও নিরাপত্তা যাচাই',assistant:false,tab:'assessment'},
 {id:'diet_review',en:'Clinician diet draft review',bn:'ক্লিনিশিয়ান দ্বারা ডায়েট খসড়া পর্যালোচনা',assistant:false,tab:'diet'},
 {id:'report_review',en:'Clinician report readiness review (not approval)',bn:'ক্লিনিশিয়ান দ্বারা রিপোর্ট প্রস্তুতি যাচাই (অনুমোদন নয়)',assistant:false,tab:'report'},
] as const;
export type CheckId=typeof CHECKS[number]['id'];
export const PRESETS = [
 {id:'routine',en:'Routine follow-up',bn:'নিয়মিত ফলো-আপ',checks:['appointment_contact','food_diary','clinical_reassessment']},
 {id:'laboratory',en:'Laboratory follow-up',bn:'ল্যাব ফলো-আপ',checks:['appointment_contact','lab_documents','medication_review','clinical_reassessment']},
 {id:'diet_review',en:'Diet review preparation',bn:'ডায়েট পর্যালোচনার প্রস্তুতি',checks:['food_diary','diet_review','report_review']},
] as const satisfies readonly {id:string;en:string;bn:string;checks:readonly CheckId[]}[];
export interface Template {id:string; organization_id:string; owner_id:string; version:number; title:string; checks:CheckId[]; status:'draft'|'approved'|'retired'; created_at:string; approved_by?:string; approved_at?:string; retired_at?:string; previous_version?:number}
export interface Task {id:string; scope:Scope; check:CheckId; assignee_role:Role; assignee_id?:string; created_by:string; created_at:string; due_date:string; state:'open'|'in_progress'|'done'|'cancelled'; template_ref?:{id:string;version:number}; history:{action:'created'|'started'|'completed'|'cancelled';actor_id:string;at:string}[]}
const check=(id:CheckId)=>CHECKS.find(x=>x.id===id);
const nonblank=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0;
export const actorValid=(a:Actor|null|undefined):a is Actor=>!!a&&a.is_active===true&&nonblank(a.id)&&nonblank(a.organization_id)&&ROLES.includes(a.role);
export const scopeValid=(s:Scope,a:Actor|null|undefined)=>actorValid(a)&&nonblank(s.patient_id)&&nonblank(s.visit_id)&&s.organization_id===a.organization_id&&s.visit_id!=='default_visit';
export const sameScope=(a:Scope,b:Scope)=>a.organization_id===b.organization_id&&a.patient_id===b.patient_id&&a.visit_id===b.visit_id;
export function dateValid(s:string):boolean{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;}
const iso=(s:string)=>typeof s==='string'&&Number.isFinite(Date.parse(s));
export function appointmentQueue(rows:readonly Appointment[],patientId:string,today:string){
 if(!dateValid(today)||!nonblank(patientId))return {upcoming:[],due:[],overdue:[],excluded:rows.length,invalid:0} as {upcoming:Appointment[];due:Appointment[];overdue:Appointment[];excluded:number;invalid:number};
 const upcoming:Appointment[]=[],due:Appointment[]=[],overdue:Appointment[]=[];let excluded=0,invalid=0;
 const count=new Map<string,number>();for(const r of rows)if(r.patient_id===patientId)count.set(r.appointment_id,(count.get(r.appointment_id)||0)+1);
 for(const r of rows){if(r.patient_id!==patientId){excluded++;continue;}if(!nonblank(r.appointment_id)||count.get(r.appointment_id)!==1||!dateValid(r.scheduled_date)){invalid++;continue;}
  if(['completed','cancelled'].includes(r.status)){excluded++;continue;}
  if(!['scheduled','due_today','overdue','rescheduled'].includes(r.status)){invalid++;continue;}
  (r.scheduled_date<today?overdue:r.scheduled_date===today?due:upcoming).push(r);
 }
 const sort=(a:Appointment,b:Appointment)=>a.scheduled_date.localeCompare(b.scheduled_date)||(a.scheduled_time||'').localeCompare(b.scheduled_time||'')||a.appointment_id.localeCompare(b.appointment_id);
 return {upcoming:upcoming.sort(sort),due:due.sort(sort),overdue:overdue.sort(sort),excluded,invalid};
}
export function canSchedule(a:Actor|null|undefined,s:Scope,date:string,time:string,today:string,rows:readonly Appointment[]):string|null{
 if(!scopeValid(s,a))return 'scope';
 if(!dateValid(today)||!dateValid(date)||date<today||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return 'date_time';
 // Only current-patient duplicate slot checks, not practice-wide availability.
 const normalize=(t:string|undefined)=>{if(!t)return '';const m=t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);if(m){const h=Number(m[1]);if(h<1||h>12||Number(m[2])>59)return '';return String(h%12+(m[3].toUpperCase()==='PM'?12:0)).padStart(2,'0')+':'+m[2];}return t;};
 if(rows.some(r=>r.patient_id===s.patient_id&&r.scheduled_date===date&&!['completed','cancelled'].includes(r.status)&&(normalize(r.scheduled_time)===time||!normalize(r.scheduled_time))))return 'duplicate_slot';
 return null;
}
const reviewer=(a:Actor)=>a.role==='CLINICAL_DIRECTOR'||a.role==='TREATING_NUTRITIONIST';
function uniqueChecks(ids:readonly CheckId[]):CheckId[]{if(!ids.length||ids.some(id=>!check(id))||new Set(ids).size!==ids.length)throw Error('Invalid checklist');return [...ids];}
function own(t:Template,a:Actor){return actorValid(a)&&t.organization_id===a.organization_id&&t.owner_id===a.id;}
export function newTemplate(a:Actor,id:string,title:string,checks:readonly CheckId[],at:string):Template{
 if(!actorValid(a)||!nonblank(id)||!nonblank(title)||title.length>80||!iso(at))throw Error('Invalid template input');
 return {id,organization_id:a.organization_id,owner_id:a.id,version:1,title:title.trim(),checks:uniqueChecks(checks),status:'draft',created_at:at};
}
export function approveTemplate(t:Template,a:Actor,at:string):Template{
 if(!own(t,a)||!reviewer(a)||t.status!=='draft'||!iso(at)||Date.parse(at)<Date.parse(t.created_at))throw Error('Template approval not permitted');
 return {...t,checks:uniqueChecks(t.checks),status:'approved',approved_by:a.id,approved_at:at};
}
export function reviseTemplate(t:Template,a:Actor,checks:readonly CheckId[],at:string):Template{
 if(!own(t,a)||!reviewer(a)||t.status!=='approved'||!iso(at)||Date.parse(at)<Date.parse(t.approved_at||''))throw Error('Template revision not permitted');
 return {id:t.id,organization_id:t.organization_id,owner_id:t.owner_id,title:t.title,version:t.version+1,previous_version:t.version,status:'draft',checks:uniqueChecks(checks),created_at:at};
}
export function retireTemplate(t:Template,a:Actor,at:string):Template{
 if(!own(t,a)||!reviewer(a)||t.status!=='approved'||!iso(at)||Date.parse(at)<Date.parse(t.approved_at||''))throw Error('Template retirement not permitted');return {...t,checks:[...t.checks],status:'retired',retired_at:at};
}
export function createTask(a:Actor,s:Scope,id:string,checkId:CheckId,role:Role,due:string,today:string,at:string,template?:Template):Task{
 const c=check(checkId);if(!scopeValid(s,a)||!nonblank(id)||!c||!ROLES.includes(role)||!dateValid(due)||!dateValid(today)||due<today||!iso(at))throw Error('Invalid task scope or input');
 if((a.role==='ASSISTANT_DIETITIAN'&&(!c.assistant||role!==a.role))||(role==='ASSISTANT_DIETITIAN'&&!c.assistant))throw Error('Clinical review cannot be delegated to assistant');
 if(template&&(!own(template,a)||template.status!=='approved'||!template.approved_by||!template.approved_at||!template.checks.includes(checkId)))throw Error('Only approved owned workflow templates may be used');
 return {id,scope:{...s},check:checkId,assignee_role:role,assignee_id:role===a.role?a.id:undefined,created_by:a.id,created_at:at,due_date:due,state:'open',template_ref:template?{id:template.id,version:template.version}:undefined,history:[{action:'created',actor_id:a.id,at}]};
}
export function transitionTask(t:Task,a:Actor,s:Scope,action:'started'|'completed'|'cancelled',at:string):Task{
 if(!scopeValid(s,a)||!sameScope(t.scope,s)||!iso(at)||!t.history.length||Date.parse(at)<Date.parse(t.history[t.history.length-1].at)||['done','cancelled'].includes(t.state))throw Error('Task scope or state mismatch');
 // Cross-role items are unassigned handoff proposals; only creator may cancel. No fabricated team transfer.
 if(action==='cancelled'){if(t.created_by!==a.id)throw Error('Only creator can cancel');}
 else if(t.assignee_id!==a.id||t.assignee_role!==a.role||(!check(t.check)?.assistant&&a.role==='ASSISTANT_DIETITIAN')||(action==='started'?t.state!=='open':t.state!=='in_progress'))throw Error('Task action not permitted');
 return {...t,scope:{...t.scope},state:action==='started'?'in_progress':action==='completed'?'done':'cancelled',history:[...t.history,{action,actor_id:a.id,at}]};
}
