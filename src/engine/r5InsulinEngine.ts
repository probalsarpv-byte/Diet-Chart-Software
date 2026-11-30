/**
 * SHUDDHO Phase R5 + R9.1 — Insulin & Multi-Class Diabetes Medication Intelligence Engine
 *
 * Clinical Intelligence for:
 * 1. Multiple Insulin Regimen Preservation (Basal, Rapid Bolus, Regular, NPH, Premixed, Pump, AID, Unknown).
 *    Preserves EVERY active insulin product and EVERY scheduled administration time (never `administration_times?.[0]`!).
 * 2. ZERO AUTONOMOUS ICR / ISF GENERATION: Only licensed prescribers determine insulin dosing ratios.
 *    Shuddho records prescriber values but NEVER invents or calculates pump / injection doses.
 * 3. Multi-Class Diabetes Pharmacotherapy Risk & Nutrition Coordination:
 *    Insulin, Sulfonylureas, Meglitinides, SGLT2i, GLP-1 RAs, Dual GIP/GLP-1 RAs,
 *    DPP-4i, Biguanide (Metformin), Thiazolidinediones, Alpha-Glucosidase Inhibitors,
 *    and decomposed fixed-dose combination products.
 * 4. Hypoglycemia & euDKA Rescue Mandates in English and Bengali.
 */

import {
  R5MedicationRecord,
  InsulinRegimenType,
  InsulinRegimenContext,
  IndividualInsulinExposure,
  InsulinAdministrationEvent,
  DiabetesMedicationClass,
  CombinedMedicationMetabolicRisk
} from '../types/r5Systems';
import { extractDecomposedIngredients } from './canonicalMedicationReconciliation';

const PREMIX_PATTERNS = [
  '70/30',
  '30/70',
  '50/50',
  '75/25',
  '25/75',
  'premix',
  'biphasic',
  'mixtard',
  'novomix',
  'humalog mix',
  'ryzodeg'
];
const BASAL_ANALOGS = ['glargine', 'detemir', 'degludec', 'lantus', 'toujeo', 'basaglar', 'levemir', 'tresiba', 'gansulin'];
const RAPID_ANALOGS = ['lispro', 'aspart', 'glulisine', 'ultra-rapid aspart', 'novorapid', 'humalog', 'apidra', 'fiasp'];
const NPH_INSULIN = ['isophane', 'nph', 'human insulin nph', 'insulatard', 'humulin n', 'novolin n'];
const REGULAR_INSULIN = ['regular insulin', 'human insulin regular', 'soluble insulin', 'actrapid', 'humulin r', 'novolin r', 'insulin r'];

export interface InsulinClassificationResult {
  has_insulin: boolean;
  regimen_context: InsulinRegimenContext;
}

function isActiveMed(med: R5MedicationRecord): boolean {
  if (med.is_historical) return false;
  const s = (med.status || 'active').toLowerCase();
  return s === 'active' || s === '';
}

function classifySingleInsulinProduct(
  med: R5MedicationRecord
): IndividualInsulinExposure['insulin_class'] {
  if (med.insulin_class) return med.insulin_class;
  const genericLower = (med.generic_name || '').toLowerCase();
  const brandLower = (med.brand_name || '').toLowerCase();
  const formLower = (med.formulation || '').toLowerCase();
  const routeLower = (med.route || '').toLowerCase();
  const combined = `${genericLower} ${brandLower} ${formLower} ${routeLower}`;

  if (PREMIX_PATTERNS.some(p => combined.includes(p))) return 'premixed';
  if (combined.includes('pump') || combined.includes('csii')) return 'pump_rapid';
  if (NPH_INSULIN.some(n => combined.includes(n))) return 'nph';
  if (BASAL_ANALOGS.some(b => combined.includes(b))) return 'basal';
  if (RAPID_ANALOGS.some(r => combined.includes(r))) return 'bolus_rapid';
  if (REGULAR_INSULIN.some(reg => combined.includes(reg))) return 'bolus_regular';
  if (genericLower.includes('insulin') || brandLower.includes('insulin')) return 'unknown';
  return 'unknown';
}

