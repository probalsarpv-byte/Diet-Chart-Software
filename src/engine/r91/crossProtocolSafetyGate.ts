/**
 * SHUDDHO Phase R9.1-E — Integrated Cross-Protocol Final Safety Gate (W06, W08)
 *
 * Performs unified cross-module safety verification across:
 *   1. Medications, Insulin & Diabetes Regimens vs Meal Timing / Fasting
 *   2. Insulin / Secretagogues vs Exercise Intensity & Glucose Safeguards
 *   3. Cumulative Supplement Upper Limits (UL) & Drug–Herbal Interactions
 *   4. Prescribed Hydration + Functional Drinks vs Clinical Fluid Limit (fluid_ml_max)
 *   5. Module Approval & Stale-State Integrity across Diet, Protocol Studio & Medications
 */

import { PatientProfile, WeeklyDietPlan } from '../../types';
import { R4ProtocolStudioData, SupplementProtocolItem } from '../../types/r4Protocol';
import { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '../r5InsulinEngine';
import { parseTimeString } from '../../clinical-safety/mealTimingEngine';

export interface CrossProtocolSafetyFinding {
  code: string;
  domain: 'medication_meal_timing' | 'insulin_exercise_fasting' | 'supplement_ul_interaction' | 'hydration_fluid_limit' | 'module_governance';
  severity: 'HARD_STOP' | 'CLINICAL_REVIEW_REQUIRED';
  message_en: string;
  message_bn: string;
}

export interface CrossProtocolSafetyGateResult {
  blocks_release: boolean;
  findings: CrossProtocolSafetyFinding[];
  blocking_reasons_en: string[];
  blocking_reasons_bn: string[];
  review_warnings_en: string[];
  evaluated_at: string;
}

function toDailyMultiplier(freq: string): number {
  switch (freq) {
    case 'twice_daily': return 2;
    case 'thrice_daily': return 3;
    case 'weekly': return 1 / 7;
    case 'twice_weekly': return 2 / 7;
    case 'three_times_weekly': return 3 / 7;
    case 'alternate_days': return 0.5;
    case 'as_needed':
    case 'single_bolus':
      return 0;
    default:
      return 1;
  }
}

export function evaluateCrossProtocolSafetyGate(options: {
  patient: PatientProfile;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r4Protocol?: R4ProtocolStudioData | null;
  standaloneSupplements?: SupplementProtocolItem[];
  medications?: R5MedicationRecord[];
  r5NutritionContract?: R5NutritionAdjustmentContract | null;
  isR4ProtocolDirty?: boolean;
}): CrossProtocolSafetyGateResult {
  const {
    patient,
    weeklyDietPlan,
    r4Protocol,
    standaloneSupplements = [],
    medications,
    r5NutritionContract,
    isR4ProtocolDirty
  } = options;

  const findings: CrossProtocolSafetyFinding[] = [];
  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records
  });
  const activeRecords = unifiedMeds.active_records;
  const searchTokens = unifiedMeds.active_search_tokens;

  const insulinCtx = analyzeInsulinRegimen(activeRecords);
  const diabetesRisk = analyzeCombinedDiabetesMedications(activeRecords);

  // ── 1. Medication Timing Collisions (Levothyroxine / CYP3A4 / Meal Buffers) ──
  const hasLevothyroxine = searchTokens.some(t => t.includes('levothyroxine') || t.includes('thyrox'));
  if (hasLevothyroxine && weeklyDietPlan?.days?.length) {
    const firstMeals = weeklyDietPlan.days
      .map(d => (d.meals || [])[0])
      .filter(Boolean);
    const levoRec = activeRecords.find(r => (r.generic_name || '').toLowerCase().includes('levothyroxine'));
    const levoTime = levoRec?.administration_times?.[0];
    const parsedLevo = levoTime ? parseTimeString(levoTime) : null;
    if (parsedLevo) {
      for (const meal of firstMeals) {
        const parsedMeal = parseTimeString(meal.scheduled_time || meal.target_time);
        if (parsedMeal && parsedMeal.totalMinutes >= parsedLevo.totalMinutes) {
          const diffMins = parsedMeal.totalMinutes - parsedLevo.totalMinutes;
          if (diffMins < 45) {
            findings.push({
              code: 'CROSS_LEVO_MEAL_COLLISION',
              domain: 'medication_meal_timing',
              severity: 'HARD_STOP',
              message_en: `Cross-protocol timing collision: Levothyroxine (${levoTime}) is within ${diffMins} minutes of first meal (${meal.scheduled_time || meal.target_time}); maintain >=45-60 min separation to protect absorption.`,
              message_bn: `ক্রস-প্রোটোকল সময় সংঘাত: লেভোথাইরক্সিন (${levoTime}) এবং প্রথম খাবারের (${meal.scheduled_time || meal.target_time}) মধ্যে ৪৫-৬০ মিনিটের ব্যবধান রাখা আবশ্যক।`
            });
            break;
          }
        }
      }
    }
  }

  // Check ONLY clinician-approved or current baseline supplements (never unapproved draft_candidate suggestions!)
  const allSupplements: SupplementProtocolItem[] = [
    ...(r4Protocol?.supplements || []),
    ...standaloneSupplements
  ].filter(
    s =>
      (s.approval_status === 'clinician_approved' || s.is_current_baseline_intake === true) &&
      s.approval_status !== 'rejected' &&
      s.approval_status !== 'discontinued'
  );

  if (hasLevothyroxine) {
    const levoRec = activeRecords.find(r => (r.generic_name || '').toLowerCase().includes('levothyroxine'));
    const levoParsed = levoRec?.administration_times?.[0] ? parseTimeString(levoRec.administration_times[0]) : null;
    if (levoParsed) {
      for (const sup of allSupplements) {
        const g = (sup.generic_nutrient || '').toLowerCase();
        if (g.includes('calcium') || g.includes('iron') || g.includes('magnesium') || g.includes('zinc')) {
          const supParsed = sup.administration_time && sup.administration_time !== 'UNKNOWN'
            ? parseTimeString(sup.administration_time)
            : null;
          if (supParsed) {
            const rawDiff = Math.abs(supParsed.totalMinutes - levoParsed.totalMinutes);
            const circularDiffMins = Math.min(rawDiff, 1440 - rawDiff);
            if (circularDiffMins < 240) {
              findings.push({
                code: 'CROSS_LEVO_MINERAL_SUPPLEMENT_COLLISION',
                domain: 'medication_meal_timing',
                severity: 'HARD_STOP',
                message_en: `Cross-protocol spacing collision: ${sup.generic_nutrient} (${sup.administration_time}) is within ${(circularDiffMins / 60).toFixed(1)}h of Levothyroxine (${levoRec?.administration_times?.[0]}); minimum 4.0h separation required.`,
                message_bn: `ক্রস-প্রোটোকল বিরতি লঙ্ঘন: ${sup.generic_nutrient} ও লেভোথাইরক্সিনের মধ্যে ন্যূনতম ৪ ঘণ্টার ব্যবধান আবশ্যক।`
              });
            }
          }
        }
      }
    }
  }

  // ── 2. Insulin / Secretagogue + Fasting / Exercise Hypoglycemia Cascade ──────
  const hasHypoglycemicRisk =
    insulinCtx.has_insulin ||
    diabetesRisk.active_classes.includes('sulfonylurea') ||
    diabetesRisk.active_classes.includes('meglitinide');

  if (hasHypoglycemicRisk) {
    const prolongedFastingDay = (weeklyDietPlan?.days || []).find(
      d => (d.fasting_schedule?.is_fasting || d.fasting_schedule?.is_fasting_active) &&
        (d.fasting_schedule?.planned_fasting_hours || 16) > 12
    );
    if (prolongedFastingDay) {
      findings.push({
        code: 'CROSS_INSULIN_PROLONGED_FASTING',
        domain: 'insulin_exercise_fasting',
        severity: 'HARD_STOP',
        message_en: `Cross-protocol conflict: Active insulin/secretagogue regimen is unsafe alongside >12h fasting scheduled on Day ${prolongedFastingDay.day_number}.`,
        message_bn: `ক্রস-প্রোটোকল ঝুঁকি: ইনসুলিন বা সালফোনিলইউরিয়া গ্রহণকালে দিন ${prolongedFastingDay.day_number}-এ ১২ ঘণ্টার বেশি উপবাস বিপজ্জনক।`
      });
    }

    if (r4Protocol?.exercise?.items && r4Protocol.exercise.items.length > 0) {
      const highRiskUnbufferedExercise = r4Protocol.exercise.items.find(ex => {
        if (ex.approval_status === 'contraindicated') return false;
        const mon = `${ex.monitoring_instructions_en || ''} ${(ex.stop_conditions_en || []).join(' ')}`.toLowerCase();
        const hasGlucosePrecaution = mon.includes('glucose') || mon.includes('sugar') || mon.includes('carb') || mon.includes('70 mg');
        const isIntenseOrLong = ex.intensity === 'vigorous' || (ex.intensity === 'moderate' && ex.duration_minutes > 45);
        return (isIntenseOrLong && !hasGlucosePrecaution) || (!hasGlucosePrecaution && insulinCtx.has_insulin);
      });
      if (highRiskUnbufferedExercise) {
        findings.push({
          code: 'CROSS_INSULIN_EXERCISE_HYPO_RISK',
          domain: 'insulin_exercise_fasting',
          severity: 'HARD_STOP',
          message_en: `Cross-protocol insulin-exercise hazard: "${highRiskUnbufferedExercise.title_en}" lacks mandatory pre-exercise capillary glucose & rapid-acting carbohydrate hypoglycemia safeguard.`,
          message_bn: `ক্রস-প্রোটোকল ইনসুলিন-ব্যায়াম ঝুঁকি: "${highRiskUnbufferedExercise.title_bn}"-এর জন্য ব্যায়াম-পূর্ব সুগার পরীক্ষা ও তাৎক্ষণিক শর্করা সুরক্ষা নির্দেশিকা অনুপস্থিত।`
        });
      }
    }
  }

  // ── 3. Cumulative Supplement UL & Warfarin / Herbal Interactions ─────────────
  const nutrientTotals: Record<string, number> = {};
  for (const sup of allSupplements) {
    const mult = toDailyMultiplier(sup.frequency);
    const val = typeof sup.elemental_dose_numeric === 'number' && Number.isFinite(sup.elemental_dose_numeric)
      ? sup.elemental_dose_numeric * mult
      : 0;
    const g = (sup.generic_nutrient || '').toLowerCase();
    if (g.includes('magnesium')) nutrientTotals.magnesium_mg = (nutrientTotals.magnesium_mg || 0) + val;
    if (g.includes('vitamin d') || g.includes('cholecalciferol')) nutrientTotals.vitd_iu = (nutrientTotals.vitd_iu || 0) + val;
    if (g.includes('zinc')) nutrientTotals.zinc_mg = (nutrientTotals.zinc_mg || 0) + val;
    if (g.includes('iron') || g.includes('ferrous')) nutrientTotals.iron_mg = (nutrientTotals.iron_mg || 0) + val;
  }

  if ((nutrientTotals.magnesium_mg || 0) > 350) {
    findings.push({
      code: 'CROSS_SUPP_UL_MAGNESIUM',
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
      message_en: `Cumulative supplemental Magnesium (${Math.round(nutrientTotals.magnesium_mg)} mg/day) exceeds the 350 mg/day tolerable upper limit (UL).`,
      message_bn: `সম্মিলিত সাপ্লিমেন্টাল ম্যাগনেসিয়াম (${Math.round(nutrientTotals.magnesium_mg)} মি.গ্রা./দিন) নিরাপদ ৩৫০ মি.গ্রা. সীমা অতিক্রম করেছে।`
    });
  }
  if ((nutrientTotals.vitd_iu || 0) > 4000) {
    findings.push({
      code: 'CROSS_SUPP_UL_VITAMIN_D',
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
      message_en: `Cumulative Vitamin D intake (${Math.round(nutrientTotals.vitd_iu)} IU/day) exceeds the 4000 IU/day standard upper limit without toxicologic justification.`,
      message_bn: `সম্মিলিত ভিটামিন ডি (${Math.round(nutrientTotals.vitd_iu)} IU/দিন) দৈনিক ৪০০০ IU নিরাপদ সীমা অতিক্রম করেছে।`
    });
  }
  if ((nutrientTotals.zinc_mg || 0) > 40) {
    findings.push({
      code: 'CROSS_SUPP_UL_ZINC',
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
      message_en: `Cumulative Zinc intake (${Math.round(nutrientTotals.zinc_mg)} mg/day) exceeds the 40 mg/day adult UL (copper depletion risk).`,
      message_bn: `সম্মিলিত জিঙ্ক (${Math.round(nutrientTotals.zinc_mg)} মি.গ্রা./দিন) দৈনিক ৪০ মি.গ্রা. সীমা অতিক্রম করেছে।`
    });
  }
  if ((nutrientTotals.iron_mg || 0) > 45) {
    findings.push({
      code: 'CROSS_SUPP_UL_IRON',
      domain: 'supplement_ul_interaction',
      severity: 'CLINICAL_REVIEW_REQUIRED',
      message_en: `Cumulative supplemental Iron (${Math.round(nutrientTotals.iron_mg)} mg/day) exceeds standard 45 mg/day UL and requires documented anemia monitoring.`,
      message_bn: `সম্মিলিত আয়রন (${Math.round(nutrientTotals.iron_mg)} মি.গ্রা./দিন) ৪৫ মি.গ্রা. সীমা অতিক্রম করেছে; চিকিৎসকের পর্যালোচনা প্রয়োজন।`
    });
  }

  // Warfarin / Anticoagulant + herbal/supplement bleeding hazard
  const hasWarfarin = searchTokens.some(t => t.includes('warfarin'));
  if (hasWarfarin) {
    const bleedingSup = allSupplements.find(s => {
      const n = `${s.generic_nutrient} ${s.brand_name || ''}`.toLowerCase();
      return ['vitamin k', 'phytonadione', 'ginkgo', 'garlic', 'turmeric', 'curcumin', 'fish oil', 'omega-3', 'ginseng'].some(k => n.includes(k));
    });
    if (bleedingSup) {
      findings.push({
        code: 'CROSS_WARFARIN_SUPPLEMENT_INTERACTION',
        domain: 'supplement_ul_interaction',
        severity: 'HARD_STOP',
        message_en: `Critical anticoagulant interaction: "${bleedingSup.generic_nutrient}" interferes with Warfarin INR stability / bleeding safety.`,
        message_bn: `মারাত্মক ওয়ারফারিন-সাপ্লিমেন্ট ইন্টারঅ্যাকশন: "${bleedingSup.generic_nutrient}" রক্তপাত বা INR অস্থিতিশীলতার ঝুঁকি তৈরি করে।`
      });
    }
  }

  // ── 4. Hydration + Functional Drinks vs Clinical Fluid Limit (fluid_ml_max) ──
  const fluidCeilingMl =
    r5NutritionContract?.nutrient_constraints?.fluid_ml_max ||
    patient.fluid_prescription?.total_fluid_limit_ml ||
    (patient.clinical_safety?.fluid_restriction?.is_restricted ? patient.clinical_safety.fluid_restriction.limit_ml : undefined);

  if (typeof fluidCeilingMl === 'number' && fluidCeilingMl > 0 && r4Protocol && !r4Protocol.reviewed_not_indicated) {
    const scheduledHydrationMl = r4Protocol.hydration?.total_scheduled_ml ||
      (r4Protocol.hydration?.hydration_events || []).reduce((s, e) => s + (e.volume_ml || 0), 0);
    const baselineHydrationMl = r4Protocol.hydration?.baseline_fluid_target_ml || 0;
    const effectiveMaxPrescribedMl = Math.max(scheduledHydrationMl, baselineHydrationMl);

    if (effectiveMaxPrescribedMl > fluidCeilingMl) {
      findings.push({
        code: 'CROSS_FLUID_LIMIT_EXCEEDED',
        domain: 'hydration_fluid_limit',
        severity: 'HARD_STOP',
        message_en: `Cross-protocol fluid limit violation: Protocol hydration (${effectiveMaxPrescribedMl} mL/day) exceeds prescribed fluid ceiling (${fluidCeilingMl} mL/day).`,
        message_bn: `তরল সীমা লঙ্ঘন: প্রোটোকল হাইড্রেশন (${effectiveMaxPrescribedMl} মি.লি./দিন) নির্ধারিত সর্বোচ্চ সীমা (${fluidCeilingMl} মি.লি./দিন) অতিক্রম করেছে।`
      });
    }
  }

  // ── 5. Protocol Studio Dirty / Unapproved Conflict Check ─────────────────────
  if (r4Protocol && !r4Protocol.reviewed_not_indicated) {
    if (isR4ProtocolDirty) {
      findings.push({
        code: 'CROSS_PROTOCOL_DIRTY_STATE',
        domain: 'module_governance',
        severity: 'HARD_STOP',
        message_en: 'Protocol Studio contains unsaved/stale modifications since last safety evaluation; review and re-approve before release.',
        message_bn: 'প্রোটোকল স্টুডিওতে অসংরক্ষিত পরিবর্তন রয়েছে; মুক্তির আগে পুনরায় যাচাই ও অনুমোদন প্রয়োজন।'
      });
    }
    if (r4Protocol.safety_evaluation?.overall_status === 'HARD_STOP') {
      findings.push({
        code: 'CROSS_PROTOCOL_R4_HARD_STOP',
        domain: 'module_governance',
        severity: 'HARD_STOP',
        message_en: 'Protocol Studio carries an unresolved clinical HARD_STOP safety finding.',
        message_bn: 'প্রোটোকল স্টুডিওতে একটি অমীমাংসিত ক্লিনিক্যাল হার্ড স্টপ বিদ্যমান।'
      });
    }
  }

  const hardStops = findings.filter(f => f.severity === 'HARD_STOP');
  const reviews = findings.filter(f => f.severity === 'CLINICAL_REVIEW_REQUIRED');

  return {
    blocks_release: hardStops.length > 0,
    findings,
    blocking_reasons_en: hardStops.map(f => f.message_en),
    blocking_reasons_bn: hardStops.map(f => f.message_bn),
    review_warnings_en: reviews.map(f => f.message_en),
    evaluated_at: new Date().toISOString()
  };
}
