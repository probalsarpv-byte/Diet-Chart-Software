/**
 * SHUDDHO R10 — Stage E (U16): Therapeutic Protocol Phase Manager
 *
 * Guarantees:
 * - Concurrent, independent TherapeuticEpisodeRecord instances per patient.
 * - Never auto-advances patients based solely on elapsed calendar time.
 * - Explicit clinician authorization required for every phase transition.
 * - Append-only immutable PhaseTransitionHistoryEntry log.
 */

import {
  NutritionResponseRecord,
  PhaseTransitionCandidate,
  PhaseTransitionHistoryEntry,
  ReassessmentFinding,
  TherapeuticEpisodeRecord,
  TherapeuticPhaseType,
} from '../../types/r10Longitudinal';

export interface PhaseTemplateDefinition {
  template_category: NonNullable<TherapeuticEpisodeRecord['template_category']>;
  title_en: string;
  title_bn: string;
  default_initial_phase: TherapeuticPhaseType;
  typical_sequence: TherapeuticPhaseType[];
  default_objectives: string[];
  default_monitoring: string[];
}

export const THERAPEUTIC_PHASE_TEMPLATES: Record<
  NonNullable<TherapeuticEpisodeRecord['template_category']>,
  PhaseTemplateDefinition
> = {
  weight_management: {
    template_category: 'weight_management',
    title_en: 'Metabolic Weight & Body Composition Management',
    title_bn: 'মেটাবলিক ওজন ও বডি কম্পোজিশন ব্যবস্থাপনা',
    default_initial_phase: 'baseline_assessment',
    typical_sequence: [
      'baseline_assessment',
      'initial_stabilization',
      'active_therapeutic_intervention',
      'reassessment',
      'maintenance',
    ],
    default_objectives: ['Sustainable body composition & satiety stability', 'Preserve lean mass'],
    default_monitoring: ['Weight & waist-to-height ratio', 'Hunger/satiety & adherence'],
  },
  gi_intervention: {
    template_category: 'gi_intervention',
    title_en: 'Gastrointestinal Mucosal & Tolerance Protocol',
    title_bn: 'পরিপাকতন্ত্র ও খাদ্য সহনশীলতা প্রোটোকল',
    default_initial_phase: 'initial_stabilization',
    typical_sequence: [
      'initial_stabilization',
      'active_therapeutic_intervention',
      'reassessment',
      'food_reintroduction',
      'maintenance',
    ],
    default_objectives: ['Reduce symptom flare severity', 'Identify tolerated whole-food diversity'],
    default_monitoring: ['Stool consistency & bloating scale', 'Food tolerance diary'],
  },
  food_reintroduction: {
    template_category: 'food_reintroduction',
    title_en: 'Structured Food Reintroduction Protocol',
    title_bn: 'ধাপে ধাপে খাদ্য পুনঃপ্রবর্তন প্রোটোকল',
    default_initial_phase: 'food_reintroduction',
    typical_sequence: ['food_reintroduction', 'reassessment', 'maintenance', 'completion'],
    default_objectives: ['Test individual eliminated foods systematically', 'Avoid unnecessary long-term restriction'],
    default_monitoring: ['72h delayed symptom tracking', 'Confirmed allergy exclusion safety'],
  },
  metabolic_nutrition: {
    template_category: 'metabolic_nutrition',
    title_en: 'Glycemic & Cardiometabolic Nutrition Protocol',
    title_bn: 'গ্লাইসেমিক ও কার্ডিওমেটাবলিক পুষ্টি প্রোটোকল',
    default_initial_phase: 'active_therapeutic_intervention',
    typical_sequence: [
      'baseline_assessment',
      'active_therapeutic_intervention',
      'therapeutic_progression',
      'maintenance',
    ],
    default_objectives: ['Postprandial glycemic stability', 'Medication-meal synchronization'],
    default_monitoring: ['Fasting/postprandial glucose & HbA1c', 'Hypoglycemia safety screen'],
  },
  therapeutic_rehabilitation: {
    template_category: 'therapeutic_rehabilitation',
    title_en: 'Nutritional Rehabilitation & Repletion',
    title_bn: 'পুষ্টি পুনর্বাসন ও ঘাটতি পূরণ প্রোটোকল',
    default_initial_phase: 'initial_stabilization',
    typical_sequence: ['initial_stabilization', 'therapeutic_progression', 'maintenance', 'completion'],
    default_objectives: ['Reverse unintended weight loss or depletion', 'Restore functional capacity'],
    default_monitoring: ['Weight gain stability', 'Appetite & refeeding tolerance'],
  },
  supplement_monitoring: {
    template_category: 'supplement_monitoring',
    title_en: 'Targeted Supplement Monitoring Episode',
    title_bn: 'টার্গেটেড সাপ্লিমেন্ট পর্যবেক্ষণ এপিসোড',
    default_initial_phase: 'active_therapeutic_intervention',
    typical_sequence: ['active_therapeutic_intervention', 'reassessment', 'intervention_tapering', 'completion'],
    default_objectives: ['Correct documented micronutrient deficit safely', 'Avoid chronic UL excess'],
    default_monitoring: ['Repeat serum biomarker', 'Drug-supplement interaction review'],
  },
  custom: {
    template_category: 'custom',
    title_en: 'Clinician-Configured Therapeutic Episode',
    title_bn: 'চিকিৎসক নির্ধারিত থেরাপিউটিক এপিসোড',
    default_initial_phase: 'baseline_assessment',
    typical_sequence: ['baseline_assessment', 'active_therapeutic_intervention', 'reassessment', 'maintenance'],
    default_objectives: ['Individualized clinical nutrition goals'],
    default_monitoring: ['Clinician-selected longitudinal markers'],
  },
};

