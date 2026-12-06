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
import { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '../r5InsulinEngine';
import { parseTimeString } from '../../clinical-safety/mealTimingEngine';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import { foodBelongsToCategory } from '../r8/foodFoundation';

export type ClinicalSafetyTier =
  | 'INFORMATIONAL_ADVISORY'
  | 'OPTIONAL_CONSIDERATION'
  | 'CLINICAL_REVIEW_REQUIRED'
  | 'HARD_STOP';

export interface CrossProtocolSafetyFinding {
  finding_id?: string;
  code: string;
  domain: 'medication_meal_timing' | 'insulin_exercise_fasting' | 'supplement_ul_interaction' | 'hydration_fluid_limit' | 'module_governance';
  severity: ClinicalSafetyTier;
  message_en: string;
  message_bn: string;
  affected_components?: string[];
  evidence?: string;
  navigation_target?: {
    tab: 'assessment' | 'diet' | 'protocol' | 'intelligence' | 'report';
    section?: string;
  };
}

export interface ClinicalReviewResolutionRecord {
  finding_id: string;
  code: string;
  clinical_reason: string;
  affected_components: string[];
  evidence?: string;
  clinician_decision: 'acknowledged_and_mitigated' | 'clinically_justified_override' | 'deferred';
  resolution_rationale: string;
  clinician_id: string;
  resolved_at: string;
  context_fingerprint: string;
}

export interface CrossProtocolSafetyGateResult {
  blocks_release: boolean;
  findings: CrossProtocolSafetyFinding[];
  unresolved_mandatory_reviews: CrossProtocolSafetyFinding[];
  resolved_reviews: ClinicalReviewResolutionRecord[];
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
  candidateSupplements?: SupplementProtocolItem[];
  medications?: R5MedicationRecord[];
  r5NutritionContract?: R5NutritionAdjustmentContract | null;
  r7LabSummary?: R7LabIntelligenceSummary;
  isR4ProtocolDirty?: boolean;
  isDietPlanDirty?: boolean;
  clinicalReviewResolutions?: ClinicalReviewResolutionRecord[];
  contextFingerprint?: string;
}): CrossProtocolSafetyGateResult {
  const {
    patient,
    weeklyDietPlan,
    r4Protocol,
    standaloneSupplements = [],
    candidateSupplements = [],
    medications,
    r5NutritionContract,
    r7LabSummary,
    isR4ProtocolDirty,
    isDietPlanDirty,
    clinicalReviewResolutions = [],
    contextFingerprint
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

  // ── 1. Medication Timing Collisions Across EVERY Record & Administration Time ──
  const levoRecs = activeRecords.filter(r => {
    const n = `${r.generic_name || ''} ${r.brand_name || ''}`.toLowerCase();
    return n.includes('levothyroxine') || n.includes('thyrox');
  });
  const ppiRecs = activeRecords.filter(r => {
    const n = `${r.generic_name || ''} ${r.brand_name || ''}`.toLowerCase();
    return ['omeprazole', 'pantoprazole', 'esomeprazole', 'rabeprazole', 'lansoprazole', 'dexlansoprazole'].some(k => n.includes(k));
  });
  const chelationAbxOrBisRecs = activeRecords.filter(r => {
    const n = `${r.generic_name || ''} ${r.brand_name || ''}`.toLowerCase();
    return ['alendronate', 'risedronate', 'ibandronate', 'ciprofloxacin', 'levofloxacin', 'moxifloxacin', 'doxycycline', 'tetracycline'].some(k => n.includes(k));
  });

  if (levoRecs.length > 0 && weeklyDietPlan?.days?.length) {
    const mealsToCheck = weeklyDietPlan.days.flatMap(d => (d.meals || []).slice(0, 2));
    for (const levoRec of levoRecs) {
      const times = (levoRec.administration_times || []).filter(Boolean);
      for (const levoTime of times) {
        const parsedLevo = parseTimeString(levoTime);
        if (!parsedLevo) continue;
        for (const meal of mealsToCheck) {
          const parsedMeal = parseTimeString(meal.scheduled_time || meal.target_time);
          if (!parsedMeal) continue;
          const forwardDiff = (parsedMeal.totalMinutes - parsedLevo.totalMinutes + 1440) % 1440;
          // Block only genuine post-pill too-early intake (0..44 min after dosing) — leave harmless distant/bedtime dosing unobstructed
          if (forwardDiff < 45) {
            findings.push({
              code: 'CROSS_LEVO_MEAL_COLLISION',
              domain: 'medication_meal_timing',
              severity: 'HARD_STOP',
              message_en: `Cross-protocol timing collision: Levothyroxine (${levoTime}) is within ${forwardDiff} minutes of "${meal.title_en || meal.meal_type}" (${meal.scheduled_time || meal.target_time}); maintain >=45-60 min separation to protect absorption.`,
              message_bn: `ক্রস-প্রোটোকল সময় সংঘাত: লেভোথাইরক্সিন (${levoTime}) এবং খাবারের (${meal.scheduled_time || meal.target_time}) মধ্যে ৪৫-৬০ মিনিটের ব্যবধান রাখা আবশ্যক।`
            });
            break;
          }
        }
      }
    }
  }

  // Check ALL approved/baseline/prescribed supplements AND candidate supplements included for protocol combination review
  const protocolAndStandaloneSupplements: SupplementProtocolItem[] = [
    ...(r4Protocol?.supplements || []),
    ...standaloneSupplements
  ].filter(
    s =>
      (s.approval_status === 'clinician_approved' || s.is_current_baseline_intake === true || s.source === 'patient_baseline_intake') &&
      s.approval_status !== 'rejected' &&
      s.approval_status !== 'discontinued'
  );

  // Deduplicate exact item IDs while merging candidateSupplements cleanly
  const supById = new Map<string, SupplementProtocolItem>();
  for (const s of [...protocolAndStandaloneSupplements, ...candidateSupplements]) {
    if (s.approval_status !== 'rejected' && s.approval_status !== 'discontinued') {
      supById.set(s.id, s);
    }
  }
  const allSupplementsForR7 = Array.from(supById.values());

  // Mineral cation chelation spacing against EVERY Levothyroxine / fluoroquinolone / tetracycline / bisphosphonate / PPI dose time
  const divalentMineralSups = protocolAndStandaloneSupplements.filter(s => {
    const g = `${s.generic_nutrient || ''} ${(s.ingredients || []).map(i => i.nutrient_name).join(' ')}`.toLowerCase();
    return g.includes('calcium') || g.includes('iron') || g.includes('ferrous') || g.includes('magnesium') || g.includes('zinc');
  });

  for (const chelateRec of [...levoRecs, ...chelationAbxOrBisRecs]) {
    const times = (chelateRec.administration_times || []).filter(Boolean);
    const isLevo = levoRecs.includes(chelateRec);
    for (const drugTime of times) {
      const drugParsed = parseTimeString(drugTime);
      if (!drugParsed) continue;
      for (const sup of divalentMineralSups) {
        const supTimes = (sup.administration_time || '')
          .split(',')
          .map(t => t.trim())
          .filter(t => t && t.toUpperCase() !== 'UNKNOWN');
        for (const supTime of supTimes) {
          const supParsed = parseTimeString(supTime);
          if (!supParsed) continue;
          const rawDiff = Math.abs(supParsed.totalMinutes - drugParsed.totalMinutes);
          const circularDiffMins = Math.min(rawDiff, 1440 - rawDiff);
          if (circularDiffMins < 240) {
            findings.push({
              code: isLevo ? 'CROSS_LEVO_MINERAL_SUPPLEMENT_COLLISION' : 'CROSS_DRUG_MINERAL_CHELATION_COLLISION',
              domain: 'medication_meal_timing',
              severity: 'HARD_STOP',
              message_en: `Cross-protocol spacing collision: ${sup.generic_nutrient} (${supTime}) is within ${(circularDiffMins / 60).toFixed(1)}h of ${chelateRec.generic_name} (${drugTime}); minimum 4.0h separation required.`,
              message_bn: `ক্রস-প্রোটোকল বিরতি লঙ্ঘন: ${sup.generic_nutrient} ও ${chelateRec.generic_name}-এর মধ্যে ন্যূনতম ৪ ঘণ্টার ব্যবধান আবশ্যক।`
            });
          }
        }
      }
    }
  }

  for (const ppiRec of ppiRecs) {
    const ppiTime = (ppiRec.administration_times || [])[0];
    if (!ppiTime) continue;
    const ppiParsed = parseTimeString(ppiTime);
    if (!ppiParsed) continue;
    const calCarb = divalentMineralSups.find(s => `${s.generic_nutrient} ${s.chemical_form || ''}`.toLowerCase().includes('calcium carbonate'));
    if (calCarb) {
      findings.push({
        code: 'CROSS_PPI_CALCIUM_CARBONATE_REVIEW',
        domain: 'medication_meal_timing',
        severity: 'CLINICAL_REVIEW_REQUIRED',
        message_en: `PPI (${ppiRec.generic_name}) reduces gastric acid absorption of Calcium Carbonate ("${calCarb.generic_nutrient}"); consider Calcium Citrate or clinical monitoring.`,
        message_bn: `পিপিআই (${ppiRec.generic_name}) ক্যালসিয়াম কার্বোনেট শোষণে বাধা দিতে পারে; ক্যালসিয়াম সাইট্রেট বিবেচনা করুন।`
      });
    }
  }

  // ── 2. Insulin / Secretagogue + Fasting / Structured Exercise Hypoglycemia Cascade ──────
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
        // Structured safety boolean fields take precedence over text keywords
        if (ex.hypoglycemia_rescue_precaution_verified === false) return true;
        if (ex.hypoglycemia_rescue_precaution_verified === true && ex.glucose_monitoring_required === true) return false;
        const mon = `${ex.monitoring_instructions_en || ''} ${(ex.stop_conditions_en || []).join(' ')}`.toLowerCase();
        const hasTextPrecaution = mon.includes('glucose') || mon.includes('sugar') || mon.includes('carb') || mon.includes('70 mg');
        const isIntenseOrLong = ex.intensity === 'vigorous' || ex.intensity === 'high_intensity' || (ex.intensity === 'moderate' && ex.duration_minutes > 45);
        return (isIntenseOrLong && !hasTextPrecaution) || (!hasTextPrecaution && insulinCtx.has_insulin);
      });
      if (highRiskUnbufferedExercise) {
        findings.push({
          code: 'CROSS_INSULIN_EXERCISE_HYPO_RISK',
          domain: 'insulin_exercise_fasting',
          severity: 'HARD_STOP',
          message_en: `Cross-protocol insulin-exercise hazard: "${highRiskUnbufferedExercise.title_en}" lacks verified pre-exercise capillary glucose & rapid-acting carbohydrate hypoglycemia safeguard.`,
          message_bn: `ক্রস-প্রোটোকল ইনসুলিন-ব্যায়াম ঝুঁকি: "${highRiskUnbufferedExercise.title_bn}"-এর জন্য ব্যায়াম-পূর্ব সুগার পরীক্ষা ও তাৎক্ষণিক শর্করা সুরক্ষা নির্দেশিকা অনুপস্থিত।`
        });
      }
    }
  }

  // ── 3. Population-Aware Cumulative Supplement UL, Missing Elemental Doses & Interactions (via R7) ──
  const r7Exposure = calculateR7SupplementExposure({
    supplements: allSupplementsForR7,
    patient,
    labSummary: r7LabSummary
  });

  if (r7Exposure.incomplete_items.length > 0) {
    findings.push({
      code: 'CROSS_SUPP_UNKNOWN_ELEMENTAL_DOSE',
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
      message_en: `Unknown/unstandardized supplement elemental dose prevents cumulative UL verification: ${r7Exposure.incomplete_items[0]}`,
      message_bn: `অজানা বা অনির্ধারিত এলিমেন্টাল ডোজের কারণে সাপ্লিমেন্টের সর্বোচ্চ নিরাপদ সীমা (UL) যাচাই করা সম্ভব হয়নি; ডোজ নিশ্চিত করুন।`
    });
  }

  const ulCodeByNutrient: Record<string, string> = {
    magnesium: 'CROSS_SUPP_UL_MAGNESIUM',
    vitamin_d3: 'CROSS_SUPP_UL_VITAMIN_D',
    zinc: 'CROSS_SUPP_UL_ZINC',
    iron: 'CROSS_SUPP_UL_IRON'
  };

  for (const [nid, bucket] of Object.entries(r7Exposure.exposures_by_nutrient)) {
    if (!bucket.exceeds_ul) continue;
    const isIronOnlyReview = nid === 'iron' && bucket.combined_daily <= 65 && (r7LabSummary?.observations?.ferritin?.normalized_value ?? 0) < 30;
    findings.push({
      code: ulCodeByNutrient[nid] || `CROSS_SUPP_UL_${nid.toUpperCase()}`,
      domain: 'supplement_ul_interaction',
      severity: isIronOnlyReview ? 'CLINICAL_REVIEW_REQUIRED' : 'HARD_STOP',
      message_en: `Cumulative ${bucket.nutrient_name} (${bucket.combined_daily} ${bucket.unit}/day = approved ${bucket.current_approved_daily} + candidate ${bucket.proposed_candidate_daily}) exceeds ${bucket.ul_life_stage} Tolerable Upper Limit (${bucket.tolerable_upper_limit} ${bucket.unit}/day).`,
      message_bn: `সম্মিলিত ${bucket.nutrient_name} (${bucket.combined_daily} ${bucket.unit}/দিন) রোগীর বয়স/অবস্থা (${bucket.ul_life_stage}) অনুযায়ী সর্বোচ্চ নিরাপদ সীমা (${bucket.tolerable_upper_limit} ${bucket.unit}/দিন) অতিক্রম করেছে।`
    });
  }

  for (const blockMsg of r7Exposure.safety_blocks) {
    findings.push({
      code: 'CROSS_SUPP_R7_CLINICAL_BLOCK',
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
      message_en: blockMsg,
      message_bn: blockMsg
    });
  }

  // Warfarin / Anticoagulant + herbal/supplement bleeding hazard
  const hasWarfarin = searchTokens.some(t => t.includes('warfarin'));
  if (hasWarfarin) {
    const bleedingSup = allSupplementsForR7.find(s => {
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

  // ── 4. Hydration + Dietary Fluids vs Clinical Fluid Limit (without double counting) ──
  const fluidCeilingMl =
    r5NutritionContract?.nutrient_constraints?.fluid_ml_max ||
    patient.fluid_prescription?.total_fluid_limit_ml ||
    (patient.clinical_safety?.fluid_restriction?.is_restricted ? patient.clinical_safety.fluid_restriction.limit_ml : undefined);

  if (typeof fluidCeilingMl === 'number' && fluidCeilingMl > 0) {
    const protoHydration = r4Protocol && !r4Protocol.reviewed_not_indicated ? r4Protocol.hydration : undefined;
    const linkedDietItemIds = new Set(
      (protoHydration?.hydration_events || []).map(ev => ev.linked_diet_item_id).filter(Boolean)
    );
    const scheduledHydrationMl = protoHydration
      ? Math.max(
          protoHydration.total_scheduled_ml || 0,
          protoHydration.baseline_fluid_target_ml || 0,
          (protoHydration.hydration_events || []).reduce((s, e) => s + (e.volume_ml || 0), 0)
        )
      : 0;

    // Aggregate unlinked dietary beverages (milk, coconut water, broth/soup, juices, herbal teas) per day
    const maxDietaryFluidMl = protoHydration?.includes_dietary_fluids
      ? 0
      : (weeklyDietPlan?.days || []).reduce((maxDayMl, day) => {
          const dayFluidMl = (day.meals || []).flatMap(m => m.items || []).reduce((s, it) => {
            if (linkedDietItemIds.has(it.id)) return s;
            const nm = `${it.food_name_en || ''} ${it.food_name_bn || ''}`.toLowerCase();
            const isFluidFood =
              ((it.category ? foodBelongsToCategory(it as any, 'beverage') : false) ||
                ['milk', 'water', 'coconut water', 'broth', 'soup', 'juice', 'lassi', 'yogurt drink', 'herbal tea', 'দুধ', 'পানি', 'ডাবের', 'স্যুপ'].some(k => nm.includes(k))) &&
              !nm.includes('powder') &&
              !nm.includes('গুঁড়া');
            return isFluidFood ? s + (it.raw_weight_g || 0) : s;
          }, 0);
          return Math.max(maxDayMl, dayFluidMl);
        }, 0);

    const combinedDailyFluidMl = Math.round(scheduledHydrationMl + maxDietaryFluidMl);

    if (combinedDailyFluidMl > fluidCeilingMl) {
      findings.push({
        code: 'CROSS_FLUID_LIMIT_EXCEEDED',
        domain: 'hydration_fluid_limit',
        severity: 'HARD_STOP',
        message_en: `Cross-protocol fluid limit violation: Combined hydration (${scheduledHydrationMl} mL protocol + ${Math.round(maxDietaryFluidMl)} mL dietary liquids = ${combinedDailyFluidMl} mL/day) exceeds prescribed fluid ceiling (${fluidCeilingMl} mL/day).`,
        message_bn: `তরল সীমা লঙ্ঘন: প্রোটোকল ও খাদ্যতালিকার সম্মিলিত তরল (${combinedDailyFluidMl} মি.লি./দিন) নির্ধারিত সর্বোচ্চ সীমা (${fluidCeilingMl} মি.লি./দিন) অতিক্রম করেছে।`
      });
    }
  }

  // ── 5. Protocol & Diet Dirty / Unapproved Conflict Check ─────────────────────
  if (isDietPlanDirty) {
    findings.push({
      code: 'CROSS_DIET_DIRTY_STATE',
      domain: 'module_governance',
      severity: 'HARD_STOP',
      message_en: 'Diet Chart contains unsaved/unverified edits affecting cross-protocol medication, fluid, or carbohydrate alignment; save and re-validate before release.',
      message_bn: 'ডায়েট চার্টে অসংরক্ষিত পরিবর্তন রয়েছে; চূড়ান্ত মুক্তির আগে পুনরায় যাচাই ও অনুমোদন প্রয়োজন।'
    });
  }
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

  const domainNavTab = (domain: CrossProtocolSafetyFinding['domain']): 'assessment' | 'diet' | 'protocol' | 'intelligence' | 'report' => {
    switch (domain) {
      case 'medication_meal_timing': return 'assessment';
      case 'insulin_exercise_fasting': return 'diet';
      case 'supplement_ul_interaction':
      case 'hydration_fluid_limit': return 'protocol';
      default: return 'report';
    }
  };

  const enrichedFindings: CrossProtocolSafetyFinding[] = findings.map((f, idx) => ({
    ...f,
    finding_id: f.finding_id || `${f.code}_${idx + 1}`,
    affected_components: f.affected_components || [f.domain],
    navigation_target: f.navigation_target || { tab: domainNavTab(f.domain), section: f.domain }
  }));

  const hardStops = enrichedFindings.filter(f => f.severity === 'HARD_STOP');
  const mandatoryReviews = enrichedFindings.filter(f => f.severity === 'CLINICAL_REVIEW_REQUIRED');
  const resolvedReviews: ClinicalReviewResolutionRecord[] = [];
  const unresolvedReviews: CrossProtocolSafetyFinding[] = [];

  for (const rev of mandatoryReviews) {
    const match = clinicalReviewResolutions.find(r =>
      (r.finding_id === rev.finding_id || r.code === rev.code) &&
      r.clinician_decision !== 'deferred' &&
      Boolean(r.resolution_rationale && r.resolution_rationale.trim().length > 0) &&
      Boolean(r.clinician_id && r.clinician_id.trim().length > 0) &&
      (!contextFingerprint || r.context_fingerprint === contextFingerprint)
    );
    if (match) {
      resolvedReviews.push(match);
    } else {
      unresolvedReviews.push(rev);
    }
  }

  return {
    blocks_release: hardStops.length > 0 || unresolvedReviews.length > 0,
    findings: enrichedFindings,
    unresolved_mandatory_reviews: unresolvedReviews,
    resolved_reviews: resolvedReviews,
    blocking_reasons_en: [
      ...hardStops.map(f => f.message_en),
      ...unresolvedReviews.map(f => `Mandatory clinical review required (${f.code}): ${f.message_en}`)
    ],
    blocking_reasons_bn: [
      ...hardStops.map(f => f.message_bn),
      ...unresolvedReviews.map(f => `বাধ্যতামূলক ক্লিনিক্যাল পর্যালোচনা প্রয়োজন (${f.code}): ${f.message_bn}`)
    ],
    review_warnings_en: unresolvedReviews.map(f => f.message_en),
    evaluated_at: new Date().toISOString()
  };
}
