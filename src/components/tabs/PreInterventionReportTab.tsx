'use client';

import React, { useMemo } from 'react';
import { usePractice } from '@/context/PracticeContext';
import { FunctionalNutritionReport } from '@/components/p2/FunctionalNutritionReport';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '@/engine/r5InsulinEngine';
import { resolveUnifiedPatientMedications } from '@/engine/canonicalMedicationReconciliation';
import {
  FileText,
  Printer,
  ShieldAlert,
  CheckCircle2,
  ArrowRight,
  Stethoscope,
  Pill,
  AlertTriangle,
  Sparkles,
  FlaskConical
} from 'lucide-react';

/**
 * Dedicated Clinician-Facing Pre-Intervention Clinical Report Workspace (W07).
 *
 * Strictly positioned AFTER 14-Domain Functional Assessment, Labs, Medications &
 * Systems Intelligence and BEFORE Nutrition Prescription (`diet` tab).
 *
 * STRICT BOUNDARY: Never includes the 7-day Diet Chart, patient meal table,
 * recipe steps, or unproven draft patient-facing diagnoses.
 */
export const PreInterventionReportTab: React.FC = () => {
  const {
    patient,
    language,
    p2AnalysisResult,
    executeP2Analysis,
    approveP2Analysis,
    r5Medications,
    r5NutritionContract,
    setActiveTab,
    clinicalSafetyEvaluation
  } = usePractice();

  const bn = language === 'bn';

  const unifiedMeds = useMemo(
    () => resolveUnifiedPatientMedications(patient, r5Medications),
    [patient, r5Medications]
  );
  const insulinCtx = useMemo(
    () => analyzeInsulinRegimen(unifiedMeds.active_records),
    [unifiedMeds.active_records]
  );
  const diabetesRisk = useMemo(
    () => analyzeCombinedDiabetesMedications(unifiedMeds.active_records),
    [unifiedMeds.active_records]
  );

  const handlePrintClinicalReferral = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  return (
    <div data-testid="pre-intervention-report-workspace" className="space-y-6 pb-12 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="bg-card border border-border rounded-2xl p-5 shadow-subtle flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center shrink-0">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold text-base text-foreground tracking-tight">
                {bn ? 'প্রাক-হস্তক্ষেপ ক্লিনিক্যাল মূল্যায়ন প্রতিবেদন' : 'Pre-Intervention Clinical Report (Clinician Evaluation)'}
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                {bn ? 'ডায়েট প্রেসক্রিপশনের পূর্ববর্তী ধাপ' : 'Pre-Prescription Clinical Dossier'}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
              {bn
                ? '১৪-ডোমেন অ্যাসেসমেন্ট, ল্যাবরেটরি বায়োমার্কার, ওষুধ ও সিস্টেমস ইন্টেলিজেন্সের সারসংক্ষেপ। এই প্রতিবেদনে কোনো ৭-দিনের ডায়েট চার্ট অন্তর্ভুক্ত থাকে না।'
                : 'Clinician evaluation, referral, and audit summary covering intake, allergies, reconciled medications, laboratory biomarkers, 7-domain functional matrix, and prioritized hypotheses — strictly prior to Diet Prescription.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handlePrintClinicalReferral}
            className="px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-secondary text-xs font-semibold flex items-center gap-1.5 text-foreground"
          >
            <Printer className="h-4 w-4 text-muted-foreground" />
            <span>{bn ? 'প্রিন্ট / রেফারেল কপি' : 'Print Clinical Dossier'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-proceed-to-diet-from-pre-report"
            onClick={() => setActiveTab('diet')}
            className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold flex items-center gap-1.5 shadow-subtle"
          >
            <span>{bn ? 'ডায়েট প্রেসক্রিপশনে যান' : 'Proceed to Diet Prescription'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Clinical Medication, Insulin & Timing Buffer Pre-Intervention Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Pill className="h-4 w-4 text-primary" />
              <span>{bn ? 'ওষুধ, ইনসুলিন ও ডায়াবেটিস ফার্মাকোথেরাপি সারসংক্ষেপ' : 'Reconciled Medication & Insulin Intelligence'}</span>
            </h3>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              unifiedMeds.unverified_count === 0 && unifiedMeds.missing_reconciliation_items.length === 0
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}>
              {unifiedMeds.active_records.length} {bn ? 'সক্রিয় ওষুধ' : 'Active'} • {unifiedMeds.unverified_count} {bn ? 'অযাচাইকৃত' : 'Unverified'}
            </span>
          </div>

          {unifiedMeds.active_records.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {patient.medication_reconciliation?.verified_no_medications
                ? (bn ? 'কোনো সক্রিয় ওষুধ নেই (যাচাইকৃত)।' : 'Verified no active current medications.')
                : (bn ? 'কোনো ওষুধ নথিভুক্ত নেই — মূল্যায়নে যাচাই করুন।' : 'No active medications documented — reconcile before prescription release.')}
            </p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {unifiedMeds.active_records.map(med => (
                <div key={med.id} className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-secondary/40 border border-border/60">
                  <div>
                    <span className="font-semibold text-foreground">
                      {med.brand_name ? `${med.brand_name} (${med.generic_name})` : med.generic_name}
                    </span>
                    {med.is_combination_product && med.active_ingredients && (
                      <span className="ml-2 text-[10px] text-indigo-600 dark:text-indigo-400">
                        [{med.active_ingredients.join(' + ')}]
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {med.prescribed_dose || 'Dose TBD'} • {(med.administration_times?.length ? med.administration_times.join(', ') : 'Timing TBD')}
                  </span>
                </div>
              ))}
            </div>
          )}

          {insulinCtx.has_insulin && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs space-y-1">
              <div className="font-bold text-rose-600 dark:text-rose-400">
                {bn ? 'ইনসুলিন রেজিমেন:' : 'Active Insulin Regimen:'} {insulinCtx.regimen_context.regimen_type.replace(/_/g, ' ')}
              </div>
              <p className="text-[11px] text-foreground">{bn ? insulinCtx.regimen_context.required_action_summary_bn : insulinCtx.regimen_context.required_action_summary_en}</p>
            </div>
          )}

          {diabetesRisk.active_classes.length > 0 && diabetesRisk.guidance_en.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] space-y-1">
              <div className="font-bold text-amber-700 dark:text-amber-300">
                {bn ? 'গ্লাইসেমিক ওষুধের সতর্কতা' : 'Diabetes Pharmacotherapy Coordination'} ({diabetesRisk.hypoglycemia_risk_tier.toUpperCase()} Risk)
              </div>
              {(bn ? diabetesRisk.guidance_bn : diabetesRisk.guidance_en).map((g, i) => (
                <div key={i} className="text-foreground/90">• {g}</div>
              ))}
            </div>
          )}
        </div>

        {/* Safety Alerts, Lab Escalation & Timing Buffers */}
        <div className="bg-card border border-border rounded-2xl p-4 space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <FlaskConical className="h-4 w-4 text-primary" />
            <span>{bn ? 'প্রাক-হস্তক্ষেপ নিরাপত্তা গেট ও টাইমিং বাফার' : 'Pre-Intervention Safety Boundaries & Timing Buffers'}</span>
          </h3>

          {r5NutritionContract?.acute_escalation?.required && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">{bn ? 'জরুরি ক্লিনিক্যাল সতর্কতা' : 'Urgent Lab / Clinical Escalation Required'}</div>
                <p>{bn ? r5NutritionContract.acute_escalation.message_bn : r5NutritionContract.acute_escalation.message_en}</p>
              </div>
            </div>
          )}

          {clinicalSafetyEvaluation?.hardStops && clinicalSafetyEvaluation.hardStops.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs space-y-1">
              <div className="font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" />
                <span>{bn ? 'অমীমাংসিত নিরাপত্তা হার্ড স্টপ' : 'Active Clinical Hard Stops'}</span>
              </div>
              {clinicalSafetyEvaluation.hardStops.map((hs, idx) => (
                <div key={idx} className="text-[11px] text-foreground">• {bn ? hs.title_bn : hs.title_en}</div>
              ))}
            </div>
          )}

          {(r5NutritionContract?.meal_schedule_rules?.timing_buffers || []).length > 0 ? (
            <div className="space-y-1.5">
              {r5NutritionContract!.meal_schedule_rules.timing_buffers.map((tb, idx) => (
                <div key={tb.id || idx} className="px-3 py-2 rounded-lg bg-secondary/40 border border-border/60 text-xs">
                  <div className="font-semibold text-foreground">{tb.trigger_event.replace(/_/g, ' ')} ({tb.buffer_hours}h buffer)</div>
                  <div className="text-[11px] text-muted-foreground">{bn && tb.description_bn ? tb.description_bn : tb.description}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {bn ? 'কোনো বিশেষ ওষুধ-খাদ্য সময়ের ব্যবধান ট্রিগার হয়নি।' : 'No specialized medication-meal timing buffers triggered.'}
            </p>
          )}
        </div>
      </div>

      {/* Authoritative P2 Pre-Intervention Clinical Assessment & Sign-off (Zero Diet Chart inside!) */}
      {p2AnalysisResult ? (
        <FunctionalNutritionReport
          report={p2AnalysisResult.report}
          analysis={p2AnalysisResult}
          patient={patient}
          lang={language}
          onApprove={(clinicianId, notes) => approveP2Analysis(clinicianId, notes, p2AnalysisResult.visitId)}
        />
      ) : (
        <div className="bg-card border border-border rounded-2xl p-8 text-center space-y-4 shadow-subtle max-w-2xl mx-auto">
          <Sparkles className="h-10 w-10 text-primary mx-auto" />
          <div className="space-y-1.5">
            <h3 className="font-bold text-base text-foreground">
              {bn ? 'ক্লিনিক্যাল ইন্টেলিজেন্স ও প্রাক-হস্তক্ষেপ বিশ্লেষণ এখনো চালানো হয়নি' : 'Clinical Intelligence Analysis Not Yet Run for This Visit'}
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {bn
                ? '১৪-ডোমেন অ্যাসেসমেন্ট, বায়োমার্কার ও রুট-কজ হাইপোথিসিস বিশ্লেষণ চালিয়ে পূর্ণাঙ্গ প্রাক-হস্তক্ষেপ প্রতিবেদন তৈরি করুন।'
                : 'Run the deterministic Clinical Intelligence engine on this visit’s 14-domain assessment, verified labs, and medications to generate the full Pre-Intervention Clinical Report.'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              data-testid="btn-generate-pre-intervention-report"
              onClick={() => executeP2Analysis()}
              className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold flex items-center gap-1.5 shadow-subtle"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{bn ? 'প্রাক-হস্তক্ষেপ বিশ্লেষণ তৈরি করুন' : 'Run Clinical Intelligence & Generate Report'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('clinical_intelligence')}
              className="px-4 py-2.5 rounded-xl border border-border bg-secondary hover:bg-secondary/80 text-xs font-semibold text-foreground"
            >
              {bn ? 'হাইপোথিসিস এক্সপ্লোরারে যান' : 'Open Clinical Intelligence Workspace'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