export function createTherapeuticEpisode(params: {
  patientId: string;
  indicationEn: string;
  indicationBn: string;
  templateCategory?: NonNullable<TherapeuticEpisodeRecord['template_category']>;
  initialPhase?: TherapeuticPhaseType;
  startDate: string;
  linkedRevisionId?: string;
  objectives?: string[];
  monitoring?: string[];
}): TherapeuticEpisodeRecord {
  const cat = params.templateCategory || 'custom';
  const tpl = THERAPEUTIC_PHASE_TEMPLATES[cat];
  const now = new Date().toISOString();
  return {
    episode_id: `ep_${params.patientId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    patient_id: params.patientId,
    indication_en: params.indicationEn,
    indication_bn: params.indicationBn,
    template_category: cat,
    start_date: params.startDate,
    current_phase: params.initialPhase || tpl.default_initial_phase,
    historical_phases: [],
    linked_revision_ids: params.linkedRevisionId ? [params.linkedRevisionId] : [],
    clinical_objectives: params.objectives || tpl.default_objectives,
    monitoring_requirements: params.monitoring || tpl.default_monitoring,
    updated_at: now,
  };
}

/**
 * Evaluates a PhaseTransitionCandidate from clinical observations & triggers.
 * NEVER auto-advances based on elapsed time alone.
 */
export function evaluatePhaseTransitionCandidate(params: {
  episode: TherapeuticEpisodeRecord;
  responseRecord?: NutritionResponseRecord | null;
  unresolvedFindings?: ReassessmentFinding[];
  adherencePct?: number | null;
}): PhaseTransitionCandidate {
  const { episode, responseRecord, unresolvedFindings = [], adherencePct } = params;

  if (episode.current_phase === 'clinically_discontinued' || episode.current_phase === 'completion') {
    return {
      suggested_action: 'continue_current_phase',
      rationale_en: `Episode is currently in "${episode.current_phase}" state.`,
      rationale_bn: `এপিসোডটি বর্তমানে "${episode.current_phase}" অবস্থায় রয়েছে।`,
      supporting_observations: [],
      missing_evidence: [],
      requires_clinician_authorization: true,
    };
  }

  const urgent = unresolvedFindings.filter(f => f.severity === 'urgent_escalation');
  if (urgent.length > 0) {
    return {
      suggested_action: 'consider_pausing',
      suggested_next_phase: 'paused',
      rationale_en: `Urgent escalation present (${urgent.map(u => u.trigger_type).join(', ')}); consider pausing phase progression pending medical review.`,
      rationale_bn: 'জরুরি ক্লিনিক্যাল সতর্কতা থাকায় চিকিৎসক পর্যালোচনা না হওয়া পর্যন্ত ফেজ অগ্রগতি স্থগিত রাখার বিবেচনা করুন।',
      supporting_observations: urgent.map(u => u.trigger_id),
      missing_evidence: [],
      requires_clinician_authorization: true,
    };
  }

  const mandatory = unresolvedFindings.filter(f => f.severity === 'mandatory_review');
  if (mandatory.length > 0) {
    return {
      suggested_action: 'review_current_phase',
      suggested_next_phase: 'reassessment',
      rationale_en: 'Unresolved mandatory clinical review requires reassessment before advancing phase.',
      rationale_bn: 'অমীমাংসিত বাধ্যতামূলক ক্লিনিক্যাল পর্যালোচনা থাকায় ফেজ পরিবর্তনের আগে পুনর্মূল্যায়ন প্রয়োজন।',
      supporting_observations: mandatory.map(m => m.trigger_id),
      missing_evidence: [],
      requires_clinician_authorization: true,
    };
  }

  if (!responseRecord || responseRecord.overall_classification === 'insufficient_information') {
    return {
      suggested_action: 'insufficient_information',
      rationale_en: 'Insufficient follow-up observations to recommend phase progression (never auto-advance on elapsed time alone).',
      rationale_bn: 'পর্যাপ্ত ফলো-আপ তথ্য না থাকায় কেবল সময়ের ভিত্তিতে ফেজ অগ্রগতি সুপারিশ করা হচ্ছে না।',
      supporting_observations: [],
      missing_evidence: responseRecord?.missing_observations || ['Follow-up clinical observations'],
      requires_clinician_authorization: true,
    };
  }

  if (typeof adherencePct === 'number' && adherencePct < 50) {
    return {
      suggested_action: 'modify_intervention',
      rationale_en: `Reported adherence (${adherencePct}%) is low; modify practical intervention barriers before advancing phase.`,
      rationale_bn: `অনুসরণের হার (${adherencePct}%) কম হওয়ায় ফেজ বাড়ানোর আগে বাস্তবায়নের বাধা দূর করুন।`,
      supporting_observations: [`adherence_${adherencePct}%`],
      missing_evidence: [],
      requires_clinician_authorization: true,
    };
  }

  if (responseRecord.overall_classification === 'worsening' || responseRecord.overall_classification === 'requires_clinical_reassessment') {
    return {
      suggested_action: 'review_current_phase',
      suggested_next_phase: 'reassessment',
      rationale_en: `Longitudinal response is "${responseRecord.overall_classification}"; review current protocol before progression.`,
      rationale_bn: 'পর্যবেক্ষণে অবনতি বা পুনর্মূল্যায়নের প্রয়োজন দেখা যাওয়ায় বর্তমান প্রোটোকল পর্যালোচনা করুন।',
      supporting_observations: responseRecord.comparisons.map(c => c.metric_key),
      missing_evidence: [],
      requires_clinician_authorization: true,
    };
  }

  if (responseRecord.overall_classification === 'improving') {
    if (episode.template_category === 'gi_intervention' && episode.current_phase === 'active_therapeutic_intervention') {
      return {
        suggested_action: 'consider_reintroduction',
        suggested_next_phase: 'food_reintroduction',
        rationale_en: 'Improving tolerance observed; clinician may authorize structured Food Reintroduction.',
        rationale_bn: 'সহনশীলতা উন্নত হওয়ায় চিকিৎসক অনুমোদন সাপেক্ষে খাদ্য পুনঃপ্রবর্তন বিবেচনা করা যেতে পারে।',
        supporting_observations: responseRecord.comparisons.map(c => c.metric_key),
        missing_evidence: [],
        requires_clinician_authorization: true,
      };
    }
    if (episode.current_phase === 'active_therapeutic_intervention' || episode.current_phase === 'therapeutic_progression') {
      return {
        suggested_action: 'consider_progression',
        suggested_next_phase: episode.current_phase === 'active_therapeutic_intervention' ? 'therapeutic_progression' : 'maintenance',
        rationale_en: 'Consistent positive trajectory observed across tracked markers; clinician may consider progression or maintenance.',
        rationale_bn: 'পর্যবেক্ষিত সূচকগুলোতে ইতিবাচক পরিবর্তন দেখা গেছে; চিকিৎসক পরবর্তী ধাপ বা রক্ষণাবেক্ষণ বিবেচনা করতে পারেন।',
        supporting_observations: responseRecord.comparisons.map(c => c.metric_key),
        missing_evidence: [],
        requires_clinician_authorization: true,
      };
    }
  }

  return {
    suggested_action: 'continue_current_phase',
    rationale_en: `Markers are ${responseRecord.overall_classification}; continue monitoring in "${episode.current_phase}".`,
    rationale_bn: `সূচকগুলো স্থিতিশীল থাকায় "${episode.current_phase}" ধাপেই পর্যবেক্ষণ অব্যাহত রাখুন।`,
    supporting_observations: responseRecord.comparisons.map(c => c.metric_key),
    missing_evidence: [],
    requires_clinician_authorization: true,
  };
}

/**
 * Explicit clinician-authorized phase transition (append-only immutable history).
 */
export function authorizePhaseTransition(params: {
  episode: TherapeuticEpisodeRecord;
  newPhase: TherapeuticPhaseType;
  justification: string;
  clinicianId: string;
  relevantObservationIds?: string[];
  prescriptionRevisionId?: string;
  unresolvedFindings?: ReassessmentFinding[];
}): { ok: boolean; episode: TherapeuticEpisodeRecord; error?: string } {
  const {
    episode,
    newPhase,
    justification,
    clinicianId,
    relevantObservationIds = [],
    prescriptionRevisionId,
    unresolvedFindings = [],
  } = params;
  if (!clinicianId.trim() || !justification.trim()) {
    return {
      ok: false,
      episode,
      error: 'Clinician identity and actual clinical justification are required to authorize a phase transition.',
    };
  }
  const isAdvancingPhase =
    newPhase === 'therapeutic_progression' ||
    newPhase === 'food_reintroduction' ||
    newPhase === 'maintenance' ||
    newPhase === 'completion';
  const blockingSafety = unresolvedFindings.filter(
    f =>
      (f.resolution_status === 'unresolved' || f.resolution_status === 'deferred') &&
      (f.severity === 'urgent_escalation' || f.severity === 'mandatory_review')
  );
  if (isAdvancingPhase && blockingSafety.length > 0) {
    return {
      ok: false,
      episode,
      error: `Cannot progress phase to "${newPhase}" while ${blockingSafety.length} unresolved urgent/mandatory clinical safety finding(s) exist.`,
    };
  }
  const now = new Date().toISOString();
  const entry: PhaseTransitionHistoryEntry = {
    transition_id: `tr_${episode.episode_id}_${episode.historical_phases.length + 1}_${Date.now()}`,
    episode_id: episode.episode_id,
    previous_phase: episode.current_phase,
    new_phase: newPhase,
    transition_date: now,
    clinical_justification: justification.trim(),
    relevant_observation_ids: relevantObservationIds,
    prescription_revision_id: prescriptionRevisionId,
    clinician_identity: clinicianId.trim(),
    review_status: 'authorized',
  };

  return {
    ok: true,
    episode: {
      ...episode,
      current_phase: newPhase,
      historical_phases: [...episode.historical_phases, entry],
      linked_revision_ids: prescriptionRevisionId && !episode.linked_revision_ids.includes(prescriptionRevisionId)
        ? [...episode.linked_revision_ids, prescriptionRevisionId]
        : episode.linked_revision_ids,
      updated_at: now,
    },
  };
}
