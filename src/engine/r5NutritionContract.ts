import { ClinicalVisit, PatientProfile } from '../types';
import { StructuredLabEntry } from '../types/assessment';
import {
  MealCarbohydrateTargetSpec,
  R5MedicationRecord,
  R5NutritionAdjustmentContract
} from '../types/r5Systems';
import { R7NormalizedLabObservation } from '../types/r7Laboratory';
import { evaluateR7LaboratoryIntelligence } from './r7/biomarkerIntelligence';
import { isEligibleCanonicalScalarObservation } from './r7/labFoundation';
import { evaluateMedicationNutritionInteractions } from './r5MedicationNutritionEngine';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from './r5InsulinEngine';
import { resolveUnifiedPatientMedications } from './canonicalMedicationReconciliation';
import { extractLabNumericValue } from './r5SystemsNetworkEngine';

type MarkerAvailabilityState =
  | 'available_verified'
  | 'available_unverified'
  | 'conflicting'
  | 'invalid'
  | 'pending'
  | 'unavailable';

function isConfirmedVerification(status?: string): boolean {
  return status === 'clinician_verified' || status === 'lab_document_reviewed';
}

function classifyMarkerState(
  obs: R7NormalizedLabObservation | undefined,
  legacyRaw: unknown
): { state: MarkerAvailabilityState; value: number | undefined; verified: boolean } {
  if (obs) {
    if (obs.data_quality_flags.includes('conflicting_duplicate_results')) {
      return { state: 'conflicting', value: undefined, verified: false };
    }
    if (obs.availability === 'invalid') {
      return { state: 'invalid', value: undefined, verified: false };
    }
    if (obs.availability === 'pending') {
      return { state: 'pending', value: undefined, verified: false };
    }
    if (obs.availability === 'not_tested' || obs.availability === 'declined_unavailable' || obs.availability === 'superseded') {
      return { state: 'unavailable', value: undefined, verified: false };
    }
    if (!isEligibleCanonicalScalarObservation(obs)) {
      return { state: 'invalid', value: undefined, verified: false };
    }
    const verified = isConfirmedVerification(obs.verification_status);
    return {
      state: verified ? 'available_verified' : 'available_unverified',
      value: obs.normalized_value,
      verified
    };
  }

  const legacyNum = extractLabNumericValue(legacyRaw);
  if (legacyNum !== null && Number.isFinite(legacyNum) && legacyNum >= 0) {
    return { state: 'available_unverified', value: legacyNum, verified: false };
  }

  return { state: 'unavailable', value: undefined, verified: false };
}

/**
 * Authoritative pure builder for the R5 + R7 reactive Nutrition Adjustment Contract
 * (`PracticeContext.r5NutritionContract`). Enforces canonical R7 biomarker lookup
 * (`potassium`, `reported_egfr`, separate `calculated_egfr`), zero fabricated defaults
 * (never `potassium ?? 0` or `egfr ?? 100`), unverified vs verified separation,
 * and non-bypassable critical safety escalation.
 */
