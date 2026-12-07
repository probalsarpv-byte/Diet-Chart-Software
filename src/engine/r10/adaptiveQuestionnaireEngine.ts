/**
 * SHUDDHO R10 — Stage C (U22): Adaptive Follow-up Questionnaire Engine
 *
 * Guarantees:
 * - Deterministic, rule-based question selection (zero runtime AI).
 * - Condition-specific branching (Diabetes, Renal, GI, Reproductive, Weight Management).
 * - Safety-critical questions remain active even in 'quick' follow-up mode.
 * - Supports draft/partial completion, reload resume, explicit finalization, and
 *   append-only correction_history (never silently overwriting finalized answers).
 */

import { PatientProfile } from '../../types';
import {
  AdaptiveFollowUpQuestion,
  AdaptiveQuestionAnswer,
  FollowUpQuestionnaireMode,
  FollowUpQuestionnaireRecord,
  LongitudinalPatientRecord,
} from '../../types/r10Longitudinal';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications } from '../r5InsulinEngine';

export function buildAdaptiveFollowUpQuestions(params: {
  patient: PatientProfile;
  mode: FollowUpQuestionnaireMode;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  previousQuestionnaire?: FollowUpQuestionnaireRecord | null;
}): AdaptiveFollowUpQuestion[] {
  const { patient, mode, previousQuestionnaire } = params;
  const conditions = new Set<string>([
    ...(patient.selected_conditions || []),
    ...(patient.confirmed_conditions || []),
  ]);
  const unifiedMeds = resolveUnifiedPatientMedications(patient);
  const dmRisk = analyzeCombinedDiabetesMedications(unifiedMeds.active_records);
  const hasDiabetes =
    conditions.has('t2d_ir') ||
    conditions.has('lada_early_pancreatic') ||
    dmRisk.active_classes.length > 0;
  const hasRenal =
    conditions.has('ckd_stage_1_3b') ||
    conditions.has('hypertension_ckd') ||
    conditions.has('ckd_stage_4') ||
    Boolean(patient.fluid_prescription?.is_restricted);
  const hasGI =
    conditions.has('gut_dysbiosis') ||
    conditions.has('sibo_microbial_overgrowth') ||
    conditions.has('gerd_reflux_esophagitis') ||
    conditions.has('ibd_mucosal_inflammation') ||
    conditions.has('celiac_gluten_sensitivity');
  const isFemaleReproductive =
    patient.gender === 'female' && (patient.age >= 12 && patient.age <= 55);
  const hasWeightFocus =
    (patient.calculated?.bmi !== undefined && (patient.calculated.bmi >= 25 || patient.calculated.bmi < 18.5)) ||
    conditions.has('metabolic_syndrome') ||
    conditions.has('pcos');

  const prevAnswerOf = (qid: string) => previousQuestionnaire?.answers?.[qid]?.value ?? null;
  const questions: AdaptiveFollowUpQuestion[] = [];

  const pushQ = (q: AdaptiveFollowUpQuestion) => {
    // Burden control: in 'quick' mode keep critical safety + high-priority core changes only
    if (mode === 'quick' && q.safety_relevance === 'informational' && !q.required) {
      return;
    }
    questions.push({
      ...q,
      previous_answer: prevAnswerOf(q.question_id),
    });
  };

  // 1. Safety Screening (ALWAYS active, even in quick mode)
  pushQ({
    question_id: 'fu_safety_red_flags',
    section: 'safety_screening',
    prompt_en: 'Any acute warning symptoms since last visit (chest pain, severe dizziness/syncope, persistent vomiting, black stools, severe swelling)?',
    prompt_bn: 'গত ভিজিটের পর কি কোনো জরুরি লক্ষণ দেখা দিয়েছে (বুকে ব্যথা, তীব্র মাথা ঘোরা, ক্রমাগত বমি, কালো পায়খানা, বা তীব্র ফোলা)?',
    answer_type: 'yes_no',
    selection_reason: 'Mandatory universal acute safety screening',
    clinical_condition_or_intervention: 'universal_safety',
    safety_relevance: 'critical',
    required: true,
    clinical_domain_id: 1,
  });

  pushQ({
    question_id: 'fu_adverse_events',
    section: 'safety_screening',
    prompt_en: 'Have you experienced any adverse reaction, food intolerance flare, or supplement side effect?',
    prompt_bn: 'নতুন খাবার বা সাপ্লিমেন্টের কারণে কি কোনো পার্শ্বপ্রতিক্রিয়া বা অসহিষ্ণুতা হয়েছে?',
    answer_type: 'free_text',
    selection_reason: 'Intervention adverse event surveillance',
    clinical_condition_or_intervention: 'intervention_safety',
    safety_relevance: 'critical',
    required: true,
    clinical_domain_id: 13,
  });

  // 2. General Health & Anthropometry / Labs
  pushQ({
    question_id: 'fu_general_change',
    section: 'general_health',
    prompt_en: 'Overall health / symptom change since last consultation',
    prompt_bn: 'গত কনসাল্টেশনের পর সামগ্রিক শারীরিক অবস্থার পরিবর্তন কেমন?',
    answer_type: 'multiple_choice',
    options: [
      { value: 'much_better', label_en: 'Noticeably improved', label_bn: 'উল্লেখযোগ্য উন্নতি' },
      { value: 'slightly_better', label_en: 'Slightly improved', label_bn: 'সামান্য উন্নতি' },
      { value: 'unchanged', label_en: 'Unchanged', label_bn: 'অপরিবর্তিত' },
      { value: 'worse', label_en: 'Worsened', label_bn: 'অবনতি হয়েছে' },
      { value: 'unknown', label_en: 'Unsure / Unknown', label_bn: 'নিশ্চিত নই' },
    ],
    selection_reason: 'Baseline longitudinal trajectory check',
    safety_relevance: 'moderate',
    required: true,
    clinical_domain_id: 1,
  });

  pushQ({
    question_id: 'fu_weight_kg',
    section: 'anthropometry_labs',
    prompt_en: 'Current measured body weight (kg)',
    prompt_bn: 'বর্তমান পরিমাপকৃত ওজন (কেজি)',
    answer_type: 'numerical',
    unit: 'kg',
    selection_reason: 'Anthropometric follow-up tracking',
    safety_relevance: 'moderate',
    required: false,
    clinical_domain_id: 2,
  });

  pushQ({
    question_id: 'fu_new_labs_available',
    section: 'anthropometry_labs',
    prompt_en: 'Were any new blood/urine laboratory tests performed since the last visit?',
    prompt_bn: 'গত ভিজিটের পর কি নতুন কোনো রক্ত বা প্রস্রাবের ল্যাব পরীক্ষা করা হয়েছে?',
    answer_type: 'yes_no',
    selection_reason: 'Biomarker reassessment trigger check',
    safety_relevance: 'critical',
    required: true,
    clinical_domain_id: 3,
  });

  // 3. Medications & Supplements
  pushQ({
    question_id: 'fu_med_changed',
    section: 'medications_supplements',
    prompt_en: 'Did your doctor start, stop, or change any medication or insulin dose/timing?',
    prompt_bn: 'আপনার চিকিৎসক কি কোনো ওষুধ বা ইনসুলিনের ডোজ/সময় পরিবর্তন করেছেন বা নতুন ওষুধ যোগ করেছেন?',
    answer_type: 'yes_no',
    selection_reason: 'Medication reconciliation & drug-nutrient interaction trigger',
    clinical_condition_or_intervention: 'pharmacotherapy_safety',
    safety_relevance: 'critical',
    required: true,
    clinical_domain_id: 13,
  });

  pushQ({
    question_id: 'fu_med_adherence_pct',
    section: 'medications_supplements',
    prompt_en: 'Estimated prescribed medication adherence over follow-up period (%)',
    prompt_bn: 'নির্ধারিত ওষুধ নিয়মিত গ্রহণের হার (%)',
    answer_type: 'numerical',
    unit: '%',
    selection_reason: 'Separate prescribed vs actual medication exposure',
    safety_relevance: 'moderate',
    required: false,
    clinical_domain_id: 13,
  });

  // 4. Diet Adherence & Practical Barriers
  pushQ({
    question_id: 'fu_diet_adherence_pct',
    section: 'diet_adherence_intake',
    prompt_en: 'How closely were you able to follow the prescribed meal plan (%)?',
    prompt_bn: 'নির্ধারিত ডায়েট চার্ট কতটুকু অনুসরণ করতে পেরেছেন (%)?',
    answer_type: 'numerical',
    unit: '%',
    selection_reason: 'Prescribed vs actual dietary exposure tracking',
    safety_relevance: 'moderate',
    required: true,
    clinical_domain_id: 12,
  });

  pushQ({
    question_id: 'fu_practical_barriers',
    section: 'practical_barriers',
    prompt_en: 'Practical difficulties faced (cost, cooking time, availability, meal timing, appetite)',
    prompt_bn: 'বাস্তবায়নে কোনো অসুবিধা হয়েছে কি (খরচ, রান্নার সময়, প্রাপ্যতা, খাবারের সময় বা ক্ষুধা)?',
    answer_type: 'free_text',
    selection_reason: 'Patient-centered adherence barrier identification',
    safety_relevance: 'informational',
    required: false,
    clinical_domain_id: 12,
  });

  // 5. Condition-Specific Branching (C03)
  if (hasDiabetes) {
    pushQ({
      question_id: 'fu_dm_hypo_episodes',
      section: 'condition_specific',
      prompt_en: 'Any hypoglycemia episodes (<70 mg/dL or shakiness/sweating relieved by sugar) or skipped carbohydrate meals?',
      prompt_bn: 'রক্তে শর্করা কমে যাওয়ার (<৭০ mg/dL বা ঘাম/কাঁপুনি) বা শর্করাযুক্ত খাবার বাদ পড়ার ঘটনা ঘটেছে কি?',
      answer_type: 'yes_no',
      selection_reason: 'Active diabetes / insulin / secretagogue hypoglycemia surveillance',
      clinical_condition_or_intervention: 'diabetes_pharmacotherapy',
      safety_relevance: 'critical',
      required: true,
      clinical_domain_id: 3,
    });
    pushQ({
      question_id: 'fu_dm_fasting_glucose',
      section: 'condition_specific',
      prompt_en: 'Recent fasting blood glucose (mg/dL, if checked)',
      prompt_bn: 'সাম্প্রতিক খালি পেটে রক্তের শর্করা (mg/dL, যদি মাপা হয়ে থাকে)',
      answer_type: 'numerical',
      unit: 'mg/dL',
      selection_reason: 'Glycemic response monitoring',
      clinical_condition_or_intervention: 't2d_ir',
      safety_relevance: 'moderate',
      required: false,
      clinical_domain_id: 3,
    });
  }

  if (hasRenal) {
    pushQ({
      question_id: 'fu_renal_swelling_fluid',
      section: 'condition_specific',
      prompt_en: 'Any new ankle/facial swelling, shortness of breath, or change in physician-ordered fluid allowance?',
      prompt_bn: 'পা/মুখ ফোলা, শ্বাসকষ্ট বা চিকিৎসক নির্ধারিত তরল সীমায় কোনো পরিবর্তন হয়েছে কি?',
      answer_type: 'yes_no',
      selection_reason: 'Renal/fluid balance monitoring (never diagnoses fluid overload alone)',
      clinical_condition_or_intervention: 'ckd_renal',
      safety_relevance: 'critical',
      required: true,
      clinical_domain_id: 1,
    });
  }

  if (hasGI) {
    pushQ({
      question_id: 'fu_gi_bloating_stool',
      section: 'gi_functional_response',
      prompt_en: 'Current bloating / abdominal discomfort severity (0 = none, 10 = severe) and food reintroduction tolerance',
      prompt_bn: 'বর্তমান পেট ফাঁপা/অস্বস্তির মাত্রা (০–১০) ও নতুন খাবারে সহ্যক্ষমতা কেমন?',
      answer_type: 'severity',
      selection_reason: 'GI symptom & tolerance tracking (non-diagnostic)',
      clinical_condition_or_intervention: 'gastrointestinal',
      safety_relevance: 'moderate',
      required: false,
      clinical_domain_id: 4,
    });
  }

  if (isFemaleReproductive) {
    pushQ({
      question_id: 'fu_repro_pregnancy_lactation',
      section: 'condition_specific',
      prompt_en: 'Any change in pregnancy status, breastfeeding/lactation, or menstrual cycle regularity?',
      prompt_bn: 'গর্ভধারণ, স্তন্যদান বা মাসিক চক্রের নিয়মিততায় কোনো পরিবর্তন হয়েছে কি?',
      answer_type: 'multiple_choice',
      options: [
        { value: 'no_change', label_en: 'No change', label_bn: 'কোনো পরিবর্তন নেই' },
        { value: 'newly_pregnant', label_en: 'Newly pregnant', label_bn: 'নতুন গর্ভধারণ' },
        { value: 'lactating', label_en: 'Breastfeeding / Lactating', label_bn: 'স্তন্যদানকারী' },
        { value: 'cycle_irregular', label_en: 'Cycle irregularity / missed period', label_bn: 'অনিয়মিত মাসিক' },
        { value: 'unknown', label_en: 'Unknown / Prefer not to answer', label_bn: 'অজানা' },
      ],
      selection_reason: 'Reproductive & pregnancy safety transition screening',
      clinical_condition_or_intervention: 'womens_health',
      safety_relevance: 'critical',
      required: true,
      clinical_domain_id: 7,
    });
  }

  if (hasWeightFocus && mode !== 'quick') {
    pushQ({
      question_id: 'fu_weight_satiety_hunger',
      section: 'condition_specific',
      prompt_en: 'Hunger, satiety between meals, and unintentional weight changes',
      prompt_bn: 'দুই খাবারের মাঝে ক্ষুধা, তৃপ্তি ও অনিচ্ছাকৃত ওজন পরিবর্তনের অবস্থা',
      answer_type: 'multiple_choice',
      options: [
        { value: 'well_satiated', label_en: 'Well satiated', label_bn: 'পর্যাপ্ত তৃপ্তি' },
        { value: 'excessive_hunger', label_en: 'Excessive hunger', label_bn: 'অতিরিক্ত ক্ষুধা' },
        { value: 'poor_appetite', label_en: 'Poor appetite / early satiety', label_bn: 'ক্ষুধামন্দা' },
      ],
      selection_reason: 'Holistic weight management (beyond calories)',
      clinical_condition_or_intervention: 'weight_management',
      safety_relevance: 'informational',
      required: false,
      clinical_domain_id: 12,
    });
  }

  if (mode === 'comprehensive' || patient.fasting_regimen?.is_prescribed_fasting) {
    pushQ({
      question_id: 'fu_fasting_actual_hours',
      section: 'fasting_hydration_activity',
      prompt_en: 'Actual completed fasting hours per day (if practiced) and fasting tolerance',
      prompt_bn: 'বাস্তবে প্রতিদিন কত ঘণ্টা উপবাস করেছেন (যদি করে থাকেন) এবং সহ্যক্ষমতা কেমন?',
      answer_type: 'numerical',
      unit: 'hours',
      selection_reason: 'Separate prescribed vs actual completed fasting hours',
      clinical_condition_or_intervention: 'therapeutic_fasting',
      safety_relevance: 'moderate',
      required: false,
      clinical_domain_id: 10,
    });
  }

  // 10. Clinician summary note
  if (mode !== 'quick') {
    pushQ({
      question_id: 'fu_clinician_summary_note',
      section: 'clinician_summary',
      prompt_en: 'Clinician clinical impression & follow-up notes',
      prompt_bn: 'চিকিৎসকের ক্লিনিক্যাল পর্যবেক্ষণ ও নোট',
      answer_type: 'free_text',
      selection_reason: 'Clinician synthesis',
      safety_relevance: 'informational',
      required: false,
      clinical_domain_id: 1,
    });
  }

  return questions;
}

