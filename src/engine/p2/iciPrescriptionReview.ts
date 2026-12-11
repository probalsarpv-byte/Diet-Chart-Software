/** ICI-D: patient/visit-scoped draft planning cues. Never an authorization or therapeutic dose. */
import {evidenceUsable,independentSource,type ReviewObservation} from './iciEvidenceReview';
import type {ICIClinicalLink} from './iciClinicalLinks';
export type Channel='diet'|'supplement'|'exercise'|'sleep'|'hydration'|'lifestyle'|'food_alternatives';
export interface PlanningHypothesis {id:string;clinicianDecision:string;evidenceSupportLevel:string;supportingObservationIds:string[];contradictoryObservationIds:string[];iciReviewRuleIds?:string[];missingEvidence:string[];}
export interface DraftCue {ruleId:string;channels:Channel[];sourceIds:string[];hypothesisIds:string[];review_en:string;review_bn:string;reviewRequirements:string[];sourceUrls:string[];state:'review_only'|'supported_draft';safetyReview:boolean;conflicting:boolean; verifiedLabSignals?:string[]; reportedSignals?:string[];}
export interface ICIDraftReview {patientId:string;visitId:string;schema:'ici-d.v1';actions:DraftCue[];blocked:boolean;blockingReasons:string[];foodPriority:'protein'|'fiber'|'iron'|'none';foodPreferenceEligible:boolean;authorization:'draft_only';}
const routes:Record<string,Channel[]>={
 'ICIB-01':['diet','supplement','exercise'],'ICIB-02':['diet','supplement','food_alternatives'],'ICIB-03':['supplement','diet'],'ICIB-04':['supplement','diet'],'ICIB-05':['diet','supplement','food_alternatives','hydration'],'ICIB-06':['diet','supplement','sleep','exercise'],'ICIB-07':['diet','food_alternatives','exercise'],'ICIB-08':['diet','sleep','exercise','lifestyle'],'ICIB-09':['diet','exercise','lifestyle'],'ICIB-10':['diet','exercise'],'ICIB-11':['diet','supplement','food_alternatives'],'ICIB-12':['diet','supplement'],'ICIB-13':['diet','supplement','hydration','food_alternatives'],'ICIB-14':['diet','exercise','supplement'],'ICIB-15':['diet','food_alternatives'],'ICIB-16':['diet','supplement','exercise'],'ICIB-17':['diet','exercise','sleep','lifestyle'],'ICIB-18':['supplement','diet']};
