'use client';

import React, { useState } from 'react';
import { usePractice } from '@/context/PracticeContext';
import { 
  Sparkles, 
  Activity, 
  Moon, 
  Droplet, 
  Pill, 
  Clock, 
  ShieldCheck, 
  ShieldAlert, 
  AlertTriangle, 
  Save, 
  RotateCcw, 
  FileCheck, 
  FilePlus,
  Lock,
  Layers
} from 'lucide-react';
import { OverviewSection } from './OverviewSection';
import { LifestyleSection } from './LifestyleSection';
import { ExerciseSection } from './ExerciseSection';
import { SleepSection } from './SleepSection';
import { HydrationSection } from './HydrationSection';
import { SupplementsSection } from './SupplementsSection';
import { MedicationTimingSection } from './MedicationTimingSection';
import { ChronotherapySection } from './ChronotherapySection';
import { SafetyReviewSection } from './SafetyReviewSection';
import {
  recalculateProtocolSafety,
  getProtocolCandidateSuggestions
} from '@/engine/r4ProtocolStudioEngine';
import { evaluateRealTimeProtocolFeedback, ClinicalAuthoringMode } from '@/engine/r91/authoringEngine';
import { ChronotherapyTimelineItem, ProtocolSectionId } from '@/types/r4Protocol';

export type ProtocolSubTab =
  | 'overview'
  | 'lifestyle'
  | 'exercise'
  | 'sleep'
  | 'hydration'
  | 'supplements'
  | 'medications'
  | 'chronotherapy'
  | 'safety';

