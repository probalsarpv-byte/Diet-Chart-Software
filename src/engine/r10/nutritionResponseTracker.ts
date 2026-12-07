/**
 * SHUDDHO R10 — Stage B (U15): N-of-1 Nutrition Response Tracker
 *
 * Clinical Safeguards:
 * - Never classifies unexplained weight loss in malnutrition/underweight as improving.
 * - Never classifies hypoglycemia (<70 mg/dL) or hypotension (<90 mmHg SBP) as beneficial.
 * - Handles unit mismatches (`not_comparable`), missing baselines (`insufficient_information`),
 *   and zero denominators (`percentage_change: null`) safely.
 * - Presents temporal associations with explicit confounders; zero causal efficacy claims.
 */

import { PatientProfile } from '../../types';
import {
  ChangeDirection,
  ClinicianDefinedGoal,
  InterventionResponseAssociation,
  LongitudinalObservation,
  LongitudinalPatientRecord,
  LongitudinalResponseClassification,
  NutritionInterventionExposure,
  NutritionResponseComparison,
  NutritionResponseRecord,
} from '../../types/r10Longitudinal';

export function compareObservationPair(params: {
  patient: PatientProfile;
  referenceObs?: LongitudinalObservation | null;
  currentObs?: LongitudinalObservation | null;
  clinicianGoal?: ClinicianDefinedGoal;
  isFluidConfounded?: boolean;
}): NutritionResponseComparison {
  const { patient, referenceObs, currentObs, clinicianGoal, isFluidConfounded } = params;
  const metricKey = currentObs?.metric_key || referenceObs?.metric_key || 'unknown';
  const labelEn = currentObs?.label_en || referenceObs?.label_en || metricKey;
  const labelBn = currentObs?.label_bn || referenceObs?.label_bn || metricKey;
  const domain = currentObs?.domain || referenceObs?.domain || 'anthropometry';
  const unit = currentObs?.unit || referenceObs?.unit || '';

  const baseResult: NutritionResponseComparison = {
    metric_key: metricKey,
    label_en: labelEn,
    label_bn: labelBn,
    domain,
    unit,
    reference_visit_id: referenceObs?.visit_id || '',
    reference_date: referenceObs?.observation_date || '',
    current_visit_id: currentObs?.visit_id || '',
    current_date: currentObs?.observation_date || '',
    reference_value: referenceObs?.value_numeric ?? null,
    current_value: currentObs?.value_numeric ?? null,
    absolute_change: null,
    percentage_change: null,
    elapsed_days: null,
    rate_per_week: null,
    direction: 'not_comparable',
    classification: 'insufficient_information',
    interpretation_note_en: 'Baseline or current numeric observation is missing.',
    interpretation_note_bn: 'বেসলাইন বা বর্তমান সংখ্যাসূচক পর্যবেক্ষণ অনুপস্থিত।',
    is_fluid_confounded: isFluidConfounded,
  };

  if (
    !referenceObs ||
    !currentObs ||
    referenceObs.value_numeric === null ||
    referenceObs.value_numeric === undefined ||
    currentObs.value_numeric === null ||
    currentObs.value_numeric === undefined
  ) {
    return baseResult;
  }

  // Unit mismatch check
  if (
    referenceObs.unit &&
    currentObs.unit &&
    referenceObs.unit.toLowerCase() !== currentObs.unit.toLowerCase()
  ) {
    return {
      ...baseResult,
      classification: 'not_comparable',
      interpretation_note_en: `Unit mismatch (${referenceObs.unit} vs ${currentObs.unit}); direct comparison blocked.`,
      interpretation_note_bn: `এককের অমিল (${referenceObs.unit} বনাম ${currentObs.unit}); সরাসরি তুলনা প্রযোজ্য নয়।`,
    };
  }

  const refVal = referenceObs.value_numeric;
  const curVal = currentObs.value_numeric;
  const absChange = Math.round((curVal - refVal) * 100) / 100;
  const pctChange = refVal !== 0 ? Math.round(((curVal - refVal) / Math.abs(refVal)) * 1000) / 10 : null;

  const t1 = new Date(referenceObs.observation_date).getTime();
  const t2 = new Date(currentObs.observation_date).getTime();
  const elapsedDays =
    Number.isFinite(t1) && Number.isFinite(t2)
      ? Math.max(0, Math.round((t2 - t1) / (1000 * 60 * 60 * 24)))
      : null;
  const ratePerWeek =
    elapsedDays !== null && elapsedDays > 0
      ? Math.round(((absChange / elapsedDays) * 7) * 100) / 100
      : null;

  const direction: ChangeDirection =
    absChange > 0.001 ? 'increased' : absChange < -0.001 ? 'decreased' : 'unchanged';

  // Context-aware clinical interpretation (B03)
  let classification: LongitudinalResponseClassification = 'stable';
  let noteEn = `Observed change of ${absChange > 0 ? '+' : ''}${absChange} ${unit}.`;
  let noteBn = `পর্যবেক্ষিত পরিবর্তন: ${absChange > 0 ? '+' : ''}${absChange} ${unit}।`;
  let thresholdSource = clinicianGoal ? `Clinician goal (${clinicianGoal.clinician_id})` : 'Context-aware clinical review';

  const isUnderweightOrMalnourished =
    (patient.calculated?.bmi !== undefined && patient.calculated.bmi < 18.5) ||
    (patient.confirmed_conditions || []).some(c => /malnutrition|underweight|cachexia/i.test(c));

  if (metricKey === 'weight_kg') {
    if (isFluidConfounded) {
      classification = 'requires_clinical_reassessment';
      noteEn = `Weight changed by ${absChange} kg in context of fluid/hydration shift; do not interpret solely as fat mass change.`;
      noteBn = `তরল/হাইড্রেশন পরিবর্তনের সাথে ওজন ${absChange} কেজি পরিবর্তিত হয়েছে; এটিকে কেবল চর্বি পরিবর্তন হিসেবে ধরবেন না।`;
    } else if (isUnderweightOrMalnourished && absChange < -0.5) {
      classification = 'worsening';
      noteEn = `Weight loss (${absChange} kg) in underweight/malnutrition context requires urgent clinical reassessment.`;
      noteBn = `কম ওজন বা অপুষ্টির প্রেক্ষাপটে ওজন কমে যাওয়া (${absChange} কেজি) অবনতি ও পুনর্মূল্যায়নের নির্দেশক।`;
    } else if (clinicianGoal) {
      classification = evaluateAgainstClinicianGoal(curVal, absChange, clinicianGoal);
    } else if (Math.abs(absChange) < 0.5) {
      classification = 'stable';
    } else {
      classification = 'requires_clinical_reassessment';
      noteEn = `Weight changed by ${absChange} kg; interpret with clinician goal, hydration, and body composition context.`;
      noteBn = `ওজন ${absChange} কেজি পরিবর্তিত হয়েছে; চিকিৎসকের লক্ষ্য ও হাইড্রেশন অনুযায়ী মূল্যায়ন করুন।`;
    }
  } else if (metricKey === 'fasting_glucose' || metricKey === 'postprandial_glucose') {
    if (curVal < 70) {
      classification = 'requires_clinical_reassessment';
      noteEn = `Low glucose (${curVal} ${unit}) is below 70 mg/dL hypoglycemia threshold — never classify as benign improvement.`;
      noteBn = `রক্তে শর্করা ${curVal} ${unit} (<70 mg/dL) হাইপোগ্লাইসেমিয়ার ঝুঁকি; এটিকে উন্নতি হিসেবে গণ্য করা যাবে না।`;
      thresholdSource = 'ADA Hypoglycemia Alert Level (<70 mg/dL)';
    } else if (clinicianGoal) {
      classification = evaluateAgainstClinicianGoal(curVal, absChange, clinicianGoal);
    } else if (Math.abs(absChange) <= 5) {
      classification = 'stable';
    } else if (absChange < -5 && refVal > 125) {
      classification = 'improving';
    } else if (absChange > 15) {
      classification = 'worsening';
    } else {
      classification = 'stable';
    }
  } else if (metricKey === 'systolic_bp') {
    if (curVal < 90) {
      classification = 'requires_clinical_reassessment';
      noteEn = `Low systolic BP (${curVal} mmHg) requires clinical assessment for hypotension/volume depletion.`;
      noteBn = `নিম্ন সিস্টোলিক রক্তচাপ (${curVal} mmHg) ক্লিনিক্যাল পুনর্মূল্যায়ন প্রয়োজন।`;
    } else if (clinicianGoal) {
      classification = evaluateAgainstClinicianGoal(curVal, absChange, clinicianGoal);
    } else {
      classification = Math.abs(absChange) <= 5 ? 'stable' : absChange < 0 && refVal >= 130 ? 'improving' : absChange > 10 ? 'worsening' : 'stable';
    }
  } else if (
    metricKey === 'bloating_severity' ||
    metricKey === 'abdominal_pain_severity' ||
    metricKey === 'reflux_severity' ||
    metricKey === 'fatigue_severity'
  ) {
    // Symptom scores: higher = worse, lower = better; never infer GI diagnosis from symptom change alone
    if (clinicianGoal) {
      classification = evaluateAgainstClinicianGoal(curVal, absChange, clinicianGoal);
    } else if (absChange <= -1) {
      classification = 'improving';
      noteEn = `Reported symptom score decreased by ${Math.abs(absChange)} (symptom relief observed; not a standalone diagnostic confirmation).`;
      noteBn = `উপসর্গের তীব্রতা ${Math.abs(absChange)} কমেছে (রোগ নির্ণয় নয়, কেবল উপসর্গ পর্যবেক্ষণ)।`;
    } else if (absChange >= 1) {
      classification = 'worsening';
    } else {
      classification = 'stable';
    }
  } else if (clinicianGoal) {
    classification = evaluateAgainstClinicianGoal(curVal, absChange, clinicianGoal);
  } else {
    classification = Math.abs(absChange) < 0.01 ? 'stable' : 'requires_clinical_reassessment';
  }

  return {
    metric_key: metricKey,
    label_en: labelEn,
    label_bn: labelBn,
    domain,
    unit,
    reference_visit_id: referenceObs.visit_id,
    reference_date: referenceObs.observation_date,
    current_visit_id: currentObs.visit_id,
    current_date: currentObs.observation_date,
    reference_value: refVal,
    current_value: curVal,
    absolute_change: absChange,
    percentage_change: pctChange,
    elapsed_days: elapsedDays,
    rate_per_week: ratePerWeek,
    direction,
    classification,
    interpretation_note_en: noteEn,
    interpretation_note_bn: noteBn,
    threshold_source: thresholdSource,
    is_fluid_confounded: isFluidConfounded,
  };
}