export function initializeOrPreserveVisitQuestionnaire(params: {
  patient: PatientProfile;
  visitId: string;
  mode: FollowUpQuestionnaireMode;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  previousQuestionnaire?: FollowUpQuestionnaireRecord | null;
}): { ok: boolean; record: FollowUpQuestionnaireRecord; error?: string } {
  const existingFinalized = params.longitudinalRecord?.questionnaires.find(
    q => q.visit_id === params.visitId && q.status === 'finalized'
  );
  if (existingFinalized) {
    return {
      ok: false,
      record: existingFinalized,
      error: 'A finalized questionnaire already exists for this visit and cannot be overwritten. Use clinician-authorized correction.',
    };
  }
  return {
    ok: true,
    record: createFollowUpQuestionnaireDraft(params),
  };
}

export function createFollowUpQuestionnaireDraft(params: {
  patient: PatientProfile;
  visitId: string;
  mode: FollowUpQuestionnaireMode;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  previousQuestionnaire?: FollowUpQuestionnaireRecord | null;
}): FollowUpQuestionnaireRecord {
  const now = new Date().toISOString();
  return {
    record_id: `fq_${params.patient.id}_${params.visitId}_${Date.now()}`,
    patient_id: params.patient.id,
    visit_id: params.visitId,
    mode: params.mode,
    status: 'draft',
    questions: buildAdaptiveFollowUpQuestions(params),
    answers: {},
    correction_history: [],
    created_at: now,
    updated_at: now,
  };
}

