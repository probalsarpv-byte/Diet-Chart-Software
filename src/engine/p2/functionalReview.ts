import type { PatientProfile } from '../../types';
import type { ClinicalRedFlag } from './types';

type Answers = Readonly<Record<string, unknown>>;
const yes = (v:unknown) => v === true || v === 'yes';
const normalize = (v:string) => v.trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');

/**
 * Review prompts only. Do not infer a diagnosis, food restriction, target,
 * treatment, or confirmed evidence from questionnaire answers or free text.
 * Input is scoped to the current assessment by runP2Analysis.
 */
export function functionalIntakeReview(p:PatientProfile, a:Answers):string[] {
  const labels = new Set((Array.isArray(p.confirmed_conditions) ? p.confirmed_conditions : [])
    .filter(v=>typeof v==='string').map(normalize));
  const has = (...names:string[]) => names.some(n=>labels.has(n));
  const notes = new Set<string>();
  const review = (text:string) => notes.add('Functional review: '+text);
  if (yes(a.orthostatic_dizziness) || yes(a.cardio_lightheaded_rapid_standing))
    review('Check postural symptoms against meal, fluid and medication timing; verify existing limits.');
  if (has('gastroparesis') || yes(a.early_satiety))
    review('Review meal tolerance, early fullness and intake timing alongside medication history.');
  if (yes(a.pregnancy_possible) || yes(a.r19_reproductive_planning))
    review('Clarify pregnancy status and preconception goals before individualizing nutrition.');
  if (has('obstructive sleep apnea','sleep apnea') || yes(a.snoring_apnea_gasping))
    review('Explore sleep quality, breathing concerns and the effect of sleep timing on meals.');
  if (has('bariatric surgery','gastric bypass') ||
      (Array.isArray(a.surgical_history_past) && a.surgical_history_past.includes('bariatric_gastric')))
    review('Verify bariatric surgery stage, current care plan and meal tolerance.');
  if (has('gallbladder disease','cholelithiasis') || yes(a.fat_meal_trigger))
    review('Clarify fat tolerance and symptom timing rather than assuming a food exclusion.');
  if (yes(a.food_safety_concern))
    review('Review food safety, preparation and storage practices in the current life stage.');
  if (has('hemodialysis','haemodialysis') ||
      a.renal_dialysis_status==='hemodialysis_twice_weekly' || a.renal_dialysis_status==='hemodialysis_thrice_weekly')
    review('Reconcile dialysis schedule and meal timing with the renal team plan.');
  if (has('peritoneal dialysis') || a.renal_dialysis_status==='peritoneal_dialysis')
    review('Verify dialysate exposure and its documented contribution with the renal team.');
  if (has('renal transplant','kidney transplant'))
    review('Reconcile transplant medication details and food interactions with the treating team.');
  if (has('acute kidney injury','aki'))
    review('Verify acute kidney status, lab timing and current care plan before using chronic targets.');
  if (has('ostomy','colostomy','ileostomy','colorectal cancer ostomy'))
    review('Assess ostomy output, measured fluid losses and intake; confirm the care plan.');
  if (has('gastrectomy','post gastrectomy','gastric cancer post gastrectomy'))
    review('Check postoperative meal tolerance, texture clearance and intake history.');
  if (yes(a.mouth_pain) || yes(a.oncology_mucositis_mouth_sores))
    review('Review oral pain, texture tolerance and swallowing clearance before planning meals.');
  // Prompt for a risk assessment, not a diagnosis or feeding prescription.
  // NICE CG32 §1.4.5–8: https://www.nice.org.uk/guidance/cg32/chapter/Recommendations
  if (yes(a.underweight_refeeding_edema_risk) ||
      (typeof a.very_low_intake_days==='number' && Number.isFinite(a.very_low_intake_days) && a.very_low_intake_days>5))
    review('Assess refeeding risk, intake duration, weight history and electrolyte evidence with the care team.');
  if (yes(a.r19_sports_context) || yes(a.r19_sports_training_meals) ||
      (typeof a.training_days==='string' && /^(mon|tue|wed|thu|fri|sat|sun)(_(mon|tue|wed|thu|fri|sat|sun))*$/.test(a.training_days)))
    review('Compare training and rest day routines, meal access and timing.');
  return Array.from(notes);
}

// CDC HEAR HER warning signs and severe BP: immediate review, not a diagnosis.
// https://www.cdc.gov/hearher/maternal-warning-signs/index.html
// https://www.cdc.gov/high-blood-pressure/about/high-blood-pressure-during-pregnancy.html
export function pregnancySafetyFlag(p:PatientProfile,a:Answers):ClinicalRedFlag | undefined {
  if (p.population_group !== 'pregnancy') return;
  const {systolic_bp:s,diastolic_bp:d}=p.vitals||{};
  const high=(typeof s==='number' && Number.isFinite(s) && s>=160) ||
             (typeof d==='number' && Number.isFinite(d) && d>=110);
  if (!high && !yes(a.severe_headache) && !yes(a.visual_changes)) return;
  return {
    id:'rf_pregnancy_urgent_review', urgency:'immediate',
    title_en:high?'Pregnancy: severe blood pressure reading':'Pregnancy: urgent warning symptoms',
    title_bn:high?'গর্ভাবস্থায় অত্যধিক রক্তচাপ':'গর্ভাবস্থায় জরুরি সতর্কসংকেত',
    triggeringObservationIds:[],
    recommendedAction_en:'Seek immediate obstetric medical evaluation. Hold automatic nutrition intervention.',
    recommendedAction_bn:'এখনই জরুরি প্রসূতি চিকিৎসা নিন। স্বয়ংক্রিয় পুষ্টি পরিকল্পনা স্থগিত রাখুন।',
    blocksAutoIntervention:true, requiresClinicianReview:true
  };
}
