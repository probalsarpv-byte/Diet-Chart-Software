/**
 * SHUDDHO Clinical Functional Nutrition Platform
 * Phase R4: Deterministic Personalized Hydration Engine
 * 
 * Manages daily fluid prescriptions with strict clinical safety gates:
 * - Weight and activity-adjusted baseline physiological water requirements
 * - Authoritative fluid restriction gates for CKD 4/5, dialysis, CHF, and ascites
 * - Temporal distribution across waking, pre-meal, between meals, and bedtime
 * - Meal-related digestive acid preservation (avoiding excessive liquid during meals)
 * - Conflict detection when scheduled fluids exceed clinician-prescribed restrictions
 */

import { PatientProfile } from '@/types';
import { HydrationProtocol, HydrationEvent, FN07FluidCategory, FN07FluidLedger } from '@/types/r4Protocol';
import { reconcileFluidCeilings } from './clinicalCorrection/ca0203Safety';
import { buildR5PopulationProfile } from './r5PopulationEngine';

/** FN07: bounded arithmetic for a draft weekly total-fluid ledger. No g→mL inference. */
export const FN07_FLUID_CATEGORIES:readonly FN07FluidCategory[]=['beverages','soups_liquid_foods','medication_water','oral_nutrition','enteral_flushes_formula','other_ordered_fluids'];
export function fn07ScheduleSignature(events:readonly HydrationEvent[]):string{
 return Array.isArray(events)&&events.every(e=>e&&typeof e.id==='string')?JSON.stringify(events.map(e=>[e.id,e.time,e.volume_ml,e.type,e.linked_diet_item_id??null]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))):'invalid-schedule';
}
export function fn07FluidLedgerReview(hydration:Pick<HydrationProtocol,'hydration_events'|'total_scheduled_ml'|'fn07_fluid_ledger'>,ceiling?:number|null){
 const entries=hydration.fn07_fluid_ledger?.entries;
 const ledger=hydration.fn07_fluid_ledger;
 const rawEvents=hydration.hydration_events;const events=Array.isArray(rawEvents)?rawEvents.filter(e=>e&&typeof e.id==='string'):[];const issues:string[]=[];
 if(!Array.isArray(rawEvents)||rawEvents.length!==events.length)issues.push('Malformed schedule.');
 const valid=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 const eventIds=new Set(events.map(e=>e.id.trim()));
 const eventOK=events.every(e=>!!e.id.trim()&&valid(e.volume_ml)&&!e.linked_diet_item_id)&&eventIds.size===events.length;
 const scheduled=eventOK?events.reduce((s,e)=>s+e.volume_ml,0):null;
 if(scheduled===null||!Number.isFinite(scheduled)||!valid(hydration.total_scheduled_ml)||Math.abs(scheduled-hydration.total_scheduled_ml)>0.001)issues.push('Invalid, overlapping or inconsistent scheduled volumes.');
 if(!ledger||ledger.schema!=='fn07-fluid-draft.v1'||!Array.isArray(entries)||ledger.schedule_signature!==fn07ScheduleSignature(events))issues.push('Missing or stale draft ledger.');
 if(Array.isArray(entries)&&entries.some(e=>!e||!Number.isInteger(e.day)||e.day<1||e.day>7||!FN07_FLUID_CATEGORIES.includes(e.category)))issues.push('Invalid day/category row.');
 const rows=Array.isArray(entries)?entries.filter(e=>e&&Number.isInteger(e.day)&&e.day>=1&&e.day<=7&&FN07_FLUID_CATEGORIES.includes(e.category)):[];
 const days=Array.from({length:7},(_,i)=>{
  const day=i+1;const rs=rows.filter(e=>e.day===day);let total=scheduled??0;let complete=true;const refs=new Set<string>();
  for(const category of FN07_FLUID_CATEGORIES){const found=rs.filter(e=>e.category===category);const r=found[0];const source=typeof r?.source_ref==='string'?r.source_ref.trim():'';
   if(found.length!==1||!valid(r?.volume_ml)||!source||eventIds.has(source)||(r.volume_ml>0&&refs.has(source))){complete=false;continue;}
   if(r.volume_ml>0)refs.add(source);total+=r.volume_ml;
  }
  if(!Number.isFinite(total)){complete=false;total=0;}
  const numeric=issues.length===0&&complete;
  return {day,known_total_ml:issues.length===0?total:null,complete:numeric,exceeds_ceiling:issues.length===0&&valid(ceiling)&&ceiling>0&&total>ceiling};
 });
 return {days,issues,complete:issues.length===0&&days.every(d=>d.complete),authorization:'draft_only' as const};
}

