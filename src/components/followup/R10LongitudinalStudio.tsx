'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ICIFoodResponseCapture } from './ICIFoodResponseCapture';
import {validDay} from '@/engine/p2/iciTimeline';
import { usePractice, getDhakaTodayDateString } from '@/context/PracticeContext';
import {
  ClinicalFollowUpDecision,
  FollowUpQuestionnaireMode,
  LongitudinalObservation,
  LongitudinalPatientRecord,
  NutritionInterventionExposure,
  ObservationProvenanceSource,
  TherapeuticEpisodeRecord,
  TherapeuticPhaseType,
} from '@/types/r10Longitudinal';
import {
  appendTimelineEvent,
  createProvenanceObservation,
  resolveHistoricalPrescriptionLink,
  upsertFollowUpVisitRecord,
} from '@/engine/r10/longitudinalFoundation';
import { buildNutritionResponseRecord } from '@/engine/r10/nutritionResponseTracker';
import {
  finalizeFollowUpQuestionnaire,
  initializeOrPreserveVisitQuestionnaire,
  validateAndRecordQuestionnaireAnswer,
} from '@/engine/r10/adaptiveQuestionnaireEngine';
import {
  evaluateSmartReassessmentTriggers,
  resolveReassessmentFinding,
} from '@/engine/r10/smartReassessmentEngine';
import {
  authorizePhaseTransition,
  createTherapeuticEpisode,
  evaluatePhaseTransitionCandidate,
  THERAPEUTIC_PHASE_TEMPLATES,
} from '@/engine/r10/therapeuticPhaseManager';
import {
  authorizePatientProgressReport,
  buildFollowUpClinicalSummary,
  buildR10FollowUpReports,
} from '@/engine/r10/followUpWorkflowEngine';
import { safeStorage } from '@/utils/storageManager';
import { FinalApprovalStorageAdapter } from '@/engine/r91/finalPrescriptionGovernance';
import { Activity, AlertTriangle, CheckCircle2, ClipboardList, GitBranch, Layers, FileText, ArrowUpRight } from 'lucide-react';

type R10StudioPanel =
  | 'overview'
  | 'questionnaire'
  | 'response_exposure'
  | 'reassessment'
  | 'phases'
  | 'reports_revisions';