export function addManualQuestionToQuestionnaire(
  record: FollowUpQuestionnaireRecord,
  question: Omit<AdaptiveFollowUpQuestion, 'manually_added'>
): FollowUpQuestionnaireRecord {
  if (record.questions.some(q => q.question_id === question.question_id)) {
    return record;
  }
  return {
    ...record,
    questions: [...record.questions, { ...question, manually_added: true }],
    updated_at: new Date().toISOString(),
  };
}

export function validateAndRecordQuestionnaireAnswer(
  record: FollowUpQuestionnaireRecord,
  answer: AdaptiveQuestionAnswer,
  correctionReason?: string
): { ok: boolean; record: FollowUpQuestionnaireRecord; error?: string } {
  const qDef = record.questions.find(q => q.question_id === answer.question_id);
  if (!qDef) {
    return { ok: false, record, error: `Unknown question_id: ${answer.question_id}` };
  }
  if (qDef.skip_logic) {
    const depVal = String(record.answers[qDef.skip_logic.depends_on_question_id]?.value ?? '');
    if (!qDef.skip_logic.show_when_values.includes(depVal)) {
      return { ok: false, record, error: `Question ${answer.question_id} is hidden by skip logic.` };
    }
  }
  if (
    answer.answer_status === 'answered' &&
    (qDef.answer_type === 'numerical' || qDef.answer_type === 'severity') &&
    (typeof answer.value !== 'number' || !Number.isFinite(answer.value))
  ) {
    return { ok: false, record, error: `Invalid numeric value for ${answer.question_id}.` };
  }

  const now = new Date().toISOString();
  const prev = record.answers[answer.question_id];

  // E03: Finalized answers require explicit correction rationale & clinician identity
  if (record.status === 'finalized') {
    if (!correctionReason || !correctionReason.trim() || !answer.answered_by?.trim()) {
      return {
        ok: false,
        record,
        error: 'Explicit correction rationale and clinician identity are required to amend a finalized questionnaire.',
      };
    }
  }

  const nextCorrections = [...record.correction_history];
  if (record.status === 'finalized' && prev && prev.value !== answer.value) {
    nextCorrections.push({
      correction_id: `corr_${answer.question_id}_${Date.now()}`,
      question_id: answer.question_id,
      previous_value: prev.value,
      new_value: answer.value,
      reason: correctionReason!.trim(),
      corrected_by: answer.answered_by,
      corrected_at: now,
    });
  }

  const nextAnswers = { ...record.answers, [answer.question_id]: answer };
  const answeredCount = Object.keys(nextAnswers).length;
  const nextStatus =
    record.status === 'finalized'
      ? 'finalized'
      : answeredCount > 0
      ? 'partially_completed'
      : 'draft';

  const updatedRecord: FollowUpQuestionnaireRecord = {
    ...record,
    status: nextStatus,
    answers: nextAnswers,
    correction_history: nextCorrections,
    updated_at: now,
  };

  // Revalidate required answers if already finalized
  if (updatedRecord.status === 'finalized') {
    const missingReq = updatedRecord.questions
      .filter(q => q.required)
      .filter(q => {
        const a = updatedRecord.answers[q.question_id];
        return !a || a.answer_status === 'skipped';
      });
    if (missingReq.length > 0) {
      return {
        ok: false,
        record,
        error: `Correction cannot leave required question(s) skipped: ${missingReq.map(m => m.question_id).join(', ')}`,
      };
    }
  }

  return { ok: true, record: updatedRecord };
}

export function recordQuestionnaireAnswer(
  record: FollowUpQuestionnaireRecord,
  answer: AdaptiveQuestionAnswer,
  correctionReason?: string
): FollowUpQuestionnaireRecord {
  const res = validateAndRecordQuestionnaireAnswer(record, answer, correctionReason);
  return res.record;
}

export function finalizeFollowUpQuestionnaire(
  record: FollowUpQuestionnaireRecord,
  clinicianId: string
): { ok: boolean; record: FollowUpQuestionnaireRecord; missingRequiredIds: string[] } {
  const missingRequiredIds = record.questions
    .filter(q => q.required)
    .filter(q => {
      const ans = record.answers[q.question_id];
      if (!ans) return true;
      return ans.answer_status === 'skipped';
    })
    .map(q => q.question_id);

  if (missingRequiredIds.length > 0) {
    return { ok: false, record, missingRequiredIds };
  }

  const now = new Date().toISOString();
  return {
    ok: true,
    record: {
      ...record,
      status: 'finalized',
      finalized_at: now,
      finalized_by: clinicianId,
      updated_at: now,
    },
    missingRequiredIds: [],
  };
}