export function buildR5NutritionAdjustmentContract(options: {
  patient: PatientProfile;
  currentVisit?: ClinicalVisit | null;
  r5Pathways?: { selected_pathways?: string[] } | null;
  r5Medications?: R5MedicationRecord[];
  structuredLabEntries?: Record<string, StructuredLabEntry> | StructuredLabEntry[];
}): R5NutritionAdjustmentContract {
  const { patient, currentVisit, r5Pathways, r5Medications = [], structuredLabEntries } = options;
  const pathwayIds = r5Pathways?.selected_pathways || [];
  const contraindications: R5NutritionAdjustmentContract['absolute_contraindications'] = [];
  const cautions: R5NutritionAdjustmentContract['conditional_cautions'] = [];

  const unifiedMeds = resolveUnifiedPatientMedications(patient, r5Medications);
  const effectiveMeds = unifiedMeds.active_records;

  const activeVisitIdForLabs = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id;
  const r7LabSummary = evaluateR7LaboratoryIntelligence({
    patient,
    visitId: activeVisitIdForLabs,
    structuredEntries: structuredLabEntries
  });

  // 1. DNI Hard Stops & High-Risk Interventions (lab-qualified in R7)
  const dni = evaluateMedicationNutritionInteractions(effectiveMeds, patient, {
    labSummary: r7LabSummary
  });
  for (const d of dni) {
    if (d.severity === 'critical_hard_stop') {
      contraindications.push({
        food_name_bn: d.affected_nutrients.join(', ') || d.title_bn,
        food_name_en: d.affected_nutrients.join(', ') || d.title_en,
        reason_bn: d.required_action_bn,
        reason_en: d.required_action_en,
        priority_level: 1
      });
    } else if (d.severity === 'high_clinical_review' || d.severity === 'moderate_caution') {
      cautions.push({
        food_name_bn: d.affected_nutrients.join(', ') || d.title_bn,
        food_name_en: d.affected_nutrients.join(', ') || d.title_en,
        guideline_bn: d.required_action_bn,
        guideline_en: d.required_action_en
      });
    }
  }

  let potassiumLimit: number | undefined = undefined;
  let potassiumLimitProvenance: R5NutritionAdjustmentContract['nutrient_constraints']['potassium_mg_max_provenance'] = undefined;
  let potassiumLimitAuthorizedBy: string | undefined = undefined;
  let potassiumLimitAuthorizedAt: string | undefined = undefined;
  let proteinGPerKg: number | undefined = undefined;
  let sodiumLimit: number | undefined = undefined;
  let sodiumLimitProvenance: R5NutritionAdjustmentContract['nutrient_constraints']['sodium_mg_max_provenance'] = undefined;
  let sodiumLimitAuthorizedBy: string | undefined = undefined;
  let sodiumLimitAuthorizedAt: string | undefined = undefined;
  let phosphorusLimitProvenance: R5NutritionAdjustmentContract['nutrient_constraints']['phosphorus_mg_max_provenance'] = undefined;

  const labsAny = (patient.labs || {}) as Record<string, any>;

  // Checkpoint D: Canonical keys `potassium` & `reported_egfr` — NEVER `?? 0` or `?? 100`
  const potObs = r7LabSummary.observations.potassium;
  const potEval = classifyMarkerState(potObs, labsAny.potassium ?? labsAny.serum_potassium);
  const serumK = potEval.value;

  const repEgfrObs = r7LabSummary.observations.reported_egfr;
  const repEgfrEval = classifyMarkerState(repEgfrObs, labsAny.reported_egfr ?? labsAny.egfr);
  const reportedEgfr = repEgfrEval.value;

  const crObs = r7LabSummary.observations.creatinine;
  const crEval = classifyMarkerState(crObs, labsAny.serum_creatinine ?? labsAny.creatinine);

  const calcEgfrAny = r7LabSummary.derived_indices.find(d => d.derived_id === 'calculated_egfr');
  const calcEgfrDerived =
    calcEgfrAny && calcEgfrAny.status === 'calculated' && calcEgfrAny.eligibility_met
      ? calcEgfrAny
      : undefined;
  const calculatedEgfr =
    calcEgfrDerived && typeof calcEgfrDerived.value === 'number' && Number.isFinite(calcEgfrDerived.value) && calcEgfrDerived.value > 0
      ? calcEgfrDerived.value
      : undefined;

  const egfrDiscordant =
    reportedEgfr !== undefined &&
    calculatedEgfr !== undefined &&
    Math.abs(reportedEgfr - calculatedEgfr) >= 15 &&
    ((reportedEgfr < 60) !== (calculatedEgfr < 60) || (reportedEgfr < 30) !== (calculatedEgfr < 30));

  type EgfrState = NonNullable<R5NutritionAdjustmentContract['lab_safety_context']>['egfr_state'];
  let egfrState: EgfrState = 'unavailable';
  if (egfrDiscordant) {
    egfrState = 'conflicting';
  } else if (repEgfrEval.state !== 'unavailable') {
    egfrState = repEgfrEval.state;
  } else if (calcEgfrAny?.status === 'not_applicable') {
    egfrState = 'clinically_ineligible';
  } else if (calculatedEgfr !== undefined) {
    egfrState = crEval.verified ? 'available_verified' : 'available_unverified';
  }

  const effectiveEgfr = egfrDiscordant ? undefined : (reportedEgfr ?? calculatedEgfr);
  const egfrVerified = egfrState === 'available_verified';
  const egfrSource: 'reported' | 'calculated' | 'unavailable' =
    reportedEgfr !== undefined ? 'reported' : calculatedEgfr !== undefined ? 'calculated' : 'unavailable';

  const clinicalReviewFlags: NonNullable<R5NutritionAdjustmentContract['clinical_review_flags']> = [];
  const adjustmentCandidates: NonNullable<R5NutritionAdjustmentContract['adjustment_candidates']> = [];

  let acuteEscalation: R5NutritionAdjustmentContract['acute_escalation'] = undefined;

  // Conflicting potassium or invalid potassium still triggers clinical review/block without fabricating a numeric K+ limit
  if (potEval.state === 'conflicting') {
    clinicalReviewFlags.push({
      parameter: 'potassium',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: 'Conflicting duplicate serum potassium values present; resolve laboratory discrepancy before applying renal/potassium rules.',
      rationale_bn: 'সিরাম পটাশিয়ামের পরস্পরবিরোধী ফলাফল বিদ্যমান; ল্যাব রিপোর্ট সমন্বয় না হওয়া পর্যন্ত অনুমোদন স্থগিত।',
      evidence_status: 'CONFLICTING_REQUIRES_RECONCILIATION'
    });
  }

  if (serumK !== undefined && serumK >= 6.0) {
    const isVerified = potEval.verified;
    acuteEscalation = {
      required: true,
      trigger: isVerified ? 'SERUM_POTASSIUM_SEVERE_ELEVATION' : 'SERUM_POTASSIUM_CRITICAL_UNVERIFIED',
      priority: isVerified ? 'CRITICAL_URGENT' : 'HIGH_REVIEW',
      message_en: isVerified
        ? `Critical Hyperkalemia Alert: Serum Potassium is ${serumK.toFixed(1)} mmol/L (>= 6.0 mmol/L). Acute electrophysiological risk of fatal cardiac arrhythmia. Immediate medical referral and ECG monitoring required; unreviewed diet prescription release blocked.`
        : `Urgent Verification Required: Unverified critical serum potassium (${serumK.toFixed(1)} mmol/L >= 6.0 mmol/L). Confirm with official laboratory report and urgent physician evaluation before releasing prescription.`,
      message_bn: isVerified
        ? `জরুরি হাইপারক্যালেমিয়া সতর্কতা: সিরাম পটাশিয়াম ${serumK.toFixed(1)} mmol/L (>= ৬.০)। মারাত্মক কার্ডিয়াক অ্যারিথমিয়া ঝুঁকি। অবিলম্বে চিকিৎসক রেফারেল ও ইসিজি প্রয়োজন; প্রেসক্রিপশন প্রকাশ স্থগিত।`
        : `জরুরি যাচাইকরণ আবশ্যক: অযাচাইকৃত মারাত্মক পটাশিয়াম (${serumK.toFixed(1)} mmol/L)। মূল ল্যাব রিপোর্ট ও চিকিৎসকের মূল্যায়ন ছাড়া প্রকাশ স্থগিত।`,
      block_release: true
    };
    clinicalReviewFlags.push({
      parameter: 'potassium',
      flag: isVerified ? 'HARD_CONTRAINDICATION' : 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: isVerified
        ? `Verified serum potassium ${serumK.toFixed(1)} mmol/L indicates acute severe hyperkalemia. Unreviewed nutrition release blocked; requires emergency clinician orders.`
        : `Unverified serum potassium ${serumK.toFixed(1)} mmol/L is in critical hyperkalemic range. Cannot claim LAB_SUPPORTED without verification; release blocked pending confirmation.`,
      rationale_bn: isVerified
        ? `যাচাইকৃত সিরাম পটাশিয়াম ${serumK.toFixed(1)} mmol/L মারাত্মক হাইপারক্যালেমিয়া নির্দেশ করে। জরুরি মূল্যায়ন ব্যতীত প্রকাশ স্থগিত।`
        : `অযাচাইকৃত সিরাম পটাশিয়াম ${serumK.toFixed(1)} mmol/L জরুরি সীমায়; যাচাই না হওয়া পর্যন্ত প্রকাশ স্থগিত।`,
      evidence_status: isVerified ? 'LAB_SUPPORTED' : 'CLINICAL_REVIEW_REQUIRED'
    });
    adjustmentCandidates.push({
      id: 'adj_potassium_acute_emergency',
      triggering_source: isVerified
        ? 'Verified Lab Marker: Serum Potassium >= 6.0 mmol/L'
        : 'Unverified Critical Entry: Serum Potassium >= 6.0 mmol/L',
      clinical_rationale: isVerified
        ? 'Acute electrophysiological cardiac emergency'
        : 'Potentially life-threatening critical potassium entry awaiting laboratory verification',
      relevant_functional_systems: ['cardiovascular', 'renal_electrolyte'],
      evidence_status: isVerified ? 'LAB_SUPPORTED' : 'CLINICAL_REVIEW_REQUIRED',
      proposed_adjustment: isVerified
        ? 'Hold unreviewed diet chart; immediate hospital/nephrology referral'
        : 'Hold release; verify potassium with lab report / urgent repeat draw',
      clinician_review_required: true,
      affected_diet_components: ['high_potassium_foods', 'fluid_intake']
    });
  } else if (r7LabSummary.blocks_patient_release) {
    const topCritical = r7LabSummary.critical_findings[0];
    acuteEscalation = {
      required: true,
      trigger: topCritical ? `R7_${topCritical.canonical_marker_id.toUpperCase()}_SAFETY_GATE` : 'R7_LAB_SAFETY_GATE',
      priority: topCritical?.category === 'urgent_verification_required' ? 'HIGH_REVIEW' : 'CRITICAL_URGENT',
      message_en: r7LabSummary.blocking_reasons_en.join(' | '),
      message_bn: r7LabSummary.blocking_reasons_bn.join(' | '),
      block_release: true
    };
    for (const cf of r7LabSummary.critical_findings) {
      clinicalReviewFlags.push({
        parameter: cf.canonical_marker_id,
        flag: cf.category === 'urgent_verification_required' ? 'CLINICAL_REVIEW_REQUIRED' : 'HARD_CONTRAINDICATION',
        rationale_en: cf.action_required_en,
        rationale_bn: cf.action_required_bn,
        evidence_status: isConfirmedVerification(cf.verification_status) ? 'LAB_SUPPORTED' : 'CLINICAL_REVIEW_REQUIRED'
      });
    }
  }

  const patientPrescriptions = (patient as any).prescriptions;
  if (patientPrescriptions?.potassium?.limit_mg) {
    potassiumLimit = patientPrescriptions.potassium.limit_mg;
    const kRecord = patientPrescriptions.potassium;
    const kAuthorizationExplicit =
      kRecord.authorization_status === 'clinician_approved' ||
      kRecord.authorization_status === 'prescriber_documented' ||
      kRecord.provenance === 'clinician_approved' ||
      kRecord.provenance === 'prescriber_documented';
    if (kAuthorizationExplicit) {
      potassiumLimitProvenance =
        kRecord.authorization_status === 'prescriber_documented' || kRecord.provenance === 'prescriber_documented'
          ? 'prescriber_documented'
          : 'clinician_approved';
      potassiumLimitAuthorizedBy = kRecord.authorized_by || kRecord.clinician_id;
      potassiumLimitAuthorizedAt = kRecord.authorized_at || kRecord.timestamp;
    }
    clinicalReviewFlags.push({
      parameter: 'potassium',
      flag: kAuthorizationExplicit ? 'CLINICIAN_APPROVED_TARGET' : 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: kAuthorizationExplicit
        ? `Clinician documented potassium ceiling of ${potassiumLimit} mg/day approved.`
        : `Legacy numeric potassium ceiling ${potassiumLimit} mg/day is missing explicit clinician authorization provenance and requires reconciliation.`,
      rationale_bn: kAuthorizationExplicit
        ? `চিকিৎসক কর্তৃক অনুমোদিত পটাশিয়াম সিলিং ${potassiumLimit} মিগ্রা/দিন।`
        : `সাংস্করণহীন সংখ্যাসূচক পটাশিয়াম সীমা ${potassiumLimit} মিগ্রা/দিন; চিকিৎসকের স্পষ্ট অনুমোদন লাগবে।`,
      evidence_status: kAuthorizationExplicit ? 'CLINICIAN_VERIFIED' : 'CLINICAL_REVIEW_REQUIRED'
    });
    adjustmentCandidates.push({
      id: 'adj_potassium_prescribed',
      triggering_source: 'Clinician Documented Prescription',
      clinical_rationale: 'Prescribed potassium target',
      relevant_functional_systems: ['renal_electrolyte'],
      evidence_status: kAuthorizationExplicit ? 'CLINICIAN_VERIFIED' : 'CLINICAL_REVIEW_REQUIRED',
      proposed_adjustment: `Enforce ${potassiumLimit} mg/day dietary potassium limit`,
      clinician_review_required: !kAuthorizationExplicit,
      affected_diet_components: ['high_potassium_foods']
    });
  } else if (serumK !== undefined && serumK >= 5.0 && serumK < 6.0) {
    const isVerified = potEval.verified;
    clinicalReviewFlags.push({
      parameter: 'potassium',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: isVerified
        ? `Serum Potassium ${serumK.toFixed(1)} mmol/L is borderline elevated. Individualized portion review and culinary leaching recommended. Clinician confirmation required before establishing numeric ceiling.`
        : `Unverified Serum Potassium ${serumK.toFixed(1)} mmol/L is borderline elevated. Confirm laboratory verification before applying potassium dietary adjustments.`,
      rationale_bn: isVerified
        ? `সিরাম পটাশিয়াম ${serumK.toFixed(1)} mmol/L কিছুটা বেশি। খাবারের পরিমাণ পর্যালোচনা এবং রান্নার পূর্বে ভিজিয়ে সিদ্ধ করা প্রয়োজন।`
        : `অযাচাইকৃত সিরাম পটাশিয়াম ${serumK.toFixed(1)} mmol/L; ল্যাব রিপোর্ট যাচাই প্রয়োজন।`,
      evidence_status: isVerified ? 'LAB_SUPPORTED' : 'CLINICAL_REVIEW_REQUIRED'
    });
    adjustmentCandidates.push({
      id: 'adj_potassium_borderline',
      triggering_source: `Lab Marker: Serum Potassium ${serumK.toFixed(1)} mmol/L (${isVerified ? 'Verified' : 'Unverified'})`,
      clinical_rationale: 'Borderline hyperkalemia requires culinary leaching and portion review without automatic hard prohibition',
      relevant_functional_systems: ['renal_electrolyte'],
      evidence_status: isVerified ? 'LAB_SUPPORTED' : 'CLINICAL_REVIEW_REQUIRED',
      proposed_adjustment: 'Advise vegetable leaching/boiling and portion moderation pending clinician verification; avoid arbitrary blanket cap',
      clinician_review_required: true,
      affected_diet_components: ['vegetables', 'fruits']
    });
  }

  // Protein targets derived from verified clinical diagnosis & dialysis status, NOT broad pathway or default eGFR
  const confirmedConditions = (patient.selected_conditions || []) as string[];
  const isDialysis = confirmedConditions.includes('ckd_dialysis') || (patient as any).is_on_dialysis === true;
  const hasReducedEgfr = egfrVerified && effectiveEgfr !== undefined && effectiveEgfr > 0 && effectiveEgfr < 60;
  const isCKDNonDialysis =
    confirmedConditions.includes('ckd_stage_1_3b') ||
    (confirmedConditions.includes('hypertension_ckd') && hasReducedEgfr);

  if (egfrDiscordant) {
    clinicalReviewFlags.push({
      parameter: 'egfr',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: `Reported eGFR (${reportedEgfr!.toFixed(1)} mL/min/1.73m²) and calculated CKD-EPI eGFR (${calculatedEgfr!.toFixed(1)} mL/min/1.73m²) cross a clinical staging boundary. Clinician reconciliation required before automatic renal staging.`,
      rationale_bn: `রিপোর্টেড ইজিএফআর (${reportedEgfr!.toFixed(1)}) এবং হিসাবকৃত ইজিএফআর (${calculatedEgfr!.toFixed(1)})-এর মধ্যে উল্লেখযোগ্য পার্থক্য রয়েছে; ক্লিনিক্যাল পর্যালোচনা প্রয়োজন।`,
      evidence_status: 'CONFLICTING_REQUIRES_RECONCILIATION'
    });
  } else if (confirmedConditions.includes('hypertension_ckd') && !egfrVerified && !isDialysis) {
    clinicalReviewFlags.push({
      parameter: 'egfr',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en:
        egfrState === 'available_unverified'
          ? 'Calculated/reported eGFR relies on unverified laboratory input; verify creatinine/eGFR before establishing renal dietary prescriptions.'
          : egfrState === 'clinically_ineligible'
          ? 'Calculated eGFR is clinically ineligible (e.g., pregnancy, pediatric, AKI, or unspecified sex); obtain clinician renal assessment before protein restriction.'
          : 'Hypertension/CKD selected without verified/calculated eGFR result; eGFR unavailable (not assumed normal). Obtain creatinine or reported eGFR before finalizing protein target.',
      rationale_bn: 'হাইপারটেনশন/সিকেডি চিহ্নিত কিন্তু যাচাইকৃত ও উপযুক্ত ইজিএফআর তথ্য অনুপস্থিত; প্রোটিন মাত্রা চূড়ান্ত করার আগে ল্যাব ইজিএফআর যাচাই করুন।',
      evidence_status: 'CLINICAL_REVIEW_REQUIRED'
    });
  }

  if (false) {
    clinicalReviewFlags.push({
      parameter: 'egfr',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: 'Hypertension/CKD selected without verified/calculated eGFR result; eGFR unavailable (not assumed normal). Obtain creatinine or reported eGFR before finalizing protein target.',
      rationale_bn: 'হাইপারটেনশন/সিকেডি চিহ্নিত কিন্তু ইজিএফআর তথ্য অনুপলব্ধ; প্রোটিন মাত্রা চূড়ান্ত করার আগে ল্যাব ইজিএফআর যাচাই করুন।',
      evidence_status: 'CLINICAL_REVIEW_REQUIRED'
    });
  }

  const hasDocumentedSarcopeniaOrMalnutrition = Boolean(
    (patient as any).sarcopenia_documented === true ||
    confirmedConditions.includes('underweight_malnutrition') ||
    (patient.calculated?.bmi && patient.calculated.bmi < 18.5 && patient.age && patient.age >= 65)
  );
  const hasConflictingSarcopeniaEvidence = Boolean(
    (patient.age && patient.age >= 65 && !hasDocumentedSarcopeniaOrMalnutrition) ||
    (patient.calculated?.bmi && patient.calculated.bmi < 18.5 && !confirmedConditions.includes('underweight_malnutrition'))
  );

  if (hasConflictingSarcopeniaEvidence) {
    clinicalReviewFlags.push({
      parameter: 'protein',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: 'Age >= 65 or low BMI present without formal malnutrition/sarcopenia diagnosis. Validated clinical assessment recommended to calibrate protein prescription.',
      rationale_bn: 'বয়স ৬৫ বা তদূর্ধ্ব অথবা স্বল্প বিএমআই বিদ্যমান; সঠিক ক্লিনিক্যাল মূল্যায়ন প্রয়োজন।',
      evidence_status: 'CLINICAL_REVIEW_REQUIRED'
    });
  }

  if (patientPrescriptions?.protein?.target_g_per_kg) {
    proteinGPerKg = patientPrescriptions.protein.target_g_per_kg;
    clinicalReviewFlags.push({
      parameter: 'protein',
      flag: 'CLINICIAN_APPROVED_TARGET',
      rationale_en: `Clinician approved protein target of ${proteinGPerKg} g/kg/day.`,
      rationale_bn: `চিকিৎসক কর্তৃক অনুমোদিত প্রোটিন লক্ষ্যমাত্রা ${proteinGPerKg} গ্রাম/কেজি/দিন।`,
      evidence_status: 'CLINICIAN_VERIFIED'
    });
    adjustmentCandidates.push({
      id: 'adj_protein_prescribed',
      triggering_source: 'Clinician Documented Prescription',
      clinical_rationale: 'Clinician individualized protein prescription',
      relevant_functional_systems: ['structural_integrity', 'renal_electrolyte'],
      evidence_status: 'CLINICIAN_VERIFIED',
      proposed_adjustment: `Calibrate diet to ${proteinGPerKg} g/kg/day`,
      clinician_review_required: false,
      affected_diet_components: ['protein_foods']
    });
  } else if (isDialysis) {
    clinicalReviewFlags.push({
      parameter: 'protein',
      flag: 'NUTRITION_ADJUSTMENT_CANDIDATE',
      rationale_en: 'Dialysis therapy active: guideline recommendation is 1.2-1.4 g/kg/day to compensate dialytic amino acid losses.',
      rationale_bn: 'ডায়ালাইসিস চলমান: অ্যামাইনো অ্যাসিড ক্ষয় পূরণে ১.২-১.৪ গ্রাম/কেজি/দিন প্রোটিন প্রস্তাবিত।',
      evidence_status: 'CLINICAL_GUIDELINE'
    });
    adjustmentCandidates.push({
      id: 'adj_protein_dialysis',
      triggering_source: 'Maintenance Dialysis Status',
      clinical_rationale: 'Compensate dialytic protein loss',
      relevant_functional_systems: ['renal_electrolyte', 'structural_integrity'],
      evidence_status: 'CLINICAL_GUIDELINE',
      proposed_adjustment: 'Candidate protein intake 1.2 - 1.4 g/kg/day pending clinician order',
      clinician_review_required: true,
      affected_diet_components: ['protein_foods']
    });
  } else if (isCKDNonDialysis) {
    clinicalReviewFlags.push({
      parameter: 'protein',
      flag: 'NUTRITION_ADJUSTMENT_CANDIDATE',
      rationale_en: hasDocumentedSarcopeniaOrMalnutrition
        ? 'Non-dialysis CKD with sarcopenia/malnutrition: balanced 0.8-1.0 g/kg/day candidate target.'
        : 'Non-dialysis CKD: conservative renal preservation candidate range is 0.6-0.8 g/kg/day.',
      rationale_bn: hasDocumentedSarcopeniaOrMalnutrition
        ? 'নন-ডায়ালাইসিস সিকেডি ও অপুষ্টি: ০.৮-১.০ গ্রাম/কেজি/দিন সুষম প্রোটিন প্রস্তাবিত।'
        : 'নন-ডায়ালাইসিস সিকেডি: ০.৬-০.৮ গ্রাম/কেজি/দিন নিয়ন্ত্রিত প্রোটিন প্রস্তাবিত।',
      evidence_status: 'CLINICAL_GUIDELINE'
    });
    adjustmentCandidates.push({
      id: 'adj_protein_ckd_conservative',
      triggering_source: 'Confirmed CKD Non-Dialysis',
      clinical_rationale: 'Renal preservation without inducing protein-energy wasting',
      relevant_functional_systems: ['renal_electrolyte', 'structural_integrity'],
      evidence_status: 'CLINICAL_GUIDELINE',
      proposed_adjustment: hasDocumentedSarcopeniaOrMalnutrition ? '0.8 - 1.0 g/kg/day candidate target' : '0.6 - 0.8 g/kg/day candidate target',
      clinician_review_required: true,
      affected_diet_components: ['protein_foods']
    });
  }

  const hasSodiumRestrictedDiagnosis =
    confirmedConditions.includes('hypertension_ckd') ||
    confirmedConditions.includes('ckd_stage_1_3b') ||
    Boolean((patient.clinical_safety as any)?.sodium_restriction?.is_restricted);
  if (patientPrescriptions?.sodium?.limit_mg) {
    sodiumLimit = patientPrescriptions.sodium.limit_mg;
    const naRecord = patientPrescriptions.sodium;
    const naAuthorizationExplicit =
      naRecord.authorization_status === 'clinician_approved' ||
      naRecord.authorization_status === 'prescriber_documented' ||
      naRecord.provenance === 'clinician_approved' ||
      naRecord.provenance === 'prescriber_documented';
    if (naAuthorizationExplicit) {
      sodiumLimitProvenance =
        naRecord.authorization_status === 'prescriber_documented' || naRecord.provenance === 'prescriber_documented'
          ? 'prescriber_documented'
          : 'clinician_approved';
      sodiumLimitAuthorizedBy = naRecord.authorized_by || naRecord.clinician_id;
      sodiumLimitAuthorizedAt = naRecord.authorized_at || naRecord.timestamp;
    }
    clinicalReviewFlags.push({
      parameter: 'sodium',
      flag: naAuthorizationExplicit ? 'CLINICIAN_APPROVED_TARGET' : 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: naAuthorizationExplicit
        ? `Clinician approved sodium ceiling of ${sodiumLimit} mg/day.`
        : `Legacy numeric sodium ceiling ${sodiumLimit} mg/day is missing explicit authorization provenance and requires reconciliation.`,
      rationale_bn: naAuthorizationExplicit
        ? `চিকিৎসক কর্তৃক অনুমোদিত সোডিয়াম সীমা ${sodiumLimit} মিগ্রা/দিন।`
        : `সংখ্যাসূচক সোডিয়াম সীমা ${sodiumLimit} মিগ্রা/দিন; স্পষ্ট অনুমোদন যাচাই আবশ্যক।`,
      evidence_status: naAuthorizationExplicit ? 'CLINICIAN_VERIFIED' : 'CLINICAL_REVIEW_REQUIRED'
    });
    adjustmentCandidates.push({
      id: 'adj_sodium_prescribed',
      triggering_source: 'Clinician Documented Prescription',
      clinical_rationale: 'Prescribed sodium target',
      relevant_functional_systems: ['cardiovascular', 'renal_electrolyte'],
      evidence_status: naAuthorizationExplicit ? 'CLINICIAN_VERIFIED' : 'CLINICAL_REVIEW_REQUIRED',
      proposed_adjustment: `Enforce ${sodiumLimit} mg/day sodium ceiling`,
      clinician_review_required: !naAuthorizationExplicit,
      affected_diet_components: ['sodium_salt']
    });
  } else if (hasSodiumRestrictedDiagnosis) {
    clinicalReviewFlags.push({
      parameter: 'sodium',
      flag: 'NUTRITION_ADJUSTMENT_CANDIDATE',
      rationale_en: 'Cardiorenal/hypertension diagnosis confirmed: guideline candidate restriction < 2000 mg/day pending clinician confirmation.',
      rationale_bn: 'উচ্চ রক্তচাপ/সিকেডি বিদ্যমান: নির্দেশিকা অনুযায়ী ২০০০ মিগ্রা/দিনের নিচে রাখার প্রস্তাব।',
      evidence_status: 'CLINICAL_GUIDELINE'
    });
    adjustmentCandidates.push({
      id: 'adj_sodium_guideline_candidate',
      triggering_source: 'Confirmed Hypertension/CKD Diagnosis',
      clinical_rationale: 'Cardiovascular blood pressure and fluid control',
      relevant_functional_systems: ['cardiovascular', 'renal_electrolyte'],
      evidence_status: 'CLINICAL_GUIDELINE',
      proposed_adjustment: 'Candidate sodium restriction < 2000 mg/day for clinician confirmation',
      clinician_review_required: true,
      affected_diet_components: ['sodium_salt']
    });
  }

  const insulin = analyzeInsulinRegimen(effectiveMeds);
  const diabetesRisk = analyzeCombinedDiabetesMedications(effectiveMeds);

  // Build authoritative meal-specific carbohydrate & timing contract from ALL insulin events + clinician targets (E01)
  const mealCarbTargets: R5NutritionAdjustmentContract['meal_carbohydrate_targets'] = {};
  const clinicianMealTargets = patient.clinician_meal_carb_targets;
  const adminEvents = insulin.regimen_context.administration_events || [];
  const dailyChoBase = patient.calculated?.target_carbs_g && patient.calculated.target_carbs_g > 0
    ? patient.calculated.target_carbs_g
    : undefined;
  const glucoseMonitoringReqs: string[] = [];
  const hypoPrecautions: string[] = [];
  const prescriberConstraints: string[] = [];
  let mealTargetReconRequired = false;

  if (insulin.has_insulin) {
    if (insulin.regimen_context.unknown_formulation_detected || insulin.regimen_context.unknown_timing_detected) {
      mealTargetReconRequired = true;
      prescriberConstraints.push('Insulin formulation or administration timing is incomplete; reconcile dose timing and meal CHO targets before approval.');
    }
    if (!clinicianMealTargets && !insulin.regimen_context.is_fixed_meal_dosing && !insulin.regimen_context.prescriber_icr) {
      mealTargetReconRequired = true;
      prescriberConstraints.push('Flexible bolus/pump insulin active without prescriber ICR or meal CHO range; verify prescriber dosing parameters.');
    }
    glucoseMonitoringReqs.push('Document fasting, pre-meal, and bedtime capillary glucose/CGM targets per prescriber protocol.');
    if (insulin.regimen_context.fast_acting_carbs_mandate) {
      hypoPrecautions.push('Insulin therapy: keep 15–20g fast-acting glucose/dextrose available at all times (Rule of 15 rescue).');
    }
    if (insulin.regimen_context.required_action_summary_en) {
      hypoPrecautions.push(insulin.regimen_context.required_action_summary_en);
    }
  }
  if (diabetesRisk.active_classes.includes('sulfonylurea') || diabetesRisk.active_classes.includes('meglitinide')) {
    hypoPrecautions.push('Sulfonylurea/Meglitinide therapy: avoid skipped carbohydrate meals and maintain 15g rescue glucose availability.');
  }
  if (diabetesRisk.ketoacidosis_euglycemic_risk) {
    hypoPrecautions.push('SGLT2 inhibitor active: avoid ketogenic/prolonged fasting carbohydrate deprivation (<50g/day or >14h fast) to prevent euDKA.');
  }

  const slotList: Array<'breakfast' | 'lunch' | 'evening_snack' | 'dinner'> = ['breakfast', 'lunch', 'evening_snack', 'dinner'];
  const defaultShareBySlot: Record<'breakfast' | 'lunch' | 'evening_snack' | 'dinner', number> = {
    breakfast: 0.25,
    lunch: 0.40,
    evening_snack: 0.10,
    dinner: 0.25
  };

  const hasAmNphOrPremixPeak = (insulin.regimen_context.insulin_products || []).some(
    p => (p.insulin_class === 'premixed' || p.insulin_class === 'nph') && p.administration_times.some(t => {
      const h = parseInt((t || '').split(':')[0] || '', 10);
      return !isNaN(h) && h >= 5 && h < 12;
    })
  );

  const hasAnyBolusOrPremixOrNph = adminEvents.some(ev => ev.insulin_class !== 'basal' && ev.insulin_class !== 'unknown');

  for (const slot of slotList) {
    const authTarget = clinicianMealTargets?.[slot];
    const matchedEvents = adminEvents.filter(ev => {
      if (ev.meal_slot_hint === slot) return true;
      if (slot === 'dinner' && ev.meal_slot_hint === 'bedtime' && ev.insulin_class === 'premixed') return true;
      return false;
    });
    const isBasalOnlyRegimen = insulin.has_insulin && !hasAnyBolusOrPremixOrNph && !hasAmNphOrPremixPeak;
    const hasMealtimeOrPremix = matchedEvents.some(ev => ev.insulin_class !== 'basal' && ev.insulin_class !== 'unknown');

    if (authTarget && (authTarget.target_carbs_g !== undefined || authTarget.min_carbs_g !== undefined || authTarget.max_carbs_g !== undefined)) {
      const mid =
        authTarget.target_carbs_g ??
        (authTarget.min_carbs_g !== undefined && authTarget.max_carbs_g !== undefined
          ? Math.round((authTarget.min_carbs_g + authTarget.max_carbs_g) / 2)
          : undefined);
      mealCarbTargets[slot] = {
        meal_slot: slot,
        target_carbs_g: mid,
        min_carbs_g: authTarget.min_carbs_g ?? (mid !== undefined ? Math.max(0, Math.round(mid - 10)) : undefined),
        max_carbs_g: authTarget.max_carbs_g ?? (mid !== undefined ? Math.round(mid + 10) : undefined),
        required_meal_occasion: slot !== 'evening_snack' || (mid !== undefined && mid > 0),
        clinically_indicated_snack: slot === 'evening_snack' ? true : undefined,
        timing_constraint_hhmm: matchedEvents[0]?.time,
        linked_administration_event_ids: matchedEvents.map(e => `${e.record_id}@${e.time}`),
        provenance: authTarget.provenance || 'clinician_approved',
        rationale_en: authTarget.rationale_en || `Clinician-authorized meal target for ${slot}.`,
        requires_reconciliation: false
      };
    } else if (hasMealtimeOrPremix || (slot === 'evening_snack' && hasAmNphOrPremixPeak)) {
      const estG = dailyChoBase ? Math.round(dailyChoBase * defaultShareBySlot[slot]) : undefined;
      mealCarbTargets[slot] = {
        meal_slot: slot,
        target_carbs_g: estG,
        min_carbs_g: estG !== undefined ? Math.max(15, estG - 10) : undefined,
        max_carbs_g: estG !== undefined ? estG + 10 : undefined,
        required_meal_occasion: true,
        clinically_indicated_snack: slot === 'evening_snack' ? hasAmNphOrPremixPeak : undefined,
        timing_constraint_hhmm: matchedEvents[0]?.time,
        linked_administration_event_ids: matchedEvents.map(e => `${e.record_id}@${e.time}`),
        provenance: estG !== undefined ? 'evidence_based_estimate' : 'missing_required_info',
        rationale_en:
          slot === 'evening_snack'
            ? 'Clinically indicated afternoon snack covering AM NPH/premixed insulin peak.'
            : `Meal coordinated with ${matchedEvents.map(e => `${e.formulation_name} (${e.time})`).join(', ') || 'consistent-CHO regimen'}.`,
        requires_reconciliation: estG === undefined || matchedEvents.some(e => e.is_timing_unknown)
      };
    } else if (isBasalOnlyRegimen && slot === 'evening_snack') {
      // Basal insulin alone does NOT automatically require an extra snack
      mealCarbTargets[slot] = {
        meal_slot: slot,
        required_meal_occasion: false,
        clinically_indicated_snack: false,
        linked_administration_event_ids: adminEvents.map(e => `${e.record_id}@${e.time}`),
        provenance: 'evidence_based_estimate',
        rationale_en: 'Basal-only insulin exposure does not automatically mandate an evening snack unless clinically indicated.',
        requires_reconciliation: false
      };
    }
  }
  const fluidPrescriptionRecord = (patient as any).fluid_prescription?.authorization || (patient as any).prescriptions?.fluid;
  const fluidLimit =
    fluidPrescriptionRecord?.authorization_status === 'clinician_approved' ||
    fluidPrescriptionRecord?.authorization_status === 'prescriber_documented' ||
    fluidPrescriptionRecord?.provenance === 'clinician_approved' ||
    fluidPrescriptionRecord?.provenance === 'prescriber_documented'
      ? (patient.fluid_prescription?.total_fluid_limit_ml || fluidPrescriptionRecord.limit_ml)
      : undefined;
  const fluidLimitProvenance =
    fluidPrescriptionRecord?.authorization_status === 'clinician_approved' ||
    fluidPrescriptionRecord?.provenance === 'clinician_approved'
      ? 'clinician_approved'
      : fluidPrescriptionRecord?.authorization_status === 'prescriber_documented' ||
          fluidPrescriptionRecord?.provenance === 'prescriber_documented'
        ? 'prescriber_documented'
        : undefined;
  const fluidLimitAuthorizedBy = fluidPrescriptionRecord?.authorized_by || fluidPrescriptionRecord?.clinician_id;
  const fluidLimitAuthorizedAt = fluidPrescriptionRecord?.authorized_at || fluidPrescriptionRecord?.timestamp;
  const legacyFluidLimit =
    patient.fluid_prescription?.total_fluid_limit_ml ||
    (patient as any).prescriptions?.fluid?.limit_ml ||
    patient.clinical_safety?.fluid_restriction?.limit_ml;
  if (legacyFluidLimit && !fluidLimit) {
    clinicalReviewFlags.push({
      parameter: 'fluid',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: `Legacy fluid limit ${legacyFluidLimit} mL/day is not explicitly clinician-authorized and requires reconciliation before hard restriction enforcement.`,
      rationale_bn: `তরল সীমা ${legacyFluidLimit} মিলি/দিনের অনুমোদন প্রমাণ অনুপস্থিত; কঠোর সীমা কার্যকর করার আগে যাচাই আবশ্যক।`,
      evidence_status: 'CLINICAL_REVIEW_REQUIRED'
    });
  }
  const phosEval = classifyMarkerState(r7LabSummary.observations.phosphorus, labsAny.phosphorus ?? labsAny.serum_phosphorus);
  const serumP = phosEval.value;
  const phosphorusLimit = patientPrescriptions?.phosphorus?.limit_mg;
  if (phosphorusLimit) {
    const pRecord = patientPrescriptions.phosphorus;
    const pAuthorizationExplicit =
      pRecord.authorization_status === 'clinician_approved' ||
      pRecord.authorization_status === 'prescriber_documented' ||
      pRecord.provenance === 'clinician_approved' ||
      pRecord.provenance === 'prescriber_documented';
    if (pAuthorizationExplicit) {
      phosphorusLimitProvenance =
        pRecord.authorization_status === 'prescriber_documented' || pRecord.provenance === 'prescriber_documented'
          ? 'prescriber_documented'
          : 'clinician_approved';
    }
    clinicalReviewFlags.push({
      parameter: 'phosphorus',
      flag: pAuthorizationExplicit ? 'CLINICIAN_APPROVED_TARGET' : 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: pAuthorizationExplicit
        ? `Clinician approved phosphorus ceiling of ${phosphorusLimit} mg/day.`
        : `Legacy numeric phosphorus ceiling ${phosphorusLimit} mg/day is missing explicit authorization provenance and requires reconciliation.`,
      rationale_bn: pAuthorizationExplicit
        ? `চিকিৎসক কর্তৃক অনুমোদিত ফসফরাস সীমা ${phosphorusLimit} মিগ্রা/দিন।`
        : `সংখ্যাসূচক ফসফরাস সীমা ${phosphorusLimit} মিগ্রা/দিন; স্পষ্ট অনুমোদন যাচাই আবশ্যক।`,
      evidence_status: pAuthorizationExplicit ? 'CLINICIAN_VERIFIED' : 'CLINICAL_REVIEW_REQUIRED'
    });
  } else if (isCKDNonDialysis && ((effectiveEgfr !== undefined && effectiveEgfr < 45) || (serumP !== undefined && serumP > 4.5))) {
    clinicalReviewFlags.push({
      parameter: 'phosphorus',
      flag: 'NUTRITION_ADJUSTMENT_CANDIDATE',
      rationale_en: `Advanced CKD or elevated serum phosphorus${serumP ? ` (${serumP} mg/dL)` : ''}: eliminate inorganic phosphate additives and evaluate candidate 800-1000 mg/day dietary phosphorus ceiling.`,
      rationale_bn: `কিডনির কার্যকারিতা হ্রাস বা উচ্চ ফসফরাস${serumP ? ` (${serumP} mg/dL)` : ''}: প্রক্রিয়াজাত ফসফেট অ্যাডিটিভ বর্জন এবং ৮০০-১০০০ মিগ্রা/দিন ফসফরাস সীমা বিবেচনা করুন।`,
      evidence_status: serumP !== undefined ? 'LAB_SUPPORTED' : 'CLINICAL_GUIDELINE'
    });
    adjustmentCandidates.push({
      id: 'adj_phosphorus_ckd_candidate',
      triggering_source: serumP ? `Serum Phosphorus ${serumP} mg/dL` : 'CKD Stage 3b-5 Mineral Bone Balance',
      clinical_rationale: 'Prevent secondary hyperparathyroidism and vascular calcification',
      relevant_functional_systems: ['renal_electrolyte', 'cardiovascular'],
      evidence_status: serumP !== undefined ? 'LAB_SUPPORTED' : 'CLINICAL_GUIDELINE',
      proposed_adjustment: 'Restrict inorganic phosphate additives; candidate phosphorus ceiling 800-1000 mg/day pending clinician approval',
      clinician_review_required: true,
      affected_diet_components: ['phosphate_additives', 'high_phosphorus_proteins']
    });
  }

  if (fluidLimit && (confirmedConditions.includes('uric_acid_gout') || confirmedConditions.includes('nephrolithiasis_hyperoxaluria'))) {
    clinicalReviewFlags.push({
      parameter: 'fluid',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: `Active fluid restriction (${fluidLimit} mL/day) overrides standard high-hydration Gout/Stone protocol (3.0-3.5 L/day). Strictly enforce ${fluidLimit} mL/day ceiling.`,
      rationale_bn: `সক্রিয় তরল সীমাবদ্ধতা (${fluidLimit} মিলি/দিন) গাউট বা পাথরের সাধারণ ৩.৫ লিটার পানির নির্দেশনাকে বাতিল করে; ${fluidLimit} মিলি সীমা কঠোরভাবে মেনে চলুন।`,
      evidence_status: 'CLINICIAN_VERIFIED'
    });
  }

  // Deterministic medication-meal & medication-mineral timing buffers
  const timingBuffers: R5NutritionAdjustmentContract['meal_schedule_rules']['timing_buffers'] = [];
  const activeIngs = unifiedMeds.active_ingredient_tokens;
  const hasIng = (patterns: string[]) =>
    effectiveMeds.some(m => {
      const txt = `${m.generic_name || ''} ${m.brand_name || ''} ${(m.active_ingredients || []).join(' ')}`.toLowerCase();
      return patterns.some(p => txt.includes(p));
    }) || patterns.some(p => activeIngs.some(i => i.includes(p)));

  if (hasIng(['levothyroxine', 'thyroxine', 'eltroxin', 'thyrox'])) {
    timingBuffers.push(
      {
        id: 'BUF_LEVOTHYROXINE_FOOD',
        trigger_event: 'levothyroxine_dose',
        target_event: 'breakfast_food_coffee_tea',
        buffer_hours: 1.0,
        buffer_minutes: 60,
        severity: 'critical',
        description: 'Take Levothyroxine with plain water upon waking; wait >=60 minutes before breakfast, coffee, or tea.',
        description_bn: 'লেভোথাইরক্সিন গ্রহণের পর কমপক্ষে ৬০ মিনিট কোনো খাবার, চা বা কফি গ্রহণ করবেন না।'
      },
      {
        id: 'BUF_LEVOTHYROXINE_MINERALS',
        trigger_event: 'levothyroxine_dose',
        target_event: 'calcium_iron_magnesium_zinc_supplements',
        buffer_hours: 4.0,
        buffer_minutes: 240,
        severity: 'critical',
        description: 'Maintain strict >=4.0 hour separation between Levothyroxine and Calcium, Iron, Magnesium, or Zinc.',
        description_bn: 'লেভোথাইরক্সিন এবং ক্যালসিয়াম, আয়রন ও ম্যাগনেসিয়ামের মধ্যে কমপক্ষে ৪ ঘণ্টার ব্যবধান বজায় রাখুন।'
      }
    );
  }

  const hasOralBisphos = effectiveMeds.some(m => {
    const txt = `${m.generic_name || ''} ${m.brand_name || ''}`.toLowerCase();
    const route = (m.route || 'Oral').toLowerCase();
    const isOral = !route.includes('iv') && !route.includes('intravenous') && !route.includes('infusion');
    return isOral && ['alendronate', 'risedronate', 'ibandronate'].some(k => txt.includes(k));
  });
  if (hasOralBisphos) {
    timingBuffers.push({
      id: 'BUF_BISPHOSPHONATE_FOOD',
      trigger_event: 'oral_bisphosphonate_dose',
      target_event: 'first_food_beverage_supplement',
      buffer_hours: 1.0,
      buffer_minutes: 60,
      severity: 'critical',
      description: 'Take oral bisphosphonate upright with plain water >=60 min before any food, beverage, or supplement.',
      description_bn: 'বাইসফসফোনেট গ্রহণের পর কমপক্ষে ৬০ মিনিট সোজা থাকুন এবং কোনো খাবার বা সাপ্লিমেন্ট খাবেন না।'
    });
  }

  if (hasIng(['omeprazole', 'esomeprazole', 'pantoprazole', 'rabeprazole', 'lansoprazole'])) {
    timingBuffers.push({
      id: 'BUF_PPI_PREMEAL',
      trigger_event: 'ppi_dose',
      target_event: 'first_meal',
      buffer_hours: 0.5,
      buffer_minutes: 30,
      severity: 'moderate',
      description: 'Administer PPI 30-45 minutes prior to the first main meal of the day.',
      description_bn: 'দিনের প্রথম প্রধান খাবারের ৩০-৪৫ মিনিট পূর্বে পিপিআই গ্রহণ করুন।'
    });
  }

  if (insulin.has_insulin) {
    const rt = insulin.regimen_context.regimen_type;
    if (
      rt === 'basal_bolus_multiple_daily_injections' ||
      rt === 'rapid_acting_mealtime' ||
      rt === 'nph_plus_rapid' ||
      rt === 'continuous_subcutaneous_insulin_pump' ||
      rt === 'automated_insulin_delivery'
    ) {
      timingBuffers.push({
        id: 'BUF_INSULIN_RAPID_PRANDIAL',
        trigger_event: 'rapid_insulin_bolus',
        target_event: 'meal_ingestion',
        buffer_hours: 0.25,
        buffer_minutes: 15,
        severity: 'critical',
        description: 'Do not delay meal beyond 0-15 minutes after rapid-acting insulin injection; carry 15g fast-acting glucose.',
        description_bn: 'র‍্যাপিড ইনসুলিন নেওয়ার ০-১৫ মিনিটের মধ্যে খাবার গ্রহণ নিশ্চিত করুন; সাথে ১৫ গ্রাম গ্লুকোজ রাখুন।'
      });
    }
    if (
      rt === 'regular_insulin' ||
      rt === 'basal_plus_regular' ||
      rt === 'nph_plus_regular' ||
      rt === 'premixed_fixed_ratio' ||
      rt === 'nph_only' ||
      rt === 'mixed_unknown_requires_reconciliation'
    ) {
      timingBuffers.push({
        id: 'BUF_INSULIN_REGULAR_NPH_PREMIX_PRANDIAL',
        trigger_event: 'regular_nph_or_premix_insulin_dose',
        target_event: 'meal_and_peak_carb_coverage',
        buffer_hours: 0.5,
        buffer_minutes: 30,
        severity: 'critical',
        description: 'Coordinate meal within 15-30 min of Regular/Premix dose and maintain consistent midday + bedtime carbohydrate coverage for NPH/Premix peak.',
        description_bn: 'রেগুলার/প্রিমিক্সড ইনসুলিনের ১৫-৩০ মিনিটের মধ্যে খাবার এবং এনপিএইচ পিক কভারের জন্য দুপুর ও রাতের সুষম শর্করা বজায় রাখুন।'
      });
    }
  }

  if (diabetesRisk.active_classes.includes('sulfonylurea') || diabetesRisk.active_classes.includes('meglitinide')) {
    timingBuffers.push({
      id: 'BUF_SECRETAGOGUE_MEAL_SYNC',
      trigger_event: 'sulfonylurea_or_meglitinide_dose',
      target_event: 'carbohydrate_meal',
      buffer_hours: 0.5,
      buffer_minutes: 30,
      severity: 'critical',
      description: 'Take secretagogue within 0-30 min of a carbohydrate-containing meal; never fast through active dosing.',
      description_bn: 'সালফোনিলইউরিয়া/মেগলিটিনাইড গ্রহণের ৩০ মিনিটের মধ্যে সুষম শর্করাযুক্ত খাবার খান; উপবাস নিষিদ্ধ।'
    });
  }

  if (hasIng(['methotrexate'])) {
    timingBuffers.push({
      id: 'BUF_METHOTREXATE_FOLATE',
      trigger_event: 'weekly_methotrexate_dose',
      target_event: 'folic_acid_supplement',
      buffer_hours: 24.0,
      buffer_minutes: 1440,
      severity: 'high',
      description: 'Administer folic/folinic acid 24-48 hours away from weekly Methotrexate dose per prescriber protocol.',
      description_bn: 'মেথোট্রেক্সেটের ২৪-৪৮ ঘণ্টা পর ফলিক এসিড গ্রহণ করুন (মেথোট্রেক্সেটের দিনে নয়)।'
    });
  }

  if (hasIng(['warfarin'])) {
    clinicalReviewFlags.push({
      parameter: 'vitamin_k',
      flag: 'CLINICAL_REVIEW_REQUIRED',
      rationale_en: 'Warfarin VKA anticoagulation active: maintain the individual habitual vitamin K intake consistently; reconcile food and supplement changes with the anticoagulation care team and INR monitoring. No universal vitamin K target.',
      rationale_bn: 'ওয়ারফারিন থেরাপি চলমান: INR স্থিতিশীল রাখতে প্রতিদিন খাবারে ভিটামিন কে-এর পরিমাণ সমান রাখুন; হঠাৎ বেশি শাক বা সম্পূর্ণ বর্জন পরিহার করুন।',
      evidence_status: 'CLINICAL_GUIDELINE'
    });
  }

  const fastingContraindicatedByMeds =
    Boolean(insulin.regimen_context.fasting_contraindicated ?? insulin.regimen_context.active) ||
    diabetesRisk.prolonged_fasting_contraindicated;

  const fastingReasons: string[] = [];
  if (insulin.regimen_context.active) {
    fastingReasons.push(`Insulin therapy active (${insulin.regimen_context.formulation_name}); prolonged fasting requires endocrinologist supervision`);
  }
  if (diabetesRisk.active_classes.includes('sulfonylurea') || diabetesRisk.active_classes.includes('meglitinide')) {
    fastingReasons.push('Insulin secretagogue (sulfonylurea/meglitinide) carries acute hypoglycemia hazard during fasting');
  }
  if (diabetesRisk.ketoacidosis_euglycemic_risk) {
    fastingReasons.push('SGLT2 inhibitor carries euglycemic ketoacidosis hazard under prolonged fasting');
  }

  return {
    patient_id: patient.id,
    clinical_pathway_ids: pathwayIds,
    nutrient_constraints: {
      potassium_mg_max: potassiumLimit,
      potassium_mg_max_provenance: potassiumLimitProvenance,
      potassium_mg_max_authorized_by: potassiumLimitAuthorizedBy,
      potassium_mg_max_authorized_at: potassiumLimitAuthorizedAt,
      sodium_mg_max: sodiumLimit,
      sodium_mg_max_provenance: sodiumLimitProvenance,
      sodium_mg_max_authorized_by: sodiumLimitAuthorizedBy,
      sodium_mg_max_authorized_at: sodiumLimitAuthorizedAt,
      phosphorus_mg_max: phosphorusLimit,
      phosphorus_mg_max_provenance: phosphorusLimitProvenance,
      protein_g_per_kg: proteinGPerKg,
      fluid_ml_max: fluidLimit,
      fluid_ml_max_provenance: fluidLimitProvenance,
      fluid_ml_max_authorized_by: fluidLimitAuthorizedBy,
      fluid_ml_max_authorized_at: fluidLimitAuthorizedAt,
      carbohydrate_g_max: dailyChoBase,
      carbohydrate_consistency_required:
        insulin.regimen_context.active || diabetesRisk.meal_carbohydrate_consistency_required
    },
    meal_carbohydrate_targets: Object.keys(mealCarbTargets).length > 0 ? mealCarbTargets : undefined,
    meal_target_reconciliation_required: mealTargetReconRequired || Object.values(mealCarbTargets).some(t => Boolean(t?.requires_reconciliation)),
    glucose_monitoring_requirements_en: glucoseMonitoringReqs.length > 0 ? glucoseMonitoringReqs : undefined,
    hypoglycemia_precautions_en: hypoPrecautions.length > 0 ? hypoPrecautions : undefined,
    prescriber_defined_constraints_en: prescriberConstraints.length > 0 ? prescriberConstraints : undefined,
    absolute_contraindications: contraindications,
    conditional_cautions: cautions,
    meal_schedule_rules: {
      timing_buffers: timingBuffers,
      fasting_eligible: !fastingContraindicatedByMeds,
      fasting_contraindication_reasons: fastingReasons,
      default_fasting_schedule: fastingContraindicatedByMeds ? 'none' : '12_12'
    },
    reconciled_medications: {
      active_count: unifiedMeds.active_records.length,
      unverified_count: unifiedMeds.unverified_count,
      legacy_fallback_used: unifiedMeds.legacy_fallback_used,
      missing_reconciliation_items: unifiedMeds.missing_reconciliation_items,
      decomposed_ingredients: unifiedMeds.active_ingredient_tokens
    },
    insulin_regimen: insulin.regimen_context,
    diabetes_medications_risk: diabetesRisk,
    lab_safety_context: {
      potassium_state: potEval.state,
      serum_potassium_mmol_l: serumK,
      egfr_state: egfrState,
      egfr_source: egfrSource,
      reported_egfr_ml_min: reportedEgfr,
      calculated_egfr_ml_min: calculatedEgfr
    },
    acute_escalation: acuteEscalation,
    clinical_review_flags: clinicalReviewFlags,
    adjustment_candidates: adjustmentCandidates,
    provenance: {
      generated_at: new Date().toISOString(),
      engine_version: 'R9.1-UNIFIED-MED-CONTRACT'
    }
  };
}
