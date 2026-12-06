/**
 * SHUDDHO Phase R16 — U33: Clinical Uncertainty & Robustness Engine
 * Distinguishes verified, measured, clinician-confirmed, patient-reported, borrowed,
 * calculated estimate, category estimate, conflicting, unknown, missing, outdated,
 * and clinically unresolved states without fabricating confidence percentages.
 */

import foodsData from '../../data/foods.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R7LabIntelligenceSummary } from '../../types/r7Laboratory';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type {
  ClinicalUncertaintyRecord,
  ClinicianUncertaintyReconciliation,
  FoodDatabaseMissingCounts,
  NutrientComplianceDetermination,
  NutrientExposureUncertaintySummary,
  R16UncertaintyAssessment,
  UncertaintyClinicalImpact,
} from '../../types/r16SafetyIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { buildR10FuturePhaseHandover } from '../r10/longitudinalFoundation';
import { extractFoodNutrientMeasurement } from '../r8/foodFoundation';
import { evaluateMenstrualCycleNutritionContext } from '../r91/menstrualCycleEngine';

const ALL_FOODS_DEFAULT = foodsData as unknown as FoodItem[];

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r16u_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeFoodDatabaseMissingCounts(foodPool: FoodItem[] = ALL_FOODS_DEFAULT): FoodDatabaseMissingCounts {
  let vitamin_k_mcg_null = 0;
  let vitamin_b12_mcg_null = 0;
  let saturated_fat_g_null = 0;
  let phosphorus_mg_null = 0;
  let potassium_mg_null = 0;

  for (const f of foodPool) {
    if (f.micronutrients?.vitamin_k_mcg === null || f.micronutrients?.vitamin_k_mcg === undefined) vitamin_k_mcg_null++;
    if (f.micronutrients?.vitamin_b12_mcg === null || f.micronutrients?.vitamin_b12_mcg === undefined) vitamin_b12_mcg_null++;
    if (f.per_100g?.saturated_fat_g === null || f.per_100g?.saturated_fat_g === undefined) saturated_fat_g_null++;
    if (f.micronutrients?.phosphorus_mg === null || f.micronutrients?.phosphorus_mg === undefined) phosphorus_mg_null++;
    if (f.micronutrients?.potassium_mg === null || f.micronutrients?.potassium_mg === undefined) potassium_mg_null++;
  }

  return {
    total_foods: foodPool.length,
    vitamin_k_mcg_null,
    vitamin_b12_mcg_null,
    saturated_fat_g_null,
    phosphorus_mg_null,
    potassium_mg_null,
  };
}

function getAuthorizedCeilingForNutrient(
  nutrientId: string,
  patient: PatientProfile,
  r5Contract?: R5NutritionAdjustmentContract | null
): { ceiling: number | null; direction: 'max' | 'min' } {
  const c = r5Contract?.nutrient_constraints;
  if (nutrientId === 'potassium') {
    const cap = c?.potassium_mg_max ?? null;
    if (cap !== null) return { ceiling: cap, direction: 'max' };
    if (patient.selected_conditions.some(x => x.includes('ckd'))) return { ceiling: 2000, direction: 'max' };
  }
  if (nutrientId === 'phosphorus') {
    const cap = c?.phosphorus_mg_max ?? null;
    if (cap !== null) return { ceiling: cap, direction: 'max' };
    if (patient.selected_conditions.some(x => x.includes('ckd'))) return { ceiling: 800, direction: 'max' };
  }
  if (nutrientId === 'sodium') {
    const cap = c?.sodium_mg_max ?? null;
    if (cap !== null) return { ceiling: cap, direction: 'max' };
  }
  return { ceiling: null, direction: 'max' };
}

