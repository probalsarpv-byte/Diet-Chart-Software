/**
 * SHUDDHO Phase R9.1-D — Menstrual Cycle–Aware Nutrition & Cycle Calendar Engine (W21, W22)
 *
 * Clinical Rules & Epistemic Honesty Guarantees:
 * - Optional and strictly conditional on female biological/reproductive applicability.
 * - NEVER assumes a universal 28-day cycle or hardcoded Day 14 ovulation.
 * - If cycle length, LMP, or cycle regularity is unknown/irregular/amenorrheic/PCOS,
 *   explicitly outputs uncertainty states ('insufficient_cycle_data', 'irregular_unpredictable',
 *   'amenorrhea_or_absent') and NEVER fabricates an ovulation or luteal phase prediction.
 * - Amenorrhea / prolonged absent cycles escalate / contraindicate aggressive fasting
 *   due to Low Energy Availability (LEA) and Relative Energy Deficiency risk.
 * - Irregular / PCOS / frequent short cycles discourage aggressive fasting (>12h circadian rest)
 *   unless explicitly reviewed by the clinician.
 */

import {
  MenstrualCycleCalendarEvent,
  MenstrualCycleProfile,
  MenstrualCycleSymptomLog,
  MenstrualUncertaintyState,
  PatientProfile
} from '../../types';

export type IndividualizedCyclePhase =
  | 'menstrual'
  | 'follicular'
  | 'ovulatory_window'
  | 'luteal'
  | 'unknown_or_irregular'
  | 'not_applicable';

export interface MenstrualCycleEvaluation {
  is_applicable: boolean;
  cycle_status: MenstrualCycleProfile['cycle_status'];
  uncertainty_state: MenstrualUncertaintyState;
  observed_cycle_length_days?: number;
  estimated_cycle_day: number | null;
  estimated_phase: IndividualizedCyclePhase;
  estimated_ovulation_day: number | null; // Computed ONLY from documented cycle_length_days - documented_luteal_length
  projected_cycle_rollover?: boolean;
  fasting_interaction: 'contraindicated_amenorrhea' | 'caution_irregular_review' | 'phase_precautions_avoid_extreme_deficit' | 'no_cycle_barrier' | 'not_applicable';
  max_recommended_fasting_hours: 0 | 12 | 14 | 16;
  phase_template_override?: {
    allow_fasting: boolean;
    max_fasting_hours?: 0 | 12 | 14 | 16;
    eating_window_start?: string;
    eating_window_end?: string;
    meal_frequency_adjustment?: 'standard' | 'frequent_gentle_meals';
  };
  nutrition_focus_en: string[];
  nutrition_focus_bn: string[];
  symptom_food_support_en: string[];
  cycle_caveat_en: string;
  cycle_caveat_bn: string;
}

