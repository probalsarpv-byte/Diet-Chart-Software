'use client';

import React from 'react';
import { usePractice } from '@/context/PracticeContext';
import {
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Clock,
  ArrowRight,
  Lock
} from 'lucide-react';
import { WorkflowStageStatus } from '@/engine/r91/workflowOrchestrator';

const STATUS_BADGE_MAP: Record<
  WorkflowStageStatus,
  { label_en: string; label_bn: string; classes: string }
> = {
  not_started: {
    label_en: 'Not Started',
    label_bn: 'শুরু হয়নি',
    classes: 'bg-secondary text-muted-foreground border-border'
  },
  in_progress: {
    label_en: 'In Progress',
    label_bn: 'চলমান',
    classes: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
  },
  awaiting_verification: {
    label_en: 'Awaiting Sign-off',
    label_bn: 'অনুমোদন অপেক্ষমাণ',
    classes: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
  },
  needs_review: {
    label_en: 'Needs Review',
    label_bn: 'পর্যালোচনা প্রয়োজন',
    classes: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
  },
  approved: {
    label_en: 'Approved',
    label_bn: 'অনুমোদিত',
    classes: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
  },
  released: {
    label_en: 'Released',
    label_bn: 'প্রকাশিত',
    classes: 'bg-emerald-600 text-white border-emerald-700'
  },
  blocked: {
    label_en: 'Blocked',
    label_bn: 'বাধাপ্রাপ্ত',
    classes: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30'
  }
};

const CONSULTATION_TABS = new Set([
  'assessment',
  'systems_intelligence',
  'clinical_intelligence',
  'pre_intervention_report',
  'diet',
  'protocol_studio',
  'precision_affordability',
  'report',
  'followup',
  'intake',
  'conditions',
  'dni'
]);

export const ClinicalWorkflowBanner: React.FC = () => {
  const { activeTab, setActiveTab, language, workflowOrchestrator } = usePractice();
  const bn = language === 'bn';

  if (!CONSULTATION_TABS.has(activeTab)) {
    return null;
  }

  const nextStage = workflowOrchestrator.current_recommended_stage;

  return (
    <div
      data-testid="clinical-workflow-orchestrator-banner"
      className="ui05-workflow bg-card border-b border-border px-4 lg:px-8 py-2.5 no-print"
    >
      <div className="w-full flex flex-col gap-2">
        {/* Top Row: Stage Pills */}
        <div className="ui05-workflow-stages flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label={bn ? 'কনসালটেশনের ধাপ' : 'Consultation stages'}>
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1 shrink-0">
            {bn ? `কনসালটেশন (${workflowOrchestrator.overall_progress_pct}%)` : `Consultation (${workflowOrchestrator.overall_progress_pct}%)`}
          </span>
          {workflowOrchestrator.stages.map(stage => {
            const isCurrent = activeTab === stage.tab_id;
            const badge = STATUS_BADGE_MAP[stage.status];
            return (
              <button
                key={stage.stage_id}
                type="button"
                data-testid={`workflow-pill-${stage.stage_id}`}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`${bn ? stage.title_bn : stage.title_en} — ${bn ? badge.label_bn : badge.label_en}`}
                onClick={() => setActiveTab(stage.tab_id as any)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition shrink-0 ${
                  isCurrent
                    ? 'bg-primary text-primary-foreground border-primary shadow-2xs'
                    : badge.classes + ' hover:opacity-90'
                }`}
                title={stage.missing_inputs_en[0] || stage.title_en}
              >
                <span className="font-mono text-[10px]">{stage.order}.</span>
                <span>{bn ? stage.title_bn : stage.title_en}</span>
                {stage.status === 'approved' || stage.status === 'released' ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                ) : stage.status === 'blocked' ? (
                  <Lock className="h-3 w-3 shrink-0" />
                ) : stage.status === 'needs_review' || stage.status === 'awaiting_verification' ? (
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                ) : (
                  <Clock className="h-3 w-3 shrink-0 opacity-60" />
                )}
              </button>
            );
          })}
        </div>

        {/* Bottom Row: Live Recommended Next Action & Stale / Blocking Callout */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {workflowOrchestrator.has_blocking_safety_issue && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>{bn ? workflowOrchestrator.blocking_reasons_bn[0] : workflowOrchestrator.blocking_reasons_en[0]}</span>
              </span>
            )}
            {!workflowOrchestrator.has_blocking_safety_issue &&
              workflowOrchestrator.downstream_stale_warnings_en.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{bn ? workflowOrchestrator.downstream_stale_warnings_bn[0] : workflowOrchestrator.downstream_stale_warnings_en[0]}</span>
                </span>
              )}
            {!workflowOrchestrator.has_blocking_safety_issue &&
              workflowOrchestrator.downstream_stale_warnings_en.length === 0 && (
                <span className="text-muted-foreground">
                  {bn ? 'পরবর্তী ধাপ:' : 'Next recommended action:'}{' '}
                  <strong className="text-foreground">
                    {bn ? workflowOrchestrator.next_action_bn : workflowOrchestrator.next_action_en}
                  </strong>
                </span>
              )}
          </div>

          {nextStage.tab_id !== activeTab && (
            <button
              type="button"
              data-testid="workflow-next-action-cta"
              onClick={() => setActiveTab(nextStage.tab_id as any)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary font-bold transition shrink-0"
            >
              <span>{bn ? nextStage.title_bn : nextStage.title_en}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