function inferMealSlotHint(timeStr: string): InsulinAdministrationEvent['meal_slot_hint'] {
  if (!timeStr || timeStr === 'UNKNOWN' || !timeStr.includes(':')) return 'unspecified';
  const hour = parseInt(timeStr.split(':')[0] || '', 10);
  if (isNaN(hour)) return 'unspecified';
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 21) return 'dinner';
  return 'bedtime';
}

function parseNumericUnits(med: R5MedicationRecord): number | undefined {
  if (typeof med.prescribed_units === 'number' && Number.isFinite(med.prescribed_units)) {
    return med.prescribed_units;
  }
  const raw = med.prescribed_dose || '';
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(?:u|iu|unit|units)\b/i);
  if (m) {
    const val = parseFloat(m[1]);
    return Number.isFinite(val) ? val : undefined;
  }
  return undefined;
}

/**
 * Analyzes ALL active insulin medications preserving every formulation, every dose event,
 * unknown formulation/timing reconciliation flags, and zero autonomous ICR/ISF generation.
 */
export function analyzeInsulinRegimen(
  medications: R5MedicationRecord[],
  hypoHistory?: {
    severe_recent_episode?: boolean;
    nocturnal_hypo?: boolean;
    hypoglycemia_unawareness?: boolean;
  },
  prescriberSettings?: {
    icr?: number;
    isf?: number;
    target_glucose_range?: string;
    is_pump?: boolean;
    is_aid?: boolean;
    cgm_smbg_available?: boolean;
  }
): InsulinClassificationResult {
  const insulinProducts: IndividualInsulinExposure[] = [];
  const administrationEvents: InsulinAdministrationEvent[] = [];

  for (const med of medications || []) {
    if (!isActiveMed(med)) continue;
    const combined = `${med.generic_name || ''} ${med.brand_name || ''} ${med.formulation || ''}`.toLowerCase();
    const isInsulin =
      combined.includes('insulin') ||
      PREMIX_PATTERNS.some(p => combined.includes(p)) ||
      BASAL_ANALOGS.some(b => combined.includes(b)) ||
      RAPID_ANALOGS.some(r => combined.includes(r)) ||
      NPH_INSULIN.some(n => combined.includes(n)) ||
      REGULAR_INSULIN.some(reg => combined.includes(reg));

    if (!isInsulin) continue;

    const insulinClass = classifySingleInsulinProduct(med);
    const formName = med.brand_name ? `${med.brand_name} (${med.generic_name})` : med.generic_name;
    const rawTimes = Array.isArray(med.administration_times) ? med.administration_times.filter(Boolean) : [];
    const isTimingUnknown = Boolean(med.is_timing_unknown || rawTimes.length === 0 || rawTimes.includes('UNKNOWN'));
    const effectiveTimes = isTimingUnknown ? ['UNKNOWN'] : rawTimes;
    const parsedUnits = parseNumericUnits(med);

    let productTimingRel: IndividualInsulinExposure['timing_relative_to_meal'] = 'unknown';
    if (insulinClass === 'basal') {
      productTimingRel = med.relationship_to_meals === 'bedtime' || effectiveTimes.some(t => inferMealSlotHint(t) === 'bedtime')
        ? 'bedtime'
        : 'unknown';
    } else if (insulinClass === 'bolus_rapid' || insulinClass === 'pump_rapid') {
      productTimingRel = 'immediate_pre_meal';
    } else if (insulinClass === 'bolus_regular') {
      productTimingRel = '30_min_pre_meal';
    } else if (insulinClass === 'premixed') {
      productTimingRel = '15_min_pre_meal';
    } else if (insulinClass === 'nph') {
      productTimingRel = med.relationship_to_meals === 'bedtime' ? 'bedtime' : '30_min_pre_meal';
    }

    insulinProducts.push({
      record_id: med.id,
      formulation_name: formName,
      generic_name: med.generic_name,
      brand_name: med.brand_name,
      insulin_class: insulinClass,
      administration_times: isTimingUnknown ? [] : effectiveTimes,
      is_timing_unknown: isTimingUnknown,
      prescribed_dose: med.prescribed_dose || undefined,
      prescribed_units: parsedUnits,
      frequency: med.frequency || undefined,
      relationship_to_meals: med.relationship_to_meals || 'unknown',
      timing_relative_to_meal: productTimingRel,
      verification_status: med.verification_status || 'unverified',
      unknown_formulation: insulinClass === 'unknown'
    });

    for (const timeStr of effectiveTimes) {
      administrationEvents.push({
        record_id: med.id,
        formulation_name: formName,
        insulin_class: insulinClass,
        time: timeStr,
        is_timing_unknown: timeStr === 'UNKNOWN',
        meal_slot_hint: inferMealSlotHint(timeStr),
        prescribed_units: parsedUnits
      });
    }
  }

  if (insulinProducts.length === 0) {
    return {
      has_insulin: false,
      regimen_context: {
        active: false,
        regimen_type: 'basal_only',
        formulation_name: 'None',
        is_fixed_meal_dosing: false,
        cgm_smbg_available: false,
        hypoglycemia_history_past_month: false,
        fast_acting_carbs_mandate: false,
        required_action_summary_en: 'No active insulin therapy documented.',
        required_action_summary_bn: 'কোনো সক্রিয় ইনসুলিন থেরাপি নথিভুক্ত নেই।',
        insulin_products: [],
        administration_events: [],
        unknown_formulation_detected: false,
        unknown_timing_detected: false,
        requires_clinical_reconciliation: false,
        fasting_contraindicated: false,
        carbohydrate_consistency_mandate: false,
        prescriber_coordination_required: false
      }
    };
  }

  const hasBasal = insulinProducts.some(i => i.insulin_class === 'basal');
  const hasRapid = insulinProducts.some(i => i.insulin_class === 'bolus_rapid' || i.insulin_class === 'pump_rapid');
  const hasRegular = insulinProducts.some(i => i.insulin_class === 'bolus_regular');
  const hasNPH = insulinProducts.some(i => i.insulin_class === 'nph');
  const hasPremix = insulinProducts.some(i => i.insulin_class === 'premixed');
  const hasPumpProduct = insulinProducts.some(i => i.insulin_class === 'pump_rapid');
  const hasUnknownFormulation = insulinProducts.some(i => i.insulin_class === 'unknown');
  const hasUnknownTiming = insulinProducts.some(i => i.is_timing_unknown);
  const hasUnverifiedMed = insulinProducts.some(
    i => i.verification_status !== 'clinician_verified' && i.verification_status !== 'prescription_documented'
  );

  let regimenType: InsulinRegimenType = 'basal_only';
  let timingRelation: InsulinRegimenContext['timing_relative_to_meal'] = 'unknown';

  if (prescriberSettings?.is_aid) {
    regimenType = 'automated_insulin_delivery';
    timingRelation = 'immediate_pre_meal';
  } else if (prescriberSettings?.is_pump || hasPumpProduct) {
    regimenType = 'continuous_subcutaneous_insulin_pump';
    timingRelation = 'immediate_pre_meal';
  } else if (hasPremix) {
    regimenType = 'premixed_fixed_ratio';
    timingRelation = '15_min_pre_meal';
  } else if (hasBasal && hasRapid) {
    regimenType = 'basal_bolus_multiple_daily_injections';
    timingRelation = 'immediate_pre_meal';
  } else if (hasBasal && hasRegular) {
    regimenType = 'basal_plus_regular';
    timingRelation = '30_min_pre_meal';
  } else if (hasNPH && hasRapid) {
    regimenType = 'nph_plus_rapid';
    timingRelation = 'immediate_pre_meal';
  } else if (hasNPH && hasRegular) {
    regimenType = 'nph_plus_regular';
    timingRelation = '30_min_pre_meal';
  } else if (hasNPH && !hasBasal && !hasRapid && !hasRegular) {
    regimenType = 'nph_only';
    timingRelation = insulinProducts.some(i => i.timing_relative_to_meal === 'bedtime') ? 'bedtime' : '30_min_pre_meal';
  } else if (hasBasal && !hasRapid && !hasRegular && !hasUnknownFormulation) {
    regimenType = 'basal_only';
    timingRelation = 'bedtime';
  } else if (hasRapid && !hasBasal && !hasNPH) {
    regimenType = 'rapid_acting_mealtime';
    timingRelation = 'immediate_pre_meal';
  } else if (hasRegular && !hasBasal && !hasNPH) {
    regimenType = 'regular_insulin';
    timingRelation = '30_min_pre_meal';
  } else if (hasUnknownFormulation) {
    regimenType = 'mixed_unknown_requires_reconciliation';
    timingRelation = 'unknown';
  }

  const formulationName = insulinProducts.map(p => p.formulation_name).join(' + ');
  const firstKnownTime = administrationEvents.find(e => !e.is_timing_unknown)?.time;
  const firstUnits = insulinProducts.find(p => typeof p.prescribed_units === 'number')?.prescribed_units;
  const hasHypo = Boolean(
    hypoHistory?.severe_recent_episode || hypoHistory?.nocturnal_hypo || hypoHistory?.hypoglycemia_unawareness
  );
  const isFixedMealDosing =
    regimenType === 'premixed_fixed_ratio' ||
    regimenType === 'basal_plus_regular' ||
    regimenType === 'nph_plus_regular' ||
    regimenType === 'nph_only' ||
    regimenType === 'regular_insulin';

  let actionEn = 'Synchronize prandial meal timing with insulin injection. Patient must carry 15g fast-acting glucose.';
  let actionBn = 'খাবারের সময়ের সাথে ইনসুলিন ইনজেকশনের সমন্বয় করুন। রোগীর কাছে সর্বদা ১৫ গ্রাম দ্রুত গ্লুকোজ থাকতে হবে।';

  if (regimenType === 'premixed_fixed_ratio') {
    actionEn =
      'Fixed carbohydrate consistency required across breakfast and dinner (inject 15 min pre-meal). Bedtime carbohydrate buffer snack recommended to prevent nocturnal hypoglycemia.';
    actionBn =
      'সকালের নাস্তা ও রাতের খাবারে কার্বোহাইড্রেটের পরিমাণ স্থির রাখা জরুরি (খাবারের ১৫ মিনিট পূর্বে)। রাতের লো সুগার রোধে শোবার আগে হালকা নাস্তার পরামর্শ দেওয়া হচ্ছে।';
  } else if (regimenType === 'basal_bolus_multiple_daily_injections') {
    actionEn = prescriberSettings?.icr
      ? `Basal-bolus MDI: Do not delay meals after rapid bolus (0-15 min window). Match meal carbohydrates to prescriber ICR (1:${prescriberSettings.icr}).`
      : 'Basal-bolus MDI: Do not delay meals after rapid bolus (0-15 min window). Maintain consistent per-meal carbohydrate targets; prescriber ICR not recorded (never auto-calculated).';
    actionBn =
      'বেজাল-বোলাস এমডিআই: র‍্যাপিড বোলাস নেওয়ার ০-১৫ মিনিটের মধ্যে খাবার গ্রহণ নিশ্চিত করুন এবং প্রতিটি বেলায় সুষম কার্বোহাইড্রেট বজায় রাখুন।';
  } else if (regimenType === 'basal_plus_regular' || regimenType === 'nph_plus_regular' || regimenType === 'regular_insulin') {
    actionEn =
      'Regular/NPH insulin kinetics: Maintain strict meal consistency and coordinate 30-min pre-meal timing for regular insulin. Include midday and bedtime carbohydrate buffers against NPH/Regular peak.';
    actionBn =
      'রেগুলার/এনপিএইচ ইনসুলিন: খাবারের ৩০ মিনিট আগে গ্রহণ এবং দুপুর ও রাতে নির্ধারিত কার্বোহাইড্রেট নিশ্চিত করুন; খাবার বাদ দেওয়া নিষিদ্ধ।';
  } else if (regimenType === 'nph_only' || regimenType === 'nph_plus_rapid') {
    actionEn =
      'NPH intermediate peak caution (4-10h post-dose): Ensure consistent midday/evening meal timing and carbohydrate distribution to prevent delayed hypoglycemia.';
    actionBn =
      'এনপিএইচ ইনসুলিনের মধ্যবর্তী পিক ঝুঁকি থাকায় নির্ধারিত সময়ে দুপুর ও রাতের সুষম শর্করা গ্রহণ বাধ্যতামূলক।';
  } else if (regimenType === 'continuous_subcutaneous_insulin_pump' || regimenType === 'automated_insulin_delivery') {
    actionEn =
      'Pump/AID regimen: Do not delay meals after mealtime bolus. Verify SMBG/CGM alerts and ketone sick-day readiness. Never alter pump ICR/ISF without prescriber.';
    actionBn =
      'ইনসুলিন পাম্প/এআইডি: বোলাসের পর খাবার বিলম্ব করবেন না এবং সিজিএম/গ্লুকোমিটার সতর্কতা মেনে চলুন।';
  } else if (regimenType === 'mixed_unknown_requires_reconciliation') {
    actionEn =
      'UNSPECIFIED INSULIN FORMULATION: Verify exact insulin analog/type, dose units, and injection timestamps with patient/prescriber before finalizing diet timing. Enforcing strict hypoglycemia safeguards until verified.';
    actionBn =
      'অনির্দিষ্ট ইনসুলিনের ধরন: সঠিক ইনসুলিনের নাম, ইউনিট ও সময়সূচী যাচাই করা আবশ্যক। যাচাই না হওয়া পর্যন্ত উপবাস নিষিদ্ধ ও নিয়মিত খাবার নিশ্চিত।';
  }

  return {
    has_insulin: true,
    regimen_context: {
      active: true,
      regimen_type: regimenType,
      formulation_name: formulationName,
      prescribed_units: firstUnits,
      administration_time: firstKnownTime,
      timing_relative_to_meal: timingRelation,
      is_fixed_meal_dosing: isFixedMealDosing,
      prescriber_icr: prescriberSettings?.icr,
      prescriber_isf: prescriberSettings?.isf,
      cgm_smbg_available: prescriberSettings?.cgm_smbg_available ?? false,
      hypoglycemia_history_past_month: hasHypo,
      fast_acting_carbs_mandate: true,
      required_action_summary_en: actionEn,
      required_action_summary_bn: actionBn,
      insulin_products: insulinProducts,
      administration_events: administrationEvents,
      unknown_formulation_detected: hasUnknownFormulation,
      unknown_timing_detected: hasUnknownTiming,
      requires_clinical_reconciliation: hasUnknownFormulation || hasUnknownTiming || hasUnverifiedMed,
      fasting_contraindicated:
        regimenType !== 'basal_only' || hasHypo || hasUnknownFormulation || hasUnknownTiming || insulinProducts.length > 1,
      carbohydrate_consistency_mandate: isFixedMealDosing || insulinProducts.length > 1 || hasHypo || hasPremix || hasRegular || hasNPH,
      prescriber_coordination_required: true,
      glucose_monitoring_cadence: hasHypo
        ? 'Pre-meal + bedtime + 03:00 AM nocturnal SMBG/CGM review recommended'
        : 'Pre-meal and 2h postprandial SMBG/CGM coordination recommended'
    }
  };
}