export function resolvePlanDayCalendarDate(intendedStartDateIso: string | undefined, dayNumber: number): string {
  const cleanStart =
    intendedStartDateIso && /^\d{4}-\d{2}-\d{2}/.test(intendedStartDateIso.trim())
      ? intendedStartDateIso.trim().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const parsed = new Date(`${cleanStart}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + Math.max(0, dayNumber - 1));
  return parsed.toISOString().slice(0, 10);
}

function getEffectiveLmpForReferenceDate(profile: MenstrualCycleProfile, referenceDate: Date): string | undefined {
  const refIso = referenceDate.toISOString().slice(0, 10);
  const periodStarts = (profile.cycle_calendar_events || [])
    .filter(e => e.event_type === 'period_start' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date <= refIso)
    .map(e => e.date)
    .sort();
  if (periodStarts.length > 0) {
    return periodStarts[periodStarts.length - 1];
  }
  return profile.last_period_start_date;
}

export function extractPatientCycleProfile(patient: PatientProfile): MenstrualCycleProfile | null {
  const gender = patient.gender;
  const legacyCycle = (patient as any).menstrual_cycle || (patient.gut_profile as any)?.menstrual_history;
  const isPregnantOrLactating =
    patient.population_group === 'pregnancy' ||
    patient.population_group === 'lactation' ||
    Boolean(patient.trimester) ||
    (patient.selected_conditions || []).some(c => c.startsWith('pregnancy_') || c.startsWith('lactation_'));

  if (isPregnantOrLactating) {
    return {
      cycle_status: patient.population_group === 'lactation' ? 'lactating' : 'pregnant',
      uncertainty_state: 'not_applicable'
    };
  }

  if (patient.menstrual_cycle_profile) {
    return patient.menstrual_cycle_profile;
  }

  if (gender === 'male') {
    return {
      cycle_status: 'not_applicable',
      uncertainty_state: 'not_applicable'
    };
  }

  if (!legacyCycle && gender !== 'female') {
    return {
      cycle_status: 'not_applicable',
      uncertainty_state: 'not_applicable'
    };
  }

  const normalized = String(legacyCycle || '').toLowerCase();
  if (normalized.includes('amenorr') || normalized.includes('absent')) {
    return { cycle_status: 'amenorrhea_absent', uncertainty_state: 'amenorrhea_or_absent' };
  }
  if (normalized.includes('pcos') || normalized.includes('pcod')) {
    return { cycle_status: 'pcos_pattern', uncertainty_state: 'irregular_unpredictable' };
  }
  if (normalized.includes('irregular')) {
    return { cycle_status: 'irregular', uncertainty_state: 'irregular_unpredictable' };
  }
  if (normalized.includes('short') || normalized.includes('frequent')) {
    return { cycle_status: 'frequent_short_cycles', uncertainty_state: 'irregular_unpredictable' };
  }
  if (normalized.includes('postmenopaus')) {
    return { cycle_status: 'postmenopausal', uncertainty_state: 'not_applicable' };
  }
  if (normalized.includes('menopaus') || normalized.includes('perimenopaus')) {
    return { cycle_status: 'perimenopause', uncertainty_state: 'irregular_unpredictable' };
  }
  if (normalized.includes('regular')) {
    return { cycle_status: 'regular', uncertainty_state: 'insufficient_cycle_data' };
  }

  return {
    cycle_status: 'unknown',
    uncertainty_state: 'insufficient_cycle_data'
  };
}

function daysBetweenIso(startIso: string, endDate: Date): number | null {
  const parsed = new Date(startIso);
  if (Number.isNaN(parsed.getTime())) return null;
  const utcStart = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  const utcEnd = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate());
  const diffDays = Math.floor((utcEnd - utcStart) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return null;
  return diffDays + 1;
}

export function evaluateMenstrualCycleNutritionContext(
  patient: PatientProfile,
  referenceDate: Date = new Date()
): MenstrualCycleEvaluation {
  const profile = extractPatientCycleProfile(patient);
  if (!profile || profile.cycle_status === 'not_applicable') {
    return {
      is_applicable: false,
      cycle_status: 'not_applicable',
      uncertainty_state: 'not_applicable',
      estimated_cycle_day: null,
      estimated_phase: 'not_applicable',
      estimated_ovulation_day: null,
      fasting_interaction: 'not_applicable',
      max_recommended_fasting_hours: 16,
      nutrition_focus_en: [],
      nutrition_focus_bn: [],
      symptom_food_support_en: [],
      cycle_caveat_en: 'Menstrual cycle tracking is not applicable for this patient profile.',
      cycle_caveat_bn: 'এই রোগীর প্রোফাইলের জন্য মাসিক চক্র ট্র্যাকিং প্রযোজ্য নয়।'
    };
  }

  const nutritionFocusEn: string[] = [];
  const nutritionFocusBn: string[] = [];
  const symptomSupportEn: string[] = [];

  // Process recent symptom logs cleanly
  const latestSymptom = profile.symptom_logs && profile.symptom_logs.length > 0
    ? profile.symptom_logs[profile.symptom_logs.length - 1]
    : undefined;

  if (latestSymptom?.cramping && latestSymptom.cramping !== 'none') {
    symptomSupportEn.push('Cramping reported: emphasize magnesium-rich leafy greens, pumpkin seeds, omega-3 fatty acids, and warm anti-spasmodic ginger infusion.');
  }
  if (latestSymptom?.fatigue || profile.flow_pattern === 'heavy_menorrhagia') {
    symptomSupportEn.push('Heavy bleeding / fatigue reported: prioritize heme or vitamin-C-paired non-heme iron sources, folate, B12, and check serum ferritin.');
  }
  if (latestSymptom?.bloating || latestSymptom?.mood_shift || latestSymptom?.cravings) {
    symptomSupportEn.push('Bloating/mood/craving pattern reported: emphasize potassium-rich whole vegetables, hydration balance, adequate protein, and low-GL complex carbohydrates instead of skipped meals.');
  }

  // 1. Pregnant / Lactating
  if (profile.cycle_status === 'pregnant' || profile.cycle_status === 'lactating') {
    return {
      is_applicable: true,
      cycle_status: profile.cycle_status,
      uncertainty_state: 'not_applicable',
      estimated_cycle_day: null,
      estimated_phase: 'not_applicable',
      estimated_ovulation_day: null,
      fasting_interaction: 'contraindicated_amenorrhea',
      max_recommended_fasting_hours: 0,
      nutrition_focus_en: ['Pregnancy/lactation: prioritize continuous gestational energy, iron, folate, calcium, iodine, and omega-3 intake. Fasting strictly contraindicated.'],
      nutrition_focus_bn: ['গর্ভাবস্থা বা স্তন্যদানকালে উপবাস সম্পূর্ণ নিষিদ্ধ; নিয়মিত শক্তির চাহিদা ও আয়রন-ফোলেট নিশ্চিত করুন।'],
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Reproductive physiological state overrides menstrual phase modeling.',
      cycle_caveat_bn: 'গর্ভাবস্থা বা স্তন্যদানের কারণে নিয়মিত মাসিক চক্র বিশ্লেষণ প্রযোজ্য নয়।'
    };
  }

  // 2. Amenorrhea / Absent Menses — Critical Low Energy Availability (LEA) / RED-S safeguard
  if (profile.cycle_status === 'amenorrhea_absent' || profile.flow_pattern === 'absent') {
    nutritionFocusEn.push('Amenorrhea / absent menses flagged: rule out Low Energy Availability (LEA), hypothalamic amenorrhea, or endocrine dysfunction. Prioritize energy sufficiency, healthy fats, calcium, Vitamin D, and iron status review.');
    nutritionFocusBn.push('অ্যামেনোরিয়া (মাসিক বন্ধ থাকা) চিহ্নিত: শক্তির ঘাটতি বা হরমোনজনিত কারণ মূল্যায়ন আবশ্যক। দীর্ঘ উপবাস ও ক্যালরি ঘাটতি এড়িয়ে পর্যাপ্ত পুষ্টি নিশ্চিত করুন।');
    return {
      is_applicable: true,
      cycle_status: 'amenorrhea_absent',
      uncertainty_state: 'amenorrhea_or_absent',
      estimated_cycle_day: null,
      estimated_phase: 'unknown_or_irregular',
      estimated_ovulation_day: null,
      fasting_interaction: 'contraindicated_amenorrhea',
      max_recommended_fasting_hours: 0,
      nutrition_focus_en: nutritionFocusEn,
      nutrition_focus_bn: nutritionFocusBn,
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Cycle phase prediction suspended: absent/amenorrheic cycles require regular caloric nourishment and medical endocrine evaluation rather than prolonged fasting.',
      cycle_caveat_bn: 'মাসিক বন্ধ থাকায় ফেজ অনুমান স্থগিত; দীর্ঘ উপবাসের পরিবর্তে নিয়মিত পর্যাপ্ত আহার ও চিকিৎসকের মূল্যায়ন প্রয়োজন।'
    };
  }

  // 3. Irregular / PCOS / Frequent Short Cycles / Perimenopause — Never assume 28d or Day 14 ovulation!
  if (
    profile.cycle_status === 'irregular' ||
    profile.cycle_status === 'pcos_pattern' ||
    profile.cycle_status === 'frequent_short_cycles' ||
    profile.cycle_status === 'perimenopause'
  ) {
    nutritionFocusEn.push('Irregular/PCOS/perimenopausal cycle pattern: avoid aggressive >12h fasting escalation that can worsen cortisol/ovulatory variability; emphasize glycemic stability, protein distribution, inositol/omega-3/magnesium-rich whole foods, and micronutrient sufficiency.');
    nutritionFocusBn.push('অনিয়মিত বা পিসিওএস চক্র: অতিরিক্ত উপবাসের পরিবর্তে ১২ ঘণ্টার মৃদু সার্কেডিয়ান বিশ্রাম এবং রক্তের শর্করা স্থিতিশীল রাখা নিরাপদ।');

    if (profile.flow_pattern === 'heavy_menorrhagia') {
      nutritionFocusEn.push('Frequent/heavy bleeding increases iron-deficiency anemia risk — emphasize iron + vitamin C pairing and monitor CBC/ferritin.');
    }

    return {
      is_applicable: true,
      cycle_status: profile.cycle_status,
      uncertainty_state: 'irregular_unpredictable',
      observed_cycle_length_days: profile.cycle_length_days,
      estimated_cycle_day: null,
      estimated_phase: 'unknown_or_irregular',
      estimated_ovulation_day: null, // Explicitly NULL: never fabricate Day 14 ovulation for irregular cycles!
      fasting_interaction: 'caution_irregular_review',
      max_recommended_fasting_hours: 12,
      nutrition_focus_en: nutritionFocusEn,
      nutrition_focus_bn: nutritionFocusBn,
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Cycle phase & ovulation cannot be reliably predicted without fixed assumption because cycle timing is irregular/variable.',
      cycle_caveat_bn: 'চক্র অনিয়মিত হওয়ায় ওভুলেশন বা নির্দিষ্ট ফেজ পূর্বানুমান করা যায় না; পর্যবেক্ষণমূলক লগ ব্যবহার করুন।'
    };
  }

  // 4. Postmenopausal
  if (profile.cycle_status === 'postmenopausal') {
    nutritionFocusEn.push('Postmenopausal focus: bone mineral density support (calcium, vitamin D, protein, resistance exercise) and cardiometabolic protection.');
    nutritionFocusBn.push('মেনোপজ-পরবর্তী পর্যায়: হাড়ের ঘনত্বের জন্য পর্যাপ্ত প্রোটিন, ক্যালসিয়াম ও ভিটামিন ডি নিশ্চিত করুন।');
    return {
      is_applicable: true,
      cycle_status: 'postmenopausal',
      uncertainty_state: 'not_applicable',
      estimated_cycle_day: null,
      estimated_phase: 'not_applicable',
      estimated_ovulation_day: null,
      fasting_interaction: 'no_cycle_barrier',
      max_recommended_fasting_hours: 16,
      nutrition_focus_en: nutritionFocusEn,
      nutrition_focus_bn: nutritionFocusBn,
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Postmenopausal status: cyclical ovarian phase adjustments are not applicable.',
      cycle_caveat_bn: 'মেনোপজ-পরবর্তী অবস্থায় মাসিক চক্র-ভিত্তিক সমন্বয় প্রযোজ্য নয়।'
    };
  }

  // 5. Regular vs Unknown — Only estimate phase when BOTH observed cycle_length_days AND LMP exist!
  const effectiveLmp = getEffectiveLmpForReferenceDate(profile, referenceDate);
  if (
    profile.cycle_status !== 'regular' ||
    !profile.cycle_length_days ||
    profile.cycle_length_days < 21 ||
    profile.cycle_length_days > 45 ||
    !effectiveLmp
  ) {
    nutritionFocusEn.push('Cycle phase data incomplete (requires observed cycle length and last period start date). No 28-day or Day-14 ovulation assumption applied.');
    nutritionFocusBn.push('সর্বশেষ মাসিকের তারিখ বা নিজস্ব চক্রের দৈর্ঘ্য অজানা থাকায় কোনো ২৮-দিনের অনুমান প্রয়োগ করা হয়নি।');
    return {
      is_applicable: true,
      cycle_status: profile.cycle_status,
      uncertainty_state: 'insufficient_cycle_data',
      observed_cycle_length_days: profile.cycle_length_days,
      estimated_cycle_day: null,
      estimated_phase: 'unknown_or_irregular',
      estimated_ovulation_day: null,
      fasting_interaction: 'no_cycle_barrier',
      max_recommended_fasting_hours: 16,
      nutrition_focus_en: nutritionFocusEn,
      nutrition_focus_bn: nutritionFocusBn,
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Insufficient cycle timing data: log Last Period Start Date and observed cycle length to unlock personalized cycle-phase insights.',
      cycle_caveat_bn: 'ব্যক্তিগত চক্র বিশ্লেষণের জন্য সর্বশেষ মাসিকের তারিখ ও গড় চক্রের দৈর্ঘ্য সংরক্ষণ করুন।'
    };
  }

  // Individualized calculation strictly from patient's own documented cycle_length_days & LMP
  const cycleLen = profile.cycle_length_days;
  const rawDaySinceLmp = daysBetweenIso(effectiveLmp, referenceDate);
  if (rawDaySinceLmp === null || rawDaySinceLmp > cycleLen * 1.5) {
    // Either LMP is in the future or way overdue (possible amenorrhea/pregnancy/stale entry!)
    return {
      is_applicable: true,
      cycle_status: profile.cycle_status,
      uncertainty_state: rawDaySinceLmp !== null && rawDaySinceLmp > cycleLen ? 'irregular_unpredictable' : 'insufficient_cycle_data',
      observed_cycle_length_days: cycleLen,
      estimated_cycle_day: null,
      estimated_phase: 'unknown_or_irregular',
      estimated_ovulation_day: null,
      fasting_interaction: 'caution_irregular_review',
      max_recommended_fasting_hours: 12,
      nutrition_focus_en: ['Last recorded period exceeds expected cycle length or is unverified; clarify pregnancy/cycle shift before prolonged fasting.'],
      nutrition_focus_bn: ['সর্বশেষ মাসিকের তারিখ প্রত্যাশিত চক্র অতিক্রম করেছে; দীর্ঘ উপবাসের আগে গর্ভাবস্থা বা চক্র পরিবর্তনের বিষয়টি যাচাই করুন।'],
      symptom_food_support_en: symptomSupportEn,
      cycle_caveat_en: 'Observed LMP interval exceeds documented cycle length; automatic phase prediction withheld for clinical safety.',
      cycle_caveat_bn: 'নথিভুক্ত চক্রের দৈর্ঘ্য অতিক্রম করায় স্বয়ংক্রিয় ফেজ অনুমান স্থগিত রাখা হয়েছে।'
    };
  }

  const projectedCycleRollover = rawDaySinceLmp > cycleLen;
  const cycleDay = projectedCycleRollover ? ((rawDaySinceLmp - 1) % cycleLen) + 1 : rawDaySinceLmp;
  const menstrualDurationDays =
    profile.menstrual_duration_days && profile.menstrual_duration_days >= 2 && profile.menstrual_duration_days <= 10
      ? profile.menstrual_duration_days
      : 5;
  const documentedLutealLen = profile.luteal_phase_length_days && profile.luteal_phase_length_days >= 10 && profile.luteal_phase_length_days <= 17
    ? profile.luteal_phase_length_days
    : Math.min(14, Math.max(11, Math.round(cycleLen * 0.42)));
  const individualizedOvulationDay =
    profile.post_menstrual_days && profile.post_menstrual_days >= 2 && profile.post_menstrual_days <= 25
      ? Math.min(cycleLen - 8, menstrualDurationDays + profile.post_menstrual_days + 1)
      : Math.max(menstrualDurationDays + 2, cycleLen - documentedLutealLen);

  let phase: IndividualizedCyclePhase = 'follicular';
  if (cycleDay <= menstrualDurationDays) {
    phase = 'menstrual';
    nutritionFocusEn.push(`Menstrual Phase (Day ${cycleDay} of ${cycleLen}-day cycle): prioritize heme/non-heme iron + vitamin C pairing, gentle warm digestive foods, hydration, and avoid aggressive fasting or extreme calorie restriction during blood loss.`);
    nutritionFocusBn.push(`ঋতুস্রাব পর্যায় (${cycleLen} দিনের চক্রের ${cycleDay}তম দিন): আয়রন ও ভিটামিন সি সমৃদ্ধ খাবার এবং পর্যাপ্ত তরল নিশ্চিত করুন; তীব্র উপবাস পরিহার করুন।`);
  } else if (cycleDay >= individualizedOvulationDay - 1 && cycleDay <= individualizedOvulationDay + 1) {
    phase = 'ovulatory_window';
    nutritionFocusEn.push(`Estimated Periovulatory Window (Day ${cycleDay} of observed ${cycleLen}-day cycle; estimated shift ~Day ${individualizedOvulationDay}): emphasize anti-inflammatory omega-3, cruciferous fiber, and zinc-rich seeds.`);
    nutritionFocusBn.push(`সম্ভাব্য ওভুলেশন পর্যায় (ব্যক্তিগত ${cycleLen} দিনের চক্রের ${cycleDay}তম দিন): প্রদাহ-বিরোধী ওমেগা-৩ ও আঁশযুক্ত খাবার অন্তর্ভুক্ত করুন।`);
  } else if (cycleDay > individualizedOvulationDay + 1) {
    phase = 'luteal';
    nutritionFocusEn.push(`Luteal Phase (Day ${cycleDay} of observed ${cycleLen}-day cycle): physiological resting energy/progesterone demand and insulin resistance may rise slightly — avoid extreme caloric deficits or rigid prolonged fasting; emphasize magnesium, vitamin B6, protein, and slow-release complex carbs.`);
    nutritionFocusBn.push(`লুটিয়াল পর্যায় (${cycleLen} দিনের চক্রের ${cycleDay}তম দিন): এ সময় অতিরিক্ত উপবাস ও ক্যালরি ঘাটতি এড়িয়ে ম্যাগনেসিয়াম, প্রোটিন ও জটিল শর্করা নিশ্চিত করুন।`);
  } else {
    phase = 'follicular';
    nutritionFocusEn.push(`Follicular Phase (Day ${cycleDay} of observed ${cycleLen}-day cycle): typically steadier insulin sensitivity; standard circadian or clinician-cleared nutrition plan with balanced protein and micronutrients.`);
    nutritionFocusBn.push(`ফলিকুলার পর্যায় (${cycleLen} দিনের চক্রের ${cycleDay}তম দিন): সুষম প্রোটিন ও মাইক্রোনিউট্রিয়েন্টসহ নিয়মিত পরিকল্পনা অনুসরণ করুন।`);
  }

  const defaultMaxFasting: 0 | 12 | 14 | 16 = (phase === 'menstrual' || phase === 'luteal') ? 14 : 16;
  const phaseTemplate = profile.fasting_phase_preferences?.[phase];
  const resolvedMaxFasting: 0 | 12 | 14 | 16 = phaseTemplate
    ? (!phaseTemplate.allow_fasting ? 0 : (phaseTemplate.max_fasting_hours ?? defaultMaxFasting))
    : defaultMaxFasting;

  return {
    is_applicable: true,
    cycle_status: 'regular',
    uncertainty_state: 'observed_regular',
    observed_cycle_length_days: cycleLen,
    estimated_cycle_day: cycleDay,
    estimated_phase: phase,
    estimated_ovulation_day: individualizedOvulationDay,
    projected_cycle_rollover: projectedCycleRollover,
    fasting_interaction:
      resolvedMaxFasting === 0
        ? 'contraindicated_amenorrhea'
        : (phase === 'menstrual' || phase === 'luteal')
        ? 'phase_precautions_avoid_extreme_deficit'
        : 'no_cycle_barrier',
    max_recommended_fasting_hours: resolvedMaxFasting,
    phase_template_override: phaseTemplate,
    nutrition_focus_en: nutritionFocusEn,
    nutrition_focus_bn: nutritionFocusBn,
    symptom_food_support_en: symptomSupportEn,
    cycle_caveat_en: projectedCycleRollover
      ? `Projected cycle rollover day ${cycleDay} based on patient's observed ${cycleLen}-day cycle from LMP (${effectiveLmp}); confirm bleeding start if next cycle shifts.`
      : `Calculated strictly from patient's observed ${cycleLen}-day cycle and LMP (${effectiveLmp}); confirm luteal/ovulatory timing clinically if used for symptom correlation.`,
    cycle_caveat_bn: projectedCycleRollover
      ? `রোগীর ${cycleLen} দিনের চক্র অনুযায়ী সম্ভাব্য পরবর্তী চক্রের ${cycleDay}তম দিন (${effectiveLmp} থেকে হিসাবকৃত); নতুন ঋতুস্রাব শুরু হলে তারিখ হালনাগাদ করুন।`
      : `রোগীর নিজস্ব নথিভুক্ত ${cycleLen} দিনের চক্র ও সর্বশেষ মাসিকের তারিখ থেকে হিসাবকৃত।`
  };
}