export function generateHydrationProtocol(
  patient: PatientProfile,
  options?: { dietaryFluidMl?: number }
): HydrationProtocol {
  const weight = patient.weight_kg;
  const age = patient.age;
  const population=buildR5PopulationProfile(patient);
  const conditions = patient.selected_conditions || [];
  const activityLevel = patient.activity_level || 'sedentary';
  const feedingStatus = patient.feeding_status;
  const labs = patient.labs || {};

  // 1. Evaluate Clinical Fluid Restrictions
  const confirmedConds = (patient.confirmed_conditions || []).map(c => c.toLowerCase());
  const effectiveLabEgfr = (labs as any).reported_egfr ?? labs.egfr;
  const hasDialysisOrESRD = confirmedConds.some(c => c.includes('dialysis') || c.includes('esrd') || c.includes('ckd_stage_4') || c.includes('ckd_stage_5')) ||
    (effectiveLabEgfr !== undefined && effectiveLabEgfr > 0 && effectiveLabEgfr < 20);
  const hasHeartFailure = confirmedConds.some(c => c.includes('heart failure') || c.includes('heart_failure') || c.includes('chf'));
  const hasHepaticAscites =
    (conditions.includes('fatty_liver') && Boolean((patient.clinical_safety as any)?.ascites)) ||
    confirmedConds.some(c => c.includes('ascites') || c.includes('decompensated cirrhosis'));
  const hasGoutOrStones = conditions.includes('uric_acid_gout') || conditions.includes('nephrolithiasis_hyperoxaluria');
  
  const prescriberFluidLimit = patient.clinical_safety?.fluid_restriction?.limit_ml || patient.fluid_prescription?.total_fluid_limit_ml;
  const hasExplicitRestriction = Boolean(patient.clinical_safety?.fluid_restriction?.is_restricted || patient.fluid_prescription?.is_restricted);
  const reconciled=reconcileFluidCeilings([patient.clinical_safety?.fluid_restriction?.limit_ml,patient.fluid_prescription?.total_fluid_limit_ml],hasExplicitRestriction);
  const hasStrictFluidRestriction = hasDialysisOrESRD || hasHeartFailure || hasHepaticAscites || reconciled.active;
  const individualized = population.is_age_unentered || patient.is_population_unentered || !Number.isFinite(weight)||weight<=0 || population.life_stage==='infant'||population.life_stage==='child'||population.life_stage==='adolescent'||population.life_stage==='older_adult'||['pediatric','adolescent','geriatric','renal','all'].includes(patient.population_group)||population.clinical_contexts.some(c=>['renal_disease','oncology','frailty','specialized_feeding','malnutrition_risk'].includes(c))||population.pregnancy?.active||population.lactation?.active||patient.population_group==='oncology'||patient.population_group==='malnutrition_risk'||feedingStatus?.oral_intake_permitted===false||feedingStatus?.route&&feedingStatus.route!=='oral_standard';
  // FN07: no disease-based fixed ceiling, default weight/age, or IV maintenance formula as an oral prescription.
  if(hasStrictFluidRestriction||individualized){
    const reason=hasStrictFluidRestriction?'Fluid-sensitive context: reconcile patient-specific order and measured total exposure; no automatic volume.':'Population, feeding route or measurements require individualized oral fluid assessment; no automatic volume.';
    return {baseline_fluid_target_ml:0,clinician_fluid_limit_ml:reconciled.conflict||reconciled.invalid?undefined:reconciled.limit??undefined,is_restricted:hasStrictFluidRestriction,includes_dietary_fluids:false,requires_individualized_fluid_review:true,review_reason_en:reason,review_reason_bn:'রোগীর সুনির্দিষ্ট তরল নির্দেশনা ও সব উৎসের পরিমাপ যাচাই প্রয়োজন। স্বয়ংক্রিয় পরিমাণ দেওয়া হয়নি।',restriction_reason_en:hasStrictFluidRestriction?reason:undefined,restriction_reason_bn:hasStrictFluidRestriction?'তরল গ্রহণের সুনির্দিষ্ট সীমা যাচাই করুন।':undefined,hydration_events:[],total_scheduled_ml:0,timing_guidance_en:'No automatic schedule; zero is a missing-draft sentinel, not a fluid prescription.',timing_guidance_bn:'স্বয়ংক্রিয় শিডিউল নেই; শূন্য কোনো তরল প্রেসক্রিপশন নয়।'};
  }

  let clinicianLimitMl: number | undefined = prescriberFluidLimit;
  let isRestricted = false;
  let restrictionReasonEn: string | undefined = undefined;
  let restrictionReasonBn: string | undefined = undefined;
  let requiresIndividualizedReview = false;
  let reviewReasonEn: string | undefined = undefined;
  let reviewReasonBn: string | undefined = undefined;

  if (hasStrictFluidRestriction) {
    isRestricted = true;
    if (prescriberFluidLimit !== undefined && prescriberFluidLimit > 0) {
      // Respect explicit prescriber-defined fluid restriction above arbitrary defaults
      clinicianLimitMl = prescriberFluidLimit;
      restrictionReasonEn = `Prescribed Fluid Restriction (${prescriberFluidLimit} mL/day): Individualized fluid allowance under primary physician prescription.`;
      restrictionReasonBn = `চিকিৎসকের প্রেসক্রিপশন অনুযায়ী নির্ধারিত তরল সীমাবদ্ধতা (${prescriberFluidLimit} মিলি/দিন)।`;
    } else if (hasDialysisOrESRD) {
      // Diagnostic guideline ceiling when prescriber limit is missing
      clinicianLimitMl = undefined; // No default fluid ceiling.
      restrictionReasonEn = 'Strict Renal Fluid Restriction (1200 mL/day): Advanced renal compromise / anuria necessitates tight fluid ceiling to prevent pulmonary edema, volume overload, and interdialytic weight gain.';
      restrictionReasonBn = 'কিডনি রোগের কারণে কঠোর তরল নিয়ন্ত্রণ (১২০০ মিলি/দিন): অতিরিক্ত পানি ফুসফুসে পানি জমা, শ্বাসকষ্ট এবং উচ্চ রক্তচাপ সৃষ্টি করতে পারে।';
      requiresIndividualizedReview = true;
      reviewReasonEn = 'Diagnosis of advanced renal compromise / dialysis detected without individualized prescriber fluid order. 1200 mL reference ceiling applied; verify patient-specific residual urine output and interdialytic allowance with treating nephrologist.';
      reviewReasonBn = 'কিডনি ডায়ালাইসিস রোগীর সুনির্দিষ্ট তরল প্রেসক্রিপশন অনুপস্থিত। ১২০০ মিলি রেফারেন্স প্রয়োগ করা হয়েছে; নেফ্রোলজিস্টের নিকট থেকে রোগীর সুনির্দিষ্ট সীমা নিশ্চিত করুন।';
    } else if (hasHeartFailure) {
      // Diagnostic guideline ceiling when prescriber limit is missing
      clinicianLimitMl = undefined; // No default fluid ceiling.
      restrictionReasonEn = 'Congestive Heart Failure Fluid Cap (1500 mL/day): Left ventricular dysfunction requires volume restriction to prevent myocardial wall stress and acute pulmonary congestion.';
      restrictionReasonBn = 'হার্ট ফেইলিউর তরল নিয়ন্ত্রণ (১৫০০ মিলি/দিন): অতিরিক্ত তরল হৃদপিণ্ডের ওপর চাপ বৃদ্ধি করে এবং শ্বাসকষ্ট বাড়াতে পারে।';
      requiresIndividualizedReview = true;
      reviewReasonEn = 'Diagnosis of heart failure detected without individualized fluid order. 1500 mL guideline ceiling applied; verify NYHA functional class and cardiologist volume recommendation.';
      reviewReasonBn = 'হার্ট ফেইলিউরের কারণে ১৫০০ মিলি রেফারেন্স প্রয়োগ করা হয়েছে; কার্ডিওলজিস্টের পরামর্শ নিশ্চিত করুন।';
    } else {
      clinicianLimitMl = undefined;
      requiresIndividualizedReview=true;
      restrictionReasonEn = 'Clinical Fluid Restriction Active: Individualized fluid allowance under physician prescription.';
      restrictionReasonBn = 'চিকিৎসকের পরামর্শ অনুযায়ী নিয়ন্ত্রিত তরল গ্রহণ সীমাবদ্ধতা প্রযোজ্য।';
    }
  }

  // 2. Compute Baseline Physiological Needs
  // Pediatric population uses Holliday-Segar equation; adult uses 30-35 mL/kg without forcing pediatric into 1800 mL floor
  const isPediatric = (patient.age !== undefined && patient.age < 18) || 
                      patient.population_group === 'pediatric';

  let baselineNeedMl: number;
  if (isPediatric) {
    if (weight <= 10) {
      baselineNeedMl = Math.round(weight * 100);
    } else if (weight <= 20) {
      baselineNeedMl = Math.round(1000 + (weight - 10) * 50);
    } else {
      baselineNeedMl = Math.round(1500 + (weight - 20) * 20);
    }
    // Pediatric fluid target clamped between 800 - 2200 mL based on age/size
    if (baselineNeedMl < 800) baselineNeedMl = 800;
  } else {
    // Standard healthy adult: ~30-35 mL/kg
    baselineNeedMl = Math.round((weight * 32) / 50) * 50; // nearest 50 mL
    if (weight < 50) {
      if (baselineNeedMl < 1400) baselineNeedMl = 1400;
    } else {
      if (baselineNeedMl < 1800) baselineNeedMl = 1800;
    }
    if (baselineNeedMl > 2800) baselineNeedMl = 2800;
  }

  if (activityLevel === 'moderately_active') {
    baselineNeedMl += 300;
  } else if (activityLevel === 'very_active') {
    baselineNeedMl += 600;
  }

  // If restricted, account for dietary liquids when rationing scheduled beverage volume
  const dietaryFluidMl = Math.max(0, Math.round(options?.dietaryFluidMl || 0));
  const netRestrictedTargetMl = isRestricted && clinicianLimitMl
    ? Math.max(0, clinicianLimitMl - dietaryFluidMl)
    : undefined;
  const effectiveTargetMl = netRestrictedTargetMl !== undefined
    ? netRestrictedTargetMl
    : baselineNeedMl;

  // 3. Build Temporal Hydration Schedule
  const events: HydrationEvent[] = [];

  if (isRestricted && clinicianLimitMl && netRestrictedTargetMl !== undefined) {
    // Tightly rationed schedule for restricted patients (remaining headroom after dietary fluids)
    const portion = Math.floor(netRestrictedTargetMl / 5);
    events.push(
      {
        id: 'hydro_1',
        time: '07:00',
        volume_ml: portion,
        type: 'plain_water',
        instructions_en: 'Morning measured fluid allowance with prescribed medications.',
        instructions_bn: 'সকালের পরিমাপকৃত পানি, প্রেসক্রিপশন ওষুধের সাথে।',
        meal_relation: 'waking'
      },
      {
        id: 'hydro_2',
        time: '10:30',
        volume_ml: portion,
        type: 'plain_water',
        instructions_en: 'Mid-morning measured fluid sip.',
        instructions_bn: 'মধ্য-সকালের পরিমাপকৃত পানি।',
        meal_relation: 'between_meals'
      },
      {
        id: 'hydro_3',
        time: '13:00',
        volume_ml: portion,
        type: 'plain_water',
        instructions_en: 'Pre-lunch measured water (small sips, avoid gulping).',
        instructions_bn: 'দুপুরের খাবারের পূর্বে পরিমিত পানি (ধীরে ধীরে চুমুক দিয়ে)।',
        meal_relation: 'pre_meal'
      },
      {
        id: 'hydro_4',
        time: '16:30',
        volume_ml: portion,
        type: 'plain_water',
        instructions_en: 'Afternoon measured hydration.',
        instructions_bn: 'বিকেলের পরিমাপকৃত পানি।',
        meal_relation: 'between_meals'
      },
      {
        id: 'hydro_5',
        time: '19:30',
        volume_ml: Math.max(0, netRestrictedTargetMl - (portion * 4)), // exact remainder without overshoot
        type: 'plain_water',
        instructions_en: 'Dinner fluid portion; complete all fluids at least 2 hours before bed.',
        instructions_bn: 'রাতের পরিমাপকৃত পানির শেষ অংশ; শোবার ২ ঘণ্টা আগে শেষ করুন।',
        meal_relation: 'post_meal'
      }
    );
  } else {
    // Standard unconstrained distribution scaled proportionally to effectiveTargetMl
    const rawSchedule: Array<{
      id: string;
      time: string;
      baseMl: number;
      type: HydrationEvent['type'];
      instructions_en: string;
      instructions_bn: string;
      meal_relation: HydrationEvent['meal_relation'];
    }> = [
      {
        id: 'hydro_wake',
        time: '06:45',
        baseMl: 350,
        type: 'plain_water',
        instructions_en: 'Room-temperature water upon waking to rehydrate cellular volume after overnight fast.',
        instructions_bn: 'ঘুম থেকে উঠে ১-২ গ্লাস স্বাভাবিক তাপমাত্রার পানি পান করুন।',
        meal_relation: 'waking'
      },
      {
        id: 'hydro_mid_morning',
        time: '10:30',
        baseMl: 400,
        type: 'plain_water',
        instructions_en: 'Mid-morning hydration between meals. Enhances renal clearance.',
        instructions_bn: 'সকালের নাশতা ও দুপুরের মধ্যবর্তী সময়ে পর্যাপ্ত পানি পান করুন।',
        meal_relation: 'between_meals'
      },
      {
        id: 'hydro_pre_lunch',
        time: '13:00',
        baseMl: 250,
        type: 'plain_water',
        instructions_en: '20-30 minutes prior to lunch. Avoid heavy drinking during eating to preserve gastric enzyme concentration.',
        instructions_bn: 'দুপুরের খাবারের ২০-৩০ মিনিট পূর্বে ১ গ্লাস পানি। খাবারের মাঝে অতিরিক্ত পানি পান এড়িয়ে চলুন।',
        meal_relation: 'pre_meal'
      },
      {
        id: 'hydro_afternoon',
        time: '16:00',
        baseMl: 400,
        type: 'plain_water',
        instructions_en: 'Afternoon hydration. Supports energy and prevents late-day fatigue.',
        instructions_bn: 'বিকেলের পানি পান। ক্লান্তি দূর করতে সহায়ক।',
        meal_relation: 'between_meals'
      },
      {
        id: 'hydro_evening_walk',
        time: '18:00',
        baseMl: 350,
        type: 'plain_water',
        instructions_en: 'Pre/post movement hydration.',
        instructions_bn: 'হাঁটাহাঁটির পর সাধারণ পানি।',
        meal_relation: 'exercise_session'
      },
      {
        id: 'hydro_pre_dinner',
        time: '19:30',
        baseMl: 250,
        type: 'plain_water',
        instructions_en: 'Small glass before dinner.',
        instructions_bn: 'রাতের আহারের পূর্বে ১ গ্লাস পানি।',
        meal_relation: 'pre_meal'
      },
      {
        id: 'hydro_bedtime',
        time: '21:30',
        baseMl: 150,
        type: 'plain_water',
        instructions_en: 'Small sip if thirsty. Avoid large fluid bolus within 1.5 hours of bed to prevent nocturia.',
        instructions_bn: 'শোবার আগে সামান্য কয়েক চুমুক পানি; অতিরিক্ত পানি পরিহার করুন যাতে রাতে ঘুমের মাঝে প্রস্রাবের বেগ না হয়।',
        meal_relation: 'bedtime'
      }
    ];
    const baseSum = rawSchedule.reduce((s, r) => s + r.baseMl, 0);
    let allocated = 0;
    rawSchedule.forEach((slot, idx) => {
      const remaining = Math.max(0, effectiveTargetMl - allocated);
      const vol =
        idx === rawSchedule.length - 1
          ? remaining
          : Math.min(remaining, Math.max(50, Math.round((effectiveTargetMl * slot.baseMl) / baseSum / 10) * 10));
      allocated += vol;
      events.push({
        id: slot.id,
        time: slot.time,
        volume_ml: vol,
        type: slot.type,
        instructions_en: slot.instructions_en,
        instructions_bn: slot.instructions_bn,
        meal_relation: slot.meal_relation
      });
    });
  }

  const totalScheduledMl = events.reduce((sum, e) => sum + e.volume_ml, 0);

  let conflictWarning: string | undefined = undefined;
  if (isRestricted && clinicianLimitMl && totalScheduledMl > clinicianLimitMl) {
    conflictWarning = `CRITICAL FLUID CONFLICT: Scheduled daily fluid (${totalScheduledMl} mL) exceeds strict clinical restriction of ${clinicianLimitMl} mL! Immediately adjust event volumes.`;
  }

  if (isRestricted && hasGoutOrStones) {
    restrictionReasonEn = `${restrictionReasonEn || 'Fluid restriction active.'} Strictly overrides high-volume Gout/Stone hydration targets (3.0-3.5 L/day prohibited).`;
    restrictionReasonBn = `${restrictionReasonBn || 'তরল সীমাবদ্ধতা কার্যকর।'} এটি গাউট/পাথরের ৩-৩.৫ লিটার পানি পানের নির্দেশনাকে বাতিল করে।`;
  }

  return {
    baseline_fluid_target_ml: effectiveTargetMl,
    clinician_fluid_limit_ml: clinicianLimitMl,
    is_restricted: isRestricted,
    restriction_reason_en: restrictionReasonEn,
    restriction_reason_bn: restrictionReasonBn,
    requires_individualized_fluid_review: requiresIndividualizedReview,
    review_reason_en: reviewReasonEn,
    review_reason_bn: reviewReasonBn,
    hydration_events: events,
    total_scheduled_ml: totalScheduledMl,
    timing_guidance_en: isRestricted
      ? 'Measure daily fluids in a single dedicated pitcher. Count soups, tea, and medicine water toward the total.' +
        (hasGoutOrStones ? ' Do NOT force 3.0-3.5 L flushing due to active fluid ceiling.' : '')
      : 'Maintain steady daytime fluid distribution. Cease high-volume hydration 90 minutes before bedtime.',
    timing_guidance_bn: isRestricted
      ? 'প্রতিদিন একটি নির্দিষ্ট জগে সারাদিনের পানি মেপে রাখুন। চা বা তরল স্যুপও এই হিসাবের অন্তর্ভুক্ত।' +
        (hasGoutOrStones ? ' তরল সীমার কারণে ৩-৩.৫ লিটার পানি পান করবেন না।' : '')
      : 'দিনের বেলায় নিয়মিত পানি পান করুন। ঘুমানোর দেড় ঘণ্টা আগে বেশি পানি পান করা থেকে বিরত থাকুন।',
    conflict_warning: conflictWarning
  };
}
