/** R19/U43 + R20/U47-U50: advisory projection of the existing assessment.
 * No disease diagnosis, therapeutic limits, medication changes, or approval.
 * The native functional_answers store remains authoritative. */
export const R1920_REGISTRY_VERSION = 'r1920.v1' as const;
export type Lang = 'en' | 'bn';
export type Labels = Readonly<{ en: string; bn: string }>;
export type QuestionOption = Labels & { value: string };
export type AnswerMap = Readonly<Record<string, unknown>>;
export interface PatientContext {
  id: string; population_group?: string; selected_conditions?: readonly string[];
  confirmed_conditions?: readonly string[]; shift_worker?: boolean;
}
export type SpecialtyId = 'metabolic'|'renal'|'cardio'|'gi'|'reproductive'|'maternal'|'pediatric'|'oncology'|'malnutrition'|'geriatric'|'sports'|'anemia'|'complex';
export interface Specialty { id: SpecialtyId; title: Labels; conditions: readonly string[]; pathways: readonly string[]; populations: readonly string[]; review: Labels }
const L = (en: string, bn: string): Labels => ({en,bn});
const O = (value:string,en:string,bn:string): QuestionOption => ({value,en,bn});
const yn = [O('yes','Yes','হ্যাঁ'), O('no','No','না'), O('unknown','Not known','জানা নেই'), O('declined','Prefer not to answer','উত্তর দিতে অনিচ্ছুক')];
export const SPECIALTIES: readonly Specialty[] = [
  {id:'metabolic',title:L('Diabetes & metabolic nutrition','ডায়াবেটিস ও মেটাবলিক পুষ্টি'),conditions:['t2d_ir','lada_early_pancreatic','metabolic_syndrome','fatty_liver','hypothyroid'],pathways:['metabolic_endocrine'],populations:[],review:L('Review the existing medication reconciliation, glucose observations, meal carbohydrate authorization and actual eating schedule. Do not infer new targets.','বিদ্যমান ওষুধ, গ্লুকোজ পর্যবেক্ষণ, অনুমোদিত কার্বোহাইড্রেট সীমা ও খাবারের সময় যাচাই করুন।')},
  {id:'renal',title:L('Renal & electrolyte nutrition','কিডনি ও ইলেক্ট্রোলাইট পুষ্টি'),conditions:['ckd_stage_1_3b','hypertension_ckd','nephrolithiasis_hyperoxaluria'],pathways:['renal_electrolyte'],populations:['renal'],review:L('Use the documented renal stage, dialysis status, laboratory trends, fluid order and authorized nutrient ranges. No blanket potassium or protein restriction.','কিডনির স্টেজ, ডায়ালাইসিস, ল্যাব ও অনুমোদিত পুষ্টি-তরল সীমা যাচাই করুন। সবার জন্য একই সীমা নয়।')},
  {id:'cardio',title:L('Cardiovascular nutrition','হৃদ্‌রোগ ও রক্তচাপের পুষ্টি'),conditions:['hypertension_ckd','dyslipidemia_atherosclerosis'],pathways:['cardiovascular'],populations:[],review:L('Review documented BP, lipid status, fluid/sodium orders and fat-quality data. Distinguish measured and estimated exposure.','রক্তচাপ, লিপিড, তরল-সোডিয়ামের নির্দেশ ও ফ্যাটের গুণমান যাচাই করুন।')},
  {id:'gi',title:L('Gastrointestinal nutrition','পরিপাকতন্ত্রের পুষ্টি'),conditions:['gut_dysbiosis','sibo_microbial_overgrowth','gerd_reflux_esophagitis','ibd_mucosal_inflammation','celiac_gluten_sensitivity'],pathways:['gastrointestinal_hepatobiliary'],populations:[],review:L('Review diagnosis, food tolerance, existing restrictions and adequacy. Avoid automatic elimination diets or microbiome diagnoses.','রোগনির্ণয়, খাবার সহ্যক্ষমতা, বিদ্যমান বর্জন ও পুষ্টি পর্যাপ্ততা যাচাই করুন।')},
  {id:'reproductive',title:L('Reproductive & hormonal nutrition','প্রজনন ও হরমোন-সম্পর্কিত পুষ্টি'),conditions:['pcos'],pathways:['reproductive_hormonal'],populations:[],review:L('Review reproductive plans, existing laboratory and medication context; coordinate with the treating team.','প্রজনন পরিকল্পনা, ল্যাব ও ওষুধের তথ্য চিকিৎসা দলের সঙ্গে যাচাই করুন।')},
  {id:'maternal',title:L('Maternal nutrition','মাতৃ পুষ্টি'),conditions:[],pathways:[],populations:['pregnancy','lactation'],review:L('Use existing gestation/lactation assessment and population-specific references; no automatic fasting or supplement dosing.','বিদ্যমান গর্ভকাল/স্তন্যদান মূল্যায়ন ও জনসংখ্যাভিত্তিক চাহিদা ব্যবহার করুন।')},
  {id:'pediatric',title:L('Pediatric & adolescent nutrition','শিশু ও কিশোর পুষ্টি'),conditions:[],pathways:[],populations:['pediatric','adolescent'],review:L('Review growth measurements, age-appropriate feeding and caregiver context. Do not apply adult targets or diagnose growth faltering from a single observation.','বৃদ্ধির পরিমাপ, বয়সোপযোগী খাবার ও অভিভাবকের তথ্য যাচাই করুন।')},
  {id:'oncology',title:L('Oncology nutrition','ক্যান্সার পুষ্টি'),conditions:[],pathways:['oncology'],populations:['oncology'],review:L('Review treatment status, symptoms limiting intake, food safety and medical-team instructions.','চিকিৎসার অবস্থা, খাবার গ্রহণে বাধা ও চিকিৎসা দলের নির্দেশ যাচাই করুন।')},
  {id:'malnutrition',title:L('Malnutrition & recovery','অপুষ্টি ও পুনরুদ্ধার'),conditions:[],pathways:['underweight_malnutrition','surgical_postoperative'],populations:['malnutrition_risk'],review:L('Review weight trajectory, intake, refeeding risk and clinical feeding authorization. No automatic rapid feeding.','ওজনের পরিবর্তন, গ্রহণ, রিফিডিং ঝুঁকি ও অনুমোদিত ফিডিং যাচাই করুন।')},
  {id:'geriatric',title:L('Geriatric nutrition','প্রবীণ পুষ্টি'),conditions:[],pathways:[],populations:['geriatric'],review:L('Review functional ability, dentition, swallowing assessment, medication list and individualized nutrient adequacy.','চলাফেরা, দাঁত, গিলতে পারা, ওষুধ ও ব্যক্তিগত পুষ্টি চাহিদা যাচাই করুন।')},
  {id:'anemia',title:L('Anemia / documented deficiency review','অ্যানিমিয়া / নথিভুক্ত ঘাটতি'),conditions:['iron_deficiency_anemia','anemia','vitamin_b12_deficiency','iron deficiency anemia','anaemia'],pathways:[],populations:[],review:L('Review verified laboratory interpretation and cause. Low hemoglobin alone does not confirm iron deficiency.','ল্যাবের যাচাইকৃত ব্যাখ্যা ও কারণ দেখুন। শুধু হিমোগ্লোবিন কম হলেই আয়রন ঘাটতি নিশ্চিত নয়।')},
  {id:'sports',title:L('Sports & training nutrition','ক্রীড়া ও প্রশিক্ষণ পুষ্টি'),conditions:[],pathways:[],populations:[],review:L('Review actual training schedule, recovery, intake and verified nutrient data; no automatic supplement or performance claims.','প্রশিক্ষণের সময়, পুনরুদ্ধার, খাদ্যগ্রহণ ও যাচাইকৃত পুষ্টি তথ্য দেখুন।')},
  {id:'complex',title:L('Complex / specialist care coordination','জটিল রোগ ও বিশেষজ্ঞ সমন্বয়'),conditions:[],pathways:['critical_care_specialized_feeding','feeding_swallowing_rehabilitation','mental_health_neuropsychiatric','neurological_neurodevelopmental','other_multimorbidity','musculoskeletal_bone','dermatological_skin','autoimmune_inflammatory'],populations:[],review:L('Review authorized route, specialist instructions, clinical safety gates and support needs. Do not initiate specialized feeding.','অনুমোদিত ফিডিং রুট, বিশেষজ্ঞ নির্দেশ, নিরাপত্তা ও সহায়তার প্রয়োজন যাচাই করুন।')},
];
export interface Question { id:string; stage:'specialty'|'behaviour'; title:Labels; options:readonly QuestionOption[]; specialty?:SpecialtyId; parent?:{id:string;values:readonly string[]}; }
function q(id:string, stage:Question['stage'], en:string,bn:string,options:readonly QuestionOption[]=yn,specialty?:SpecialtyId,parent?:Question['parent']):Question {return {id,stage,title:L(en,bn),options,specialty,parent};}
export const QUESTIONS:readonly Question[] = [
 q('r19_sports_context','specialty','Does the patient have a regular structured training programme?','নিয়মিত পরিকল্পিত খেলাধুলা বা প্রশিক্ষণ আছে কি?'),
 q('r19_anemia_review_requested','specialty','Is review of a previously documented anemia or nutrient deficiency requested?','আগে নথিভুক্ত অ্যানিমিয়া বা পুষ্টির ঘাটতি পর্যালোচনা প্রয়োজন কি?'),
 q('r19_metabolic_monitoring_access','specialty','Can the patient access the glucose monitoring recommended by the treating team?','চিকিৎসা দলের নির্দেশিত গ্লুকোজ পর্যবেক্ষণের সুবিধা আছে কি?',yn,'metabolic'),
 q('r19_metabolic_meal_coordination','specialty','Is coordination of actual meal timing with the prescribed regimen difficult?','ওষুধের নির্ধারিত ব্যবস্থার সঙ্গে খাবারের সময় মিলাতে অসুবিধা হয় কি?',yn,'metabolic'),
 q('r19_renal_team_plan_available','specialty','Is a current renal-team nutrition or fluid order available for review?','কিডনি চিকিৎসা দলের বর্তমান পুষ্টি বা তরলের নির্দেশ পাওয়া যায় কি?',yn,'renal'),
 q('r19_renal_cooking_access','specialty','Can the patient follow any already-prescribed renal preparation method at home?','আগে নির্দেশিত কিডনি-উপযোগী রান্নার পদ্ধতি বাড়িতে মানা সম্ভব কি?',yn,'renal'),
 q('r19_cardio_packaged_label_access','specialty','Can the patient read sodium/fat labels when packaged food is used?','প্যাকেটজাত খাবার খেলে সোডিয়াম ও ফ্যাটের লেবেল পড়তে পারেন কি?',yn,'cardio'),
 q('r19_cardio_shared_meals','specialty','Is the existing clinician-approved meal guidance feasible with shared family meals?','বিদ্যমান অনুমোদিত খাদ্য নির্দেশ পরিবারে একসঙ্গে খাওয়ার সঙ্গে মানানসই কি?',yn,'cardio'),
 q('r19_gi_restriction_supervised','specialty','If foods have been excluded, was the restriction reviewed by a qualified clinician?','খাবার বাদ দেওয়া হলে তা কি যোগ্য চিকিৎসক বা পুষ্টিবিদ যাচাই করেছেন?',yn,'gi'),
 q('r19_gi_reintroduction_review','specialty','Is a clinician-guided food reintroduction review needed?','পুষ্টিবিদের তত্ত্বাবধানে খাবার পুনরায় চালুর পর্যালোচনা প্রয়োজন কি?',yn,'gi'),
 q('r19_reproductive_planning','specialty','Is pregnancy planning or fertility treatment relevant to this visit?','এই ভিজিটে গর্ভধারণের পরিকল্পনা বা প্রজনন চিকিৎসা প্রাসঙ্গিক কি?',yn,'reproductive'),
 q('r19_maternal_team_review','specialty','Is the current maternal supplement list available for reconciliation?','মাতৃকালীন সাপ্লিমেন্টের বর্তমান তালিকা যাচাইয়ের জন্য পাওয়া যায় কি?',yn,'maternal'),
 q('r19_pediatric_growth_record','specialty','Is a recent serial growth record available?','সাম্প্রতিক ধারাবাহিক বৃদ্ধির রেকর্ড আছে কি?',yn,'pediatric'),
 q('r19_pediatric_caregiver_support','specialty','Can the caregiver implement the reviewed feeding plan?','অভিভাবক যাচাইকৃত খাওয়ানোর পরিকল্পনা বাস্তবায়ন করতে পারবেন কি?',yn,'pediatric'),
 q('r19_oncology_team_instructions','specialty','Are current oncology-team food safety instructions available?','ক্যান্সার চিকিৎসা দলের বর্তমান খাদ্য নিরাপত্তা নির্দেশ পাওয়া যায় কি?',yn,'oncology'),
 q('r19_recovery_support','specialty','Is help available for meal preparation during recovery?','সুস্থতার সময় খাবার তৈরিতে সাহায্য পাওয়া যায় কি?',yn,'malnutrition'),
 q('r19_geriatric_meal_assistance','specialty','Does the patient need assistance with shopping or preparing meals?','বাজার বা খাবার তৈরিতে সাহায্য প্রয়োজন কি?',yn,'geriatric'),
 q('r19_anemia_cause_documented','specialty','Is the cause of the documented deficiency available in the clinical record?','নথিভুক্ত ঘাটতির কারণ ক্লিনিক্যাল রেকর্ডে আছে কি?',yn,'anemia'),
 q('r19_sports_training_pattern','specialty','What is the main training pattern?','প্রধান প্রশিক্ষণের ধরন কী?', [O('endurance','Endurance','সহনশীলতা'),O('strength','Resistance / strength','শক্তি'),O('mixed','Mixed','মিশ্র'),O('unknown','Unknown','জানা নেই')],'sports'),
 q('r19_sports_training_meals','specialty','Is it difficult to access food around training?','প্রশিক্ষণের সময়ের আশপাশে খাবার পেতে অসুবিধা হয় কি?',yn,'sports'),
 q('r19_complex_team_order','specialty','Are relevant specialist feeding and care instructions available?','প্রাসঙ্গিক বিশেষজ্ঞ ফিডিং ও পরিচর্যার নির্দেশ আছে কি?',yn,'complex'),
 q('r20_food_access_worry','behaviour','In the past 30 days, was there concern that household food would run out because of insufficient resources?','গত ৩০ দিনে সামর্থ্যের অভাবে পরিবারের খাবার ফুরিয়ে যাওয়ার আশঙ্কা ছিল কি?'),
 q('r20_food_access_reduced','behaviour','In the past 30 days, did insufficient resources reduce the amount or variety of food available?','গত ৩০ দিনে সামর্থ্যের অভাবে খাবারের পরিমাণ বা বৈচিত্র্য কমেছে কি?'),
 q('r20_primary_barrier','behaviour','Which barrier matters most for the next plan?','পরবর্তী পরিকল্পনায় সবচেয়ে বড় বাধা কোনটি?', [O('cost','Cost','খরচ'),O('time','Time to prepare','প্রস্তুতির সময়'),O('access','Food availability','খাবারের প্রাপ্যতা'),O('family','Family meals','পারিবারিক খাবার'),O('hunger','Hunger / satisfaction','ক্ষুধা / তৃপ্তি'),O('tolerance','Food tolerance','খাবার সহ্যক্ষমতা'),O('work','Work schedule','কাজের সময়'),O('complexity','Too many instructions','অতিরিক্ত নির্দেশ'),O('none','No barrier reported','কোনো বাধা জানাননি'),O('unknown','Not yet assessed','জানা নেই')]),
 q('r20_kitchen','behaviour','What cooking facilities are available?','রান্নার কী সুবিধা রয়েছে?', [O('full_kitchen','Full kitchen','সম্পূর্ণ রান্নাঘর'),O('limited_stove','Limited stove','সীমিত চুলা'),O('shared_hostel','Shared kitchen / hostel','যৌথ রান্নাঘর / হোস্টেল'),O('no_kitchen','No kitchen','রান্নাঘর নেই'),O('unknown','Unknown','জানা নেই')]),
 q('r20_storage','behaviour','Can food be safely stored/refrigerated as needed?','প্রয়োজন অনুযায়ী খাবার নিরাপদে সংরক্ষণ বা ফ্রিজে রাখা যায় কি?'),
 q('r20_prep_time','behaviour','Typical maximum time available to prepare a meal?','এক বেলার খাবার প্রস্তুতির জন্য সাধারণত সর্বোচ্চ কত সময় আছে?', [O('15','15 min','১৫ মিনিট'),O('30','30 min','৩০ মিনিট'),O('60','60 min','৬০ মিনিট'),O('unknown','Not known','জানা নেই')]),
 q('r20_work_food','behaviour','Can the patient take or obtain meals during work/study?','কাজ বা পড়াশোনার সময় খাবার নিয়ে যাওয়া বা পাওয়া সম্ভব কি?'),
 q('r20_family_support','behaviour','Can the household support the agreed plan?','পরিবার সম্মত পরিকল্পনায় সহায়তা করতে পারবে কি?'),
 q('r20_routine','behaviour','Which routine should the clinician discuss for meal timing?','খাবারের সময় নির্ধারণে কোন রুটিন আলোচনা করা উচিত?', [O('regular_daytime','Daytime','দিনের রুটিন'),O('night_shift','Night shift','রাতের শিফট'),O('variable_schedule','Variable schedule','পরিবর্তনশীল সময়'),O('student','Student','শিক্ষার্থী'),O('older_adult','Older adult routine','প্রবীণদের রুটিন'),O('unknown','Unknown','জানা নেই')]),
 q('r20_patient_priority','behaviour','Which trade-off does the patient prefer among clinically acceptable options?','ক্লিনিক্যালি গ্রহণযোগ্য বিকল্পের মধ্যে রোগীর পছন্দ কোনটি?', [O('clinical_priority','Closer to nutrition targets','পুষ্টির লক্ষ্যের কাছাকাছি'),O('budget_priority','Lower cost','কম খরচ'),O('adherence_priority','Familiar and practical meals','পরিচিত ও বাস্তবসম্মত খাবার'),O('unknown','Discuss later','পরে আলোচনা')]),
 q('r20_shared_decision_status','behaviour','Have the practical trade-offs been discussed with the patient or caregiver?','রোগী বা অভিভাবকের সঙ্গে বাস্তব সুবিধা-অসুবিধা আলোচনা হয়েছে কি?'),
 q('r20_readiness','behaviour','How much change feels realistic at this visit?','এই ভিজিটে কতটুকু পরিবর্তন বাস্তবসম্মত মনে হয়?', [O('one_change','One small change','একটি ছোট পরিবর্তন'),O('few_changes','A few changes','কয়েকটি পরিবর্তন'),O('discuss','Discuss options first','আগে বিকল্প আলোচনা'),O('unknown','Unknown','জানা নেই')]),
 q('r20_barrier_cost_detail','behaviour','Is the food budget predictable over the next week?','আগামী সপ্তাহে খাবারের বাজেট অনুমানযোগ্য কি?',yn,undefined,{id:'r20_primary_barrier',values:['cost','access']}),
 q('r20_barrier_work_detail','behaviour','Are meal breaks reliably available?','নিয়মিত খাবারের বিরতি পাওয়া যায় কি?',yn,undefined,{id:'r20_primary_barrier',values:['work','time']}),
];
export function activeSpecialties(patient:PatientContext,pathways:readonly string[]=[],answers:AnswerMap={}):Specialty[]{
 const cond = new Set([...(patient.selected_conditions||[]),...(patient.confirmed_conditions||[])].map(v=>String(v).toLowerCase().trim()));
 const paths = new Set(pathways);
 return SPECIALTIES.filter(s=>s.conditions.some(c=>cond.has(c))||s.pathways.some(p=>paths.has(p))||s.populations.includes(patient.population_group||'')||(s.id==='sports'&&answers.r19_sports_context==='yes')||(s.id==='anemia'&&answers.r19_anemia_review_requested==='yes'));
}
export function visibleQuestions(patient:PatientContext,pathways:readonly string[],answers:AnswerMap,stage?:Question['stage']):Question[]{
 const active=new Set(activeSpecialties(patient,pathways,answers).map(s=>s.id));
 const seen=new Set<string>();
 return QUESTIONS.filter(q=>{if(seen.has(q.id)|| (stage&&q.stage!==stage)|| (q.specialty&&!active.has(q.specialty))|| (q.parent&&!q.parent.values.includes(String(answers[q.parent.id]??''))))return false;seen.add(q.id);return true;});
}
export function acceptedAnswer(q:Question,value:unknown):string|undefined { return typeof value==='string'&&q.options.some(o=>o.value===value)?value:undefined; }
export interface R1920Summary { specialties:Specialty[]; answers:Record<string,string>; answered:number; total:number; unresolved:string[]; foodAccess:'reported_barrier'|'no_barrier_reported'|'unknown'; barriers:string[]; actions:Labels[]; }
const ACTIONS:Record<string,Labels>={cost:L('Review the existing R9 budget and lower-cost clinically suitable alternatives.','বিদ্যমান R9 বাজেট ও সাশ্রয়ী নিরাপদ বিকল্প যাচাই করুন।'),time:L('Discuss fewer preparation steps and a practical cooking plan.','সহজ রান্না ও কম প্রস্তুতির পরিকল্পনা আলোচনা করুন।'),access:L('Check actual local availability and substitute only after safety review.','স্থানীয় প্রাপ্যতা যাচাই করে নিরাপত্তা পর্যালোচনার পর বিকল্প দিন।'),family:L('Discuss shared family meals using the R9 Family Kitchen.','R9 Family Kitchen ব্যবহার করে পরিবারের খাবার আলোচনা করুন।'),hunger:L('Review adequacy and satiety with the nutritionist; do not add restrictions automatically.','পুষ্টি পর্যাপ্ততা ও তৃপ্তি যাচাই করুন; নিজে থেকে নিষেধাজ্ঞা বাড়াবেন না।'),tolerance:L('Review tolerance and avoid unsupported exclusions.','সহ্যক্ষমতা যাচাই করুন; অপ্রমাণিত বর্জন নয়।'),work:L('Review actual breaks and medication-compatible meal timing in R18.','বাস্তব বিরতি ও ওষুধের সঙ্গে সামঞ্জস্যপূর্ণ খাবারের সময় R18-এ দেখুন।'),complexity:L('Use R18 minimum-effective-intervention review to simplify nonessential steps.','R18 ব্যবহার করে অপ্রয়োজনীয় নির্দেশ সরল করার বিষয়টি পর্যালোচনা করুন।')};
export function summarizeR1920(patient:PatientContext,pathways:readonly string[],raw:AnswerMap):R1920Summary{
 const questions=visibleQuestions(patient,pathways,raw), answers:Record<string,string>={};
 for(const q of questions){const v=acceptedAnswer(q,raw[q.id]);if(v!==undefined)answers[q.id]=v;}
 const food=[answers.r20_food_access_worry,answers.r20_food_access_reduced];
 const foodAccess=food.includes('yes')?'reported_barrier':food.every(x=>x==='no')?'no_barrier_reported':'unknown';
 const barriers=new Set<string>();const p=answers.r20_primary_barrier;if(p&&p in ACTIONS)barriers.add(p);
 if(foodAccess==='reported_barrier')barriers.add('access');
 if(answers.r20_work_food==='no')barriers.add('work');
 if(answers.r20_family_support==='no')barriers.add('family');
 if(answers.r20_kitchen==='no_kitchen'||answers.r20_kitchen==='limited_stove')barriers.add('time');
 if(answers.r20_readiness==='one_change')barriers.add('complexity');
 return {specialties:activeSpecialties(patient,pathways,answers),answers,answered:Object.keys(answers).length,total:questions.length,unresolved:questions.filter(q=>!answers[q.id]||['unknown','declined'].includes(answers[q.id])).map(q=>q.id),foodAccess,barriers:[...barriers],actions:[...barriers].map(b=>ACTIONS[b])};
}
export interface AssessmentSource { patient_id:string; visit_id:string; assessment_id:string; functional_answers:AnswerMap; }
export type CandidatePreference='clinical_priority'|'budget_priority'|'adherence_priority';
export type Routine='regular_daytime'|'night_shift'|'variable_schedule'|'student'|'older_adult';
export interface R1920Handover {
 disease_specific_observations:string[]; food_insecurity_risk:'unknown'; adherence_barriers:string[];
 cooking_facilities?:'full_kitchen'|'limited_stove'|'shared_hostel'|'no_kitchen'|'unknown'; work_environment?:string;
 household_food_availability_notes?:string; shared_decision_status?:'yes'|'no'|'unknown'|'declined';
 preparation_time_limit_minutes:number|null; shared_decision_preferences:string[];
 food_access_screen:R1920Summary['foodAccess']; preferred_candidate_profile?:CandidatePreference;
 preferred_routine?:Routine; assessment_source_id:string; active_specialties:SpecialtyId[];
 practical_review_notes:string[]; registry_version:typeof R1920_REGISTRY_VERSION;
}
export function buildR1920Handover(patient:PatientContext,visitId:string,pathways:readonly string[],assessment:AssessmentSource|null|undefined):R1920Handover|undefined{
 if(!assessment||!patient.id||!visitId||assessment.patient_id!==patient.id||assessment.visit_id!==visitId||!assessment.assessment_id||!assessment.functional_answers)return undefined;
 const s=summarizeR1920(patient,pathways,assessment.functional_answers),a=s.answers;
 if(!s.answered)return undefined;
 const k=a.r20_kitchen;const p=a.r20_patient_priority;const r=a.r20_routine;
 return {registry_version:R1920_REGISTRY_VERSION,disease_specific_observations:Object.entries(a).filter(([k])=>k.startsWith('r19_')).map(([k,v])=>`${k}:${v}`),food_insecurity_risk:'unknown',adherence_barriers:s.barriers,cooking_facilities:k==='full_kitchen'||k==='limited_stove'||k==='shared_hostel'||k==='no_kitchen'?k:'unknown',work_environment:a.r20_work_food==='no'?'meal_access_difficulty':a.r20_work_food==='yes'?'meal_access_reported':undefined,household_food_availability_notes:s.foodAccess==='reported_barrier'?'Resource-related food access concern reported':undefined,shared_decision_status:a.r20_shared_decision_status==='yes'||a.r20_shared_decision_status==='no'||a.r20_shared_decision_status==='unknown'||a.r20_shared_decision_status==='declined'?a.r20_shared_decision_status:undefined,preparation_time_limit_minutes:['15','30','60'].includes(a.r20_prep_time)?Number(a.r20_prep_time):null,shared_decision_preferences:p&&p!=='unknown'?[`candidate_preference:${p}`]:[],food_access_screen:s.foodAccess,preferred_candidate_profile:p==='clinical_priority'||p==='budget_priority'||p==='adherence_priority'?p:undefined,preferred_routine:r==='regular_daytime'||r==='night_shift'||r==='variable_schedule'||r==='student'||r==='older_adult'?r:undefined,assessment_source_id:assessment.assessment_id,active_specialties:s.specialties.map(x=>x.id),practical_review_notes:s.actions.map(x=>x.en)};
}
/** Exact, deterministic context signature for advisory inputs. Not an authentication primitive. */
export function appendR1920Context(base:string,inputs:unknown):string { return inputs===undefined?base:`${base}|r1920:${JSON.stringify(inputs)}`; }