export const ProtocolStudioTab: React.FC = () => {
  const { 
    patient, 
    language, 
    currentClinician,
    r4Protocol,
    r4SectionWorkspaces,
    switchR4SectionAuthoringMode,
    initBlankManualR4Section,
    updateR4Protocol,
    generateR4Draft,
    createManualR4Protocol,
    markR4ReviewedNotIndicated,
    saveR4Protocol,
    approveR4Protocol,
    isR4ProtocolDirty,
    r5NutritionContract
  } = usePractice();

  const bn = language === 'bn';
  const [activeSubTab, setActiveSubTab] = useState<ProtocolSubTab>('overview');
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // If no protocol is yet loaded in state, offer immediate auto-generation
  if (!r4Protocol) {
    return (
      <div className="p-8 sm:p-12 text-center bg-card border border-border rounded-3xl max-w-xl mx-auto space-y-4 my-12 shadow-sm" data-testid="protocol-studio-root">
        <div className="h-16 w-16 rounded-2xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center mx-auto mb-2">
          <Sparkles className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-bold tracking-tight text-foreground">
          {bn ? 'প্রোটোকল স্টুডিও: কোনো সক্রিয় প্রোটোকল নেই' : 'Protocol Studio: No Active Protocol'}
        </h2>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {bn
            ? 'রোগীর ১৪-ডোমেন অ্যাসেসমেন্ট, ডিএনআই ঘাটতি এবং বর্তমান স্বাস্থ্যের ভিত্তিতে একটি স্বয়ংক্রিয় প্রেসক্রিপশন ড্রাফট তৈরি করুন অথবা নতুন ব্ল্যাঙ্ক প্রোটোকল শুরু করুন।'
            : 'Generate a personalized, rule-based clinical draft combining lifestyle, sleep, exercise, hydration, and supplements, or create a blank clinician protocol.'}
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          <button
            onClick={() => generateR4Draft()}
            className="px-5 py-2.5 rounded-xl text-xs font-bold bg-primary hover:bg-primary-hover text-primary-foreground shadow-xs flex items-center justify-center gap-2 transition-all hover:scale-[1.02]"
          >
            <Sparkles className="h-4 w-4" />
            <span>{bn ? 'স্বয়ংক্রিয় ক্লিনিক্যাল ড্রাফট তৈরি করুন' : 'Generate Auto Protocol Draft'}</span>
          </button>
          <button
            onClick={() => createManualR4Protocol()}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold border border-border hover:bg-secondary text-foreground flex items-center justify-center gap-2 transition-all"
          >
            <FilePlus className="h-4 w-4" />
            <span>{bn ? 'নতুন খালি প্রোটোকল তৈরি' : 'Create Blank Protocol'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Handle section changes with immediate safety recalculation
  const handleLifestyleChange = (lifestyle: any) => {
    const updated = recalculateProtocolSafety({ ...r4Protocol, lifestyle }, patient);
    updateR4Protocol(updated);
  };

  const handleExerciseChange = (exercise: any) => {
    const updated = recalculateProtocolSafety({ ...r4Protocol, exercise }, patient);
    updateR4Protocol(updated);
  };

  const handleSleepChange = (sleep: any) => {
    const updated = recalculateProtocolSafety({ ...r4Protocol, sleep }, patient);
    updateR4Protocol(updated);
  };

  const handleHydrationChange = (hydration: any) => {
    const updated = recalculateProtocolSafety({ ...r4Protocol, hydration }, patient);
    updateR4Protocol(updated);
  };

  const handleSupplementsChange = (supplements: any) => {
    const updated = recalculateProtocolSafety({ ...r4Protocol, supplements }, patient);
    updateR4Protocol(updated);
  };

  const handleTimelineTimeChange = (item: ChronotherapyTimelineItem, newTime: string) => {
    if (item.category === 'wake') {
      handleSleepChange({ ...r4Protocol.sleep, wake_time: newTime });
    } else if (item.category === 'sleep') {
      handleSleepChange({ ...r4Protocol.sleep, bed_time: newTime });
    } else if (item.category === 'supplement' && item.entity_id) {
      const updatedSupps = r4Protocol.supplements.map(s => 
        s.id === item.entity_id ? { ...s, administration_time: newTime } : s
      );
      handleSupplementsChange(updatedSupps);
    } else if (item.category === 'hydration' && item.entity_id) {
      const updatedEvents = r4Protocol.hydration.hydration_events.map(h => 
        h.id === item.entity_id ? { ...h, time: newTime } : h
      );
      handleHydrationChange({ ...r4Protocol.hydration, hydration_events: updatedEvents });
    }
  };

  const handleSave = async () => {
    try {
      await saveR4Protocol();
      setSaveSuccessMsg(bn ? 'প্রোটোকল সফলভাবে সংরক্ষিত হয়েছে।' : 'Protocol saved successfully.');
      setTimeout(() => setSaveSuccessMsg(null), 3000);
    } catch (err: any) {
      alert(err.message || 'Failed to save');
    }
  };

  const handleApprove = async (notes?: string) => {
    await approveR4Protocol(notes);
    setSaveSuccessMsg(bn ? 'প্রোটোকল আনুষ্ঠানিকভাবে অনুমোদিত হয়েছে।' : 'Protocol formally approved & version incremented.');
    setTimeout(() => setSaveSuccessMsg(null), 3000);
  };

  const subNavItems: Array<{ id: ProtocolSubTab; icon: any; label_bn: string; label_en: string; badge?: string | null }> = [
    { id: 'overview', icon: Layers, label_bn: 'ওভারভিউ', label_en: 'Overview' },
    { id: 'lifestyle', icon: Sparkles, label_bn: 'লাইফস্টাইল', label_en: 'Lifestyle', badge: `${r4Protocol.lifestyle.recommendations.filter(r => r.is_active).length}` },
    { id: 'exercise', icon: Activity, label_bn: 'শরীরচর্চা', label_en: 'Exercise', badge: `${r4Protocol.exercise.items.length}` },
    { id: 'sleep', icon: Moon, label_bn: 'ঘুম ও ছন্দ', label_en: 'Sleep & Rhythm' },
    { id: 'hydration', icon: Droplet, label_bn: 'হাইড্রেশন', label_en: 'Hydration' },
    { id: 'supplements', icon: Pill, label_bn: 'সাপ্লিমেন্ট', label_en: 'Supplements', badge: `${r4Protocol.supplements.length}` },
    { id: 'medications', icon: Pill, label_bn: 'ওষুধ টাইমিং', label_en: 'Med Spacing' },
    { id: 'chronotherapy', icon: Clock, label_bn: '২৪ঘণ্টা টাইমলাইন', label_en: '24h Timeline', badge: r4Protocol.safety_evaluation.timing_conflicts.length > 0 ? 'Alert' : null },
    { id: 'safety', icon: ShieldCheck, label_bn: 'সেফটি ও সাইন-অফ', label_en: 'Safety & Sign-Off', badge: r4Protocol.safety_evaluation.overall_status }
  ];

  return (
    <div className="ui04-protocol space-y-6" data-testid="protocol-studio-root">
      {/* ── Studio Header Bar ── */}
      <div className="ui04-heading bg-card border border-border rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 uppercase tracking-widest">
              {bn ? 'কেয়ার প্রটোকল' : 'Care protocols'}
            </span>
            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-secondary text-foreground">
              v{r4Protocol.version}
            </span>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
              r4Protocol.is_approved
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
            }`}>
              {r4Protocol.is_approved ? (bn ? 'অনুমোদিত' : 'Approved') : (bn ? 'ড্রাফট' : 'Draft')}
            </span>
            <span className="text-[10px] font-semibold text-muted-foreground uppercase px-2 py-0.5 rounded-md bg-secondary">
              {r4Protocol.mode.replace(/_/g, ' ')}
            </span>
            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${
              r4Protocol.safety_evaluation.overall_status === 'HARD_STOP'
                ? 'bg-rose-500 text-white'
                : r4Protocol.safety_evaluation.overall_status === 'REQUIRES_REVIEW'
                ? 'bg-amber-500 text-black'
                : 'bg-emerald-500 text-white'
            }`}>
              {r4Protocol.safety_evaluation.overall_status}
            </span>
            {isR4ProtocolDirty && (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-amber-500 text-white animate-pulse">
                {bn ? 'অসংরক্ষিত পরিবর্তন' : 'Unsaved Changes'}
              </span>
            )}
          </div>

          <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
            {bn 
              ? `${patient.name} — লাইফস্টাইল, এক্সারসাইজ, ঘুম ও সাপ্লিমেন্ট প্রোটোকল` 
              : `${patient.name} — Lifestyle, Exercise, Sleep & Supplement Studio`}
          </h1>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {saveSuccessMsg && (
            <span role="status" className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mr-2">
              ✓ {saveSuccessMsg}
            </span>
          )}

          <button
            onClick={() => generateR4Draft()}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-secondary hover:bg-muted text-foreground flex items-center gap-1.5 transition-all"
            title={bn ? 'স্বয়ংক্রিয় ড্রাফট তৈরি করুন' : 'Automatic Draft'}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{bn ? 'স্বয়ংক্রিয় ড্রাফট' : 'Auto Draft'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-protocol-manual-assisted"
            onClick={() => createManualR4Protocol()}
            className="px-3 py-2 rounded-xl text-xs font-semibold border border-border bg-background hover:bg-secondary text-foreground flex items-center gap-1.5 transition-all"
          >
            <FilePlus className="h-3.5 w-3.5" />
            <span>{bn ? 'খালি ম্যানুয়াল' : 'Manual Blank'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-protocol-reviewed-not-indicated"
            onClick={() => markR4ReviewedNotIndicated()}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all ${
              r4Protocol.reviewed_not_indicated
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-background hover:bg-secondary text-foreground'
            }`}
          >
            <FileCheck className="h-3.5 w-3.5" />
            <span>{bn ? 'পর্যালোচিত — প্রযোজ্য নয়' : 'Reviewed — Not Indicated'}</span>
          </button>

          <button
            onClick={handleSave}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-primary hover:bg-primary-hover text-primary-foreground flex items-center gap-1.5 shadow-xs transition-all"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{bn ? 'সংরক্ষণ করুন' : 'Save Protocol'}</span>
          </button>

          <button
            onClick={() => setActiveSubTab('safety')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs ${
              r4Protocol.safety_evaluation.can_approve
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                : 'bg-muted text-muted-foreground opacity-60'
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{bn ? 'অনুমোদন ও লক' : 'Review & Approve'}</span>
          </button>
        </div>
      </div>

      {/* ── Live Protocol Clinical Feedback & Cumulative UL Check (W13-W15) ── */}
      {(() => {
        const liveProtoFeedback = evaluateRealTimeProtocolFeedback(r4Protocol, patient, r5NutritionContract);
        const candidates = getProtocolCandidateSuggestions(patient);
        const currentSectionId: ProtocolSectionId | null =
          activeSubTab === 'lifestyle' ||
          activeSubTab === 'exercise' ||
          activeSubTab === 'sleep' ||
          activeSubTab === 'hydration' ||
          activeSubTab === 'supplements'
            ? activeSubTab
            : activeSubTab === 'chronotherapy'
            ? 'chrononutrition'
            : null;
        const currentSectionMode: ClinicalAuthoringMode =
          (currentSectionId && (r4SectionWorkspaces?.active_modes?.[currentSectionId] || r4Protocol.section_authoring_modes?.[currentSectionId])) ||
          r4Protocol.authoring_mode ||
          (r4Protocol.mode === 'manual_created' ? 'manual_assisted' : r4Protocol.mode === 'hybrid_edited' ? 'hybrid' : 'automatic');
        const isManualOrHybrid =
          r4Protocol.mode === 'manual_created' ||
          r4Protocol.authoring_mode === 'manual_assisted' ||
          r4Protocol.authoring_mode === 'hybrid' ||
          currentSectionMode === 'manual_assisted' ||
          currentSectionMode === 'hybrid';

        return (
          <div className="space-y-3">
            <div data-testid="protocol-live-feedback-banner" className={`rounded-2xl p-3.5 border text-xs ${
              liveProtoFeedback.overall_status === 'HARD_STOP'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : liveProtoFeedback.overall_status === 'REVIEW_REQUIRED'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <span>
                  {bn ? 'লাইভ প্রোটোকল নিরাপত্তা ও সাপ্লিমেন্ট UL যাচাই:' : 'Live Protocol Safety & Cumulative Supplement UL Check:'} {liveProtoFeedback.overall_status}
                </span>
                {r4Protocol.reviewed_not_indicated && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px]">
                    {bn ? 'পর্যালোচিত — প্রযোজ্য নয়' : 'Reviewed — Not Indicated'}
                  </span>
                )}
              </div>
              {[
                ...liveProtoFeedback.hard_stop_alerts_en,
                ...liveProtoFeedback.supplement_ul_alerts_en,
                ...liveProtoFeedback.hydration_alerts_en,
                ...liveProtoFeedback.spacing_conflict_alerts_en
              ].slice(0, 4).map((msg, i) => (
                <div key={i} className="text-[11px] mt-0.5">• {msg}</div>
              ))}
            </div>

            {isManualOrHybrid && (
              <div data-testid="protocol-candidate-suggestions-panel" className="bg-card border border-primary/25 rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-bold text-foreground">
                  {bn ? 'ম্যানুয়াল/হাইব্রিড ক্যান্ডিডেট প্রস্তাবনা (এক ক্লিকে প্রোটোকলে যুক্ত করুন)' : 'Assisted Clinical Candidate Suggestions (Click to Add)'}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                  {candidates.supplements.slice(0, 3).map(supp => (
                    <div key={supp.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-secondary/40 border border-border">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{supp.generic_nutrient}</div>
                        <div className="text-[10px] text-muted-foreground truncate">{supp.total_compound_dose}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!r4Protocol.supplements.some(s => s.catalog_id === supp.catalog_id && s.generic_nutrient === supp.generic_nutrient)) {
                            handleSupplementsChange([...r4Protocol.supplements, supp]);
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-primary text-primary-foreground text-[10px] font-bold shrink-0"
                      >
                        + Add Supp
                      </button>
                    </div>
                  ))}
                  {candidates.exercise.slice(0, 3).map(ex => (
                    <div key={ex.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-secondary/40 border border-border">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{bn ? ex.title_bn : ex.title_en}</div>
                        <div className="text-[10px] text-muted-foreground">{ex.duration_minutes}m • {ex.frequency_per_week}x/wk</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!r4Protocol.exercise.items.some(i => i.title_en === ex.title_en)) {
                            handleExerciseChange({ ...r4Protocol.exercise, items: [...r4Protocol.exercise.items, ex] });
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold shrink-0"
                      >
                        + Add Ex
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Sub-Tab Pill Navigation ── */}
      <div className="ui04-protocol-nav no-print" aria-label={bn ? 'প্রটোকলের বিভাগ' : 'Protocol sections'} role="group">
        {([
          { en: 'Overview & safety', bn: 'পর্যালোচনা ও নিরাপত্তা', ids: ['overview', 'safety'] },
          { en: 'Daily care', bn: 'দৈনন্দিন যত্ন', ids: ['lifestyle', 'exercise', 'sleep', 'hydration'] },
          { en: 'Medication & timing', bn: 'ওষুধ ও সময়সূচি', ids: ['supplements', 'medications', 'chronotherapy'] },
        ]).map(group => (
          <div key={group.en} className="ui04-nav-group bg-card border rounded-xl p-3">
            <p className="ui04-group-label">{bn ? group.bn : group.en}</p>
            <div className="ui04-nav-buttons">
        {subNavItems.filter(tab => group.ids.includes(tab.id)).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;

          return (
            <button
              key={tab.id}
              onClick={() => setActiveSubTab(tab.id)}
              type="button"
              aria-pressed={isActive}
              data-testid={`ui04-protocol-tab-${tab.id}`}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-all ${
                isActive
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'bg-secondary/60 hover:bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{bn ? tab.label_bn : tab.label_en}</span>
              {tab.badge && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-md font-bold ${
                  isActive
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : tab.badge === 'Alert' || tab.badge === 'HARD_STOP'
                    ? 'bg-rose-500 text-white'
                    : 'bg-primary/10 text-primary'
                }`}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
            </div>
          </div>
        ))}
      </div>

      {/* ── Per-Section Non-Destructive Authoring Mode Switcher (E09 Item 11) ── */}
      {(() => {
        const sectionKey: ProtocolSectionId | null =
          activeSubTab === 'lifestyle' ||
          activeSubTab === 'exercise' ||
          activeSubTab === 'sleep' ||
          activeSubTab === 'hydration' ||
          activeSubTab === 'supplements'
            ? activeSubTab
            : activeSubTab === 'chronotherapy'
            ? 'chrononutrition'
            : null;
        if (!sectionKey) return null;
        const activeSecMode: ClinicalAuthoringMode =
          r4SectionWorkspaces?.active_modes?.[sectionKey] ||
          r4Protocol.section_authoring_modes?.[sectionKey] ||
          'automatic';
        return (
          <div data-testid={`protocol-section-mode-bar-${sectionKey}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl border border-border bg-secondary/20 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-muted-foreground uppercase text-[10px] tracking-wider">
                {sectionKey} {bn ? 'অথরিং মোড:' : 'Authoring Mode:'}
              </span>
              {(['automatic', 'manual_assisted', 'hybrid'] as ClinicalAuthoringMode[]).map(m => (
                <button
                  key={m}
                  type="button"
                  data-testid={`btn-protocol-section-${sectionKey}-${m}`}
                  onClick={() => switchR4SectionAuthoringMode(sectionKey, m, false)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                    activeSecMode === m
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground hover:text-foreground border-border'
                  }`}
                >
                  {m === 'automatic' ? 'Automatic' : m === 'manual_assisted' ? 'Manual Assisted' : 'Hybrid'}
                </button>
              ))}
            </div>
            {activeSecMode === 'manual_assisted' && (
              <button
                type="button"
                data-testid={`btn-protocol-section-blank-${sectionKey}`}
                onClick={() => initBlankManualR4Section(sectionKey)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-background hover:bg-secondary text-foreground"
              >
                {bn ? 'খালি ম্যানুয়াল সেকশন' : 'Reset This Section Blank (Preserves Others)'}
              </button>
            )}
          </div>
        );
      })()}

      {/* ── Active Sub-Tab Workspace ── */}
      <div className="pt-2">
        {activeSubTab === 'overview' && (
          <OverviewSection
            protocol={r4Protocol}
            onNavigateTab={(tab) => setActiveSubTab(tab as ProtocolSubTab)}
            language={language}
          />
        )}

        {activeSubTab === 'lifestyle' && (
          <LifestyleSection
            lifestyle={r4Protocol.lifestyle}
            onChange={handleLifestyleChange}
            language={language}
          />
        )}

        {activeSubTab === 'exercise' && (
          <ExerciseSection
            exercise={r4Protocol.exercise}
            onChange={handleExerciseChange}
            language={language}
          />
        )}

        {activeSubTab === 'sleep' && (
          <SleepSection
            sleep={r4Protocol.sleep}
            onChange={handleSleepChange}
            language={language}
          />
        )}

        {activeSubTab === 'hydration' && (
          <HydrationSection
            hydration={r4Protocol.hydration}
            onChange={handleHydrationChange}
            language={language}
          />
        )}

        {activeSubTab === 'supplements' && (
          <SupplementsSection
            supplements={r4Protocol.supplements}
            onChange={handleSupplementsChange}
            language={language}
            patient={patient}
          />
        )}

        {activeSubTab === 'medications' && (
          <MedicationTimingSection
            patient={patient}
            onNavigateTab={(tab) => setActiveSubTab(tab as ProtocolSubTab)}
            language={language}
          />
        )}

        {activeSubTab === 'chronotherapy' && (
          <ChronotherapySection
            timeline={r4Protocol.chronotherapy_timeline}
            onTimeChange={handleTimelineTimeChange}
            language={language}
          />
        )}

        {activeSubTab === 'safety' && (
          <SafetyReviewSection
            evaluation={r4Protocol.safety_evaluation}
            clinician={currentClinician}
            isApproved={r4Protocol.is_approved}
            version={r4Protocol.version}
            onApprove={handleApprove}
            language={language}
          />
        )}
      </div>
    </div>
  );
};