export function evaluateNutrientExposureUncertainty(params: {
  patient: PatientProfile;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r5Contract?: R5NutritionAdjustmentContract | null;
  foodPool?: FoodItem[];
}): NutrientExposureUncertaintySummary[] {
  const { patient, weeklyDietPlan, r5Contract, foodPool = ALL_FOODS_DEFAULT } = params;
  if (!weeklyDietPlan || !Array.isArray(weeklyDietPlan.days) || weeklyDietPlan.days.length === 0) {
    return [];
  }

  const foodMap = new Map(foodPool.map(f => [f.id, f]));
  const trackedNutrients = [
    { id: 'potassium', label: 'Potassium', unit: 'mg' },
    { id: 'phosphorus', label: 'Phosphorus', unit: 'mg' },
    { id: 'sodium', label: 'Sodium', unit: 'mg' },
    { id: 'vitamin_k', label: 'Vitamin K', unit: 'mcg' },
    { id: 'vitamin_b12', label: 'Vitamin B12', unit: 'mcg' },
    { id: 'saturated_fat', label: 'Saturated Fat', unit: 'g' },
  ];

  const summaries: NutrientExposureUncertaintySummary[] = [];

  for (const nut of trackedNutrients) {
    const { ceiling, direction } = getAuthorizedCeilingForNutrient(nut.id, patient, r5Contract);
    let weekMeasured = 0;
    let weekEstimated = 0;
    let weekUnknownCount = 0;
    let weekTotalItems = 0;
    const weekUnknownIds = new Set<string>();
    const weekEstimatedIds = new Set<string>();

    for (const day of weeklyDietPlan.days) {
      let dayMeasured = 0;
      let dayEstimated = 0;
      let dayUnknownCount = 0;
      let dayTotalItems = 0;
      const dayUnknownIds = new Set<string>();
      const dayEstimatedIds = new Set<string>();

      for (const meal of day.meals || []) {
        let mealMeasured = 0;
        let mealEstimated = 0;
        let mealUnknownCount = 0;
        const mealUnknownIds = new Set<string>();
        const mealEstimatedIds = new Set<string>();
        const items = meal.items || [];

        for (const item of items) {
          const food = foodMap.get(item.food_id);
          if (!food) {
            mealUnknownCount++;
            mealUnknownIds.add(item.food_id);
            continue;
          }
          const m = extractFoodNutrientMeasurement(food, nut.id);
          if (m.value === null || m.provenance_tier === 'unknown') {
            mealUnknownCount++;
            mealUnknownIds.add(food.id);
          } else {
            const amt = (m.value * (item.raw_weight_g || 0)) / 100;
            if (
              m.provenance_tier === 'estimated' ||
              m.quality === 'estimated_category' ||
              m.quality === 'calculated_estimate' ||
              m.quality === 'borrowed_matched'
            ) {
              mealEstimated += amt;
              mealEstimatedIds.add(food.id);
            } else {
              mealMeasured += amt;
            }
          }
        }

        dayMeasured += mealMeasured;
        dayEstimated += mealEstimated;
        dayUnknownCount += mealUnknownCount;
        dayTotalItems += items.length;
        mealUnknownIds.forEach(id => dayUnknownIds.add(id));
        mealEstimatedIds.forEach(id => dayEstimatedIds.add(id));

        if (items.length > 0 && (mealUnknownCount > 0 || mealEstimatedIds.size > 0)) {
          const mealCoverage = (items.length - mealUnknownCount) / items.length;
          summaries.push({
            scope: 'meal',
            scope_id: `day_${day.day_number}_${meal.id}`,
            nutrient_id: nut.id,
            label_en: nut.label,
            unit: nut.unit,
            known_measured_subtotal: Math.round(mealMeasured * 100) / 100,
            estimated_contribution: Math.round(mealEstimated * 100) / 100,
            unknown_item_count: mealUnknownCount,
            unknown_food_ids: Array.from(mealUnknownIds),
            estimated_food_ids: Array.from(mealEstimatedIds),
            total_items_count: items.length,
            measurement_coverage_ratio: Math.round(mealCoverage * 100) / 100,
            authorized_target_or_ceiling: null,
            compliance_status: 'no_active_ceiling',
            explanation_en: `Day ${day.day_number} ${meal.title_en || meal.meal_type}: ${mealUnknownCount} unknown, ${mealEstimatedIds.size} estimated item(s).`,
          });
        }
      }

      weekMeasured += dayMeasured;
      weekEstimated += dayEstimated;
      weekUnknownCount += dayUnknownCount;
      weekTotalItems += dayTotalItems;
      dayUnknownIds.forEach(id => weekUnknownIds.add(id));
      dayEstimatedIds.forEach(id => weekEstimatedIds.add(id));

      const dayTotalKnownPlusEst = dayMeasured + dayEstimated;
      let dayCompliance: NutrientComplianceDetermination = 'no_active_ceiling';
      if (ceiling !== null) {
        if (dayTotalKnownPlusEst > ceiling) {
          dayCompliance = 'non_compliant_exceeded';
        } else if (dayUnknownCount > 0) {
          dayCompliance = 'indeterminate_due_to_unknown_exposure';
        } else if (dayEstimated > 0 && dayMeasured === 0) {
          dayCompliance = 'indeterminate_due_to_estimated_only';
        } else {
          dayCompliance = 'compliant_verified';
        }
      }

      if (dayTotalItems > 0 && (ceiling !== null || dayUnknownCount > 0 || dayEstimatedIds.size > 0)) {
        const dayCoverage = (dayTotalItems - dayUnknownCount) / dayTotalItems;
        summaries.push({
          scope: 'day',
          scope_id: `day_${day.day_number}`,
          nutrient_id: nut.id,
          label_en: nut.label,
          unit: nut.unit,
          known_measured_subtotal: Math.round(dayMeasured * 100) / 100,
          estimated_contribution: Math.round(dayEstimated * 100) / 100,
          unknown_item_count: dayUnknownCount,
          unknown_food_ids: Array.from(dayUnknownIds),
          estimated_food_ids: Array.from(dayEstimatedIds),
          total_items_count: dayTotalItems,
          measurement_coverage_ratio: Math.round(dayCoverage * 100) / 100,
          authorized_target_or_ceiling: ceiling,
          ceiling_direction: direction,
          compliance_status: dayCompliance,
          explanation_en:
            dayCompliance === 'indeterminate_due_to_unknown_exposure'
              ? `Known ${nut.label} (${Math.round(dayTotalKnownPlusEst)} ${nut.unit}) is below ceiling (${ceiling} ${nut.unit}), but ${dayUnknownCount} food(s) have unknown ${nut.label}; compliance cannot be established.`
              : `Day ${day.day_number} ${nut.label}: measured ${Math.round(dayMeasured)} + estimated ${Math.round(dayEstimated)} ${nut.unit}.`,
        });
      }
    }

    const avgDailyTotal = weeklyDietPlan.days.length > 0 ? (weekMeasured + weekEstimated) / weeklyDietPlan.days.length : 0;
    let weekCompliance: NutrientComplianceDetermination = 'no_active_ceiling';
    if (ceiling !== null) {
      if (avgDailyTotal > ceiling) {
        weekCompliance = 'non_compliant_exceeded';
      } else if (weekUnknownCount > 0) {
        weekCompliance = 'indeterminate_due_to_unknown_exposure';
      } else if (weekEstimated > 0 && weekMeasured === 0) {
        weekCompliance = 'indeterminate_due_to_estimated_only';
      } else {
        weekCompliance = 'compliant_verified';
      }
    }

    if (weekTotalItems > 0) {
      const weekCoverage = (weekTotalItems - weekUnknownCount) / weekTotalItems;
      summaries.push({
        scope: 'week',
        scope_id: weeklyDietPlan.plan_id,
        nutrient_id: nut.id,
        label_en: nut.label,
        unit: nut.unit,
        known_measured_subtotal: Math.round(weekMeasured * 100) / 100,
        estimated_contribution: Math.round(weekEstimated * 100) / 100,
        unknown_item_count: weekUnknownCount,
        unknown_food_ids: Array.from(weekUnknownIds),
        estimated_food_ids: Array.from(weekEstimatedIds),
        total_items_count: weekTotalItems,
        measurement_coverage_ratio: Math.round(weekCoverage * 100) / 100,
        authorized_target_or_ceiling: ceiling !== null ? ceiling * weeklyDietPlan.days.length : null,
        ceiling_direction: direction,
        compliance_status: weekCompliance,
        explanation_en:
          weekCompliance === 'indeterminate_due_to_unknown_exposure'
            ? `Weekly ${nut.label} compliance cannot be verified: ${weekUnknownCount} meal item(s) have unknown ${nut.label} values.`
            : `Weekly ${nut.label} coverage: ${Math.round(weekCoverage * 100)}% measured/known across ${weekTotalItems} items.`,
      });
    }
  }

  return summaries;
}

