'use client';

import React, { useRef, useState } from 'react';
import { usePractice } from '@/context/PracticeContext';
import type {
  R18OptimizationResult,
  R18RoutineProfile,
  R18SoftObjectiveWeights,
} from '@/types/r18PrecisionOptimization';
import { runPrecisionOptimizationAsync } from '@/engine/r18/multiobjectiveOptimizer';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Play,
  ShieldAlert,
  Sliders,
  Sparkles,
  Square,
} from 'lucide-react';

type OptSection =
  | 'setup'
  | 'constraints'
  | 'priorities'
  | 'objectives'
  | 'candidates'
  | 'chronobiology'
  | 'simplification'
  | 'feasibility';

export const R18OptimizationStudio: React.FC = () => {
  const {
    patient,
    allFoods,
    selectedClinicalWeeklyPlan,
    selectedClinicalFlexibleRx,
    selectedClinicalR9Config,
    r4Protocol,
    r5NutritionContract,
    r5Medications,
    language,
    currentClinician,
    r18Contract,
    r18SoftObjectives,
    setR18SoftObjectives,
    applyR18DraftCandidate,
  } = usePractice();
  const bn = language === 'bn';

  const [section, setSection] = useState<OptSection>('setup');
  const [routineProfile, setRoutineProfile] = useState<R18RoutineProfile>('regular_daytime');
  const [running, setRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [result, setResult] = useState<R18OptimizationResult | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const cancelRef = useRef(false);

  const isClinicianSignedIn = Boolean((currentClinician?.name || currentClinician?.id || '').trim());

  const sections: Array<{ id: OptSection; en: string; bn: string }> = [
    { id: 'setup', en: '1. Setup & Run', bn: '১. সেটআপ ও রান' },
    { id: 'constraints', en: '2. Clinical Constraints', bn: '২. ক্লিনিক্যাল সীমা' },
    { id: 'priorities', en: '3. Nutrient Priorities', bn: '৩. পুষ্টি অগ্রাধিকার' },
    { id: 'objectives', en: '4. Soft Objectives', bn: '৪. লক্ষ্যমাত্রা ওজন' },
    { id: 'candidates', en: '5. Candidate Comparison', bn: '৫. বিকল্প তুলনা' },
    { id: 'chronobiology', en: '6. Chronobiology (U42)', bn: '৬. সময়সূচি (U42)' },
    { id: 'simplification', en: '7. Simplification (U41)', bn: '৭. সরলীকরণ (U41)' },
    { id: 'feasibility', en: '8. Feasibility & Explanation', bn: '৮. সম্ভাব্যতা ও ব্যাখ্যা' },
  ];

  const handleRunOptimization = async () => {
    cancelRef.current = false;
    setRunning(true);
    setProgressPct(5);
    setProgressStage('Initializing');
    try {
      const res = await runPrecisionOptimizationAsync({
        contract: r18Contract,
        patient,
        weeklyDietPlan: selectedClinicalWeeklyPlan,
        flexibleRx: selectedClinicalFlexibleRx,
        r4Protocol,
        r5Contract: r5NutritionContract,
        medications: r5Medications,
        r9Config: selectedClinicalR9Config,
        chronobiologyInput: { routine_profile: routineProfile },
        foods: allFoods,
        shouldCancel: () => cancelRef.current,
        onProgress: (pct, lbl) => {
          setProgressPct(pct);
          setProgressStage(lbl);
        },
      });
      setResult(res);
      setSection('candidates');
    } finally {
      setRunning(false);
    }
  };

  const handleCancel = () => {
    cancelRef.current = true;
    setBanner({
      ok: true,
      text: bn ? 'বাতিলের অনুরোধ পাঠানো হয়েছে; বর্তমান প্রেসক্রিপশন অপরিবর্তিত থাকবে।' : 'Cancellation requested; active prescription will not be partially mutated.',
    });
  };

  const updateWeight = (key: keyof R18SoftObjectiveWeights, val: number) => {
    setR18SoftObjectives(prev => ({ ...prev, [key]: val }));
  };

  return (
    <div data-testid="r18-optimization-studio" className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-subtle space-y-4 overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            <span>{bn ? 'R18 মাল্টি-অবজেক্টিভ প্রিসিশন অপ্টিমাইজেশন (U40–U42)' : 'R18 Multiobjective Precision Diet Optimization (U40–U42)'}</span>
          </div>
          <h3 className="text-base font-bold text-foreground mt-0.5">
            {bn ? 'ক্লিনিক্যালি সীমাবদ্ধ খসড়া অপ্টিমাইজেশন স্টুডিও' : 'Constraint-Governed Precision Diet Optimization Studio'}
          </h3>
          <p className="text-xs text-muted-foreground">
            {bn
              ? 'কঠোর নিরাপত্তা সীমা অপরিবর্তনীয়; প্রয়োগ করলে সর্বদা অননুমোদিত খসড়া তৈরি হবে।'
              : 'Protected hard constraints cannot be relaxed by weights or budget; applying any candidate produces an unapproved draft only.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="r18-btn-run"
            disabled={running}
            onClick={handleRunOptimization}
            className="px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{running ? (bn ? 'অপ্টিমাইজ হচ্ছে...' : 'Optimizing...') : (bn ? 'অপ্টিমাইজেশন চালান' : 'Run Optimization')}</span>
          </button>
          {running && (
            <button
              type="button"
              data-testid="r18-btn-cancel"
              onClick={handleCancel}
              className="px-3 py-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1"
            >
              <Square className="h-3 w-3" />
              <span>{bn ? 'বাতিল' : 'Cancel'}</span>
            </button>
          )}
        </div>
      </div>

      {running && (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-muted-foreground">
            <span>{progressStage}</span>
            <span>{progressPct}%</span>
          </div>
          <div className="h-2 rounded-full bg-secondary overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {!isClinicianSignedIn && (
        <div data-testid="r18-auth-warning" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{bn ? 'খসড়া প্রয়োগের জন্য অনুমোদিত পুষ্টিবিদ সাইন-ইন প্রয়োজন।' : 'Authorized clinician sign-in is required before applying an optimization draft.'}</span>
        </div>
      )}

      {banner && (
        <div
          data-testid="r18-status-banner"
          className={`rounded-xl border p-2.5 text-xs flex items-center justify-between gap-2 ${
            banner.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline text-[11px] font-semibold">
            {bn ? 'বন্ধ করুন' : 'Dismiss'}
          </button>
        </div>
      )}

      {r18Contract.future_r19_r20_inputs?.assessment_source_id && (
        <div data-testid="r1920-optimizer-handover" className="rounded-xl border border-border bg-secondary/30 p-3 space-y-2 text-xs">
          <p className="font-semibold">{bn ? 'রোগীর বাস্তবতা ও সম্মিলিত সিদ্ধান্ত (R20)' : 'Patient context & shared preferences (R20)'}</p>
          <p className="text-muted-foreground">{bn ? 'বর্তমান ভিজিটের সর্বশেষ বিশ্লেষিত উত্তর। কঠোর ক্লিনিক্যাল সীমা পরিবর্তিত হবে না।' : 'Last analyzed answers for this visit. Protected clinical constraints are unchanged.'}</p>
          <p>{bn ? 'বাধা: ' : 'Barriers: '}{r18Contract.future_r19_r20_inputs.adherence_barriers?.join(', ') || '—'}</p>
          <p>{bn ? 'পছন্দের বিকল্প: ' : 'Preferred profile: '}{r18Contract.future_r19_r20_inputs.preferred_candidate_profile || '—'}</p>
          <p>{bn ? 'আলোচনার অবস্থা: ' : 'Shared discussion: '}{r18Contract.future_r19_r20_inputs.shared_decision_status || 'unknown'}</p>
          <p>{bn ? 'প্রস্তুতির সময়: ' : 'Preparation time: '}{r18Contract.future_r19_r20_inputs.preparation_time_limit_minutes ?? '—'} {bn ? 'মিনিট' : 'min'}</p>
          <div className="flex flex-wrap gap-2">
            {r18Contract.future_r19_r20_inputs.preferred_routine && <button type="button" disabled={running} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-50" onClick={() => {
              const routine = r18Contract.future_r19_r20_inputs?.preferred_routine;
              if (routine) { setRoutineProfile(routine); setResult(null); }
            }}>{bn ? 'রোগীর রুটিন ব্যবহার করুন' : 'Use discussed routine'}</button>}
            {(r18Contract.future_r19_r20_inputs.preferred_candidate_profile === 'budget_priority' || r18Contract.future_r19_r20_inputs.preferred_candidate_profile === 'adherence_priority') && <button type="button" disabled={running} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-50" onClick={() => {
              const preference = r18Contract.future_r19_r20_inputs?.preferred_candidate_profile;
              if (preference === 'budget_priority') setR18SoftObjectives(prev => ({ ...prev, affordability: Math.max(prev.affordability, 9) }));
              if (preference === 'adherence_priority') setR18SoftObjectives(prev => ({ ...prev, practical_adherence: Math.max(prev.practical_adherence, 9), cooking_convenience: Math.max(prev.cooking_convenience, 8) }));
              setResult(null);
            }}>{bn ? 'আলোচিত সফট অগ্রাধিকার ব্যবহার করুন' : 'Use discussed soft priority'}</button>}
          </div>
        </div>
      )}
      {/* 8 Studio Section Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {sections.map(s => (
          <button
            key={s.id}
            type="button"
            data-testid={`r18-tab-${s.id}`}
            onClick={() => setSection(s.id)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${
              section === s.id ? 'bg-primary text-primary-foreground' : 'bg-secondary/60 text-foreground hover:bg-secondary'
            }`}
          >
            {bn ? s.bn : s.en}
          </button>
        ))}
      </div>

      {/* 1. SETUP */}
      {section === 'setup' && (
        <div data-testid="r18-panel-setup" className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-border bg-background/60 space-y-2">
            <div className="font-bold text-foreground">{bn ? 'সক্রিয় মোড ও প্রসঙ্গ' : 'Active Modes & Clinical Context'}</div>
            <div>Conditions: {r18Contract.selected_conditions.join(', ') || 'None'}</div>
            <div>Authoring: <strong>{r18Contract.authoring_mode}</strong> • Delivery: <strong>{r18Contract.delivery_mode}</strong></div>
            <div>Locked Items Preserved: {r18Contract.locked_components.locked_items.length}</div>
            <div>Eligible Corpus: {r18Contract.eligible_food_ids.length} eligible / {r18Contract.excluded_food_ids.length} excluded</div>
          </div>
          <div className="p-3 rounded-xl border border-border bg-background/60 space-y-2">
            <label className="font-bold text-foreground block">{bn ? 'দৈনন্দিন রুটিন / ক্রোনোবায়োলজি প্রোফাইল (U42)' : 'Daily Routine / Chronobiology Profile (U42)'}</label>
            <select
              aria-label="Routine profile"
              data-testid="r18-routine-select"
              value={routineProfile}
              onChange={e => setRoutineProfile(e.target.value as R18RoutineProfile)}
              className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            >
              <option value="regular_daytime">Regular Daytime</option>
              <option value="night_shift">Night Shift Worker</option>
              <option value="variable_schedule">Variable Schedule</option>
              <option value="student">Student</option>
              <option value="older_adult">Older Adult</option>
            </select>
            <div className="text-[11px] text-muted-foreground">
              Budget Target: {r18Contract.budget_constraints.weekly_budget_bdt ? `৳${r18Contract.budget_constraints.weekly_budget_bdt}/wk` : 'Not specified (null)'}
            </div>
          </div>
        </div>
      )}

      {/* 2. CLINICAL CONSTRAINTS */}
      {section === 'constraints' && (
        <div data-testid="r18-panel-constraints" className="space-y-2 text-xs">
          <div className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" />
            <span>{bn ? 'সুরক্ষিত ও অপরিবর্তনীয় সীমা' : 'Protected Non-Overridable Hard Constraints'}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {r18Contract.non_overridable_safety_restrictions.map(c => (
              <span key={c} className="px-2 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 font-mono text-[11px]">{c}</span>
            ))}
          </div>
          {r18Contract.r17_conflicts.length > 0 && (
            <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-1">
              <div className="font-bold">R17 Conflicts ({r18Contract.r17_conflicts.length}):</div>
              {r18Contract.r17_conflicts.map(cf => (
                <div key={cf.conflict_id}>{cf.conflict_id}: {cf.classification} ({cf.resolution_status})</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. NUTRIENT PRIORITIES */}
      {section === 'priorities' && (
        <div data-testid="r18-panel-priorities" className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
          {r18Contract.nutrient_priorities.map(p => (
            <div key={p.nutrient_id} className="p-2.5 rounded-xl border border-border bg-background/60 flex justify-between items-center gap-2">
              <div>
                <div className="font-bold">{bn ? p.nutrient_label_bn : p.nutrient_label_en}</div>
                <div className="text-[11px] text-muted-foreground">{p.priority_category} ({p.authorization_status})</div>
              </div>
              <span className="font-mono text-[11px]">{p.applicable_maximum ? `max ${p.applicable_maximum}${p.unit}` : p.applicable_target ? `target ${p.applicable_target}${p.unit}` : 'null'}</span>
            </div>
          ))}
        </div>
      )}

      {/* 4. SOFT OBJECTIVES */}
      {section === 'objectives' && (
        <div data-testid="r18-panel-objectives" className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {(Object.entries(r18SoftObjectives) as Array<[keyof R18SoftObjectiveWeights, number]>).map(([k, v]) => (
            <label key={k} className="p-2.5 rounded-xl border border-border bg-background/60 flex items-center justify-between gap-3">
              <span className="font-medium capitalize">{k.replace(/_/g, ' ')}</span>
              <div className="flex items-center gap-2">
                <Sliders className="h-3 w-3 text-muted-foreground" />
                <input
                  type="range"
                  min={0}
                  max={10}
                  value={v}
                  onChange={e => updateWeight(k, Number(e.target.value))}
                  className="w-24"
                />
                <span className="font-mono w-5 text-right">{v}</span>
              </div>
            </label>
          ))}
        </div>
      )}

      {/* 5. CANDIDATE COMPARISON */}
      {section === 'candidates' && (
        <div data-testid="r18-panel-candidates" className="space-y-3 text-xs">
          {!result ? (
            <div className="p-4 rounded-xl border border-border text-muted-foreground">
              {bn ? 'বিকল্পগুলো দেখতে "অপ্টিমাইজেশন চালান" বাটনে ক্লিক করুন।' : 'Click "Run Optimization" to compute up to three distinct draft candidates.'}
            </div>
          ) : result.candidates.length === 0 ? (
            <div data-testid="r18-no-candidates" className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4" />
                <span>Status: {result.overall_feasibility}</span>
              </div>
              <p>{bn ? result.explanation_summary_bn : result.explanation_summary_en}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {result.candidates.map(cand => (
                <div key={cand.candidate_id} data-testid={`r18-candidate-${cand.profile}`} className="border border-border rounded-xl p-3.5 bg-background/60 space-y-2 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-foreground">{bn ? cand.title_bn : cand.title_en}{r18Contract.future_r19_r20_inputs?.preferred_candidate_profile === cand.profile ? (bn ? ' · রোগীর জানানো পছন্দ' : ' · Reported patient preference') : ''}</span>
                      <span className="px-2 py-0.5 rounded bg-secondary font-mono text-[10px]">{cand.feasibility_status}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{bn ? cand.trade_off_explanation_bn : cand.trade_off_explanation_en}</p>
                    <div className="font-mono text-[11px] space-y-0.5 pt-1">
                      <div>Energy: {cand.calculated_exposure.avg_daily_kcal} kcal/d ({cand.target_deviations.kcal_pct_diff ?? 'null'}%)</div>
                      <div>Protein: {cand.calculated_exposure.avg_daily_protein_g} g/d • Carbs: {cand.calculated_exposure.avg_daily_carbs_g} g/d</div>
                      <div>Cost: {cand.estimated_weekly_cost_bdt !== null ? `৳${cand.estimated_weekly_cost_bdt}/wk` : 'null'} ({cand.cost_provenance})</div>
                      <div>Variety: {cand.meal_variety_count} foods • Burden: {cand.preparation_burden}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`r18-btn-apply-${cand.profile}`}
                    disabled={running || !cand.weekly_plan || !cand.constraint_verification.passed_all_hard_constraints || cand.context_fingerprint !== r18Contract.context_fingerprint}
                    onClick={() => {
                      const res = applyR18DraftCandidate(cand);
                      setBanner({
                        ok: res.ok,
                        text: res.ok
                          ? (bn ? 'অননুমোদিত খসড়া হিসেবে ওয়ার্কস্পেসে প্রয়োগ করা হয়েছে।' : 'Applied to active workspace as unapproved draft.')
                          : res.error || 'Apply blocked',
                      });
                    }}
                    className="w-full py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold disabled:opacity-40"
                  >
                    {bn ? 'খসড়া হিসেবে প্রয়োগ করুন' : 'Apply as Unapproved Draft'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. CHRONOBIOLOGY (U42) */}
      {section === 'chronobiology' && (
        <div data-testid="r18-panel-chronobiology" className="space-y-2 text-xs">
          {!result ? (
            <div className="text-muted-foreground">{bn ? 'সময়সূচি দেখতে অপ্টিমাইজেশন চালান।' : 'Run optimization to inspect chronobiology meal timing.'}</div>
          ) : (
            <div className="space-y-2">
              <div className="font-bold flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-primary" />
                <span>Routine: {result.chronobiology_plan.routine_profile} • Fasting permitted: {String(result.chronobiology_plan.fasting_permitted)}</span>
              </div>
              {result.chronobiology_plan.meal_slots.map(s => (
                <div key={s.meal_type} className="p-2.5 rounded-xl border border-border bg-background/60">
                  <div className="font-bold">{s.meal_type} @ {s.recommended_time_hhmm}</div>
                  <div className="text-muted-foreground">{bn ? s.carb_distribution_note_bn : s.carb_distribution_note_en}</div>
                  {s.medication_coordination_notes.map(n => <div key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{n}</div>)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 7. MINIMUM EFFECTIVE INTERVENTION (U41) */}
      {section === 'simplification' && (
        <div data-testid="r18-panel-simplification" className="space-y-2 text-xs">
          {!result ? (
            <div className="text-muted-foreground">{bn ? 'সরলীকরণ বিশ্লেষণ দেখতে অপ্টিমাইজেশন চালান।' : 'Run optimization to inspect U41 intervention simplification.'}</div>
          ) : (
            <div className="space-y-2">
              <div className="font-bold">
                Active: {result.minimum_effective_summary.total_active_interventions} • Simplification Review Candidates: {result.minimum_effective_summary.simplification_candidates_count}
              </div>
              {result.minimum_effective_summary.items.map(it => (
                <div key={it.item_id} className="p-2.5 rounded-xl border border-border bg-background/60 flex justify-between gap-2">
                  <div>
                    <div className="font-bold">{bn ? it.label_bn : it.label_en}</div>
                    <div className="text-muted-foreground">{bn ? it.rationale_bn : it.rationale_en}</div>
                  </div>
                  <span className="px-2 py-0.5 h-fit rounded bg-secondary font-mono text-[10px]">{it.retention_status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 8. FEASIBILITY & EXPLANATION */}
      {section === 'feasibility' && (
        <div data-testid="r18-panel-feasibility" className="space-y-2 text-xs">
          {!result ? (
            <div className="text-muted-foreground">{bn ? 'সম্ভাব্যতা রিপোর্ট দেখতে অপ্টিমাইজেশন চালান।' : 'Run optimization to view feasibility & benchmark report.'}</div>
          ) : (
            <div className="p-3.5 rounded-xl border border-border bg-background/60 space-y-2">
              <div className="font-bold flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <span>Overall Status: {result.overall_feasibility}</span>
              </div>
              <p>{bn ? result.explanation_summary_bn : result.explanation_summary_en}</p>
              <div className="font-mono text-[11px] text-muted-foreground">
                Runtime: {result.benchmark.runtime_ms}ms • Foods evaluated: {result.benchmark.foods_evaluated_count} • Iterations: {result.benchmark.iterations_executed}/{result.benchmark.max_iterations}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