export function appendCycleCalendarEvent(
  profile: MenstrualCycleProfile | undefined,
  event: MenstrualCycleCalendarEvent
): MenstrualCycleProfile {
  const base: MenstrualCycleProfile = profile || {
    cycle_status: 'regular',
    uncertainty_state: 'insufficient_cycle_data'
  };
  const updatedEvents = [...(base.cycle_calendar_events || []), event].sort((a, b) => a.date.localeCompare(b.date));
  let updatedLmp = base.last_period_start_date;
  let updatedLen = base.cycle_length_days;

  if (event.event_type === 'period_start') {
    const periodStarts = updatedEvents.filter(e => e.event_type === 'period_start').map(e => e.date);
    if (periodStarts.length >= 2) {
      const prev = new Date(periodStarts[periodStarts.length - 2]);
      const curr = new Date(periodStarts[periodStarts.length - 1]);
      const diff = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
      if (diff >= 15 && diff <= 60) {
        updatedLen = diff;
      }
    }
    updatedLmp = event.date;
  }

  return {
    ...base,
    last_period_start_date: updatedLmp,
    cycle_length_days: updatedLen,
    uncertainty_state: base.cycle_status === 'regular' && updatedLmp && updatedLen ? 'observed_regular' : base.uncertainty_state,
    cycle_calendar_events: updatedEvents
  };
}

export function appendCycleSymptomLog(
  profile: MenstrualCycleProfile | undefined,
  symptom: MenstrualCycleSymptomLog
): MenstrualCycleProfile {
  const base: MenstrualCycleProfile = profile || {
    cycle_status: 'regular',
    uncertainty_state: 'insufficient_cycle_data'
  };
  return {
    ...base,
    symptom_logs: [...(base.symptom_logs || []), symptom].sort((a, b) => a.date.localeCompare(b.date))
  };
}