export function evaluateClinicalUncertainty(params: {
  patient: PatientProfile;
  visitId: string;
  weeklyDietPlan?: WeeklyDietPlan | null;
  r4Protocol?: R4ProtocolStudioData | null;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r7LabSummary?: R7LabIntelligenceSummary | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  savedReconciliations?: Record<string, ClinicianUncertaintyReconciliation[]>;
  foodPool?: FoodItem[];
  referenceDate?: string;
}): R16UncertaintyAssessment {
  const {
    patient,
    visitId,
    weeklyDietPlan,
    r4Protocol,
    medications,
    r5Contract,
    r7LabSummary,
    longitudinalRecord,
    savedReconciliations = {},
    foodPool = ALL_FOODS_DEFAULT,
    referenceDate = new Date().toISOString().slice(0, 10),
  } = params;

  const missingCounts = computeFoodDatabaseMissingCounts(foodPool);
  const unifiedMeds = resolveUnifiedPatientMedications({
    ...patient,
    medication_records: (medications as any) ?? patient.medication_records,
  });

  const contextFingerprint = stableHash(
    JSON.stringify({
      patient_id: patient.id,
      visit_id: visitId,
      plan_id: weeklyDietPlan?.plan_id || null,
      plan_ver: weeklyDietPlan?.version || null,
      med_count: unifiedMeds.active_records.length,
      selected_conditions: [...(patient.selected_conditions || [])].sort(),
      confirmed_allergies: [...(patient.confirmed_allergies || [])].sort(),
      population_group: patient.population_group || null,
      allergy_status: patient.allergy_reconciliation_status || null,
      feeding_route: patient.feeding_status?.route || null,
      labs: patient.labs || {},
      r10_obs_count: longitudinalRecord?.observations?.length || 0,
    })
  );

  const records: ClinicalUncertaintyRecord[] = [];
  const pushRec = (
    partial: Omit<
      ClinicalUncertaintyRecord,
      'patient_id' | 'visit_id' | 'context_fingerprint' | 'resolution_status' | 'reconciliation_history'
    >
  ) => {
    const history = savedReconciliations[partial.uncertainty_id] || [];
    const latest = history[history.length - 1];
    const isCurrentReconciliation = Boolean(latest && latest.context_fingerprint === contextFingerprint);
    let resolutionStatus: ClinicalUncertaintyRecord['resolution_status'] = 'unresolved';
    if (isCurrentReconciliation && latest) {
      resolutionStatus =
        latest.decision === 'clinician_confirmed'
          ? 'clinician_reconciled'
          : latest.decision === 'deferred'
          ? 'deferred'
          : 'unresolved';
    }
    records.push({
      ...partial,
      patient_id: patient.id,
      visit_id: visitId,
      context_fingerprint: contextFingerprint,
      resolution_status: resolutionStatus,
      clinician_reconciliation: isCurrentReconciliation ? latest : undefined,
      reconciliation_history: history,
    });
  };

  // 1. Feeding route unknown (B02 / B04)
  if (patient.feeding_status?.route === 'unknown') {
    pushRec({
      uncertainty_id: `unc_feeding_route_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'feeding_route',
      label_en: 'Feeding route is marked unknown',
      label_bn: 'খাদ্য গ্রহণের পথ (Feeding Route) অজানা',
      original_value: 'unknown',
      normalized_value: 'unknown',
      source: 'patient_intake',
      verification_status: 'unknown',
      clinical_relevance: 'existing_hard_stop',
      affected_prescription_components: ['diet_chart', 'patient_report'],
      prevents_hard_constraint_verification: true,
      limitation_note_en: 'Oral diet safety cannot be assumed while feeding route is unknown.',
      limitation_note_bn: 'খাদ্য গ্রহণের পথ অজানা থাকায় মৌখিক ডায়েট নিরাপদ ধরে নেওয়া যাবে না।',
    });
  }

  // 2. Allergy reconciliation incomplete
  if (
    patient.allergy_reconciliation_status === 'unknown' ||
    patient.allergy_reconciliation_status === 'not_assessed' ||
    (!patient.allergy_reconciliation_status && (!patient.confirmed_allergies || patient.confirmed_allergies.length === 0))
  ) {
    pushRec({
      uncertainty_id: `unc_allergy_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'food_allergy',
      label_en: 'Food allergy status not explicitly reconciled',
      label_bn: 'খাদ্য অ্যালার্জির তথ্য যাচাই সম্পন্ন হয়নি',
      original_value: patient.allergy_reconciliation_status || 'missing',
      normalized_value: 'unreconciled',
      source: 'patient_intake',
      verification_status: patient.allergy_reconciliation_status ? 'unknown' : 'missing',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['diet_chart', 'recipes', 'food_exchange'],
      prevents_hard_constraint_verification: true,
      limitation_note_en: 'Absence of confirmed allergies cannot be assumed without clinician reconciliation.',
      limitation_note_bn: 'চিকিৎসক যাচাই ছাড়া অ্যালার্জি নেই বলে ধরে নেওয়া যাবে না।',
    });
  }

  // 3. Medication reconciliation & timing uncertainty
  if (
    patient.medication_reconciliation_status !== 'fully_reconciled' &&
    (unifiedMeds.unverified_count > 0 || unifiedMeds.legacy_fallback_used)
  ) {
    pushRec({
      uncertainty_id: `unc_med_reconcile_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'medication_identity',
      label_en: 'Medication reconciliation status is unverified',
      label_bn: 'ওষুধের তালিকা যাচাই অসম্পূর্ণ',
      original_value: patient.medication_reconciliation_status || 'unknown',
      normalized_value: 'unknown',
      source: 'medication_reconciliation',
      verification_status: 'unknown',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['diet_chart', 'fasting', 'supplements', 'patient_report'],
      prevents_hard_constraint_verification: true,
      limitation_note_en: 'Drug-nutrient and hypoglycemia risks cannot be verified without medication reconciliation.',
      limitation_note_bn: 'ওষুধ যাচাই ছাড়া ড্রাগ-নিউট্রিয়েন্ট ও হাইপোগ্লাইসেমিয়া ঝুঁকি যাচাই সম্ভব নয়।',
    });
  }

  for (const med of unifiedMeds.active_records) {
    const isInsulinOrSecretagogue =
      /insulin/i.test(med.generic_name) || /glimepiride|gliclazide|glipizide|glibenclamide/i.test(med.generic_name);
    if (isInsulinOrSecretagogue && (med.is_timing_unknown || !med.administration_times || med.administration_times.length === 0)) {
      pushRec({
        uncertainty_id: `unc_med_timing_${med.id}`,
        entity_id: med.id,
        domain: 'medication_timing',
        label_en: `${med.generic_name} administration timing is unknown`,
        label_bn: `${med.generic_name} গ্রহণের সময় অজানা`,
        original_value: 'missing',
        normalized_value: 'unknown',
        source: med.source || 'medication_record',
        verification_status: 'missing',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['meal_schedule', 'fasting', 'carbohydrate_distribution'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: 'Meal-to-insulin/secretagogue spacing cannot be verified without administration timestamps.',
        limitation_note_bn: 'ওষুধ গ্রহণের সময় ছাড়া খাবারের সময়সূচি নিরাপদ কি না যাচাই করা যায় না।',
      });
    }
    if ((med as any).interaction_audit?.coverage_status === 'incomplete_rule_coverage') {
      pushRec({
        uncertainty_id: `unc_med_dni_${med.id}`,
        entity_id: med.id,
        domain: 'medication_identity',
        label_en: `Incomplete drug-nutrient rule coverage for ${med.generic_name}`,
        label_bn: `${med.generic_name}-এর জন্য সম্পূর্ণ ড্রাগ-নিউট্রিয়েন্ট নিয়ম নেই`,
        original_value: med.generic_name,
        normalized_value: 'incomplete_rule_coverage',
        source: 'medinutrition_corpus',
        verification_status: 'clinically_unresolved',
        clinical_relevance: 'targeted_clinical_reassessment',
        affected_prescription_components: ['supplements', 'diet_chart'],
        prevents_hard_constraint_verification: false,
        limitation_note_en: 'No known interaction rule found in local corpus; clinician verification required.',
        limitation_note_bn: 'স্থানীয় ডেটাবেসে সম্পূর্ণ তথ্য নেই; চিকিৎসক যাচাই প্রয়োজন।',
      });
    }
  }

  // 4. Laboratory uncertainty (missing, outdated >90 days, or conflicting with longitudinal)
  const hasCkd = patient.selected_conditions.some(c => c.includes('ckd'));
  const hasT2d = patient.selected_conditions.some(c => c.includes('t2d'));
  const hasThyroid = patient.selected_conditions.some(c => c.includes('hypothyroid') || c.includes('hyperthyroid'));

  if (hasCkd && patient.labs?.reported_egfr == null && patient.labs?.egfr == null && !r7LabSummary?.observations?.reported_egfr) {
    pushRec({
      uncertainty_id: `unc_lab_egfr_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'CKD selected without eGFR laboratory observation',
      label_bn: 'CKD নির্বাচিত কিন্তু eGFR ল্যাব মান অনুপস্থিত',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'mandatory_clinical_review',
      affected_prescription_components: ['protein_ceiling', 'potassium_ceiling', 'phosphorus_ceiling'],
      prevents_hard_constraint_verification: true,
      limitation_note_en: 'Renal protein and electrolyte thresholds depend on verified eGFR/potassium.',
      limitation_note_bn: 'কিডনি রোগের প্রোটিন ও ইলেকট্রোলাইট সীমা নির্ধারণে eGFR প্রয়োজন।',
    });
  }
  if (hasT2d && patient.labs?.hba1c == null && patient.labs?.fasting_glucose == null) {
    pushRec({
      uncertainty_id: `unc_lab_glycemic_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'Diabetes selected without baseline HbA1c or fasting glucose',
      label_bn: 'ডায়াবেটিস নির্বাচিত কিন্তু HbA1c বা ফাস্টিং গ্লুকোজ নেই',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'additional_information_useful',
      affected_prescription_components: ['carbohydrate_distribution'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'Glycemic staging relies on history until lab values are recorded.',
      limitation_note_bn: 'ল্যাব রিপোর্ট না থাকায় গ্লাইসেমিক মাত্রা অসম্পূর্ণ।',
    });
  }
  if (hasThyroid && patient.labs?.tsh == null) {
    pushRec({
      uncertainty_id: `unc_lab_tsh_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'laboratory',
      label_en: 'Thyroid condition selected without TSH measurement',
      label_bn: 'থাইরয়েড অবস্থার জন্য TSH মান অনুপস্থিত',
      original_value: null,
      normalized_value: null,
      source: 'laboratory',
      verification_status: 'missing',
      clinical_relevance: 'additional_information_useful',
      affected_prescription_components: ['supplements', 'diet_chart'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'TSH missing; monitor clinical euthyroid vs hypothyroid status.',
      limitation_note_bn: 'TSH মান অনুপস্থিত; ক্লিনিক্যাল মূল্যায়ন প্রয়োজন।',
    });
  }

  // 5. Reproductive & menstrual cycle uncertainty
  const cycleEval = evaluateMenstrualCycleNutritionContext(patient);
  if (cycleEval.is_applicable && cycleEval.uncertainty_state !== 'observed_regular') {
    pushRec({
      uncertainty_id: `unc_repro_cycle_${patient.id}_${visitId}`,
      entity_id: patient.id,
      domain: 'reproductive_context',
      label_en: `Menstrual/reproductive context: ${cycleEval.uncertainty_state}`,
      label_bn: 'মাসিক/প্রজনন স্বাস্থ্য সংক্রান্ত তথ্য অসম্পূর্ণ',
      original_value: cycleEval.uncertainty_state,
      normalized_value: cycleEval.uncertainty_state,
      source: 'reproductive_profile',
      verification_status: cycleEval.uncertainty_state === 'insufficient_cycle_data' ? 'missing' : 'unknown',
      clinical_relevance: patient.menstrual_cycle_profile?.cycle_status === 'amenorrhea_absent' ? 'mandatory_clinical_review' : 'informational_limitation',
      affected_prescription_components: ['fasting', 'iron_folate_guidance'],
      prevents_hard_constraint_verification: false,
      limitation_note_en: 'No 28-day or Day-14 ovulation assumption is applied.',
      limitation_note_bn: 'কোনো আনুমানিক ২৮-দিনের চক্র ধরে নেওয়া হয়নি।',
    });
  }

  // 6. Supplement elemental dose unknown
  const supplementsNotIndicated = Boolean(r4Protocol?.reviewed_not_indicated);
  if (!supplementsNotIndicated) {
    for (const sup of r4Protocol?.supplements || []) {
      if (sup.approval_status !== 'discontinued' && sup.approval_status !== 'rejected' && (sup.elemental_dose_numeric === null || sup.elemental_dose_numeric === undefined)) {
        const isActiveExposure =
          sup.approval_status === 'clinician_approved' ||
          sup.is_current_baseline_intake === true ||
          sup.source === 'patient_baseline_intake';
        pushRec({
          uncertainty_id: `unc_supp_dose_${sup.id}`,
          entity_id: sup.id,
          domain: 'supplement_exposure',
          label_en: `Supplement ${sup.generic_nutrient} has unknown elemental dose`,
          label_bn: `${sup.generic_nutrient} সাপ্লিমেন্টের মৌলিক ডোজ অজানা`,
          original_value: sup.total_compound_dose || 'unknown',
          normalized_value: null,
          source: 'protocol_studio',
          verification_status: 'unknown',
          clinical_relevance: isActiveExposure ? 'mandatory_clinical_review' : 'additional_information_useful',
          affected_prescription_components: ['supplements', 'upper_limit_safety'],
          prevents_hard_constraint_verification: isActiveExposure,
          limitation_note_en: 'Cumulative upper limit safety cannot be verified without elemental dose.',
          limitation_note_bn: 'মৌলিক ডোজ ছাড়া নিরাপদ সর্বোচ্চ সীমা যাচাই সম্ভব নয়।',
        });
      }
    }
  }

  // 7. Nutrient exposure uncertainty (B03 / B04)
  const nutrientSummaries = evaluateNutrientExposureUncertainty({
    patient,
    weeklyDietPlan,
    r5Contract,
    foodPool,
  });

  const isOnWarfarin = unifiedMeds.active_records.some(m => /warfarin/i.test(m.generic_name));
  const weekNutrients = nutrientSummaries.filter(s => s.scope === 'week');
  for (const wn of weekNutrients) {
    if (wn.compliance_status === 'indeterminate_due_to_unknown_exposure') {
      pushRec({
        uncertainty_id: `unc_nut_indet_${wn.nutrient_id}_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'nutrient_exposure',
        label_en: `${wn.label_en} hard ceiling compliance cannot be verified (${wn.unknown_item_count} unknown food items)`,
        label_bn: `${wn.label_en} সীমা যাচাই সম্ভব হয়নি (${wn.unknown_item_count}টি খাবারের মান অজানা)`,
        original_value: wn.known_measured_subtotal,
        original_unit: wn.unit,
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: wn.unit,
        source: 'food_composition_r8',
        verification_status: 'unknown',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'patient_report'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: wn.explanation_en,
        limitation_note_bn: 'অজানা পুষ্টি মানের কারণে নিরাপত্তা সীমা নিশ্চিত করা যায়নি।',
      });
    } else if (wn.nutrient_id === 'vitamin_k' && isOnWarfarin && (wn.unknown_item_count > 0 || wn.estimated_food_ids.length > 0)) {
      pushRec({
        uncertainty_id: `unc_warfarin_vitk_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'nutrient_exposure',
        label_en: `Warfarin active with ${wn.unknown_item_count} unknown & ${wn.estimated_food_ids.length} estimated Vitamin K foods`,
        label_bn: `ওয়ারফারিন সক্রিয় কিন্তু ভিটামিন কে-এর মান অজানা বা আনুমানিক`,
        original_value: wn.known_measured_subtotal,
        original_unit: 'mcg',
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: 'mcg',
        source: 'food_composition_r8',
        verification_status: wn.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'medication_compatibility'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: 'Vitamin K consistency on Warfarin cannot be verified across unknown/estimated foods.',
        limitation_note_bn: 'ওয়ারফারিন রোগীর জন্য ভিটামিন কে-এর ধারাবাহিকতা যাচাই অসম্পূর্ণ।',
      });
    } else if (wn.unknown_item_count > 0 || wn.estimated_food_ids.length > 0) {
      pushRec({
        uncertainty_id: `unc_nut_info_${wn.nutrient_id}_${visitId}`,
        entity_id: weeklyDietPlan?.plan_id || visitId,
        domain: 'food_composition',
        label_en: `${wn.label_en}: ${wn.unknown_item_count} unknown & ${wn.estimated_food_ids.length} estimated food items`,
        label_bn: `${wn.label_en}: ${wn.unknown_item_count}টি অজানা ও ${wn.estimated_food_ids.length}টি আনুমানিক মান`,
        original_value: wn.known_measured_subtotal,
        original_unit: wn.unit,
        normalized_value: wn.known_measured_subtotal,
        normalized_unit: wn.unit,
        source: 'food_composition_r8',
        verification_status: wn.unknown_item_count > 0 ? 'unknown' : 'category_estimate',
        clinical_relevance: 'informational_limitation',
        affected_prescription_components: ['diet_chart'],
        prevents_hard_constraint_verification: false,
        limitation_note_en: wn.explanation_en,
        limitation_note_bn: 'কিছু খাবারের পুষ্টি তথ্য অজানা বা আনুমানিক; অপ্রাসঙ্গিক সীমা ব্লক করা হয়নি।',
      });
    }
  }

  // 8. Longitudinal & B05 Uncertainty (historical vs current, outdated, conflicting, unresolved adverse events)
  if (longitudinalRecord) {
    const handover = buildR10FuturePhaseHandover(patient, longitudinalRecord);
    for (const advDesc of handover.r16_safety_uncertainty.historical_adverse_events) {
      pushRec({
        uncertainty_id: `unc_adv_${stableHash(advDesc)}`,
        entity_id: patient.id,
        domain: 'patient_symptoms',
        label_en: `Longitudinal adverse symptom/event: ${advDesc}`,
        label_bn: `অমীমাংসিত পার্শ্বপ্রতিক্রিয়া: ${advDesc}`,
        original_value: advDesc,
        normalized_value: advDesc,
        source: 'r10_longitudinal',
        verification_status: 'clinically_unresolved',
        temporal_classification: 'unresolved_adverse_event',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['diet_chart', 'supplements', 'therapeutic_phase'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: 'Adverse symptom/event remains unresolved and requires clinician review.',
        limitation_note_bn: 'পার্শ্বপ্রতিক্রিয়াটি এখনো অমীমাংসিত রয়েছে।',
      });
    }
    for (const finding of longitudinalRecord.reassessment_findings || []) {
      if (
        finding.trigger_type === 'adverse_symptom_escalation' &&
        (finding.resolution_status === 'unresolved' || finding.resolution_status === 'deferred')
      ) {
        const descEn = finding.clinical_explanation_en || (finding as unknown as { title_en?: string }).title_en || finding.trigger_id;
        const descBn = finding.clinical_explanation_bn || (finding as unknown as { title_bn?: string }).title_bn || descEn;
        pushRec({
          uncertainty_id: `unc_adv_finding_${finding.trigger_id}`,
          entity_id: finding.trigger_id,
          domain: 'patient_symptoms',
          label_en: `Longitudinal adverse symptom escalation: ${descEn}`,
          label_bn: `অমীমাংসিত পার্শ্বপ্রতিক্রিয়া: ${descBn}`,
          original_value: descEn,
          normalized_value: descEn,
          source: 'r10_longitudinal',
          verification_status: 'clinically_unresolved',
          temporal_classification: 'unresolved_adverse_event',
          clinical_relevance: 'mandatory_clinical_review',
          affected_prescription_components: ['diet_chart', 'supplements', 'therapeutic_phase'],
          prevents_hard_constraint_verification: true,
          limitation_note_en: 'Adverse symptom escalation remains unresolved and blocks prescription release until reviewed.',
          limitation_note_bn: 'পার্শ্বপ্রতিক্রিয়াটি এখনো অমীমাংসিত রয়েছে।',
        });
      }
    }

    // Check outdated lab observations (> 90 days old) and conflicting lab values vs patient.labs
    const refMs = Date.parse(`${referenceDate}T00:00:00Z`);
    const latestObsByMetric = new Map<string, (typeof longitudinalRecord.observations)[number]>();
    for (const obs of longitudinalRecord.observations) {
      const prev = latestObsByMetric.get(obs.metric_key);
      if (!prev || obs.observation_date > prev.observation_date) {
        latestObsByMetric.set(obs.metric_key, obs);
      }
      const isLabMetric = obs.source === 'laboratory_reported' || /egfr|hba1c|glucose|potassium|phosphorus|tsh|creatinine/i.test(obs.metric_key);
      if (isLabMetric && obs.observation_date) {
        const obsMs = Date.parse(`${obs.observation_date.slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(refMs) && Number.isFinite(obsMs)) {
          const ageDays = (refMs - obsMs) / 86400000;
          if (ageDays > 90 && obs.visit_id !== visitId) {
            pushRec({
              uncertainty_id: `unc_outdated_obs_${obs.observation_id}`,
              entity_id: obs.observation_id,
              observation_id: obs.observation_id,
              domain: 'longitudinal_response',
              label_en: `Historical lab ${obs.label_en} (${obs.observation_date}) is >90 days old`,
              label_bn: `পূর্ববর্তী ল্যাব ${obs.label_bn || obs.label_en} ৯০ দিনের বেশি পুরোনো`,
              original_value: obs.original_value ?? obs.value_numeric,
              original_unit: obs.original_unit || obs.unit,
              normalized_value: obs.value_numeric,
              normalized_unit: obs.unit,
              source: obs.source,
              observation_date: obs.observation_date,
              verification_status: 'outdated',
              temporal_classification: 'outdated',
              clinical_relevance: 'targeted_clinical_reassessment',
              affected_prescription_components: ['laboratory', 'diet_chart'],
              prevents_hard_constraint_verification: false,
              limitation_note_en: 'Historical normal or baseline lab results are never assumed automatically valid for the current visit.',
              limitation_note_bn: 'পুরোনো ল্যাব রিপোর্ট বর্তমান ভিজিটের জন্য স্বয়ংক্রিয়ভাবে বৈধ ধরা হয় না।',
            });
          }
        }
      }
    }

    const histEgfr = latestObsByMetric.get('egfr') || latestObsByMetric.get('reported_egfr');
    const curEgfr = patient.labs?.reported_egfr ?? patient.labs?.egfr;
    if (
      histEgfr &&
      histEgfr.value_numeric !== undefined &&
      histEgfr.value_numeric !== null &&
      curEgfr !== undefined &&
      curEgfr !== null &&
      Math.abs(histEgfr.value_numeric - curEgfr) >= 15
    ) {
      pushRec({
        uncertainty_id: `unc_conflict_egfr_${visitId}`,
        entity_id: patient.id,
        observation_id: histEgfr.observation_id,
        domain: 'laboratory',
        label_en: `Conflicting eGFR values: current=${curEgfr} vs longitudinal=${histEgfr.value_numeric} (${histEgfr.observation_date})`,
        label_bn: `eGFR মানে অসঙ্গতি: বর্তমান=${curEgfr} বনাম পূর্ববর্তী=${histEgfr.value_numeric}`,
        original_value: histEgfr.value_numeric,
        original_unit: 'mL/min/1.73m2',
        normalized_value: curEgfr,
        normalized_unit: 'mL/min/1.73m2',
        source: 'longitudinal_vs_current',
        observation_date: histEgfr.observation_date,
        verification_status: 'conflicting',
        temporal_classification: 'conflicting',
        clinical_relevance: 'mandatory_clinical_review',
        affected_prescription_components: ['protein_ceiling', 'potassium_ceiling', 'diet_chart'],
        prevents_hard_constraint_verification: true,
        limitation_note_en: 'Conflicting renal observations require explicit clinician reconciliation.',
        limitation_note_bn: 'কিডনি ফাংশন মানে অসঙ্গতি থাকায় চিকিৎসক যাচাই প্রয়োজন।',
      });
    }
  }

  const blockingRecords = records.filter(
    r =>
      r.prevents_hard_constraint_verification &&
      r.resolution_status !== 'clinician_reconciled' &&
      r.clinical_relevance !== 'informational_limitation'
  );
  const mandatoryCount = records.filter(
    r =>
      (r.clinical_relevance === 'mandatory_clinical_review' || r.clinical_relevance === 'existing_hard_stop') &&
      r.resolution_status !== 'clinician_reconciled'
  ).length;
  const infoCount = records.filter(
    r => r.clinical_relevance === 'informational_limitation' || r.clinical_relevance === 'additional_information_useful'
  ).length;

  return {
    patient_id: patient.id,
    visit_id: visitId,
    evaluated_at: new Date().toISOString(),
    context_fingerprint: contextFingerprint,
    food_db_missing_counts: missingCounts,
    records,
    nutrient_exposure_summaries: nutrientSummaries,
    has_blocking_uncertainty: blockingRecords.length > 0,
    blocking_reasons_en: blockingRecords.map(r => r.limitation_note_en),
    blocking_reasons_bn: blockingRecords.map(r => r.limitation_note_bn),
    mandatory_review_count: mandatoryCount,
    informational_count: infoCount,
  };
}

export function reconcileUncertaintyRecord(params: {
  record: ClinicalUncertaintyRecord;
  clinicianId: string;
  decision: 'clinician_confirmed' | 'deferred' | 'require_reassessment';
  rationale: string;
}): { ok: boolean; record: ClinicalUncertaintyRecord; error?: string } {
  const { record, clinicianId, decision, rationale } = params;
  if (!clinicianId?.trim()) {
    return { ok: false, record, error: 'Licensed clinician identity is required to reconcile uncertainty.' };
  }
  if (!rationale?.trim()) {
    return { ok: false, record, error: 'Explicit clinical rationale is required to reconcile uncertainty.' };
  }
  if (record.clinical_relevance === 'existing_hard_stop' && decision === 'clinician_confirmed') {
    return { ok: false, record, error: 'Existing hard safety stop cannot be bypassed via uncertainty reconciliation.' };
  }
  const entry: ClinicianUncertaintyReconciliation = {
    reconciled_by: clinicianId.trim(),
    reconciled_at: new Date().toISOString(),
    decision,
    rationale: rationale.trim(),
    context_fingerprint: record.context_fingerprint,
  };
  const nextStatus: ClinicalUncertaintyRecord['resolution_status'] =
    decision === 'clinician_confirmed'
      ? 'clinician_reconciled'
      : decision === 'deferred'
      ? 'deferred'
      : 'unresolved';

  return {
    ok: true,
    record: {
      ...record,
      resolution_status: nextStatus,
      clinician_reconciliation: entry,
      reconciliation_history: [...record.reconciliation_history, entry],
    },
  };
}