const fnReviewRoutes:Record<string,Channel[]>={"FN03-01": ["diet", "supplement"], "FN03-02": ["diet", "exercise", "sleep"], "FN03-03": ["diet", "supplement"], "FN03-04": ["diet", "supplement", "sleep"], "FN03-05": ["diet", "supplement", "hydration"], "FN03-06": ["diet", "lifestyle"], "FN03-07": ["diet", "supplement", "hydration"], "FN03-08": ["diet", "hydration", "supplement"], "FN03-09": ["diet", "supplement"], "FN03-10": ["diet", "supplement", "food_alternatives"], "FN03-11": ["diet", "exercise", "lifestyle"], "FN03-12": ["diet", "exercise"], "FN03-13": ["diet", "supplement", "sleep"], "FN04-01": ["diet", "food_alternatives", "lifestyle"], "FN04-02": ["diet", "food_alternatives"], "FN04-03": ["diet", "supplement"], "FN04-04": ["diet", "hydration", "exercise"], "FN04-05": ["diet", "exercise", "supplement"], "FN04-06": ["diet", "sleep", "lifestyle"], "FN04-07": ["diet", "lifestyle"], "FN04-08": ["diet", "exercise", "lifestyle"], "FN04-09": ["supplement", "diet"], "FN04-10": ["diet", "food_alternatives"], "FN04-11": ["diet", "supplement", "exercise"], "FN04-12": ["diet", "exercise", "lifestyle"], "FN03-14": ["diet", "supplement", "hydration"], "FN03-15": ["diet", "exercise", "lifestyle"], "FN03-16": ["diet", "supplement"], "FN03-17": ["diet", "food_alternatives"], "FN03-18": ["diet", "exercise", "lifestyle"]};
const unique=<T>(a:readonly T[])=>Array.from(new Set(a));
export function qualifiedHypothesis(h:PlanningHypothesis):boolean{return h.clinicianDecision==='accepted'&&h.evidenceSupportLevel==='sufficient'&&new Set(h.supportingObservationIds).size>=2&&!h.contradictoryObservationIds.length&&!h.missingEvidence.some(m=>m.startsWith('Required observation:'));}
/** Bind a clinician decision to actual evidence values, not a stable hypothesis ID alone. */
export function hypothesisEvidenceSnapshot(h:PlanningHypothesis, observations:readonly ReviewObservation[]):string {
 const ids=unique([...h.supportingObservationIds,...h.contradictoryObservationIds]).sort();
 const values=observations.filter(o=>ids.includes(o.id)).map(o=>[o.id,o.patientId,o.visitId,o.category,o.sourceQuestionId||'',o.sourceLabMarker||'',o.observedValue,o.unit||'',o.date,o.dataSource,o.verificationStatus,o.severity||'',o.provenance||'',o.isMissing===true,[...(o.tags||[])].sort()]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return JSON.stringify({schema:'ici-cd.v1',hypothesisId:h.id,level:h.evidenceSupportLevel,support:[...h.supportingObservationIds].sort(),contradict:[...h.contradictoryObservationIds].sort(),missing:[...h.missingEvidence].sort(),values});
}
export function boundAcceptedIds(hypotheses:readonly PlanningHypothesis[],observations:readonly ReviewObservation[],approvals:readonly {targetId:string;targetType:string;decision:string;evidenceSnapshot:string}[]):string[]{return hypotheses.filter(h=>{
 if(!qualifiedHypothesis(h))return false;
 const ids=unique(h.supportingObservationIds);const rows=observations.filter(o=>ids.includes(o.id));
 if(rows.length!==ids.length||new Set(rows.map(o=>o.id)).size!==ids.length||!rows.every(evidenceUsable)||new Set(rows.map(o=>JSON.stringify([o.patientId,o.visitId]))).size!==1||new Set(rows.filter(o=>o.dataSource!=='calculated').map(independentSource)).size<2)return false;
 const decisions=approvals.filter(a=>a.targetType==='hypothesis'&&a.targetId===h.id);
 // Ambiguous or superseded acceptance must not unlock a draft.
 return decisions.length===1&&decisions[0].decision==='accepted'&&decisions[0].evidenceSnapshot===hypothesisEvidenceSnapshot(h,observations);
 }).map(h=>h.id);}
export function buildDraftReview(x:{patientId:string;visitId:string;links:readonly ICIClinicalLink[];hypotheses:readonly PlanningHypothesis[];blockingReasons:readonly string[];assessmentApproved:boolean;eligibleForFoodPreference:boolean;boundAcceptedIds?:readonly string[]}):ICIDraftReview {
 const actions:DraftCue[]=[];const seen=new Set<string>();
 for(const link of x.links){const channels=routes[link.ruleId]||fnReviewRoutes[link.ruleId]||(link.ruleId==='FN04-13'?['diet','food_alternatives','lifestyle'] as Channel[]:link.ruleId==='FN04-14'?['diet','supplement','exercise'] as Channel[]:undefined);if(!channels||seen.has(link.ruleId)||!link.uniqueSourceIds.length||link.authorization!=='review_only')continue;seen.add(link.ruleId);
 const linked=x.hypotheses.filter(h=>h.iciReviewRuleIds?.includes(link.ruleId));const conflicting=link.contradictory.length>0||linked.some(h=>h.contradictoryObservationIds.length>0||h.clinicianDecision==='rejected');
 const supported=!!routes[link.ruleId]&&x.assessmentApproved&&!conflicting&&!x.blockingReasons.length&&linked.some(h=>qualifiedHypothesis(h)&&x.boundAcceptedIds?.includes(h.id)&&link.uniqueSourceIds.every(id=>h.supportingObservationIds.includes(id)))&&link.supporting.some(e=>e.reliability==='verified')&&link.relationship!=='safety_review';
 actions.push({ruleId:link.ruleId,channels:[...channels],sourceIds:unique(link.uniqueSourceIds),hypothesisIds:linked.map(h=>h.id),review_en:link.review_en,review_bn:link.review_bn,reviewRequirements:[...link.reviewRequirements],sourceUrls:[...link.source_urls],state:supported?'supported_draft':'review_only',safetyReview:link.relationship==='safety_review',conflicting,verifiedLabSignals:unique(link.supporting.filter(e=>e.domain==='lab'&&e.reliability==='verified').flatMap(e=>e.signals.filter(s=>/^lab:[a-z0-9_]+:(?:low|high)$/.test(s)))),reportedSignals:unique(link.supporting.filter(e=>e.reliability==='reported').flatMap(e=>e.signals))});}
 const blockingReasons=unique(x.blockingReasons.filter(Boolean));const blocked=blockingReasons.length>0;
 // Only a narrow, ordinary-food tie preference after clinician review. No quantity or constraint changes.
 const safe=x.eligibleForFoodPreference&&x.assessmentApproved&&!blocked&&!actions.some(a=>a.safetyReview||a.conflicting);
 const has=(id:string)=>actions.some(a=>a.ruleId===id&&a.state==='supported_draft');
 return {patientId:x.patientId,visitId:x.visitId,schema:'ici-d.v1',actions,blocked,blockingReasons,foodPriority:safe&&has('ICIB-14')?'protein':safe&&has('ICIB-02')?'iron':safe&&has('ICIB-07')?'fiber':'none',foodPreferenceEligible:x.eligibleForFoodPreference,authorization:'draft_only'};
}
export function currentDraftReview(review:ICIDraftReview|undefined|null,patientId:string,visitId:string|undefined):ICIDraftReview|undefined{return review&&review.schema==='ici-d.v1'&&review.authorization==='draft_only'&&!!visitId&&review.patientId===patientId&&review.visitId===visitId?review:undefined;}
export function channelCues(review:ICIDraftReview|undefined,channel:Channel):DraftCue[]{return review?.actions.filter(a=>a.channels.includes(channel))||[];}
export function channelNotes(review:ICIDraftReview|undefined,channel:Channel,language:'en'|'bn'='en'):string[]{return channelCues(review,channel).map(a=>`${a.ruleId} — ${language==='bn'?a.review_bn:a.review_en}`);}
/** Reorder only known nutrient values inside the already GREEN candidate pool; unknown values retain their slots. */
export function rankGreenDraftCandidates<T extends {per_100g:{protein_g:number|null;fiber_g:number|null};micronutrients?:{iron_mg?:number|null};review_status?:string;raw_vs_cooked_state?:string;nutrient_provenance?:{baseline_source:string;supplemented_fields?:string[]}}>(foods:readonly T[],review:ICIDraftReview|undefined):T[]{
 const priority=review?.blocked?'none':review?.foodPriority;if(!priority||priority==='none')return [...foods];const key=priority==='protein'?'protein_g':priority==='fiber'?'fiber_g':'iron_mg';
 const value=(f:T)=>key==='iron_mg'?f.micronutrients?.iron_mg:f.per_100g[key];
 const valid=(f:T)=>{const n=value(f);return ['central_reviewed','verified_legacy'].includes(f.review_status||'')&&f.raw_vs_cooked_state==='raw'&&Boolean(f.nutrient_provenance?.baseline_source)&&!f.nutrient_provenance?.supplemented_fields?.some(k=>k===key||k.endsWith('.'+key))&&typeof n==='number'&&Number.isFinite(n)&&n>=0;};
 const ranked=foods.filter(valid).sort((a,b)=>value(b)!-value(a)!);let i=0;return foods.map(f=>valid(f)?ranked[i++]:f);
}
/** FN06: only direct verified low marker signals from non-conflicting current draft review.
 * No threshold, diagnosis, brand, dose or clinical authorization is added here. */
export function fn06VerifiedNutrientReview(review:ICIDraftReview|undefined):string[]{
 if(!review||review.blocked||review.authorization!=='draft_only')return [];
 // A high observation for the same marker is contradictory even when another rule contains a low observation.
 const allSignals=review.actions.flatMap(a=>a.verifiedLabSignals||[]);
 const high=new Set(allSignals.filter(s=>s.endsWith(':high')).map(s=>s.slice(0,-5)));
 if(review.actions.some(a=>a.conflicting&&a.channels.includes('supplement')))return [];
 return unique(review.actions.filter(a=>a.channels.includes('supplement')&&!a.conflicting&&!a.safetyReview).flatMap(a=>a.verifiedLabSignals||[]).filter(s=>/^lab:(vitamin_b12|magnesium|ferritin|folate|vitamin_d3|zinc):low$/.test(s)&&!high.has(s.slice(0,-4)))).sort();
}
export function fn06ReportedSignals(review:ICIDraftReview|undefined):string[]{return unique((review?.actions||[]).flatMap(a=>a.reportedSignals||[]));}

export function supplementDraftNeedsReview(review:ICIDraftReview|undefined):boolean{return Boolean(review&&(review.blocked||channelCues(review,'supplement').length));}
export function protocolExerciseReview(review:ICIDraftReview|undefined):boolean{return Boolean(review&&(review.blocked||channelCues(review,'exercise').some(a=>a.safetyReview||a.conflicting)));}

export function refreshDraftReview(review:ICIDraftReview|undefined,links:readonly ICIClinicalLink[],hypotheses:readonly PlanningHypothesis[],observations:readonly ReviewObservation[],approvals:readonly {targetId:string;targetType:string;decision:string;evidenceSnapshot:string}[],approved:boolean):ICIDraftReview|undefined{
 if(!review)return undefined;return buildDraftReview({patientId:review.patientId,visitId:review.visitId,links,hypotheses,blockingReasons:review.blockingReasons,assessmentApproved:approved,eligibleForFoodPreference:review.foodPreferenceEligible,boundAcceptedIds:boundAcceptedIds(hypotheses,observations,approvals)});
}
