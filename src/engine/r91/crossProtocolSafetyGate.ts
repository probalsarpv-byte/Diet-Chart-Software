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
import { reconcileFluidCeilings, warfarinReviewCandidate } from '../clinicalCorrection/ca0203Safety';
import { aggregateMealItemsNutrients, R8_BASELINE_FOODS, fn05PortionPresentation } from '../r8/foodFoundation';
import { fn07FluidLedgerReview } from '../hydrationEngine';
import { evaluatePatientFoodEligibility } from '../r8/knowledgeNetwork';
import { checkBound, convertKnownUnit, validRecipeBasis, mealSlotProblems, validNonnegative } from '../clinicalCorrection/constraintAudit';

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
      // R7 uses a clock string in its product key; malformed imports have no usable time.
      supById.set(s.id, typeof s.administration_time === 'string' ? s : { ...s, administration_time: 'UNKNOWN' });
    }
  }
  const allSupplementsForR7 = Array.from(supById.values());

  // Mineral cation chelation spacing against EVERY Levothyroxine / fluoroquinolone / tetracycline / bisphosphonate / PPI dose time
  const divalentMineralSups = protocolAndStandaloneSupplements.filter(s => {
    const g = `${s.generic_nutrient || ''} ${(s.ingredients || []).map(i => i.nutrient_name).join(' ')}`.toLowerCase();
    return g.includes('calcium') || g.includes('iron') || g.includes('ferrous') || g.includes('magnesium') || g.includes('zinc');
  });

  for (const chelateRec of [...levoRecs, ...chelationAbxOrBisRecs]) {
    const times = Array.isArray(chelateRec.administration_times) ? chelateRec.administration_times : [];
    const drugTimingIncomplete = chelateRec.is_timing_unknown || !times.length || times.some(t => !parseTimeString(t));
    const isLevo = levoRecs.includes(chelateRec);
    for (const sup of divalentMineralSups) {
      const supTimes = typeof sup.administration_time === 'string' ? sup.administration_time.split(',').map(t => t.trim()) : [];
      // An incomplete schedule needs review, even if other recorded times can be checked.
      if (drugTimingIncomplete || sup.is_timing_unknown || !supTimes.length || supTimes.some(t => !parseTimeString(t))) {
        findings.push({
          code: 'CROSS_DRUG_MINERAL_TIMING_UNVERIFIED',
          domain: 'medication_meal_timing',
          severity: 'CLINICAL_REVIEW_REQUIRED',
          message_en: `Cannot verify spacing between ${chelateRec.generic_name} and the mineral supplement (${sup.generic_nutrient}). Reconcile missing or invalid administration times before release.`,
          message_bn: `${chelateRec.generic_name} ও খনিজ সম্পূরকের (${sup.generic_nutrient}) মধ্যে সময়ের ব্যবধান যাচাই করা যায়নি। চূড়ান্ত অনুমোদনের আগে অনুপস্থিত বা ভুল সময় যাচাই করুন।`
        });
      }
      for (const drugTime of times) {
        const drugParsed = parseTimeString(drugTime);
        if (!drugParsed) continue;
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
    // FN08: no single-marker exception to a population UL. Therapeutic use needs a separate verified authority pathway.
    findings.push({
      code: ulCodeByNutrient[nid] || `CROSS_SUPP_UL_${nid.toUpperCase()}`,
      domain: 'supplement_ul_interaction',
      severity: 'HARD_STOP',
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
      if (s.approval_status === 'rejected' || s.approval_status === 'discontinued') return false;
      return warfarinReviewCandidate([s.generic_nutrient, s.brand_name, s.chemical_form, ...(s.ingredients || []).flatMap(i=>[i.nutrient_id,i.nutrient_name,i.chemical_form])]);
    });
    if (bleedingSup) {
      findings.push({
        code: 'CROSS_WARFARIN_SUPPLEMENT_INTERACTION',
        domain: 'supplement_ul_interaction',
        severity: 'HARD_STOP',
        message_en: `Potential anticoagulant interaction: "${bleedingSup.generic_nutrient}" requires prescriber review of formulation, dose, INR and indication before release.`,
        message_bn: `সম্ভাব্য ওয়ারফারিন-সাপ্লিমেন্ট মিথস্ক্রিয়া: "${bleedingSup.generic_nutrient}" এর ধরন, মাত্রা, INR ও প্রয়োজন চিকিৎসকের যাচাই প্রয়োজন।`
      });
    }
  }

  // ── 4. Hydration + Dietary Fluids vs Clinical Fluid Limit (without double counting) ──
  const fluidReconciliation = reconcileFluidCeilings([
    r5NutritionContract?.nutrient_constraints?.fluid_ml_max,
    patient.fluid_prescription?.total_fluid_limit_ml,
    patient.clinical_safety?.fluid_restriction?.is_restricted ? patient.clinical_safety.fluid_restriction.limit_ml : undefined
  ], Boolean(patient.clinical_safety?.fluid_restriction?.is_restricted||patient.fluid_prescription?.is_restricted||r4Protocol?.hydration?.is_restricted));
  const fluidCeilingMl = fluidReconciliation.limit;
  if (fluidReconciliation.invalid || fluidReconciliation.conflict) {
    findings.push({code:'CROSS_FLUID_LIMIT_RECONCILIATION',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:'Invalid or conflicting fluid ceilings require reconciliation with the prescriber.',message_bn:'তরলের সীমা অনির্ধারিত বা পরস্পরবিরোধী; চিকিৎসকের সঙ্গে যাচাই করুন।'});
  }
  if (fluidCeilingMl !== null) {
    const protoHydration = r4Protocol && !r4Protocol.reviewed_not_indicated ? r4Protocol.hydration : undefined;
    const rawEvents=protoHydration?.hydration_events;
    const events=Array.isArray(rawEvents)?rawEvents:[];
    const validEvents=events.filter(e=>e&&validNonnegative(e.volume_ml));
    const eventVolumesValid=Array.isArray(rawEvents)&&validEvents.length===events.length;
    const knownVolumes=[protoHydration?.total_scheduled_ml,protoHydration?.baseline_fluid_target_ml,validEvents.reduce((sum,e)=>sum+e.volume_ml,0)].filter((n):n is number=>validNonnegative(n));
    const scheduledHydrationMl=Math.max(0,...knownVolumes);
    if(protoHydration&&(!eventVolumesValid||!validNonnegative(protoHydration.total_scheduled_ml)||!validNonnegative(protoHydration.baseline_fluid_target_ml)))findings.push({code:'CROSS_FLUID_SCHEDULE_INVALID',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:'Malformed or unverified fluid schedule; reconcile recorded mL before release.',message_bn:'তরল শিডিউল অসম্পূর্ণ বা অবৈধ; পরিমাপ যাচাই প্রয়োজন।'});
    if (Number.isFinite(scheduledHydrationMl) && scheduledHydrationMl > fluidCeilingMl) {
      findings.push({code:'CROSS_FLUID_LIMIT_EXCEEDED',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:`Recorded scheduled fluids (${scheduledHydrationMl} mL) exceed the current fluid ceiling (${fluidCeilingMl} mL).`,message_bn:`নথিভুক্ত তরল (${scheduledHydrationMl} মি.লি.) নির্ধারিত সীমা (${fluidCeilingMl} মি.লি.) অতিক্রম করেছে।`});
    }
    // FN07 arithmetic uses only explicitly documented mL outside scheduled events. Draft ledger cannot authorize release.
    if(protoHydration?.fn07_fluid_ledger){
      const ledger=fn07FluidLedgerReview(protoHydration,fluidCeilingMl);
      for(const day of ledger.days)if(day.exceeds_ceiling)findings.push({code:'CROSS_FLUID_LEDGER_EXCEEDED',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:`Day ${day.day}: documented draft total ${day.known_total_ml} mL exceeds recorded ceiling ${fluidCeilingMl} mL.`,message_bn:`দিন ${day.day}: নথিভুক্ত খসড়া তরল নির্ধারিত সীমা অতিক্রম করেছে।`});
      if(!ledger.complete)findings.push({code:'CROSS_FLUID_LEDGER_INCOMPLETE',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:'Day-scoped draft fluid ledger is incomplete, overlapping or stale.',message_bn:'দিনভিত্তিক তরল খসড়া অসম্পূর্ণ বা পুরোনো।'});
    }
    // A draft ledger is not an independently validated, patient/visit/plan-bound authorization. Raw grams are not volume;
    // includes_dietary_fluids alone is not measurement or proof. A known excess is preserved above.
    findings.push({code:'CROSS_FLUID_TOTAL_UNVERIFIED',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:'Restricted total-fluid exposure requires independent patient/visit/plan-bound validation and prescriber authorization. The FN07 draft ledger is not a release authorization.',message_bn:'বর্তমান প্রোটোকলে মোট তরলের নির্ভরযোগ্য হিসাব যাচাই করা যাচ্ছে না। পানীয়, ওষুধ, রেসিপি ও ফিডিংয়ের পরিমাপসহ মোট তরল যাচাই ছাড়া প্রকাশ করা যাবে না।'});
  } else if (fluidReconciliation.active) {
    findings.push({code:'CROSS_FLUID_LIMIT_MISSING',domain:'hydration_fluid_limit',severity:'HARD_STOP',message_en:'Active fluid restriction has no valid numeric ceiling.',message_bn:'তরল সীমাবদ্ধতা সক্রিয়, কিন্তু বৈধ পরিমাণ নির্ধারিত নেই।'});
  }

  // ── Clinical correction: actual structured meals (including manual/hybrid authoring) ──
  if (weeklyDietPlan?.days?.length) {
    const n = r5NutritionContract?.nutrient_constraints;
    const foodMap = new Map(R8_BASELINE_FOODS.map(f=>[f.id,f]));
    const disallowed = (patient.clinician_disallowed_foods || []).map(v=>v.trim().toLowerCase()).filter(Boolean);
    const checkedFoodIds = new Set<string>();
    const block = (code:string,en:string,bn:string) => findings.push({code,domain:'module_governance',severity:'HARD_STOP',message_en:en,message_bn:bn,navigation_target:{tab:'diet',section:'clinical_safety'}});
    const dailyBounds: Array<{id:string;limit:number;unit:string;direction:'min'|'max'}> = [];
    const addMax = (id:string,value:unknown,unit:string) => {
      if (value == null) return;
      if (!validNonnegative(value)) { block('CROSS_INVALID_NUTRIENT_BOUND',`Invalid ${id} maximum; reconcile the recorded restriction.`,`অবৈধ ${id} সীমা; পুনরায় যাচাই করুন।`); return; }
      dailyBounds.push({id,limit:value,unit,direction:'max'});
    };
    // Existing CA-01 authority semantics: do not promote a legacy/guideline value into an approved prescription.
    const authorized = (p:unknown) => p==='clinician_approved' || p==='prescriber_documented';
    const addRecordedMax = (id:string,value:unknown,unit:string,provenance:unknown) => {
      if(value==null) return;
      if(!authorized(provenance)) {block('CROSS_NUTRIENT_AUTHORIZATION_UNVERIFIED',`Recorded ${id} restriction needs patient-specific authorization before release.`,`রোগীর ${id} সীমার অনুমোদন যাচাই প্রয়োজন।`);return;}
      addMax(id,value,unit);
    };
    if(r5NutritionContract?.patient_id && r5NutritionContract.patient_id!==patient.id) block('CROSS_CONTRACT_PATIENT_MISMATCH','Nutrition contract belongs to a different patient.','পুষ্টি চুক্তি অন্য রোগীর।');
    addRecordedMax('potassium',n?.potassium_mg_max,'mg',n?.potassium_mg_max_provenance);
    addRecordedMax('phosphorus',n?.phosphorus_mg_max,'mg',n?.phosphorus_mg_max_provenance);
    addRecordedMax('sodium',n?.sodium_mg_max,'mg',n?.sodium_mg_max_provenance);
    if (n?.carbohydrate_g_max != null && (authorized(n.carbohydrate_g_max_provenance) || n.carbohydrate_consistency_required)) addRecordedMax('available_carbohydrate',n.carbohydrate_g_max,'g',n.carbohydrate_g_max_provenance);
    if (n?.protein_g_per_kg_max != null) {
      if (!authorized(n.protein_g_per_kg_max_provenance)) block('CROSS_PROTEIN_MAX_UNVERIFIED','Recorded protein ceiling requires patient-specific authorization.','প্রোটিন সীমার অনুমোদন যাচাই প্রয়োজন।');
      else if (validNonnegative(patient.weight_kg) && patient.weight_kg>0 && validNonnegative(n.protein_g_per_kg_max)) addMax('protein',n.protein_g_per_kg_max*patient.weight_kg,'g');
      else block('CROSS_PROTEIN_MAX_UNVERIFIED','Protein ceiling cannot be calculated without valid weight and authorization.','ওজন ও প্রোটিন সীমা যাচাই করা প্রয়োজন।');
    }
    // Reuse only explicitly selected existing energy floor policies, not a new universal threshold.
    const floor = patient.bmr_floor_strategy==='clinician_custom' ? patient.custom_calorie_floor : patient.bmr_floor_strategy==='clamped_to_bmr' && patient.population_group!=='pediatric' && patient.population_group!=='pregnancy' ? patient.calculated?.bmr : undefined;
    if(floor!=null){if(validNonnegative(floor)&&floor>0) dailyBounds.push({id:'energy',limit:floor,unit:'kcal',direction:'min'});else block('CROSS_ENERGY_FLOOR_UNVERIFIED','Selected energy floor is invalid.','নির্ধারিত শক্তি সীমা যাচাই প্রয়োজন।');}
    const mealTargets = Object.entries(r5NutritionContract?.meal_carbohydrate_targets || {}).filter(([,v])=>v && ['clinician_approved','prescriber_documented'].includes(v.provenance));
    const seenDays = new Set<number>();
    for (const day of weeklyDietPlan.days) {
      const label = `Day ${day.day_number}`;
      if (seenDays.has(day.day_number) || !Number.isInteger(day.day_number) || day.day_number<1 || !day.meals?.some(m=>m.items?.length)) block('CROSS_INVALID_PLAN_DAY',`${label}: missing or duplicate diet content.`,`${label}: খাদ্যতালিকা অসম্পূর্ণ বা পুনরাবৃত্ত।`);
      seenDays.add(day.day_number);
      for (const meal of day.meals || []) for (const item of meal.items || []) {
        const recipe = Boolean(item.is_recipe_item || item.recipe_reference);
        if (recipe && !validRecipeBasis(item.recipe_reference)) {
          block('CROSS_RECIPE_BASIS_UNVERIFIED',`${label}: recipe ${item.food_id} has no verified serving/ingredient basis.`,`${label}: রেসিপির পরিবেশন ও উপাদান যাচাই প্রয়োজন।`);
          continue;
        }
        if (!recipe && (!validNonnegative(item.raw_weight_g) || item.raw_weight_g===0)) block('CROSS_INVALID_FOOD_PORTION',`${label}: invalid portion ${item.food_id}.`,`${label}: খাবারের পরিমাণ অবৈধ।`);
        if(!recipe){const source=foodMap.get(item.food_id);if(!source||!fn05PortionPresentation(source,item.raw_weight_g).known)block('CROSS_FOOD_PORTION_BASIS_UNVERIFIED',`${label}: ${item.food_id} cooking/composition basis requires review.`,`${label}: খাবারের পরিমাণ ও রান্নার ভিত্তি যাচাই প্রয়োজন।`);}
        // Existing direct-food gates remain authoritative; this check also reaches recipe ingredients.
        const ids = recipe ? (item.recipe_reference?.ingredients_snapshot || []).map(i=>i.food_id) : [item.food_id];
        for (const id of ids) {
          if (checkedFoodIds.has(id)) continue;
          checkedFoodIds.add(id);
          const food = foodMap.get(id);
          if (!food || food.review_status==='unreviewed_import' || food.review_status==='flagged_for_review') {
            block('CROSS_FOOD_IDENTITY_UNVERIFIED',`Food/ingredient ${id} is missing or requires clinical composition review.`,`খাবার/উপাদান ${id} যাচাই প্রয়োজন।`); continue;
          }
          const eligibility = evaluatePatientFoodEligibility(food,patient,{r5NutritionContract:r5NutritionContract || undefined,labSummary:r7LabSummary});
          const names = [food.id,food.name_en,food.name_bn].map(v=>(v||'').toLowerCase());
          if (!eligibility.is_safe_for_patient || disallowed.some(d=>names.some(v=>v.includes(d)))) block('CROSS_FOOD_OR_INGREDIENT_EXCLUDED',`Food or ingredient ${id} conflicts with a recorded allergy/exclusion. ${eligibility.exclusion_reasons_en.join(' ')}`,`খাবার/উপাদান ${id} অ্যালার্জি বা নিষেধাজ্ঞার সঙ্গে সাংঘর্ষিক। ${eligibility.exclusion_reasons_bn.join(' ')}`);
        }
      }
      {
        const coreIds=['energy','protein','available_carbohydrate','total_fat'];
        const totals = aggregateMealItemsNutrients((day.meals||[]).flatMap(m=>m.items||[]),[...new Set([...coreIds,...dailyBounds.map(b=>b.id)])]);
        for(const id of coreIds) if(!totals[id] || totals[id].is_incomplete || totals[id].total_foods_count===0) block('CROSS_CORE_NUTRIENT_INCOMPLETE',`${label}: ${id} exposure is incomplete.`,`${label}: ${id} পুষ্টিমান অসম্পূর্ণ।`);
        for (const bound of dailyBounds) {
          let extra=0, uncertain=bound.direction==='max' && r7Exposure.incomplete_items.length>0;
          const exposure=bound.direction==='max' ? r7Exposure.exposures_by_nutrient[bound.id] : undefined;
          if (exposure && exposure.combined_daily!==0) {
            uncertain=true;
            const v=convertKnownUnit(exposure.combined_daily,exposure.unit,bound.unit); if(v!==null) extra=v;
          }
          const result=checkBound({subtotal:totals[bound.id],bound,direction:bound.direction,extraExposure:extra,extraUncertain:uncertain});
          if(result.status!=='compliant') block(result.status==='violated'?'CROSS_DAILY_BOUND_EXCEEDED':'CROSS_DAILY_BOUND_UNVERIFIED',`${label}: ${bound.id} ${result.status==='violated'?'does not meet':'cannot be verified against'} the recorded ${bound.direction} ${bound.limit} ${bound.unit}.`,`${label}: ${bound.id}-এর নির্ধারিত সীমা ${bound.limit} ${bound.unit} ${result.status==='violated'?'মানছে না':'যাচাই করা যাচ্ছে না'}।`);
        }
      }
      for (const problem of mealSlotProblems((day.meals||[]).map(m=>m.meal_type),mealTargets.filter(([,t])=>t && (t.required_meal_occasion || t.min_carbs_g!=null || t.max_carbs_g!=null)).map(([slot])=>slot),mealTargets.filter(([,t])=>t && (t.required_meal_occasion || (t.min_carbs_g!=null && t.min_carbs_g>0))).map(([slot])=>slot))) block('CROSS_REQUIRED_MEAL_SCOPE',`${label}: ${problem}.`,`বেলার তথ্য অসম্পূর্ণ: ${label} ${problem}।`);
      for (const meal of day.meals||[]) {
        const spec=mealTargets.find(([slot])=>slot===meal.meal_type)?.[1];
        if(!spec) continue;
        const sub=aggregateMealItemsNutrients(meal.items,['available_carbohydrate']).available_carbohydrate;
        for (const [direction,limit] of [['min',spec.min_carbs_g],['max',spec.max_carbs_g]] as const) {
          if(limit==null) continue;
          const result=checkBound({subtotal:sub,bound:{limit,unit:'g'},direction});
          if(result.status!=='compliant') block('CROSS_MEAL_CARB_RANGE',`${label} ${meal.meal_type}: prescribed carbohydrate ${direction} ${limit} g ${result.status==='violated'?'not met':'unverified'}.`,`${label} ${meal.meal_type}: শর্করার নির্ধারিত ${direction} ${limit} গ্রাম ${result.status==='violated'?'মানছে না':'যাচাই করা যায়নি'}।`);
        }
      }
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