export const R10LongitudinalStudio: React.FC = () => {
  const {
    patient,
    language,
    currentVisit,
    currentClinician,
    weeklyDietPlan,
    r5Medications,
    r5NutritionContract,
    r4Protocol,
    r10LongitudinalRecord,
    saveR10LongitudinalRecord,
    r10RevisionHistory,
    createRevisedDraftFromHistoricalRevision,
    setActiveTab,
  } = usePractice();

  const bn = language === 'bn';
  const today = getDhakaTodayDateString();
  const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || `vis_fu_${today}`;
  const clinicianId = currentClinician?.name || currentClinician?.id || 'Clinician';

  const [panel, setPanel] = useState<R10StudioPanel>('overview');
  const [qMode, setQMode] = useState<FollowUpQuestionnaireMode>('standard');
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [correctionReason, setCorrectionReason] = useState<string>('');

  // E01 & E08: Blank/unknown defaults (NEVER 80% / 90% fabricated!) + full practical follow-up entry
  const [obsDate, setObsDate] = useState<string>(today);
  const [obsSource, setObsSource] = useState<ObservationProvenanceSource>('clinician_measured');
  const [obsWeight, setObsWeight] = useState<string>('');
  const [obsWaist, setObsWaist] = useState<string>('');
  const [obsFastingGlu, setObsFastingGlu] = useState<string>('');
  const [obsHba1c, setObsHba1c] = useState<string>('');
  const [obsEgfr, setObsEgfr] = useState<string>('');
  const [obsPotassium, setObsPotassium] = useState<string>('');
  const [obsBloating, setObsBloating] = useState<string>('');
  const [obsSleepHours, setObsSleepHours] = useState<string>('');
  const [obsEnergyScore, setObsEnergyScore] = useState<string>('');
  const [obsWomensHealth, setObsWomensHealth] = useState<string>('');

  const [obsDietAdh, setObsDietAdh] = useState<string>('');
  const [obsSupplementAdh,setObsSupplementAdh]=useState('');
  const [obsExerciseAdh,setObsExerciseAdh]=useState('');
  const [obsMealCompletion,setObsMealCompletion]=useState('');
  const [obsMedicationUse,setObsMedicationUse]=useState('');
  const [obsMedAdh, setObsMedAdh] = useState<string>('');
  const [obsHydrationAdh, setObsHydrationAdh] = useState<string>('');
  const [obsFastingActual, setObsFastingActual] = useState<string>('');
  const [obsActualFoodIntake, setObsActualFoodIntake] = useState<string>('');
  const [obsSupplementUse, setObsSupplementUse] = useState<string>('');
  const [obsExerciseActual, setObsExerciseActual] = useState<string>('');
  const [obsAdverseEffects, setObsAdverseEffects] = useState<string>('');
  const [obsBarriers, setObsBarriers] = useState<string>('');

  const [comparisonMode, setComparisonMode] = useState<'baseline' | 'previous_followup' | 'selected_historical'>('baseline');
  const [selectedRefVisitId, setSelectedRefVisitId] = useState<string>('');

  const [epTemplate, setEpTemplate] = useState<NonNullable<TherapeuticEpisodeRecord['template_category']>>('metabolic_nutrition');
  const [epNextPhase, setEpNextPhase] = useState<TherapeuticPhaseType>('therapeutic_progression');
  const [epJustification, setEpJustification] = useState<string>('');
  const [resRationale, setResRationale] = useState<string>('');

  // E09: Explicit Progress Report Authorization inputs
  const [clinicianNextStepsInput, setClinicianNextStepsInput] = useState<string>('');
  const [clinicianDecisionNote, setClinicianDecisionNote] = useState<string>('');

  // E05: Reset patient/visit-specific form state cleanly when switching patients or visits
  useEffect(() => {
    setStatusBanner(null);
    setCorrectionReason('');
    setObsDate(today);
    setObsWeight('');
    setObsWaist('');
    setObsFastingGlu('');
    setObsHba1c('');
    setObsEgfr('');
    setObsPotassium('');
    setObsBloating('');
    setObsSleepHours('');
    setObsEnergyScore('');
    setObsWomensHealth('');
    setObsDietAdh('');
    setObsSupplementAdh('');setObsExerciseAdh('');setObsMealCompletion('');setObsMedicationUse('');
    setObsMedAdh('');
    setObsHydrationAdh('');
    setObsFastingActual('');
    setObsActualFoodIntake('');
    setObsSupplementUse('');
    setObsExerciseActual('');
    setObsAdverseEffects('');
    setObsBarriers('');
    setSelectedRefVisitId('');
    setEpJustification('');
    setResRationale('');
    setClinicianNextStepsInput('');
    setClinicianDecisionNote('');
  }, [patient?.id, activeVisitId, today]);

  const activeQuestionnaire = useMemo(() => {
    return r10LongitudinalRecord.questionnaires.find(q => q.visit_id === activeVisitId) || null;
  }, [r10LongitudinalRecord.questionnaires, activeVisitId]);

  const latestExposure = useMemo(() => {
    return (
      r10LongitudinalRecord.exposures.find(e => e.visit_id === activeVisitId) ||
      r10LongitudinalRecord.exposures[r10LongitudinalRecord.exposures.length - 1] ||
      null
    );
  }, [r10LongitudinalRecord.exposures, activeVisitId]);

  const responseRecord = useMemo(() => {
    return buildNutritionResponseRecord({
      patient,
      longitudinalRecord: r10LongitudinalRecord,
      currentVisitId: activeVisitId,
      comparisonMode,
      selectedReferenceVisitId: comparisonMode === 'selected_historical' ? selectedRefVisitId || undefined : undefined,
      latestExposure,
    });
  }, [patient, r10LongitudinalRecord, activeVisitId, comparisonMode, selectedRefVisitId, latestExposure]);

  const reassessmentEval = useMemo(() => {
    return evaluateSmartReassessmentTriggers({
      patient,
      visitId: activeVisitId,
      longitudinalRecord: r10LongitudinalRecord,
      questionnaire: activeQuestionnaire,
      responseRecord,
      exposure: latestExposure,
      weeklyDietPlan,
      medications: r5Medications,
      r5NutritionContract,
      r4Protocol,
      previousFindings: r10LongitudinalRecord.reassessment_findings,
    });
  }, [patient, activeVisitId, r10LongitudinalRecord, activeQuestionnaire, responseRecord, latestExposure, weeklyDietPlan, r5Medications, r5NutritionContract, r4Protocol]);

  const clinicalSummary = useMemo(() => {
    return buildFollowUpClinicalSummary({
      patient,
      visitId: activeVisitId,
      longitudinalRecord: r10LongitudinalRecord,
      baselineResponse: responseRecord,
      exposure: latestExposure,
      findings: reassessmentEval.findings,
    });
  }, [patient, activeVisitId, r10LongitudinalRecord, responseRecord, latestExposure, reassessmentEval.findings]);

  const authorizedProgressForVisit = useMemo(() => {
    return (r10LongitudinalRecord.authorized_progress_reports || []).find(
      r => r.patient_id === patient?.id && r.visit_id === activeVisitId
    ) || null;
  }, [r10LongitudinalRecord.authorized_progress_reports, patient?.id, activeVisitId]);

  const reports = useMemo(() => {
    return buildR10FollowUpReports({
      patient,
      summary: clinicalSummary,
      authorizedPatientReport: authorizedProgressForVisit,
    });
  }, [patient, clinicalSummary, authorizedProgressForVisit]);

  const handleStartQuestionnaire = () => {
    const prevQ = r10LongitudinalRecord.questionnaires[r10LongitudinalRecord.questionnaires.length - 1] || null;
    const initRes = initializeOrPreserveVisitQuestionnaire({
      patient,
      visitId: activeVisitId,
      mode: qMode,
      longitudinalRecord: r10LongitudinalRecord,
      previousQuestionnaire: prevQ,
    });
    if (!initRes.ok) {
      setStatusBanner({ ok: false, text: initRes.error || 'Finalized questionnaire cannot be overwritten.' });
      return;
    }
    const nextRec: LongitudinalPatientRecord = {
      ...r10LongitudinalRecord,
      questionnaires: [...r10LongitudinalRecord.questionnaires.filter(q => q.visit_id !== activeVisitId), initRes.record],
    };
    const saved = saveR10LongitudinalRecord(nextRec);
    setStatusBanner(
      saved.ok
        ? { ok: true, text: bn ? 'অ্যাডাপ্টিভ ফলো-আপ প্রশ্নাবলি তৈরি হয়েছে।' : 'Adaptive follow-up questionnaire initialized.' }
        : { ok: false, text: saved.error || 'Failed to persist questionnaire.' }
    );
  };

  const handleAnswerChange = (questionId: string, val: string | number | boolean | null, status: 'answered' | 'unknown' | 'not_applicable') => {
    if (!activeQuestionnaire) return;
    const ansRes = validateAndRecordQuestionnaireAnswer(
      activeQuestionnaire,
      {
        question_id: questionId,
        value: val,
        answer_status: status,
        answered_at: new Date().toISOString(),
        answered_by: clinicianId,
      },
      correctionReason
    );
    if (!ansRes.ok) {
      setStatusBanner({ ok: false, text: ansRes.error || 'Answer rejected.' });
      return;
    }
    const nextRec: LongitudinalPatientRecord = {
      ...r10LongitudinalRecord,
      questionnaires: r10LongitudinalRecord.questionnaires.map(q =>
        q.record_id === ansRes.record.record_id ? ansRes.record : q
      ),
    };
    const saved = saveR10LongitudinalRecord(nextRec);
    if (!saved.ok) {
      setStatusBanner({ ok: false, text: saved.error || 'Failed to persist questionnaire answer.' });
    }
  };

  const handleFinalizeQuestionnaire = () => {
    if (!activeQuestionnaire) return;
    const res = finalizeFollowUpQuestionnaire(activeQuestionnaire, clinicianId);
    if (!res.ok) {
      setStatusBanner({
        ok: false,
        text: bn
          ? `আবশ্যিক প্রশ্ন বাকি রয়েছে: ${res.missingRequiredIds.join(', ')}`
          : `Required questions incomplete: ${res.missingRequiredIds.join(', ')}`,
      });
      return;
    }
    const nextRec: LongitudinalPatientRecord = {
      ...r10LongitudinalRecord,
      questionnaires: r10LongitudinalRecord.questionnaires.map(q =>
        q.record_id === res.record.record_id ? res.record : q
      ),
    };
    const saved = saveR10LongitudinalRecord(nextRec);
    setStatusBanner(
      saved.ok
        ? { ok: true, text: bn ? 'ফলো-আপ প্রশ্নাবলি চূড়ান্তভাবে সংরক্ষিত হয়েছে।' : 'Follow-up questionnaire finalized.' }
        : { ok: false, text: saved.error || 'Failed to persist finalized questionnaire.' }
    );
  };

  const parseFiniteInRange = (raw: string, min: number, max: number, label: string): { valid: boolean; val?: number; error?: string } => {
    if (raw.trim() === '') return { valid: true, val: undefined };
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) {
      return { valid: false, error: `${label} must be between ${min} and ${max}.` };
    }
    return { valid: true, val: n };
  };

  const handleSaveObservationsAndExposure = () => {
    if(!validDay(obsDate)||obsDate>today){setStatusBanner({ok:false,text:bn?'সঠিক পর্যবেক্ষণ তারিখ দিন।':'Enter a valid non-future observation date.'});return;}
    const checks = [
      parseFiniteInRange(obsWeight, 1, 400, 'Weight'),
      parseFiniteInRange(obsWaist, 20, 250, 'Waist'),
      parseFiniteInRange(obsFastingGlu, 20, 800, 'Fasting Glucose'),
      parseFiniteInRange(obsHba1c, 3, 20, 'HbA1c'),
      parseFiniteInRange(obsEgfr, 1, 200, 'eGFR'),
      parseFiniteInRange(obsPotassium, 1, 10, 'Potassium'),
      parseFiniteInRange(obsBloating, 0, 10, 'Bloating severity'),
      parseFiniteInRange(obsSleepHours, 0, 24, 'Sleep hours'),
      parseFiniteInRange(obsEnergyScore, 1, 10, 'Energy score'),
      parseFiniteInRange(obsDietAdh, 0, 100, 'Diet adherence %'),
      parseFiniteInRange(obsSupplementAdh, 0, 100, 'Supplement adherence %'),
      parseFiniteInRange(obsExerciseAdh, 0, 100, 'Exercise adherence %'),
      parseFiniteInRange(obsMealCompletion, 0, 100, 'Meal completion %'),
      parseFiniteInRange(obsMedAdh, 0, 100, 'Medication adherence %'),
      parseFiniteInRange(obsHydrationAdh, 0, 100, 'Hydration adherence %'),
      parseFiniteInRange(obsFastingActual, 0, 24, 'Actual fasting hours'),
    ];
    const invalid = checks.find(c => !c.valid);
    if (invalid) {
      setStatusBanner({ ok: false, text: invalid.error || 'Invalid numeric input.' });
      return;
    }

    const priorVisitIds = r10LongitudinalRecord.followup_visits.map(v => v.visit_id);
    const link = resolveHistoricalPrescriptionLink(
      safeStorage as FinalApprovalStorageAdapter,
      patient.id,
      activeVisitId,
      obsDate,
      priorVisitIds
    ) || undefined;

    const newObs: LongitudinalObservation[] = [];
    const pushNumObs = (
      raw: string,
      metric_key: string,
      domain: LongitudinalObservation['domain'],
      label_en: string,
      label_bn: string,
      unit: string,
      clinical_domain_id: number,
      sourceOverride?: ObservationProvenanceSource
    ) => {
      if (raw.trim() === '') return;
      newObs.push(
        createProvenanceObservation({
          observation_id: `obs_${metric_key}_${activeVisitId}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          patient_id: patient.id,
          visit_id: activeVisitId,
          domain,
          metric_key,
          label_en,
          label_bn,
          value: Number(raw),
          unit,
          observation_date: obsDate,
          source: sourceOverride || obsSource,
          author_identity: clinicianId,
          prescription_link: link,
          clinical_domain_id,
        })
      );
    };

    pushNumObs(obsWeight, 'weight_kg', 'anthropometry', 'Body Weight', 'শরীরের ওজন', 'kg', 2);
    pushNumObs(obsWaist, 'waist_cm', 'anthropometry', 'Waist Circumference', 'কোমরের মাপ', 'cm', 2);
    pushNumObs(obsFastingGlu, 'fasting_glucose', 'metabolic_glycemic', 'Fasting Blood Glucose', 'খালি পেটে রক্তের শর্করা', 'mg/dL', 3, 'laboratory_reported');
    pushNumObs(obsHba1c, 'hba1c', 'metabolic_glycemic', 'HbA1c', 'এইচবিএ১সি', '%', 3, 'laboratory_reported');
    pushNumObs(obsEgfr, 'reported_egfr', 'metabolic_glycemic', 'eGFR', 'ইজিএফআর', 'mL/min', 3, 'laboratory_reported');
    pushNumObs(obsPotassium, 'potassium', 'metabolic_glycemic', 'Serum Potassium', 'পটাশিয়াম', 'mmol/L', 3, 'laboratory_reported');
    pushNumObs(obsBloating, 'bloating_severity', 'gastrointestinal', 'Bloating Severity', 'পেট ফাঁপা', 'score_0_10', 4, 'patient_reported');
    pushNumObs(obsSleepHours, 'sleep_hours', 'functional_lifestyle', 'Sleep Duration', 'ঘুমের সময়', 'hours', 10, 'patient_reported');
    pushNumObs(obsEnergyScore, 'energy_score', 'functional_lifestyle', 'Energy Score', 'শক্তির মাত্রা', 'score_1_10', 9, 'patient_reported');

    if (obsWomensHealth.trim() !== '') {
      newObs.push(
        createProvenanceObservation({
          observation_id: `obs_womens_${activeVisitId}_${Date.now()}`,
          patient_id: patient.id,
          visit_id: activeVisitId,
          domain: 'womens_health',
          metric_key: 'womens_health_note',
          label_en: "Women's Health Context",
          label_bn: 'নারী স্বাস্থ্য তথ্য',
          value_text: obsWomensHealth.trim(),
          observation_date: obsDate,
          source: 'patient_reported',
          author_identity: clinicianId,
          prescription_link: link,
          clinical_domain_id: 7,
        })
      );
    }

    const exposure: NutritionInterventionExposure = {
      exposure_id: `exp_${activeVisitId}_${Date.now()}`,
      patient_id: patient.id,
      visit_id: activeVisitId,
      period_start: r10LongitudinalRecord.baseline_date || undefined,
      period_end: obsDate,
      prescription_link: link,
      prescribed_diet_summary: weeklyDietPlan?.plan_id || undefined,
      actual_reported_food_intake: obsActualFoodIntake.trim() || undefined,
      diet_adherence_pct: obsDietAdh.trim() !== '' ? Number(obsDietAdh) : null,
      prescribed_medications: (patient.medication_records || []).map(m => ({
        generic_name: m.generic_name || m.brand_name || 'Medication',
        prescribed_dose: m.prescribed_dose,
        frequency: m.frequency,
      })),
      medication_adherence_pct: obsMedAdh.trim() !== '' ? Number(obsMedAdh) : null,
      prescribed_supplements: [],
      supplement_adherence_pct:obsSupplementAdh.trim()?Number(obsSupplementAdh):null,
      exercise_adherence_pct:obsExerciseAdh.trim()?Number(obsExerciseAdh):null,
      meal_completion_pct:obsMealCompletion.trim()?Number(obsMealCompletion):null,
      actual_reported_medication_use:obsMedicationUse.trim()||undefined,
      actual_reported_supplement_use: obsSupplementUse.trim() || undefined,
      hydration_adherence_pct: obsHydrationAdh.trim() !== '' ? Number(obsHydrationAdh) : null,
      actual_completed_fasting_hours: obsFastingActual.trim() !== '' ? Number(obsFastingActual) : null,
      actual_completed_exercise_summary: obsExerciseActual.trim() || undefined,
      adverse_effects_reported: obsAdverseEffects.trim() ? [obsAdverseEffects.trim()] : [],
      practical_barriers: obsBarriers.trim() ? [obsBarriers.trim()] : [],
      source: 'patient_reported',
      recorded_at: new Date().toISOString(),
    };

    let nextRec: LongitudinalPatientRecord = {
      ...r10LongitudinalRecord,
      baseline_established: r10LongitudinalRecord.baseline_established || newObs.length > 0,
      baseline_visit_id: r10LongitudinalRecord.baseline_visit_id || (newObs.length > 0 ? activeVisitId : undefined),
      baseline_date: r10LongitudinalRecord.baseline_date || (newObs.length > 0 ? obsDate : undefined),
      observations: [...r10LongitudinalRecord.observations, ...newObs],
      exposures: [...r10LongitudinalRecord.exposures.filter(e => e.visit_id !== activeVisitId), exposure],
      reassessment_findings: reassessmentEval.findings,
    };

    nextRec = upsertFollowUpVisitRecord(nextRec, {
      visit_id: activeVisitId,
      patient_id: patient.id,
      visit_date: obsDate,
      recorded_at: new Date().toISOString(),
      visit_type: r10LongitudinalRecord.baseline_established ? 'routine_followup' : 'baseline',
      linked_prescription: link,
      observation_ids: newObs.map(o => o.observation_id),
      exposure_id: exposure.exposure_id,
      questionnaire_record_id: activeQuestionnaire?.record_id,
      trigger_ids: reassessmentEval.findings.map(f => f.trigger_id),
    });

    nextRec = appendTimelineEvent(nextRec, {
      event_id: `evt_obs_${activeVisitId}_${Date.now()}`,
      patient_id: patient.id,
      visit_id: activeVisitId,
      prescription_link: link,
      event_type: 'followup_visit',
      observation_date: obsDate,
      recorded_at: new Date().toISOString(),
      source: obsSource,
      verification_status: obsSource === 'patient_reported' ? 'pending_review' : 'verified',
      title_en: 'Follow-up Observation & Exposure Recorded',
      title_bn: 'ফলো-আপ পর্যবেক্ষণ ও ডায়েট অনুসরণ সংরক্ষিত',
      summary_en: `${newObs.length} observation(s); diet adherence ${exposure.diet_adherence_pct !== null ? `${exposure.diet_adherence_pct}%` : 'unknown'}.`,
      summary_bn: `${newObs.length}টি পর্যবেক্ষণ; ডায়েট অনুসরণ ${exposure.diet_adherence_pct !== null ? `${exposure.diet_adherence_pct}%` : 'অজানা'}।`,
      author_identity: clinicianId,
    });

    const saved = saveR10LongitudinalRecord(nextRec);
    setStatusBanner(
      saved.ok
        ? { ok: true, text: bn ? 'পর্যবেক্ষণ ও এক্সপোজার সংরক্ষিত হয়েছে।' : 'Observations and exposure saved.' }
        : { ok: false, text: saved.error || 'Storage write failed.' }
    );
  };

  const handleCreateEpisode = () => {
    const tpl = THERAPEUTIC_PHASE_TEMPLATES[epTemplate];
    const ep = createTherapeuticEpisode({
      patientId: patient.id,
      indicationEn: tpl.title_en,
      indicationBn: tpl.title_bn,
      templateCategory: epTemplate,
      startDate: today,
    });
    const saved = saveR10LongitudinalRecord({
      ...r10LongitudinalRecord,
      therapeutic_episodes: [...r10LongitudinalRecord.therapeutic_episodes, ep],
    });
    setStatusBanner(
      saved.ok
        ? { ok: true, text: bn ? 'নতুন থেরাপিউটিক এপিসোড তৈরি হয়েছে।' : 'Therapeutic episode initialized.' }
        : { ok: false, text: saved.error || 'Failed to save therapeutic episode.' }
    );
  };

  const handleAuthorizePhaseChange = (episode: TherapeuticEpisodeRecord) => {
    // E07: Require actual clinician-entered justification (NEVER fallback!)
    const res = authorizePhaseTransition({
      episode,
      newPhase: epNextPhase,
      justification: epJustification,
      clinicianId,
      relevantObservationIds: r10LongitudinalRecord.observations.filter(o => o.visit_id === activeVisitId).map(o => o.observation_id),
      unresolvedFindings: reassessmentEval.findings,
    });
    if (!res.ok) {
      setStatusBanner({ ok: false, text: res.error || 'Phase transition rejected.' });
      return;
    }
    const saved = saveR10LongitudinalRecord({
      ...r10LongitudinalRecord,
      therapeutic_episodes: r10LongitudinalRecord.therapeutic_episodes.map(e =>
        e.episode_id === episode.episode_id ? res.episode : e
      ),
    });
    if (!saved.ok) {
      setStatusBanner({ ok: false, text: saved.error || 'Failed to persist phase transition.' });
      return;
    }
    setEpJustification('');
    setStatusBanner({ ok: true, text: bn ? 'ফেজ পরিবর্তন অনুমোদিত হয়েছে।' : 'Phase transition authorized.' });
  };

  const handleAuthorizeProgressReport = () => {
    const steps = clinicianNextStepsInput
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    const decision: ClinicalFollowUpDecision = {
      decision_id: `dec_${patient.id}_${activeVisitId}_${Date.now()}`,
      patient_id: patient.id,
      visit_id: activeVisitId,
      action: 'record_decision_without_modification',
      clinician_id: clinicianId,
      clinician_interpretation: clinicianDecisionNote.trim() || 'Follow-up progress reviewed',
      decided_at: new Date().toISOString(),
    };
    const authRes = authorizePatientProgressReport({
      patient,
      summary: clinicalSummary,
      clinicianId,
      clinicianName: clinicianId,
      clinicianDecision: decision,
      approvedNextStepsEn: steps,
      approvedNextStepsBn: steps,
    });
    if (!authRes.ok || !authRes.report) {
      setStatusBanner({ ok: false, text: authRes.error || 'Progress report authorization failed.' });
      return;
    }
    const saved = saveR10LongitudinalRecord({
      ...r10LongitudinalRecord,
      authorized_progress_reports: [
        ...(r10LongitudinalRecord.authorized_progress_reports || []).filter(r => r.visit_id !== activeVisitId),
        authRes.report,
      ],
    });
    setStatusBanner(
      saved.ok
        ? { ok: true, text: bn ? 'রোগীর প্রগ্রেস রিপোর্ট অনুমোদিত হয়েছে।' : 'Patient progress report authorized for release.' }
        : { ok: false, text: saved.error || 'Failed to persist authorized progress report.' }
    );
  };

  const navTabRoute = (target: string) => {
    if (target === 'diet') setActiveTab('diet');
    else if (target === 'protocol') setActiveTab('protocol_studio');
    else if (target === 'report') setActiveTab('report');
    else if (target === 'assessment' || target === 'medications' || target === 'labs') setActiveTab('assessment');
  };

  const panelTabs: Array<{ id: R10StudioPanel; labelEn: string; labelBn: string; icon: React.ReactNode }> = [
    { id: 'overview', labelEn: 'Overview & Timeline', labelBn: 'সারসংক্ষেপ ও টাইমলাইন', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'questionnaire', labelEn: 'Adaptive Questionnaire (U22)', labelBn: 'অ্যাডাপ্টিভ প্রশ্নাবলি (U22)', icon: <ClipboardList className="w-3.5 h-3.5" /> },
    { id: 'response_exposure', labelEn: 'Response & Exposure (U15)', labelBn: 'রেসপন্স ও এক্সপোজার (U15)', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'reassessment', labelEn: 'Reassessment Triggers (U17)', labelBn: 'রি-অ্যাসেসমেন্ট ট্রিগার (U17)', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
    { id: 'phases', labelEn: 'Therapeutic Phases (U16)', labelBn: 'থেরাপিউটিক ফেজ (U16)', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'reports_revisions', labelEn: 'Revisions & Progress Reports', labelBn: 'রিভিশন ও প্রগ্রেস রিপোর্ট', icon: <FileText className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4" data-testid="r10-longitudinal-studio">
      <div className="flex flex-wrap gap-2 bg-card p-2 rounded-xl border border-border">
        {panelTabs.map(t => (
          <button
            key={t.id}
            type="button"
            data-testid={`r10-tab-${t.id}`}
            onClick={() => setPanel(t.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              panel === t.id
                ? 'bg-emerald-600 text-white'
                : 'bg-secondary/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.icon}
            <span>{bn ? t.labelBn : t.labelEn}</span>
          </button>
        ))}
      </div>

      {statusBanner && (
        <div
          className={`p-2.5 rounded-lg border text-xs font-medium ${
            statusBanner.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
          data-testid="r10-status-banner"
        >
          {statusBanner.text}
        </div>
      )}

      {panel === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4" data-testid="r10-overview-panel">
          <div className="p-4 rounded-xl border border-border bg-card space-y-1">
            <div className="text-xs text-muted-foreground">{bn ? 'বেসলাইন অবস্থা' : 'Baseline Status'}</div>
            <div className="text-sm font-bold" data-testid="r10-baseline-status">
              {r10LongitudinalRecord.baseline_established
                ? `${bn ? 'প্রতিষ্ঠিত' : 'Established'} (${r10LongitudinalRecord.baseline_date || ''})`
                : (bn ? 'বেসলাইন তথ্য নেই (Baseline not available)' : 'Baseline not available')}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-border bg-card space-y-1">
            <div className="text-xs text-muted-foreground">{bn ? 'অমীমাংসিত রি-অ্যাসেসমেন্ট' : 'Unresolved Reassessment Triggers'}</div>
            <div className="text-sm font-bold text-amber-600" data-testid="r10-unresolved-triggers-count">
              {reassessmentEval.findings.filter(f => f.resolution_status === 'unresolved' || f.resolution_status === 'deferred').length}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-border bg-card space-y-1">
            <div className="text-xs text-muted-foreground">{bn ? 'সক্রিয় থেরাপিউটিক এপিসোড' : 'Active Therapeutic Episodes'}</div>
            <div className="text-sm font-bold">{r10LongitudinalRecord.therapeutic_episodes.length}</div>
          </div>
          <div className="md:col-span-3 p-4 rounded-xl border border-border bg-card space-y-2">
            <h4 className="text-sm font-bold">{bn ? 'ক্লিনিক্যাল টাইমলাইন (সময়ানুক্রমিক)' : 'Chronological Clinical Timeline'}</h4>
            {r10LongitudinalRecord.timeline_events.length === 0 ? (
              <p className="text-xs text-muted-foreground">{bn ? 'কোনো লঙ্গিটিউডিনাল ইভেন্ট রেকর্ড করা হয়নি।' : 'No longitudinal timeline events recorded yet.'}</p>
            ) : (
              <div className="space-y-2">
                {r10LongitudinalRecord.timeline_events.map(ev => (
                  <div key={ev.event_id} className="p-2.5 rounded-lg bg-secondary/40 flex flex-wrap justify-between items-center text-xs gap-2">
                    <div>
                      <span className="font-semibold">{bn ? ev.title_bn : ev.title_en}</span>
                      <span className="text-muted-foreground ml-2">({ev.observation_date})</span>
                      <p className="text-muted-foreground">{bn ? ev.summary_bn : ev.summary_en}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-background border border-border">{ev.source}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {panel === 'questionnaire' && (
        <div className="p-4 rounded-xl border border-border bg-card space-y-4" data-testid="r10-questionnaire-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <select
                aria-label="Follow-up mode"
                value={qMode}
                onChange={e => setQMode(e.target.value as FollowUpQuestionnaireMode)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
              >
                <option value="quick">{bn ? 'দ্রুত ফলো-আপ (Quick)' : 'Quick Follow-up'}</option>
                <option value="standard">{bn ? 'স্ট্যান্ডার্ড ফলো-আপ' : 'Standard Follow-up'}</option>
                <option value="comprehensive">{bn ? 'পূর্ণাঙ্গ রি-অ্যাসেসমেন্ট' : 'Comprehensive Reassessment'}</option>
              </select>
              <button
                type="button"
                data-testid="r10-btn-init-questionnaire"
                onClick={handleStartQuestionnaire}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
              >
                {bn ? 'প্রশ্নাবলি তৈরি / রিফ্রেশ' : 'Initialize / Refresh Questionnaire'}
              </button>
            </div>
            {activeQuestionnaire && (
              <span className="text-xs font-semibold px-2.5 py-1 rounded bg-secondary" data-testid="r10-questionnaire-status">
                {activeQuestionnaire.status} ({activeQuestionnaire.questions.length} {bn ? 'প্রশ্ন' : 'questions'})
              </span>
            )}
          </div>

          {activeQuestionnaire?.status === 'finalized' && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1.5">
              <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                {bn ? 'চূড়ান্ত প্রশ্নাবলি সংশোধনের জন্য সুস্পষ্ট কারণ লিখুন:' : 'Finalized record — explicit correction rationale required to amend answers:'}
              </div>
              <input
                type="text"
                data-testid="r10-input-correction-rationale"
                value={correctionReason}
                onChange={e => setCorrectionReason(e.target.value)}
                placeholder={bn ? 'সংশোধনের কারণ লিখুন...' : 'Enter clinical correction rationale...'}
                className="px-2.5 py-1 rounded border border-border bg-background text-xs w-full"
              />
            </div>
          )}

          {activeQuestionnaire && (
            <div className="space-y-3">
              {activeQuestionnaire.questions.map(q => {
                const ans = activeQuestionnaire.answers[q.question_id];
                return (
                  <div key={q.question_id} className="p-3 rounded-lg border border-border bg-background space-y-2">
                    <div className="flex justify-between items-start gap-2">
                      <div className="text-xs font-semibold">
                        {bn ? q.prompt_bn : q.prompt_en}
                        {q.required && <span className="text-rose-500 ml-1">*</span>}
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-secondary text-muted-foreground">{q.section}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {q.answer_type === 'yes_no' ? (
                        <>
                          <button
                            type="button"
                            data-testid={`r10-q-${q.question_id}-yes`}
                            onClick={() => handleAnswerChange(q.question_id, true, 'answered')}
                            className={`px-2.5 py-1 rounded text-xs border ${ans?.value === true ? 'bg-emerald-600 text-white border-emerald-600' : 'border-border'}`}
                          >
                            {bn ? 'হ্যাঁ' : 'Yes'}
                          </button>
                          <button
                            type="button"
                            data-testid={`r10-q-${q.question_id}-no`}
                            onClick={() => handleAnswerChange(q.question_id, false, 'answered')}
                            className={`px-2.5 py-1 rounded text-xs border ${ans?.value === false ? 'bg-slate-700 text-white border-slate-700' : 'border-border'}`}
                          >
                            {bn ? 'না' : 'No'}
                          </button>
                        </>
                      ) : q.answer_type === 'multiple_choice' && q.options ? (
                        <select
                          data-testid={`r10-q-${q.question_id}-select`}
                          value={String(ans?.value ?? '')}
                          onChange={e => handleAnswerChange(q.question_id, e.target.value, 'answered')}
                          className="px-2 py-1 rounded border border-border bg-background text-xs"
                        >
                          <option value="">-- {bn ? 'নির্বাচন করুন' : 'Select'} --</option>
                          {q.options.map(op => (
                            <option key={op.value} value={op.value}>{bn ? op.label_bn : op.label_en}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={q.answer_type === 'numerical' || q.answer_type === 'severity' ? 'number' : 'text'}
                          data-testid={`r10-q-${q.question_id}-input`}
                          value={ans?.value !== undefined && ans?.value !== null ? String(ans.value) : ''}
                          onChange={e =>
                            handleAnswerChange(
                              q.question_id,
                              q.answer_type === 'numerical' || q.answer_type === 'severity'
                                ? (e.target.value === '' ? null : Number(e.target.value))
                                : e.target.value,
                              'answered'
                            )
                          }
                          placeholder={q.unit || ''}
                          className="px-2.5 py-1 rounded border border-border bg-background text-xs w-48"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => handleAnswerChange(q.question_id, null, 'unknown')}
                        className={`px-2 py-1 rounded text-[11px] border ${ans?.answer_status === 'unknown' ? 'bg-amber-600 text-white' : 'border-border text-muted-foreground'}`}
                      >
                        {bn ? 'অজানা' : 'Unknown'}
                      </button>
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                data-testid="r10-btn-finalize-questionnaire"
                onClick={handleFinalizeQuestionnaire}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{bn ? 'প্রশ্নাবলি চূড়ান্ত করুন' : 'Finalize Questionnaire'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {panel === 'response_exposure' && (
        <div className="p-4 rounded-xl border border-border bg-card space-y-4" data-testid="r10-response-panel">
          <ICIFoodResponseCapture/>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-muted-foreground mb-1">{bn ? 'পর্যবেক্ষণের তারিখ' : 'Observation Date'}</label>
              <input type="date" value={obsDate} onChange={e => setObsDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background" />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">{bn ? 'তথ্যের উৎস' : 'Source'}</label>
              <select value={obsSource} onChange={e => setObsSource(e.target.value as ObservationProvenanceSource)} className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background">
                <option value="clinician_measured">Clinician Measured</option>
                <option value="laboratory_reported">Laboratory Reported</option>
                <option value="patient_reported">Patient Reported</option>
              </select>
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">{bn ? 'তুলনার ধরন' : 'Comparison Mode'}</label>
              <select
                data-testid="r10-select-comparison-mode"
                value={comparisonMode}
                onChange={e => setComparisonMode(e.target.value as any)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background"
              >
                <option value="baseline">{bn ? 'বেসলাইনের সাথে' : 'vs Baseline'}</option>
                <option value="previous_followup">{bn ? 'পূর্ববর্তী ভিজিটের সাথে' : 'vs Previous Follow-up'}</option>
                <option value="selected_historical">{bn ? 'নির্বাচিত ভিজিটের সাথে' : 'vs Selected Historical'}</option>
              </select>
            </div>
            {comparisonMode === 'selected_historical' && (
              <div>
                <label className="block text-muted-foreground mb-1">{bn ? 'ঐতিহাসিক ভিজিট' : 'Historical Visit'}</label>
                <select value={selectedRefVisitId} onChange={e => setSelectedRefVisitId(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background">
                  <option value="">-- Select --</option>
                  {r10LongitudinalRecord.followup_visits.map(v => (
                    <option key={v.visit_id} value={v.visit_id}>{v.visit_id} ({v.visit_date})</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input type="number" data-testid="r10-input-weight" value={obsWeight} onChange={e => setObsWeight(e.target.value)} placeholder={bn ? 'ওজন (কেজি)' : 'Weight (kg)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsWaist} onChange={e => setObsWaist(e.target.value)} placeholder={bn ? 'কোমরের মাপ (সেমি)' : 'Waist (cm)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" data-testid="r10-input-fbg" value={obsFastingGlu} onChange={e => setObsFastingGlu(e.target.value)} placeholder={bn ? 'ফাস্টিং গ্লুকোজ (mg/dL)' : 'Fasting Glucose (mg/dL)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsHba1c} onChange={e => setObsHba1c(e.target.value)} placeholder="HbA1c (%)" className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsEgfr} onChange={e => setObsEgfr(e.target.value)} placeholder="eGFR (mL/min)" className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsPotassium} onChange={e => setObsPotassium(e.target.value)} placeholder="K+ (mmol/L)" className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsBloating} onChange={e => setObsBloating(e.target.value)} placeholder={bn ? 'পেট ফাঁপা (০-১০)' : 'GI Bloating (0-10)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsSleepHours} onChange={e => setObsSleepHours(e.target.value)} placeholder={bn ? 'ঘুম (ঘণ্টা)' : 'Sleep (hours)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsEnergyScore} onChange={e => setObsEnergyScore(e.target.value)} placeholder={bn ? 'শক্তি (১-১০)' : 'Energy (1-10)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="text" value={obsWomensHealth} onChange={e => setObsWomensHealth(e.target.value)} placeholder={bn ? 'নারী স্বাস্থ্য / চক্র' : "Women's Health Context"} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" data-testid="r10-input-diet-adh" value={obsDietAdh} onChange={e => setObsDietAdh(e.target.value)} placeholder={bn ? 'ডায়েট অনুসরণ (%)' : 'Diet Adherence % (blank=unknown)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" data-testid="r10-input-med-adh" value={obsMedAdh} onChange={e => setObsMedAdh(e.target.value)} placeholder={bn ? 'ওষুধ অনুসরণ (%)' : 'Med Adherence % (blank=unknown)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsHydrationAdh} onChange={e => setObsHydrationAdh(e.target.value)} placeholder={bn ? 'হাইড্রেশন (%)' : 'Hydration Adherence %'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="number" value={obsFastingActual} onChange={e => setObsFastingActual(e.target.value)} placeholder={bn ? 'বাস্তব উপবাস (ঘণ্টা)' : 'Actual Fasting (hrs)'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="text" value={obsActualFoodIntake} onChange={e => setObsActualFoodIntake(e.target.value)} placeholder={bn ? 'বাস্তব খাদ্য গ্রহণ' : 'Actual food intake'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <label className="text-xs">{bn?' সাপ্লিমেন্ট অনুসরণ (%)':'Supplement adherence (%)'}<input type="number" min="0" max="100" step="any" value={obsSupplementAdh} onChange={e=>setObsSupplementAdh(e.target.value)} className="block w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" /></label>
            <label className="text-xs">{bn?' ব্যায়াম অনুসরণ (%)':'Exercise adherence (%)'}<input type="number" min="0" max="100" step="any" value={obsExerciseAdh} onChange={e=>setObsExerciseAdh(e.target.value)} className="block w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" /></label>
            <label className="text-xs">{bn?' খাবার সম্পন্ন (%)':'Meal completion (%)'}<input type="number" min="0" max="100" step="any" value={obsMealCompletion} onChange={e=>setObsMealCompletion(e.target.value)} className="block w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" /></label>
            <label className="text-xs">{bn?'ওষুধের প্রকৃত ব্যবহার':'Actual medication use'}<input value={obsMedicationUse} onChange={e=>setObsMedicationUse(e.target.value)} className="block w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" /></label>
            <input type="text" value={obsSupplementUse} onChange={e => setObsSupplementUse(e.target.value)} placeholder={bn ? 'সাপ্লিমেন্ট ব্যবহার' : 'Supplement exposure'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="text" value={obsExerciseActual} onChange={e => setObsExerciseActual(e.target.value)} placeholder={bn ? 'শারীরিক পরিশ্রম' : 'Physical activity'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="text" value={obsAdverseEffects} onChange={e => setObsAdverseEffects(e.target.value)} placeholder={bn ? 'পার্শ্বপ্রতিক্রিয়া' : 'Adverse effects'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs" />
            <input type="text" value={obsBarriers} onChange={e => setObsBarriers(e.target.value)} placeholder={bn ? 'বাস্তবায়নের বাধা' : 'Practical barriers'} className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs md:col-span-2" />
          </div>
          <button
            type="button"
            data-testid="r10-btn-save-observations"
            onClick={handleSaveObservationsAndExposure}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold"
          >
            {bn ? 'পর্যবেক্ষণ ও এক্সপোজার সংরক্ষণ করুন' : 'Save Observations & Actual Exposure'}
          </button>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2">{bn ? 'সূচক' : 'Metric'}</th>
                  <th className="py-2">{bn ? 'রেফারেন্স' : 'Reference'}</th>
                  <th className="py-2">{bn ? 'বর্তমান' : 'Current'}</th>
                  <th className="py-2">{bn ? 'পরিবর্তন' : 'Delta'}</th>
                  <th className="py-2">{bn ? 'মূল্যায়ন' : 'Classification'}</th>
                </tr>
              </thead>
              <tbody>
                {responseRecord.comparisons.map(c => (
                  <tr key={c.metric_key} className="border-b border-border/50">
                    <td className="py-2 font-medium">{bn ? c.label_bn : c.label_en}</td>
                    <td className="py-2">{c.reference_value !== null ? `${c.reference_value} ${c.unit}` : '—'}</td>
                    <td className="py-2">{c.current_value !== null ? `${c.current_value} ${c.unit}` : '—'}</td>
                    <td className="py-2">{c.absolute_change !== null ? `${c.absolute_change > 0 ? '+' : ''}${c.absolute_change} ${c.unit}` : '—'}</td>
                    <td className="py-2 font-semibold">{c.classification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {panel === 'reassessment' && (
        <div className="p-4 rounded-xl border border-border bg-card space-y-3" data-testid="r10-reassessment-panel">
          <div className="flex items-center gap-2">
            <input
              type="text"
              data-testid="r10-input-resolution-rationale"
              value={resRationale}
              onChange={e => setResRationale(e.target.value)}
              placeholder={bn ? 'রিভিউ রেজোলিউশন মন্তব্য (আবশ্যক)' : 'Required clinician resolution rationale...'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs flex-1"
            />
          </div>
          {reassessmentEval.findings.length === 0 ? (
            <p className="text-xs text-muted-foreground">{bn ? 'কোনো রি-অ্যাসেসমেন্ট ট্রিগার নেই।' : 'No smart reassessment triggers currently raised.'}</p>
          ) : (
            reassessmentEval.findings.map(f => (
              <div key={f.trigger_id} className="p-3 rounded-lg border border-border bg-background space-y-1.5">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="text-xs font-bold">{f.trigger_type}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 font-semibold">{f.severity}</span>
                    <button
                      type="button"
                      onClick={() => navTabRoute(f.navigation_target)}
                      className="text-[11px] text-emerald-600 flex items-center gap-0.5 font-semibold"
                    >
                      <span>{f.navigation_target}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">{bn ? f.clinical_explanation_bn : f.clinical_explanation_en}</p>
                {f.resolution_status === 'unresolved' && !f.non_overridable && f.severity !== 'urgent_escalation' && (
                  <button
                    type="button"
                    onClick={() => {
                      const resolved = resolveReassessmentFinding({
                        finding: f,
                        decision: 'reviewed_mitigated',
                        rationale: resRationale,
                        clinicianId,
                      });
                      if (!resolved.ok) {
                        setStatusBanner({ ok: false, text: resolved.error || 'Resolution rationale required.' });
                        return;
                      }
                      const saved = saveR10LongitudinalRecord({
                        ...r10LongitudinalRecord,
                        reassessment_findings: [
                          ...r10LongitudinalRecord.reassessment_findings.filter(x => x.trigger_id !== f.trigger_id),
                          resolved.finding,
                        ],
                      });
                      setStatusBanner(
                        saved.ok
                          ? { ok: true, text: 'Reassessment finding resolved.' }
                          : { ok: false, text: saved.error || 'Failed to save finding resolution.' }
                      );
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                  >
                    {bn ? 'সমাধান চিহ্নিত করুন' : 'Mark Reviewed & Mitigated'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {panel === 'phases' && (
        <div className="p-4 rounded-xl border border-border bg-card space-y-4" data-testid="r10-phases-panel">
          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={epTemplate}
              onChange={e => setEpTemplate(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            >
              {Object.values(THERAPEUTIC_PHASE_TEMPLATES).map(t => (
                <option key={t.template_category} value={t.template_category}>
                  {bn ? t.title_bn : t.title_en}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="r10-btn-create-episode"
              onClick={handleCreateEpisode}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
            >
              {bn ? 'নতুন থেরাপিউটিক এপিসোড শুরু করুন' : 'Start Therapeutic Episode'}
            </button>
          </div>

          {r10LongitudinalRecord.therapeutic_episodes.map(ep => {
            const cand = evaluatePhaseTransitionCandidate({
              episode: ep,
              responseRecord,
              unresolvedFindings: reassessmentEval.findings.filter(f => f.resolution_status === 'unresolved' || f.resolution_status === 'deferred'),
              adherencePct: latestExposure?.diet_adherence_pct ?? null,
            });
            return (
              <div key={ep.episode_id} className="p-3 rounded-lg border border-border bg-background space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-bold">{bn ? ep.indication_bn : ep.indication_en}</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 font-semibold" data-testid={`r10-ep-phase-${ep.episode_id}`}>
                    {ep.current_phase}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {bn ? cand.rationale_bn : cand.rationale_en} ({cand.suggested_action})
                </p>
                <div className="flex flex-wrap gap-2 items-center">
                  <select
                    value={epNextPhase}
                    onChange={e => setEpNextPhase(e.target.value as TherapeuticPhaseType)}
                    className="px-2 py-1 rounded border border-border bg-background text-xs"
                  >
                    <option value="initial_stabilization">initial_stabilization</option>
                    <option value="active_therapeutic_intervention">active_therapeutic_intervention</option>
                    <option value="therapeutic_progression">therapeutic_progression</option>
                    <option value="reassessment">reassessment</option>
                    <option value="food_reintroduction">food_reintroduction</option>
                    <option value="maintenance">maintenance</option>
                    <option value="paused">paused</option>
                    <option value="completion">completion</option>
                  </select>
                  <input
                    type="text"
                    data-testid={`r10-input-phase-justification-${ep.episode_id}`}
                    value={epJustification}
                    onChange={e => setEpJustification(e.target.value)}
                    placeholder={bn ? 'ক্লিনিক্যাল কারণ লিখুন (আবশ্যক)' : 'Required clinical justification...'}
                    className="px-2 py-1 rounded border border-border bg-background text-xs flex-1"
                  />
                  <button
                    type="button"
                    data-testid={`r10-btn-authorize-phase-${ep.episode_id}`}
                    onClick={() => handleAuthorizePhaseChange(ep)}
                    className="px-3 py-1 rounded bg-emerald-600 text-white text-xs font-semibold"
                  >
                    {bn ? 'ফেজ পরিবর্তন অনুমোদন' : 'Authorize Transition'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {panel === 'reports_revisions' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="r10-reports-revisions-panel">
          <div className="p-4 rounded-xl border border-border bg-card space-y-2">
            <h4 className="text-sm font-bold">{bn ? 'ঐতিহাসিক অনুমোদিত প্রেসক্রিপশন রিভিশন' : 'Historical Approved Revisions'}</h4>
            {r10RevisionHistory.length === 0 ? (
              <p className="text-xs text-muted-foreground">{bn ? 'এই ভিজিটের কোনো সংরক্ষিত রিভিশন নেই।' : 'No immutable approved revisions recorded for this visit yet.'}</p>
            ) : (
              r10RevisionHistory.map(rev => (
                <div key={rev.snapshot.snapshot_id} className="p-2.5 rounded-lg border border-border bg-background flex justify-between items-center text-xs">
                  <div>
                    <div className="font-semibold">{rev.snapshot.revision_id || rev.snapshot.snapshot_id}</div>
                    <div className="text-muted-foreground">{rev.snapshot.approved_by_name} • {rev.snapshot.approved_at}</div>
                  </div>
                  <button
                    type="button"
                    data-testid={`r10-btn-copy-draft-${rev.snapshot.snapshot_id}`}
                    onClick={() => {
                      const res = createRevisedDraftFromHistoricalRevision(rev.snapshot);
                      setStatusBanner(
                        res.ok
                          ? { ok: true, text: bn ? 'নতুন ড্রাফট ডায়েট চার্টে তৈরি হয়েছে।' : 'New revised draft loaded in Diet Chart.' }
                          : { ok: false, text: res.error || 'Error creating revised draft.' }
                      );
                      if (res.ok) setActiveTab('diet');
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                  >
                    {bn ? 'নতুন ড্রাফট তৈরি' : 'Create Revised Draft'}
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="p-4 rounded-xl border border-border bg-card space-y-3" data-testid="r10-patient-progress-preview">
            <div className="flex justify-between items-center">
              <h4 className="text-sm font-bold">{bn ? 'রোগীর প্রগ্রেস রিপোর্ট (U21 নিরাপদ)' : 'Patient Progress Report (U21 Safe)'}</h4>
              <span
                data-testid="r10-progress-release-badge"
                className={`text-[11px] px-2 py-0.5 rounded font-bold ${
                  reports.patientReport.is_approved
                    ? 'bg-emerald-500/15 text-emerald-700'
                    : 'bg-amber-500/15 text-amber-700'
                }`}
              >
                {reports.patientReport.release_status}
              </span>
            </div>
            <div className="space-y-2 text-xs">
              <input
                type="text"
                data-testid="r10-input-decision-note"
                value={clinicianDecisionNote}
                onChange={e => setClinicianDecisionNote(e.target.value)}
                placeholder={bn ? 'চিকিৎসকের চূড়ান্ত সিদ্ধান্ত নোট' : 'Clinician follow-up decision note'}
                className="w-full px-2.5 py-1.5 rounded border border-border bg-background"
              />
              <textarea
                data-testid="r10-input-approved-next-steps"
                value={clinicianNextStepsInput}
                onChange={e => setClinicianNextStepsInput(e.target.value)}
                placeholder={bn ? 'অনুমোদিত পরবর্তী নির্দেশনা (প্রতি লাইনে একটি)' : 'Clinician-approved next steps for patient (one per line)...'}
                rows={2}
                className="w-full px-2.5 py-1.5 rounded border border-border bg-background"
              />
              <button
                type="button"
                data-testid="r10-btn-authorize-progress-report"
                onClick={handleAuthorizeProgressReport}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                {bn ? 'রোগীর প্রগ্রেস রিপোর্ট অনুমোদন করুন' : 'Authorize Patient Progress Report'}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {bn ? reports.patientReport.monitoring_instructions_bn : reports.patientReport.monitoring_instructions_en}
            </p>
            <ul className="list-disc list-inside text-xs space-y-1">
              {(bn ? reports.patientReport.approved_next_steps_bn : reports.patientReport.approved_next_steps_en).map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};