/**
 * Evaluates all diabetes / glycemic pharmacotherapies across 10 drug classes including
 * fixed-dose combinations (e.g., Empagliflozin + Linagliptin, Glimepiride + Metformin).
 */
export function analyzeCombinedDiabetesMedications(
  medications: R5MedicationRecord[],
  hypoHistory?: {
    severe_recent_episode?: boolean;
    nocturnal_hypo?: boolean;
    hypoglycemia_unawareness?: boolean;
  },
  prescriberSettings?: {
    icr?: number;
    isf?: number;
    target_glucose_range?: string;
    is_pump?: boolean;
    is_aid?: boolean;
    cgm_smbg_available?: boolean;
  }
): CombinedMedicationMetabolicRisk {
  const activeMeds = (medications || []).filter(isActiveMed);
  const insulinResult = analyzeInsulinRegimen(activeMeds, hypoHistory, prescriberSettings);

  const classesSet = new Set<DiabetesMedicationClass>();
  const activeAgents: CombinedMedicationMetabolicRisk['active_agents'] = [];
  const comboDecomposed: CombinedMedicationMetabolicRisk['combination_agents_decomposed'] = [];

  if (insulinResult.has_insulin) {
    classesSet.add('insulin');
  }

  for (const med of activeMeds) {
    const ingredients =
      med.active_ingredients && med.active_ingredients.length > 0
        ? med.active_ingredients
        : extractDecomposedIngredients(med.generic_name, med.brand_name);
    const label = med.brand_name ? `${med.brand_name} (${med.generic_name})` : med.generic_name;

    if (ingredients.length > 1) {
      comboDecomposed.push({
        record_id: med.id,
        brand_or_generic: label,
        ingredients
      });
    }

    for (const rawIng of ingredients) {
      const ing = rawIng.toLowerCase();
      let cls: DiabetesMedicationClass | null = null;
      if (
        ing.includes('insulin') ||
        PREMIX_PATTERNS.some(p => ing.includes(p)) ||
        BASAL_ANALOGS.some(b => ing.includes(b)) ||
        RAPID_ANALOGS.some(r => ing.includes(r))
      ) {
        cls = 'insulin';
      } else if (['glimepiride', 'gliclazide', 'glibenclamide', 'glipizide', 'glyburide'].some(k => ing.includes(k))) {
        cls = 'sulfonylurea';
      } else if (['repaglinide', 'nateglinide'].some(k => ing.includes(k))) {
        cls = 'meglitinide';
      } else if (['empagliflozin', 'dapagliflozin', 'canagliflozin', 'ertugliflozin', 'sglt2'].some(k => ing.includes(k))) {
        cls = 'sglt2_inhibitor';
      } else if (['tirzepatide'].some(k => ing.includes(k))) {
        cls = 'dual_gip_glp1_agonist';
      } else if (['semaglutide', 'liraglutide', 'dulaglutide', 'exenatide', 'lixisenatide'].some(k => ing.includes(k))) {
        cls = 'glp1_agonist';
      } else if (['sitagliptin', 'linagliptin', 'vildagliptin', 'saxagliptin', 'alogliptin'].some(k => ing.includes(k))) {
        cls = 'dpp4_inhibitor';
      } else if (ing.includes('metformin')) {
        cls = 'biguanide_metformin';
      } else if (['pioglitazone', 'rosiglitazone'].some(k => ing.includes(k))) {
        cls = 'thiazolidinedione';
      } else if (['acarbose', 'miglitol', 'voglibose'].some(k => ing.includes(k))) {
        cls = 'alpha_glucosidase_inhibitor';
      }

      if (cls) {
        classesSet.add(cls);
        activeAgents.push({
          record_id: med.id,
          ingredient: rawIng,
          drug_class: cls,
          source_drug_name: label,
          verification_status: med.verification_status || 'unverified'
        });
      }
    }
  }

  const activeClasses = Array.from(classesSet);
  const hasInsulin = activeClasses.includes('insulin');
  const hasSU = activeClasses.includes('sulfonylurea');
  const hasMeglitinide = activeClasses.includes('meglitinide');
  const hasSGLT2 = activeClasses.includes('sglt2_inhibitor');
  const hasGLP1OrDual = activeClasses.includes('glp1_agonist') || activeClasses.includes('dual_gip_glp1_agonist');
  const hasTZD = activeClasses.includes('thiazolidinedione');
  const hasAGI = activeClasses.includes('alpha_glucosidase_inhibitor');
  const hasRecentHypo = Boolean(
    hypoHistory?.severe_recent_episode || hypoHistory?.nocturnal_hypo || hypoHistory?.hypoglycemia_unawareness
  );

  let hypoTier: CombinedMedicationMetabolicRisk['hypoglycemia_risk_tier'] = 'none';
  if (hasInsulin && (hasSU || hasMeglitinide || hasRecentHypo || (insulinResult.regimen_context.insulin_products?.length ?? 0) > 1)) {
    hypoTier = 'critical';
  } else if (hasInsulin || hasSU) {
    hypoTier = hasRecentHypo ? 'critical' : 'high';
  } else if (hasMeglitinide) {
    hypoTier = 'moderate';
  } else if (activeClasses.length > 0) {
    hypoTier = 'low';
  }

  const prolongedFastingContraindicated =
    hasInsulin || hasSU || hasMeglitinide || hasRecentHypo || hasSGLT2;
  const mealCarbConsistencyRequired =
    hasInsulin || hasSU || hasMeglitinide || hasSGLT2 || insulinResult.regimen_context.is_fixed_meal_dosing;

  const guidanceEn: string[] = [];
  const guidanceBn: string[] = [];

  if (hasInsulin || hasSU || hasMeglitinide) {
    guidanceEn.push(
      'HYPOGLYCEMIA SAFEGUARD: Do not skip meals or implement prolonged fasting without prescribing clinician medication adjustment. Keep 15g rapid glucose on hand.'
    );
    guidanceBn.push(
      'হাইপোগ্লাইসেমিয়া সুরক্ষা: চিকিৎসকের সমন্বয় ছাড়া খাবার বাদ দেওয়া বা দীর্ঘ উপবাস নিষিদ্ধ। সর্বদা ১৫ গ্রাম দ্রুত গ্লুকোজ সাথে রাখুন।'
    );
  }
  if (hasSGLT2) {
    guidanceEn.push(
      'SGLT2i euDKA & HYDRATION: Avoid ketogenic/very-low-carb diets (<60g/day) and prolonged fasting (>16h); increase hydration +300-500 mL/day unless fluid-restricted.'
    );
    guidanceBn.push(
      'এসজিএলটি২ সতর্কতা: অতি-কম শর্করা বা কিটো ডায়েট ও দীর্ঘ উপবাস পরিহার করুন; ফ্লুইড সীমাবদ্ধতা না থাকলে দৈনিক অতিরিক্ত পানি পান করুন।'
    );
  }
  if (hasGLP1OrDual) {
    guidanceEn.push(
      'GLP-1/GIP APPETITE & GI COORDINATION: Favor smaller, protein-forward balanced meals; avoid high-fat oversized portions and monitor lean muscle & hydration intake.'
    );
    guidanceBn.push(
      'জিএলপি-১/জিআইপি সমন্বয়: একবারে বেশি খাবারের পরিবর্তে পরিমিত প্রোটিনসমৃদ্ধ ছোট খাবার এবং পর্যাপ্ত পানি নিশ্চিত করুন।'
    );
  }
  if (hasTZD) {
    guidanceEn.push(
      'TZD FLUID RETENTION MONITORING: Track peripheral edema and weight trends; coordinate sodium moderation if fluid retention occurs.'
    );
    guidanceBn.push(
      'টিজেডডি (পিওগ্লিটাজোন) সতর্কতা: শরীরে পানি জমা বা পায়ের ফোলাভাব পর্যবেক্ষণ করুন এবং সোডিয়াম পরিমিত রাখুন।'
    );
  }
  if (hasAGI) {
    guidanceEn.push(
      'AGI HYPOGLYCEMIA RESCUE RULE: Acarbose/miglitol blocks sucrose breakdown; treat hypoglycemia with pure glucose/dextrose tablets or honey/glucose gel rather than table sugar.'
    );
    guidanceBn.push(
      'আলফা-গ্লুকোসিডেজ ইনহিবিটর নিয়ম: রক্তে সুগার কমে গেলে সাধারণ চিনির পরিবর্তে সরাসরি গ্লুকোজ/ডেক্সট্রোজ ব্যবহার করুন।'
    );
  }

  return {
    active_classes: activeClasses,
    active_agents: activeAgents,
    hypoglycemia_risk_tier: hypoTier,
    ketoacidosis_euglycemic_risk: hasSGLT2,
    hydration_requirement_increase: hasSGLT2 || hasGLP1OrDual,
    gi_appetite_suppression_risk: hasGLP1OrDual || activeClasses.includes('biguanide_metformin'),
    fluid_retention_caution: hasTZD,
    agi_sucrose_rescue_warning: hasAGI,
    meal_carbohydrate_consistency_required: mealCarbConsistencyRequired,
    prolonged_fasting_contraindicated: prolongedFastingContraindicated,
    combination_agents_decomposed: comboDecomposed,
    clinical_coordination_required:
      hasInsulin || hasSU || hasMeglitinide || hasSGLT2 || Boolean(insulinResult.regimen_context.requires_clinical_reconciliation),
    guidance_en: guidanceEn,
    guidance_bn: guidanceBn
  };
}
