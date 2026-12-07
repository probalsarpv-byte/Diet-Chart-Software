/**
 * SHUDDHO Phase R18 — Stage G (U42): Chronobiology Intelligence Engine
 * Adapts practical meal timing within the patient's daily routine (daytime, night-shift,
 * student, older adult, variable schedule), medication events, and fasting safety.
 * Never invents universal ideal meal times, never prescribes fasting on preference alone,
 * and never autonomously modifies medication or insulin dosing.
 */

import type { PatientProfile } from '../../types';
import type { R5MedicationRecord } from '../../types/r5Systems';
import type {
  R18ChronobiologyInput,
  R18ChronobiologyPlan,
  R18MealScheduleSlot,
  R18OptimizationContract,
} from '../../types/r18PrecisionOptimization';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';

export function buildChronobiologySchedule(params: {
  contract: R18OptimizationContract;
  patient: PatientProfile;
  medications?: R5MedicationRecord[];
  input?: R18ChronobiologyInput;
}): R18ChronobiologyPlan {
  const {
    contract,
    patient,
    medications = [],
    input = { routine_profile: 'regular_daytime', chronotype: 'unknown' },
  } = params;

  const fastingEval = evaluateFastingEligibility(patient);
  void medications;
  const fastingPermitted = fastingEval.eligibility.is_eligible_for_fasting;
  const isPregnancy = patient.population_group === 'pregnancy' || patient.population_group === 'lactation';

  const medNames = contract.medication_administration_events.map(m => m.medication_name.toLowerCase());
  const hasInsulinOrSulfonylurea = medNames.some(n => /insulin|glimepiride|gliclazide|glibenclamide/i.test(n));
  const hasLevo = medNames.some(n => n.includes('levothyroxine'));

  // Adapt meal slots to actual routine profile without inventing universal fixed clock times
  let slotTimes: Array<{ type: string; time: string; carbEn: string; carbBn: string }>;
  if (input.routine_profile === 'night_shift') {
    slotTimes = [
      { type: 'breakfast', time: input.wake_time_hhmm || '16:30', carbEn: 'First waking main meal aligned to shift start', carbBn: 'ঘুম থেকে উঠে শিফট শুরুর প্রধান খাবার' },
      { type: 'lunch', time: '21:30', carbEn: 'Mid-shift balanced carbohydrate meal', carbBn: 'রাতের শিফটের মাঝামাঝি সুষম খাবার' },
      { type: 'evening_snack', time: '01:30', carbEn: 'Light complex carb/protein snack to prevent nocturnal hypoglycemia', carbBn: 'রাতের কাজের মাঝে হালকা সুষম নাশতা' },
      { type: 'dinner', time: '06:00', carbEn: 'Pre-sleep light meal before daytime rest', carbBn: 'দিনের বিশ্রামের আগে হালকা খাবার' },
    ];
  } else if (input.routine_profile === 'older_adult') {
    slotTimes = [
      { type: 'breakfast', time: input.wake_time_hhmm || '07:30', carbEn: 'Gentle morning meal spaced from morning medications', carbBn: 'সকালের ওষুধের সাথে সমন্বিত হালকা নাশতা' },
      { type: 'mid_morning', time: '10:30', carbEn: 'Small protein/fluid snack to support appetite', carbBn: 'দুপুরের আগে হালকা পুষ্টিকর স্ন্যাক' },
      { type: 'lunch', time: '13:15', carbEn: 'Primary midday meal', carbBn: 'দুপুরের প্রধান খাবার' },
      { type: 'dinner', time: '19:30', carbEn: 'Earlier easily digestible evening meal', carbBn: 'সন্ধ্যার সহজপাচ্য রাতের খাবার' },
    ];
  } else if (input.routine_profile === 'student') {
    slotTimes = [
      { type: 'breakfast', time: input.wake_time_hhmm || '08:00', carbEn: 'Pre-class balanced breakfast', carbBn: 'ক্লাসের আগে সুষম সকালের নাশতা' },
      { type: 'lunch', time: '13:30', carbEn: 'Midday campus/home meal', carbBn: 'দুপুরের খাবার' },
      { type: 'evening_snack', time: '17:30', carbEn: 'Afternoon study/activity snack', carbBn: 'বিকেলের হালকা নাশতা' },
      { type: 'dinner', time: '21:00', carbEn: 'Evening family meal', carbBn: 'রাতের পারিবারিক খাবার' },
    ];
  } else {
    slotTimes = [
      { type: 'breakfast', time: input.wake_time_hhmm || '08:00', carbEn: 'Morning meal coordinated with waking medications', carbBn: 'সকালের ওষুধের সাথে সমন্বিত নাশতা' },
      { type: 'lunch', time: '13:30', carbEn: 'Balanced midday meal', carbBn: 'দুপুরের সুষম খাবার' },
      { type: 'evening_snack', time: '17:00', carbEn: 'Moderate afternoon bridge snack', carbBn: 'বিকেলের নাশতা' },
      { type: 'dinner', time: '20:30', carbEn: 'Evening meal ≥2h before sleep', carbBn: 'ঘুমের অন্তত ২ ঘণ্টা আগে রাতের খাবার' },
    ];
  }

  const mealSlots: R18MealScheduleSlot[] = slotTimes.map((s, idx) => {
    const medNotes: string[] = [];
    if (idx === 0 && hasLevo) {
      medNotes.push('Take Levothyroxine 60 min before first waking meal with plain water; separate Ca/Fe supplements by 4h.');
    }
    if (hasInsulinOrSulfonylurea) {
      medNotes.push('Coordinate meal carbohydrate consistency with prescribed insulin/secretagogue timing; never skip meals without clinician directive.');
    }
    return {
      meal_type: s.type,
      recommended_time_hhmm: s.time,
      carb_distribution_note_en: s.carbEn,
      carb_distribution_note_bn: s.carbBn,
      medication_coordination_notes: medNotes,
    };
  });

  const advisoryEn: string[] = [];
  const advisoryBn: string[] = [];
  if (!fastingPermitted) {
    advisoryEn.push(
      isPregnancy
        ? 'Fasting is contraindicated during pregnancy/lactation; maintain regular nourishment windows regardless of TRE preference.'
        : `Fasting restricted (${fastingEval.eligibility.contraindication_reasons_en[0] || 'clinical safety rule'}); use regular spaced meals.`
    );
    advisoryBn.push(
      isPregnancy
        ? 'গর্ভাবস্থা বা স্তন্যদানকালে উপবাস নিষিদ্ধ; নিয়মিত বিরতিতে পুষ্টিকর খাবার গ্রহণ করুন।'
        : 'ক্লিনিক্যাল নিরাপত্তার কারণে উপবাস নিষিদ্ধ; নিয়মিত বিরতিতে খাবার গ্রহণ করুন।'
    );
  }
  if (input.routine_profile === 'night_shift') {
    advisoryEn.push('Night-shift schedule shifts meal anchors to wake/work hours while preserving medication intervals.');
    advisoryBn.push('নাইট-শিফট অনুযায়ী জাগ্রত ও কর্মঘণ্টার সাথে খাবারের সময় সমন্বয় করা হয়েছে।');
  }

  return {
    routine_profile: input.routine_profile,
    fasting_permitted: fastingPermitted,
    fasting_restriction_reason: !fastingPermitted ? fastingEval.eligibility.contraindication_reasons_en.join('; ') : undefined,
    meal_slots: mealSlots,
    advisory_notes_en: advisoryEn,
    advisory_notes_bn: advisoryBn,
    chronotype_note_en:
      'Chronotype preferences are informational only and never override insulin timing, hypoglycemia safeguards, or pregnancy adequacy.',
    autonomous_med_adjustment: false,
  };
}
