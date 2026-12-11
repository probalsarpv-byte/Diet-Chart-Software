'use client';

import React from 'react';
import { usePractice } from '@/context/PracticeContext';
import { useAssessment } from '@/context/AssessmentContext';
import { ASSESSMENT_STEPS, AssessmentStepId } from '@/types/assessment';
import { HOSPITAL_MODE_LABELS } from '@/engine/questionEngine';
import {
  CheckCircle2,
  AlertCircle,
  Zap,
  BookOpen,
  ShieldCheck,
  ShieldAlert,
  ChevronRight
} from 'lucide-react';

export const AssessmentLeftSidebar: React.FC = () => {
  const { language } = usePractice();
  const bn = language === 'bn';
  const {
    currentStep,
    setCurrentStep,
    mode,
    setMode,
    completionPercentage,
    totalAnsweredCount,
    completionStatus
  } = useAssessment();

  return (
    <div className="ui02-step-rail w-full min-w-0 space-y-4">
      {/* Mode Switcher */}
      <div className="bg-card border border-border rounded-2xl p-3.5 shadow-subtle space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            {bn ? 'অ্যাসেসমেন্ট মোড' : 'Assessment Mode'}
          </span>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
            {HOSPITAL_MODE_LABELS[mode][bn ? 'bn' : 'en']}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-1.5 p-1 bg-secondary rounded-xl">
          <button
            type="button"
            onClick={() => setMode('quick')}
            aria-pressed={mode === 'quick'}
            className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-all ${
              mode === 'quick'
                ? 'bg-card text-foreground shadow-subtle font-bold'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Zap className="h-3.5 w-3.5 text-amber-500" />
            <span>{bn ? 'দ্রুত মূল্যায়ন' : 'Rapid assessment'}</span>
          </button>

          <button type="button" onClick={() => setMode('standard')} aria-pressed={mode === 'standard'}
            className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-all ${mode === 'standard' ? 'bg-card text-foreground shadow-subtle font-bold' : 'text-muted-foreground hover:text-foreground'}`}>
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            <span>{bn ? 'নিয়মিত মূল্যায়ন' : 'Standard assessment'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('comprehensive')}
            aria-pressed={mode === 'comprehensive'}
            className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-all ${
              mode === 'comprehensive'
                ? 'bg-card text-foreground shadow-subtle font-bold'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 text-primary" />
            <span>{bn ? 'পূর্ণাঙ্গ মূল্যায়ন' : 'Comprehensive assessment'}</span>
          </button>
        </div>

        <p className="text-[11px] text-muted-foreground leading-relaxed">
          {mode === 'quick' || mode === 'followup'
            ? (bn ? 'দ্রুত সাক্ষাৎ: গুরুত্বপূর্ণ প্রশ্ন ও প্রযোজ্য রোগভিত্তিক মূল্যায়ন।' : 'Focused screening plus applicable specialty questions.')
            : mode === 'standard'
              ? (bn ? 'নিয়মিত সাক্ষাৎ: গুরুত্বপূর্ণ ও সাধারণ পুষ্টি প্রশ্ন, প্রয়োজনমতো অতিরিক্ত প্রশ্ন।' : 'Routine consultation: screening and common nutrition questions, with adaptive follow-up.')
              : (bn ? 'সব প্রযোজ্য প্রশ্নসহ গভীর পুষ্টি মূল্যায়ন।' : 'All applicable questions for an in-depth assessment.')}
        </p>
      </div>

      {/* Progress & Safety Banner */}
      <div className="bg-card border border-border rounded-2xl p-3.5 shadow-subtle space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">
            {bn ? 'দৃশ্যমান পুষ্টি প্রশ্নের অগ্রগতি' : 'Visible functional question progress'}
          </span>
          <span className="font-bold text-primary tabular-numbers">{completionPercentage}%</span>
        </div>

        <div className="w-full bg-secondary rounded-full h-2 overflow-hidden" role="progressbar" aria-label={bn ? 'অ্যাসেসমেন্ট অগ্রগতি' : 'Assessment progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={completionPercentage}>
          <div
            className="bg-primary h-2 rounded-full transition-all duration-300"
            style={{ width: `${completionPercentage}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1">
          <span className="tabular-numbers">{bn ? `মোট উত্তর: ${totalAnsweredCount} টি` : `Total answered: ${totalAnsweredCount}`}</span>
          {completionStatus.clinical_safety_completed ? (
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5" />
              {bn ? 'নিরাপত্তা সম্পন্ন' : 'Safety Complete'}
            </span>
          ) : (
            <span className="text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
              <ShieldAlert className="h-3.5 w-3.5" />
              {bn ? 'নিরাপত্তা বাকি' : 'Safety Pending'}
            </span>
          )}
        </div>
      </div>

      {/* Step Navigation List */}
      <div className="bg-card border border-border rounded-2xl p-2.5 shadow-subtle space-y-1">
        <div className="px-2 py-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          {bn ? 'অ্যাসেসমেন্ট ধাপসমূহ (১-১১)' : 'Assessment Steps (1-11)'}
        </div>

        <div className="ui02-step-buttons">
        {ASSESSMENT_STEPS.map((step) => {
          const isActive = currentStep === step.id;
          return (
            <button
              key={step.id}
              data-testid={`assessment-step-nav-${step.id}`}
              aria-current={isActive ? 'step' : undefined}
              type="button"
              onClick={() => setCurrentStep(step.id)}
              className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-medium transition-all ${
                isActive
                  ? 'bg-primary text-primary-foreground font-bold shadow-subtle'
                  : 'text-foreground hover:bg-secondary'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${
                    isActive
                      ? 'bg-primary-foreground text-primary'
                      : 'bg-secondary text-muted-foreground'
                  }`}
                >
                  {step.stepNumber}
                </span>
                <span className="ui02-step-label">{bn ? step.label_bn : step.label_en}</span>
              </div>
              <ChevronRight
                className={`h-3.5 w-3.5 flex-shrink-0 ${
                  isActive ? 'text-primary-foreground' : 'text-muted-foreground'
                }`}
              />
            </button>
          );
        })}
        </div>
        <a className="ui02-step-jump" href="#ui02-active-step">{bn ? 'বর্তমান প্রশ্নে যান' : 'Go to current questions'}</a>
      </div>
    </div>
  );
};
