'use client';

import React, { useMemo, useState } from 'react';
import { usePractice, getDhakaTodayDateString } from '@/context/PracticeContext';
import {
  FollowUpQuestionnaireMode,
  LongitudinalObservation,
  NutritionInterventionExposure,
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
  createFollowUpQuestionnaireDraft,
  finalizeFollowUpQuestionnaire,
  recordQuestionnaireAnswer,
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Observation & Exposure entry state
  const [obsWeight, setObsWeight] = useState<string>('');
  const [obsFastingGlu, setObsFastingGlu] = useState<string>('');
  const [obsDietAdh, setObsDietAdh] = useState<string>('80');
  const [obsMedAdh, setObsMedAdh] = useState<string>('90');
  const [obsBarriers, setObsBarriers] = useState<string>('');
  const [epTemplate, setEpTemplate] = useState<NonNullable<TherapeuticEpisodeRecord['template_category']>>('metabolic_nutrition');
  const [epNextPhase, setEpNextPhase] = useState<TherapeuticPhaseType>('therapeutic_progression');
  const [epJustification, setEpJustification] = useState<string>('');
  const [resRationale, setResRationale] = useState<string>('');

  const activeQuestionnaire = useMemo(() => {
    const existing = r10LongitudinalRecord.questionnaires.find(q => q.visit_id === activeVisitId);
    return existing || null;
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
      comparisonMode: 'baseline',
      latestExposure,
    });
  }, [patient, r10LongitudinalRecord, activeVisitId, latestExposure]);

  const reassessmentEval = useMemo(() => {
    return evaluateSmartReassessmentTriggers({
      patient,
      visitId: activeVisitId,
      longitudinalRecord: r10LongitudinalRecord,
      questionnaire: activeQuestionnaire,
      responseRecord,
      exposure: latestExposure,
      weeklyDietPlan,
      previousFindings: r10LongitudinalRecord.reassessment_findings,
    });
  }, [patient, activeVisitId, r10LongitudinalRecord, activeQuestionnaire, responseRecord, latestExposure, weeklyDietPlan]);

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

  const reports = useMemo(() => {
    return buildR10FollowUpReports({
      patient,
      summary: clinicalSummary,
      approvedBy: currentClinician?.name,
      clinicianApprovedNextStepsEn: ['Continue monitored protocol and record observations before next visit.'],
      clinicianApprovedNextStepsBn: ['পরবর্তী ভিজিটের আগে পর্যবেক্ষণ ও খাদ্যাভ্যাস নিয়মিত নোট করুন।'],
    });
  }, [patient, clinicalSummary, currentClinician?.name]);

  const handleStartQuestionnaire = () => {
    const prevQ = r10LongitudinalRecord.questionnaires[r10LongitudinalRecord.questionnaires.length - 1] || null;
    const draft = createFollowUpQuestionnaireDraft({
      patient,
      visitId: activeVisitId,
      mode: qMode,
      longitudinalRecord: r10LongitudinalRecord,
      previousQuestionnaire: prevQ,
    });
    const nextRec = {
      ...r10LongitudinalRecord,
      questionnaires: [...r10LongitudinalRecord.questionnaires.filter(q => q.visit_id !== activeVisitId), draft],
    };
    saveR10LongitudinalRecord(nextRec);
    setStatusMsg(bn ? 'অ্যাডাপ্টিভ ফলো-আপ প্রশ্নাবলি তৈরি হয়েছে।' : 'Adaptive follow-up questionnaire initialized.');
  };

  const handleAnswerChange = (questionId: string, val: string | number | boolean | null, status: 'answered' | 'unknown' | 'not_applicable') => {
    if (!activeQuestionnaire) return;
    const updatedQ = recordQuestionnaireAnswer(activeQuestionnaire, {
      question_id: questionId,
      value: val,
      answer_status: status,
      answered_at: new Date().toISOString(),
      answered_by: clinicianId,
    });
    const nextRec = {
      ...r10LongitudinalRecord,
      questionnaires: r10LongitudinalRecord.questionnaires.map(q =>
        q.record_id === updatedQ.record_id ? updatedQ : q
      ),
    };
    saveR10LongitudinalRecord(nextRec);
  };

  const handleFinalizeQuestionnaire = () => {
    if (!activeQuestionnaire) return;
    const res = finalizeFollowUpQuestionnaire(activeQuestionnaire, clinicianId);
    if (!res.ok) {
      setStatusMsg(
        bn
          ? `আবশ্যিক প্রশ্ন বাকি রয়েছে: ${res.missingRequiredIds.join(', ')}`
          : `Required questions incomplete: ${res.missingRequiredIds.join(', ')}`
      );
      return;
    }
    const nextRec = {
      ...r10LongitudinalRecord,
      questionnaires: r10LongitudinalRecord.questionnaires.map(q =>
        q.record_id === res.record.record_id ? res.record : q
      ),
    };
    saveR10LongitudinalRecord(nextRec);
    setStatusMsg(bn ? 'ফলো-আপ প্রশ্নাবলি চূড়ান্তভাবে সংরক্ষিত হয়েছে।' : 'Follow-up questionnaire finalized.');
  };

  const handleSaveObservationsAndExposure = () => {
    const link = resolveHistoricalPrescriptionLink(
      safeStorage as FinalApprovalStorageAdapter,
      patient.id,
      activeVisitId,
      today
    ) || undefined;

    const newObs: LongitudinalObservation[] = [];
    if (obsWeight.trim() !== '' && Number.isFinite(Number(obsWeight))) {
      newObs.push(
        createProvenanceObservation({
          observation_id: `obs_wt_${activeVisitId}_${Date.now()}`,
          patient_id: patient.id,
          visit_id: activeVisitId,
          domain: 'anthropometry',
          metric_key: 'weight_kg',
          label_en: 'Body Weight',
          label_bn: 'শরীরের ওজন',
          value: Number(obsWeight),
          unit: 'kg',
          observation_date: today,
          source: 'clinician_measured',
          author_identity: clinicianId,
          prescription_link: link,
          clinical_domain_id: 2,
        })
      );
    }
    if (obsFastingGlu.trim() !== '' && Number.isFinite(Number(obsFastingGlu))) {
      newObs.push(
        createProvenanceObservation({
          observation_id: `obs_fbg_${activeVisitId}_${Date.now()}`,
          patient_id: patient.id,
          visit_id: activeVisitId,
          domain: 'metabolic_glycemic',
          metric_key: 'fasting_glucose',
          label_en: 'Fasting Blood Glucose',
          label_bn: 'খালি পেটে রক্তের শর্করা',
          value: Number(obsFastingGlu),
          unit: 'mg/dL',
          observation_date: today,
          source: 'laboratory_reported',
          author_identity: clinicianId,
          prescription_link: link,
          clinical_domain_id: 3,
        })
      );
    }

    const exposure: NutritionInterventionExposure = {
      exposure_id: `exp_${activeVisitId}_${Date.now()}`,
      patient_id: patient.id,
      visit_id: activeVisitId,
      period_start: r10LongitudinalRecord.baseline_date || today,
      period_end: today,
      prescription_link: link,
      prescribed_diet_summary: weeklyDietPlan?.plan_id || 'Active Clinical Diet Plan',
      diet_adherence_pct: obsDietAdh.trim() !== '' ? Number(obsDietAdh) : null,
      prescribed_medications: (patient.medication_records || []).map(m => ({
        generic_name: m.generic_name || m.brand_name || 'Medication',
        prescribed_dose: m.prescribed_dose,
        frequency: m.frequency,
      })),
      medication_adherence_pct: obsMedAdh.trim() !== '' ? Number(obsMedAdh) : null,
      prescribed_supplements: [],
      practical_barriers: obsBarriers.trim() ? [obsBarriers.trim()] : [],
      source: 'clinician_measured',
      recorded_at: new Date().toISOString(),
    };

    let nextRec: LongitudinalPatientRecord = {
      ...r10LongitudinalRecord,
      baseline_established: r10LongitudinalRecord.baseline_established || newObs.length > 0,
      baseline_visit_id: r10LongitudinalRecord.baseline_visit_id || activeVisitId,
      baseline_date: r10LongitudinalRecord.baseline_date || today,
      observations: [...r10LongitudinalRecord.observations, ...newObs],
      exposures: [...r10LongitudinalRecord.exposures.filter(e => e.visit_id !== activeVisitId), exposure],
    };

    nextRec = upsertFollowUpVisitRecord(nextRec, {
      visit_id: activeVisitId,
      patient_id: patient.id,
      visit_date: today,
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
      observation_date: today,
      recorded_at: new Date().toISOString(),
      source: 'clinician_measured',
      verification_status: 'verified',
      title_en: 'Follow-up Observation & Exposure Recorded',
      title_bn: 'ফলো-আপ পর্যবেক্ষণ ও ডায়েট অনুসরণ সংরক্ষিত',
      summary_en: `${newObs.length} observation(s); diet adherence ${exposure.diet_adherence_pct ?? 'unknown'}%.`,
      summary_bn: `${newObs.length}টি পর্যবেক্ষণ; ডায়েট অনুসরণ ${exposure.diet_adherence_pct ?? 'অজানা'}%।`,
      author_identity: clinicianId,
    });

    const saved = saveR10LongitudinalRecord(nextRec);
    setStatusMsg(saved.ok ? (bn ? 'পর্যবেক্ষণ ও এক্সপোজার সংরক্ষিত হয়েছে।' : 'Observations and exposure saved.') : (saved.error || 'Save error'));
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
    saveR10LongitudinalRecord({
      ...r10LongitudinalRecord,
      therapeutic_episodes: [...r10LongitudinalRecord.therapeutic_episodes, ep],
    });
    setStatusMsg(bn ? 'নতুন থেরাপিউটিক এপিসোড তৈরি হয়েছে।' : 'Therapeutic episode initialized.');
  };

  const handleAuthorizePhaseChange = (episode: TherapeuticEpisodeRecord) => {
    const res = authorizePhaseTransition({
      episode,
      newPhase: epNextPhase,
      justification: epJustification || 'Clinician follow-up phase authorization',
      clinicianId,
    });
    if (!res.ok) {
      setStatusMsg(res.error || 'Phase transition failed.');
      return;
    }
    saveR10LongitudinalRecord({
      ...r10LongitudinalRecord,
      therapeutic_episodes: r10LongitudinalRecord.therapeutic_episodes.map(e =>
        e.episode_id === episode.episode_id ? res.episode : e
      ),
    });
    setEpJustification('');
    setStatusMsg(bn ? 'ফেজ পরিবর্তন অনুমোদিত হয়েছে।' : 'Phase transition authorized.');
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

      {statusMsg && (
        <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 font-medium" data-testid="r10-status-banner">
          {statusMsg}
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
              {reassessmentEval.findings.filter(f => f.resolution_status === 'unresolved').length}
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
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              type="number"
              data-testid="r10-input-weight"
              value={obsWeight}
              onChange={e => setObsWeight(e.target.value)}
              placeholder={bn ? 'ওজন (কেজি)' : 'Weight (kg)'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
            <input
              type="number"
              data-testid="r10-input-fbg"
              value={obsFastingGlu}
              onChange={e => setObsFastingGlu(e.target.value)}
              placeholder={bn ? 'ফাস্টিং গ্লুকোজ (mg/dL)' : 'Fasting Glucose (mg/dL)'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
            <input
              type="number"
              data-testid="r10-input-diet-adh"
              value={obsDietAdh}
              onChange={e => setObsDietAdh(e.target.value)}
              placeholder={bn ? 'ডায়েট অনুসরণ (%)' : 'Diet Adherence (%)'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
            <input
              type="number"
              data-testid="r10-input-med-adh"
              value={obsMedAdh}
              onChange={e => setObsMedAdh(e.target.value)}
              placeholder={bn ? 'ওষুধ অনুসরণ (%)' : 'Med Adherence (%)'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
            <input
              type="text"
              value={obsBarriers}
              onChange={e => setObsBarriers(e.target.value)}
              placeholder={bn ? 'বাস্তবায়নের বাধা' : 'Practical barriers'}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
            />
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
                  <th className="py-2">{bn ? 'বেসলাইন' : 'Baseline'}</th>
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
              value={resRationale}
              onChange={e => setResRationale(e.target.value)}
              placeholder={bn ? 'রিভিউ রেজোলিউশন মন্তব্য' : 'Resolution rationale for overridable findings'}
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
                        rationale: resRationale || 'Reviewed by clinician during follow-up',
                        clinicianId,
                      });
                      if (resolved.ok) {
                        saveR10LongitudinalRecord({
                          ...r10LongitudinalRecord,
                          reassessment_findings: [
                            ...r10LongitudinalRecord.reassessment_findings.filter(x => x.trigger_id !== f.trigger_id),
                            resolved.finding,
                          ],
                        });
                      }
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
              unresolvedFindings: reassessmentEval.findings.filter(f => f.resolution_status === 'unresolved'),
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
                    value={epJustification}
                    onChange={e => setEpJustification(e.target.value)}
                    placeholder={bn ? 'ক্লিনিক্যাল কারণ' : 'Clinical justification'}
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
                      setStatusMsg(res.ok ? (bn ? 'নতুন ড্রাফট ডায়েট চার্টে তৈরি হয়েছে।' : 'New revised draft loaded in Diet Chart.') : (res.error || 'Error'));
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
          <div className="p-4 rounded-xl border border-border bg-card space-y-2" data-testid="r10-patient-progress-preview">
            <h4 className="text-sm font-bold">{bn ? 'রোগীর প্রগ্রেস রিপোর্ট (U21 নিরাপদ)' : 'Patient Progress Report (U21 Safe)'}</h4>
            <p className="text-xs text-muted-foreground">
              {bn ? reports.patientReport.monitoring_instructions_bn : reports.patientReport.monitoring_instructions_en}
            </p>
            <ul className="list-disc list-inside text-xs space-y-1">
              {(bn ? reports.patientReport.progress_highlights_bn : reports.patientReport.progress_highlights_en).map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};
