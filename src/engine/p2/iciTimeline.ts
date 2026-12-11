/** ICI-C explicit ATM documentation in the existing P1 assessment and P2 timeline.
 * Only patient/visit scoped recorded dates are ordered; dates do not establish causality. */
export const ATM_KEY='ici_atm_events';
export const ATM_KINDS=['symptom_onset','medication_start','medication_stop','antibiotic_exposure','dietary_change','weight_change','illness','lab_result','lifestyle_change','reproductive_event','intervention','clinician_note'] as const;
export type ATMKind=typeof ATM_KINDS[number];
export const ATM_ROLES=['antecedent','trigger_candidate','mediator_candidate','context'] as const;
export type ATMRole=typeof ATM_ROLES[number];
export const ATM_TOPICS=['fatigue','bloating','diarrhea','constipation','postprandial_fatigue','hair_loss','cold_intolerance','muscle_weakness_or_loss','menstrual_irregularity','unintentional_weight_loss','low_sleep_hours','irregular_meal_timing','weight_change'] as const;
export interface ATMEntry {id:string;kind:ATMKind;role:ATMRole;date:string;topic:string;note:string;}
export function validDay(s:unknown):s is string {if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
export function readATM(v:unknown,visitDate?:string):ATMEntry[]{
 if(!Array.isArray(v))return [];const out:ATMEntry[]=[];const seen=new Set<string>();
 const byId=new Map<string,string>();const disputed=new Set<string>();
 for(const raw of v){if(!raw||typeof raw!=='object')continue;const r=raw as Record<string,unknown>;if(typeof r.id!=='string'||!r.id.trim())continue;const signature=JSON.stringify([r.kind,r.role,r.date,r.topic,r.note]);if(byId.has(r.id)&&byId.get(r.id)!==signature)disputed.add(r.id);else byId.set(r.id,signature);}
 for(const raw of v){if(!raw||typeof raw!=='object')continue;const r=raw as Record<string,unknown>;
  if(typeof r.id!=='string'||!r.id.trim()||seen.has(r.id)||disputed.has(r.id)||typeof r.note!=='string'||!r.note.trim()||!ATM_KINDS.includes(r.kind as ATMKind)||!ATM_ROLES.includes(r.role as ATMRole))continue;
  const date=validDay(r.date)&&(!validDay(visitDate)||r.date<=visitDate)?r.date:'';
  const topic=typeof r.topic==='string'&&(ATM_TOPICS as readonly string[]).includes(r.topic)?r.topic:'';
  seen.add(r.id);out.push({id:r.id,kind:r.kind as ATMKind,role:r.role as ATMRole,date,topic,note:r.note.trim()});
 }return out;
}
export function temporalOrder(eventDate:string,onsetDate:string):'preceded_onset'|'followed_onset'|'same_day_order_unknown'|'unknown'{
 if(!validDay(eventDate)||!validDay(onsetDate))return 'unknown';return eventDate<onsetDate?'preceded_onset':eventDate>onsetDate?'followed_onset':'same_day_order_unknown';
}
export function temporalReview(entry:ATMEntry,events:readonly ATMEntry[]):{status:ReturnType<typeof temporalOrder>;onsetIds:string[]}{
 if(!entry.topic||entry.kind==='symptom_onset')return {status:'unknown',onsetIds:[]};
 const onsets=events.filter(e=>e.kind==='symptom_onset'&&e.topic===entry.topic);
 if(onsets.length!==1)return {status:'unknown',onsetIds:onsets.map(e=>e.id)};
 return {status:temporalOrder(entry.date,onsets[0].date),onsetIds:[onsets[0].id]};
}