function evaluateAgainstClinicianGoal(
  currentValue: number,
  absChange: number,
  goal: ClinicianDefinedGoal
): LongitudinalResponseClassification {
  if (goal.target_direction === 'decrease') {
    if (absChange < -0.01) return 'improving';
    if (absChange > 0.01) return 'worsening';
    return 'stable';
  }
  if (goal.target_direction === 'increase') {
    if (absChange > 0.01) return 'improving';
    if (absChange < -0.01) return 'worsening';
    return 'stable';
  }
  // maintain_range
  if (
    goal.target_min !== undefined &&
    goal.target_max !== undefined &&
    currentValue >= goal.target_min &&
    currentValue <= goal.target_max
  ) {
    return 'stable';
  }
  return 'requires_clinical_reassessment';
}

export function buildNutritionResponseRecord(params: {
  patient: PatientProfile;
  longitudinalRecord: LongitudinalPatientRecord;
  currentVisitId: string;
  comparisonMode: 'baseline' | 'previous_followup' | 'selected_historical';
  selectedReferenceVisitId?: string;
  latestExposure?: NutritionInterventionExposure | null;
}): NutritionResponseRecord {
  const {
    patient,
    longitudinalRecord,
    currentVisitId,
    comparisonMode,
    selectedReferenceVisitId,
    latestExposure,
  } = params;

  const visitsSorted = [...longitudinalRecord.followup_visits].sort(
    (a, b) => new Date(a.visit_date).getTime() - new Date(b.visit_date).getTime()
  );

  let refVisitId = selectedReferenceVisitId;
  if (!refVisitId) {
    if (comparisonMode === 'baseline') {
      refVisitId = longitudinalRecord.baseline_visit_id || visitsSorted[0]?.visit_id;
    } else if (comparisonMode === 'previous_followup') {
      const idx = visitsSorted.findIndex(v => v.visit_id === currentVisitId);
      refVisitId = idx > 0 ? visitsSorted[idx - 1].visit_id : longitudinalRecord.baseline_visit_id;
    }
  }

  const currentObsByMetric = new Map<string, LongitudinalObservation>();
  const refObsByMetric = new Map<string, LongitudinalObservation>();
  for (const obs of longitudinalRecord.observations) {
    if (obs.visit_id === currentVisitId) currentObsByMetric.set(obs.metric_key, obs);
    if (refVisitId && obs.visit_id === refVisitId) refObsByMetric.set(obs.metric_key, obs);
  }

  const allMetrics = Array.from(new Set([...currentObsByMetric.keys(), ...refObsByMetric.keys()]));
  const isFluidConfounded = Boolean(
    currentObsByMetric.get('weight_kg')?.measurement_context?.includes('edema') ||
      currentObsByMetric.get('weight_kg')?.measurement_context?.includes('fluid')
  );

  const comparisons: NutritionResponseComparison[] = [];
  const missingObservations: string[] = [];

  for (const metric of allMetrics) {
    const cur = currentObsByMetric.get(metric) || null;
    const ref = refObsByMetric.get(metric) || null;
    if (!cur || !ref) {
      missingObservations.push(`${metric}: missing ${!ref ? 'reference' : 'current'} observation`);
    }
    const goal = longitudinalRecord.clinician_goals.find(g => g.metric_key === metric);
    comparisons.push(
      compareObservationPair({
        patient,
        referenceObs: ref,
        currentObs: cur,
        clinicianGoal: goal,
        isFluidConfounded: metric === 'weight_kg' ? isFluidConfounded : false,
      })
    );
  }

  // Overall classification (never collapse worsening/reassessment into improving)
  const validComps = comparisons.filter(c => c.classification !== 'insufficient_information' && c.classification !== 'not_comparable');
  let overall: LongitudinalResponseClassification = 'insufficient_information';
  if (validComps.length > 0) {
    const hasReassess = validComps.some(c => c.classification === 'requires_clinical_reassessment');
    const hasWorse = validComps.some(c => c.classification === 'worsening');
    const hasImprove = validComps.some(c => c.classification === 'improving');
    if (hasReassess) overall = 'requires_clinical_reassessment';
    else if (hasWorse && hasImprove) overall = 'mixed_response';
    else if (hasWorse) overall = 'worsening';
    else if (hasImprove) overall = 'improving';
    else overall = 'stable';
  }

  // B05: Temporal associations with explicit confounding factors (no causal efficacy %)
  const associations: InterventionResponseAssociation[] = [];
  const baseConfounders = [
    'Medication changes or adherence shifts',
    'Concurrent dietary/supplement interventions',
    'Intercurrent illness or hydration shifts',
    'Measurement timing/device variability',
    'Sleep, stress, and menstrual cycle context',
    ...(latestExposure?.missing_reporting_fields?.length ? ['Incomplete actual intake reporting'] : []),
  ];

  for (const comp of validComps) {
    if (comp.absolute_change !== null && Math.abs(comp.absolute_change) > 0) {
      associations.push({
        association_id: `assoc_${currentVisitId}_${comp.metric_key}`,
        intervention_label_en: latestExposure?.prescribed_diet_summary || 'Active Nutrition & Lifestyle Protocol',
        intervention_label_bn: 'চলমান পুষ্টি ও লাইফস্টাইল প্রোটোকল',
        observed_metric_key: comp.metric_key,
        temporal_window_days: comp.elapsed_days,
        observed_pattern_en: `Temporal association observed: ${comp.label_en} changed by ${comp.absolute_change > 0 ? '+' : ''}${comp.absolute_change} ${comp.unit} over ${comp.elapsed_days ?? '?'} days.`,
        observed_pattern_bn: `সময়ভিত্তিক সম্পর্ক: ${comp.elapsed_days ?? '?'} দিনে ${comp.label_bn} ${comp.absolute_change > 0 ? '+' : ''}${comp.absolute_change} ${comp.unit} পরিবর্তিত হয়েছে।`,
        possible_confounders: baseConfounders,
        evidence_tier: 'temporal_association_only',
        causality_disclaimer_en: 'Temporal association only — does not establish causal efficacy of the nutrition intervention.',
        causality_disclaimer_bn: 'এটি কেবল সময়ভিত্তিক সম্পর্ক; এটি পুষ্টি হস্তক্ষেপের সরাসরি কার্যকারিতা প্রমাণ করে না।',
      });
    }
  }

  return {
    record_id: `resp_${patient.id}_${currentVisitId}_${Date.now()}`,
    patient_id: patient.id,
    visit_id: currentVisitId,
    comparison_mode: comparisonMode,
    reference_visit_id: refVisitId,
    comparisons,
    associations,
    overall_classification: overall,
    missing_observations: missingObservations,
    generated_at: new Date().toISOString(),
  };
}
