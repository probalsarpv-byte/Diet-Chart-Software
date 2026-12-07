/**
 * SHUDDHO R10 — Stage D (U17): Smart Reassessment Trigger Engine
 *
 * Guarantees:
 * - Deterministic trigger classification (informational, routine_consideration,
 *   targeted_reassessment, mandatory_review, urgent_escalation).
 * - Selective domain reassessment routing (without restarting full assessment needlessly).
 * - Context-fingerprint-bound resolutions; acknowledgment NEVER overrides non-overridable stops.
 * - Reuses existing safety findings without duplicating or weakening R9.1 gates.
 */

import { PatientProfile, WeeklyDietPlan } from '../../types';
import { R4ProtocolStudioData } from '../../types/r4Protocol';
import { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import {
  ApprovalImpactLevel,
  FollowUpQuestionnaireRecord,
  LongitudinalPatientRecord,
  NutritionInterventionExposure,
  NutritionResponseRecord,
  ReassessmentFinding,
} from '../../types/r10Longitudinal';
import { evaluateCrossProtocolSafetyGate } from '../r91/crossProtocolSafetyGate';
import { computeFinalPrescriptionFingerprint } from '../r91/finalPrescriptionGovernance';

function stableR10Hash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `r10fp_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function evaluateSmartReassessmentTriggers(params: {
  patient: PatientProfile;
  visitId: string;
  longitudinalRecord: LongitudinalPatientRecord;
  questionnaire?: FollowUpQuestionnaireRecord | null;
  responseRecord?: NutritionResponseRecord | null;
  exposure?: NutritionInterventionExposure | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  medications?: R5MedicationRecord[];
  r5NutritionContract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  previousFindings?: ReassessmentFinding[];
  baselineLabs?: { reported_egfr?: number; potassium?: number; hba1c?: number; phosphorus?: number };
}): {
  findings: ReassessmentFinding[];
  overall_approval_impact: ApprovalImpactLevel;
  has_urgent_escalation: boolean;
  context_fingerprint: string;
} {
  const {
    patient,
    visitId,
    longitudinalRecord,
    questionnaire,
    responseRecord,
    exposure,
    weeklyDietPlan,
    medications,
    r5NutritionContract,
    r4Protocol,
    previousFindings = [],
    baselineLabs,
  } = params;

  const baseFp = computeFinalPrescriptionFingerprint({
    patient,
    visitId,
    weeklyDietPlan,
    medications,
    r5Contract: r5NutritionContract,
    r4Protocol,
  });
  const ctxFingerprint = stableR10Hash(
    JSON.stringify({
      baseFp,
      qAnswers: questionnaire?.answers || {},
      obs: longitudinalRecord.observations
        .filter(o => o.visit_id === visitId)
        .map(o => `${o.metric_key}:${o.value_numeric ?? ''}:${o.value_text ?? ''}`),
      exp: exposure ? `${exposure.diet_adherence_pct ?? ''}:${exposure.medication_adherence_pct ?? ''}:${(exposure.adverse_effects_reported || []).join(',')}` : '',
    })
  );

  const findings: ReassessmentFinding[] = [];
  const addTrigger = (
    draft: Omit<ReassessmentFinding, 'patient_id' | 'visit_id' | 'resolution_status' | 'context_fingerprint'>
  ) => {
    const prev = previousFindings.find(
      p => p.trigger_id === draft.trigger_id && p.context_fingerprint === ctxFingerprint
    );
    // Deferred mandatory findings MUST NOT be treated as resolved
    const canKeepResolution =
      prev &&
      (prev.resolution_status === 'reviewed_mitigated' || prev.resolution_status === 'clinically_justified') &&
      !draft.non_overridable &&
      draft.severity !== 'urgent_escalation';
    findings.push({
      ...draft,
      patient_id: patient.id,
      visit_id: visitId,
      resolution_status: canKeepResolution ? prev.resolution_status : 'unresolved',
      resolution_rationale: canKeepResolution ? prev.resolution_rationale : undefined,
      resolution_author: canKeepResolution ? prev.resolution_author : undefined,
      resolved_at: canKeepResolution ? prev.resolved_at : undefined,
      context_fingerprint: ctxFingerprint,
    });
  };

  // D06: Urgent Clinical Red Flags (from questionnaire or hypoglycemia/hypotension)
  const redFlagAns = questionnaire?.answers?.['fu_safety_red_flags']?.value;
  if (redFlagAns === true || redFlagAns === 'yes') {
    addTrigger({
      trigger_id: `trig_urgent_redflag_${visitId}`,
      trigger_type: 'urgent_clinical_red_flag',
      clinical_explanation_en: 'Acute warning symptom reported during follow-up (chest pain, syncope, persistent vomiting, GI bleed, or severe edema). Immediate medical evaluation required; do not mask with routine diet edits.',
      clinical_explanation_bn: 'ফলো-আপে জরুরি ক্লিনিক্যাল লক্ষণ রিপোর্ট করা হয়েছে। তাৎক্ষণিক চিকিৎসকের মূল্যায়ন প্রয়োজন; কেবল ডায়েট পরিবর্তনের মাধ্যমে এটি সমাধানের চেষ্টা করবেন না।',
      severity: 'urgent_escalation',
      approval_impact: 'block_release',
      non_overridable: true,
      evidence_rationale: 'Follow-up safety screening positive (fu_safety_red_flags = true)',
      affected_components: ['diet_prescription', 'fasting', 'exercise', 'patient_release'],
      recommended_action_en: 'Pause autonomous nutrition progression and escalate for urgent physician review.',
      recommended_action_bn: 'স্বয়ংক্রিয় পুষ্টি অগ্রগতি স্থগিত করুন এবং জরুরি চিকিৎসক পর্যালোচনা নিশ্চিত করুন।',
      selective_domain_target: 'acute_safety_triage',
      navigation_target: 'assessment',
    });
  }

  // Hypoglycemia (<70 mg/dL or reported symptomatic episodes)
  const dmHypoAns = questionnaire?.answers?.['fu_dm_hypo_episodes']?.value;
  const reportedGlucose = questionnaire?.answers?.['fu_dm_fasting_glucose']?.value;
  if (dmHypoAns === true || dmHypoAns === 'yes' || (typeof reportedGlucose === 'number' && reportedGlucose < 70)) {
    addTrigger({
      trigger_id: `trig_hypoglycemia_${visitId}`,
      trigger_type: 'hypoglycemia_event',
      clinical_explanation_en: `Hypoglycemia risk reported (${typeof reportedGlucose === 'number' ? `${reportedGlucose} mg/dL` : 'symptomatic episode'}). Requires targeted meal-CHO & insulin-timing reconciliation without autonomous drug adjustment.`,
      clinical_explanation_bn: 'হাইপোগ্লাইসেমিয়ার ঝুঁকি/ঘটনা রিপোর্ট হয়েছে। ওষুধের ডোজ স্বয়ংক্রিয়ভাবে পরিবর্তন না করে খাবার-কার্ব ও ইনসুলিন সময়সূচি পুনর্মূল্যায়ন করুন।',
      severity: 'urgent_escalation',
      approval_impact: 'stale_prescription',
      non_overridable: true,
      evidence_rationale: 'Blood glucose <70 mg/dL or positive hypoglycemia screen',
      affected_components: ['meal_carbohydrates', 'fasting', 'exercise', 'medication_timing'],
      recommended_action_en: 'Reconcile carbohydrate targets and refer medication dose review to prescribing physician.',
      recommended_action_bn: 'কার্বোহাইড্রেট লক্ষ্য যাচাই করুন এবং ওষুধের ডোজ পর্যালোচনার জন্য চিকিৎসকের কাছে পাঠান।',
      selective_domain_target: 'glycemic_medication_timing',
      navigation_target: 'medications',
    });
  }

  // Pregnancy / Lactation Transition
  const reproAns = questionnaire?.answers?.['fu_repro_pregnancy_lactation']?.value;
  if (reproAns === 'newly_pregnant' || (patient.population_group === 'pregnancy' && reproAns === 'newly_pregnant')) {
    addTrigger({
      trigger_id: `trig_pregnancy_transition_${visitId}`,
      trigger_type: 'pregnancy_transition',
      clinical_explanation_en: 'Newly reported pregnancy invalidates prior non-pregnant fasting, calorie deficit, and supplement assumptions. Mandatory population safety reassessment required.',
      clinical_explanation_bn: 'নতুন গর্ভধারণের কারণে পূর্ববর্তী উপবাস, ক্যালোরি ঘাটতি ও সাপ্লিমেন্ট পরিকল্পনা বাতিল হয়েছে; গর্ভকালীন নিরাপত্তা পুনর্মূল্যায়ন বাধ্যতামূলক।',
      severity: 'mandatory_review',
      approval_impact: 'block_release',
      non_overridable: true,
      evidence_rationale: 'fu_repro_pregnancy_lactation = newly_pregnant',
      affected_components: ['population_group', 'fasting', 'supplements', 'diet_prescription'],
      recommended_action_en: 'Update patient population profile to pregnancy and re-validate all protocols.',
      recommended_action_bn: 'রোগীর প্রোফাইলে গর্ভধারণ আপডেট করে সম্পূর্ণ প্রোটোকল পুনঃযাচাই করুন।',
      selective_domain_target: 'reproductive_safety',
      navigation_target: 'assessment',
    });
  }

  // Medication change reported
  const medChanged = questionnaire?.answers?.['fu_med_changed']?.value;
  if (medChanged === true || medChanged === 'yes') {
    addTrigger({
      trigger_id: `trig_med_change_${visitId}`,
      trigger_type: 'medication_regimen_change',
      clinical_explanation_en: 'Patient reported medication or insulin schedule changes; targeted medication reconciliation is required before keeping existing diet approvals.',
      clinical_explanation_bn: 'ওষুধ বা ইনসুলিন পরিবর্তনের তথ্য পাওয়া গেছে; বিদ্যমান ডায়েট অনুমোদন বহাল রাখার আগে ওষুধ পুনর্মূল্যায়ন প্রয়োজন।',
      severity: 'mandatory_review',
      approval_impact: 'stale_prescription',
      evidence_rationale: 'fu_med_changed = yes',
      affected_components: ['medication_reconciliation', 'drug_nutrient_interactions', 'diet_prescription'],
      recommended_action_en: 'Open Medication Reconciliation to update structured R5 medication records.',
      recommended_action_bn: 'মেডিকেশন রিকনসিলিয়েশনে গিয়ে নতুন ওষুধের তথ্য হালনাগাদ করুন।',
      selective_domain_target: 'medication_reconciliation',
      navigation_target: 'medications',
    });
  }

  // New labs / Renal biomarker shift
  const newLabs = questionnaire?.answers?.['fu_new_labs_available']?.value;
  const curEgfr = patient.labs?.reported_egfr ?? patient.labs?.egfr;
  const baseEgfr = baselineLabs?.reported_egfr;
  const egfrDropped =
    typeof curEgfr === 'number' && typeof baseEgfr === 'number' && baseEgfr - curEgfr >= 10;
  if (newLabs === true || newLabs === 'yes' || egfrDropped) {
    addTrigger({
      trigger_id: `trig_labs_update_${visitId}`,
      trigger_type: egfrDropped ? 'renal_biomarker_decline' : 'new_laboratory_results',
      clinical_explanation_en: egfrDropped
        ? `eGFR declined by ${baseEgfr! - curEgfr!} mL/min (${baseEgfr} -> ${curEgfr}); targeted renal nutrition reassessment required.`
        : 'New laboratory test results reported; update structured lab panel to verify electrolyte, renal, and glycemic constraints.',
      clinical_explanation_bn: egfrDropped
        ? `eGFR ${baseEgfr} থেকে ${curEgfr}-এ নেমেছে; রেনাল পুষ্টি পুনর্মূল্যায়ন প্রয়োজন।`
        : 'নতুন ল্যাব রিপোর্ট পাওয়া গেছে; ইলেকট্রোলাইট, কিডনি ও গ্লাইসেমিক সীমা যাচাইয়ের জন্য ল্যাব প্যানেল হালনাগাদ করুন।',
      severity: egfrDropped ? 'mandatory_review' : 'targeted_reassessment',
      approval_impact: egfrDropped ? 'stale_prescription' : 'review_required',
      evidence_rationale: egfrDropped ? 'eGFR drop >=10' : 'fu_new_labs_available = yes',
      affected_components: ['laboratory_panel', 'r5_nutrition_contract'],
      recommended_action_en: 'Review and enter updated laboratory markers.',
      recommended_action_bn: 'নতুন ল্যাবরেটরি মানগুলো যাচাই ও সংরক্ষণ করুন।',
      selective_domain_target: 'laboratory_biomarkers',
      navigation_target: 'labs',
    });
  }

  // Adverse reaction / GI intolerance
  const advAns = questionnaire?.answers?.['fu_adverse_events']?.value;
  if (typeof advAns === 'string' && advAns.trim().length > 3 && !/^(no|none|না|নাই)$/i.test(advAns.trim())) {
    addTrigger({
      trigger_id: `trig_adverse_event_${visitId}`,
      trigger_type: 'reported_adverse_reaction',
      clinical_explanation_en: `Adverse reaction or intolerance reported: "${advAns.trim()}". Review food selections, allergies, and supplement tolerability.`,
      clinical_explanation_bn: `পার্শ্বপ্রতিক্রিয়া বা অসহিষ্ণুতা রিপোর্ট হয়েছে: "${advAns.trim()}"। খাদ্য নির্বাচন ও সাপ্লিমেন্ট সহনশীলতা পর্যালোচনা করুন।`,
      severity: 'targeted_reassessment',
      approval_impact: 'review_required',
      evidence_rationale: 'Positive adverse event text in follow-up',
      affected_components: ['food_tolerances', 'supplements', 'diet_prescription'],
      recommended_action_en: 'Inspect tolerated foods and adjust substitutions/supplements as needed.',
      recommended_action_bn: 'খাদ্য সহনশীলতা ও সাপ্লিমেন্ট পর্যালোচনা করুন।',
      selective_domain_target: 'adverse_event_review',
      navigation_target: 'diet',
    });
  }

  // Poor adherence vs worsening response (distinguish non-adherence from non-response!)
  if (exposure && typeof exposure.diet_adherence_pct === 'number' && exposure.diet_adherence_pct < 50) {
    addTrigger({
      trigger_id: `trig_low_adherence_${visitId}`,
      trigger_type: 'implementation_adherence_barrier',
      clinical_explanation_en: `Reported dietary adherence is ${exposure.diet_adherence_pct}% (<50%). Address practical implementation barriers before concluding the prescription is ineffective.`,
      clinical_explanation_bn: `ডায়েট অনুসরণের হার ${exposure.diet_adherence_pct}% (<৫০%)। প্রেসক্রিপশন অকার্যকর ধরে নেওয়ার আগে বাস্তবায়নের বাধাগুলো সমাধান করুন।`,
      severity: 'routine_consideration',
      approval_impact: 'none',
      evidence_rationale: `diet_adherence_pct = ${exposure.diet_adherence_pct}%`,
      affected_components: ['diet_adherence', 'meal_practicality'],
      recommended_action_en: 'Review food preferences, cost, and meal prep barriers with patient.',
      recommended_action_bn: 'রোগীর সাথে খাবারের প্রাপ্যতা, খরচ ও প্রস্তুতির বাধা নিয়ে আলোচনা করুন।',
      selective_domain_target: 'adherence_barriers',
      navigation_target: 'followup',
    });
  }

  // Response worsening / reassessment triggers from U15
  if (responseRecord?.overall_classification === 'worsening') {
    addTrigger({
      trigger_id: `trig_response_worsening_${visitId}`,
      trigger_type: 'clinical_response_worsening',
      clinical_explanation_en: 'Longitudinal response indicates worsening in tracked clinical biomarkers/anthropometry.',
      clinical_explanation_bn: 'লঙ্গিটিউডিনাল পর্যবেক্ষণে ক্লিনিক্যাল সূচকের অবনতি লক্ষ্য করা গেছে।',
      severity: 'targeted_reassessment',
      approval_impact: 'review_required',
      evidence_rationale: 'U15 overall_classification = worsening',
      affected_components: ['nutrition_targets', 'diet_prescription'],
      recommended_action_en: 'Conduct targeted reassessment of goals, exposures, and confounders.',
      recommended_action_bn: 'লক্ষ্য ও প্রকৃত খাদ্য গ্রহণ পুনর্মূল্যায়ন করুন।',
      selective_domain_target: 'clinical_response',
      navigation_target: 'followup',
    });
  }

  // E03/E04: Unknown safety-critical answers must trigger reconciliation rather than implying safety
  if (questionnaire) {
    for (const q of questionnaire.questions.filter(x => x.safety_relevance === 'critical')) {
      const ans = questionnaire.answers[q.question_id];
      if (ans && ans.answer_status === 'unknown') {
        addTrigger({
          trigger_id: `trig_unknown_critical_${q.question_id}_${visitId}`,
          trigger_type: 'unknown_safety_critical_response',
          clinical_explanation_en: `Safety-critical follow-up question "${q.question_id}" was marked unknown; clinical reconciliation required rather than assuming safety.`,
          clinical_explanation_bn: `নিরাপত্তা-সংশ্লিষ্ট প্রশ্ন "${q.question_id}"-এর উত্তর অজানা থাকায় ক্লিনিক্যাল যাচাই আবশ্যক।`,
          severity: 'mandatory_review',
          approval_impact: 'review_required',
          evidence_rationale: `Critical question ${q.question_id} answered as unknown`,
          affected_components: ['safety_reconciliation'],
          recommended_action_en: 'Reconcile unknown safety-critical screening item with patient or caregiver.',
          recommended_action_bn: 'অজানা নিরাপত্তা তথ্য রোগী বা পরিবারের সাথে যাচাই করুন।',
          selective_domain_target: 'safety_reconciliation',
          navigation_target: 'followup',
        });
      }
    }
  }

  // Reuse existing R9.1 Cross-Protocol Safety Gate with full medication, contract & R4 protocol context
  const crossGate = evaluateCrossProtocolSafetyGate({
    patient,
    weeklyDietPlan,
    medications,
    r5NutritionContract,
    r4Protocol,
  });
  for (const cf of crossGate.findings) {
    if (cf.severity === 'HARD_STOP') {
      addTrigger({
        trigger_id: `trig_cross_${cf.code}_${visitId}`,
        trigger_type: cf.code,
        clinical_explanation_en: cf.message_en,
        clinical_explanation_bn: cf.message_bn,
        severity: 'mandatory_review',
        approval_impact: 'block_release',
        non_overridable: true,
        evidence_rationale: `CrossProtocolSafetyGate (${cf.code})`,
        affected_components: cf.affected_components || [cf.domain],
        recommended_action_en: 'Resolve cross-protocol safety conflict before prescription release.',
        recommended_action_bn: 'প্রেসক্রিপশন মুক্তির আগে ক্রস-প্রোটোকল নিরাপত্তা দ্বন্দ্ব সমাধান করুন।',
        navigation_target: cf.navigation_target?.tab === 'protocol' ? 'protocol' : 'diet',
      });
    }
  }

  // Determine highest approval impact across UNRESOLVED or DEFERRED triggers
  const unresolved = findings.filter(
    f => f.resolution_status === 'unresolved' || f.resolution_status === 'deferred'
  );
  let overallImpact: ApprovalImpactLevel = 'none';
  for (const f of unresolved) {
    if (f.approval_impact === 'block_release') {
      overallImpact = 'block_release';
      break;
    }
    if (f.approval_impact === 'stale_prescription') {
      overallImpact = 'stale_prescription';
    } else if (f.approval_impact === 'review_required' && overallImpact === 'none') {
      overallImpact = 'review_required';
    }
  }

  return {
    findings,
    overall_approval_impact: overallImpact,
    has_urgent_escalation: findings.some(f => f.severity === 'urgent_escalation'),
    context_fingerprint: ctxFingerprint,
  };
}

export function resolveReassessmentFinding(params: {
  finding: ReassessmentFinding;
  decision: 'reviewed_mitigated' | 'clinically_justified' | 'deferred';
  rationale: string;
  clinicianId: string;
}): { ok: boolean; finding: ReassessmentFinding; error?: string } {
  const { finding, decision, rationale, clinicianId } = params;
  if (finding.non_overridable || finding.severity === 'urgent_escalation') {
    return {
      ok: false,
      finding,
      error: 'Non-overridable contraindication or urgent escalation cannot be bypassed by acknowledgment alone; resolve the underlying clinical input.',
    };
  }
  if (!rationale.trim() || !clinicianId.trim()) {
    return { ok: false, finding, error: 'Resolution rationale and clinician identity are required.' };
  }
  return {
    ok: true,
    finding: {
      ...finding,
      resolution_status: decision,
      resolution_rationale: rationale.trim(),
      resolution_author: clinicianId.trim(),
      resolved_at: new Date().toISOString(),
    },
  };
}
