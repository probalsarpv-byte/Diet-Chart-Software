'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { usePractice } from '@/context/PracticeContext';
import { loadLivingEvidenceRegistry } from '@/engine/r16/livingEvidenceEngine';
import { runAllClinicalStressScenarios } from '@/engine/r16/clinicalStressTesting';
import { checkSandboxStaleness } from '@/engine/r16/clinicalSafetySandbox';
import { computeFinalPrescriptionFingerprint } from '@/engine/r91/finalPrescriptionGovernance';
import type {
  ClinicalStressTestResult,
  EvidenceLifecycleStatus,
  SandboxOperation,
} from '@/types/r16SafetyIntelligence';

type R16Section = 'overview' | 'sandbox' | 'uncertainty' | 'evidence' | 'stress';

export const R16SafetyStudio: React.FC = () => {
  const {
    language,
    patient,
    allFoods,
    selectedClinicalWeeklyPlan,
    weeklyDietPlan,
    r4Protocol,
    r5Medications,
    r5NutritionContract,
    selectedClinicalFlexibleRx,
    selectedClinicalR9Config,
    clinicalSafetyEvaluation,
    reportReleaseGate,
    r10LongitudinalRecord,
    r16PersistedState,
    r16CorruptionDetected,
    r16CorruptionReason,
    recoverCorruptedR16State,
    sharedEvidenceOverrides,
    r16UncertaintyAssessment,
    reconcileR16Uncertainty,
    updateR16EvidenceLifecycle,
    runR16Sandbox,
    discardR16Sandbox,
    transferR16SandboxToDraft,
    currentClinician,
  } = usePractice();

  const bn = language === 'bn';
  const [section, setSection] = useState<R16Section>('overview');
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Sandbox form state
  const basePlan = selectedClinicalWeeklyPlan || weeklyDietPlan;
  const firstMeal = basePlan?.days?.[0]?.meals?.find(m => (m.items?.length || 0) > 0);
  const secondMeal = basePlan?.days?.[0]?.meals?.[1];
  const firstItem = firstMeal?.items?.[0];
  const [sbxOpType, setSbxOpType] = useState<
    | 'food_substitution'
    | 'portion_adjustment'
    | 'food_addition_or_removal'
    | 'meal_timing_adjustment'
    | 'meal_redistribution'
    | 'cooking_oil_substitution'
    | 'recipe_modification'
    | 'fasting_window_modification'
    | 'hydration_adjustment'
    | 'supplement_review'
    | 'flexible_prescription_modification'
    | 'combined_multi_intervention'
  >('food_substitution');
  const [sbxReplacementFoodId, setSbxReplacementFoodId] = useState<string>(allFoods[0]?.id || 'f_03_0008');
  const [sbxGrams, setSbxGrams] = useState<string>('100');
  const [sbxFastingHours, setSbxFastingHours] = useState<string>('14');
  const [sbxMealTime, setSbxMealTime] = useState<string>('08:30');
  const [sbxHydrationMl, setSbxHydrationMl] = useState<string>('2000');
  const [sbxAddRemoveAction, setSbxAddRemoveAction] = useState<'add' | 'remove'>('add');
  const [sbxRecipeServings, setSbxRecipeServings] = useState<string>('1');

  // Uncertainty & Evidence rationale state
  const [uncRationales, setUncRationales] = useState<Record<string, string>>({});
  const [evSearch, setEvSearch] = useState('');
  const [evRationale, setEvRationale] = useState('');

  // Stress test results (on-demand deterministic execution)
  const [stressResults, setStressResults] = useState<ClinicalStressTestResult[] | null>(null);
  const [stressRunning, setStressRunning] = useState(false);

  const evidenceList = useMemo(
    () => loadLivingEvidenceRegistry(sharedEvidenceOverrides),
    [sharedEvidenceOverrides]
  );

  const filteredEvidence = useMemo(() => {
    const q = evSearch.trim().toLowerCase();
    if (!q) return evidenceList;
    return evidenceList.filter(
      e =>
        e.title.toLowerCase().includes(q) ||
        e.clinical_rule_id.toLowerCase().includes(q) ||
        e.organization.toLowerCase().includes(q)
    );
  }, [evidenceList, evSearch]);

  const currentBaselineFp = useMemo(() => {
    if (!patient?.id || (!basePlan && !selectedClinicalFlexibleRx)) return '';
    return computeFinalPrescriptionFingerprint({
      patient,
      visitId: r16UncertaintyAssessment.visit_id,
      weeklyDietPlan: basePlan,
      flexiblePrescription: selectedClinicalFlexibleRx,
      r4Protocol,
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r9Config: selectedClinicalR9Config,
      longitudinalRecord: r10LongitudinalRecord,
      evidenceLifecycleOverrides: sharedEvidenceOverrides,
    });
  }, [
    patient,
    basePlan,
    r16UncertaintyAssessment.visit_id,
    selectedClinicalFlexibleRx,
    r4Protocol,
    r5Medications,
    r5NutritionContract,
    selectedClinicalR9Config,
    r10LongitudinalRecord,
    sharedEvidenceOverrides,
  ]);

  const sandboxSessions = useMemo(
    () =>
      r16PersistedState.sandbox_scenarios.map(s =>
        currentBaselineFp ? checkSandboxStaleness(s, currentBaselineFp) : s
      ),
    [r16PersistedState.sandbox_scenarios, currentBaselineFp]
  );

  const handleRunSandbox = () => {
    const ops: SandboxOperation[] = [];
    const nowId = `op_${Date.now()}`;
    if (sbxOpType === 'food_substitution' || sbxOpType === 'cooking_oil_substitution') {
      const grams = Number(sbxGrams);
      if (!Number.isFinite(grams) || grams <= 0) {
        setStatusBanner({ ok: false, text: bn ? 'সঠিক পরিমাণ (গ্রাম) দিন।' : 'Enter a valid positive gram amount.' });
        return;
      }
      ops.push({
        operation_id: nowId,
        operation_type: sbxOpType,
        description_en: `${sbxOpType === 'cooking_oil_substitution' ? 'Substitute cooking oil' : 'Substitute'} ${firstItem?.food_name_en || 'meal item'} with ${sbxReplacementFoodId} (${grams}g)`,
        day_number: 1,
        meal_id: firstMeal?.id,
        target_item_id: firstItem?.id,
        replacement_food_id: sbxReplacementFoodId,
        new_raw_weight_g: grams,
      });
    } else if (sbxOpType === 'portion_adjustment') {
      const grams = Number(sbxGrams);
      if (!Number.isFinite(grams) || grams < 0) {
        setStatusBanner({ ok: false, text: bn ? 'সঠিক পরিমাণ দিন।' : 'Enter valid grams.' });
        return;
      }
      ops.push({
        operation_id: nowId,
        operation_type: 'portion_adjustment',
        description_en: `Adjust ${firstItem?.food_name_en || 'item'} to ${grams}g`,
        day_number: 1,
        meal_id: firstMeal?.id,
        target_item_id: firstItem?.id,
        new_raw_weight_g: grams,
      });
    } else if (sbxOpType === 'food_addition_or_removal') {
      const grams = Number(sbxGrams);
      ops.push({
        operation_id: nowId,
        operation_type: 'food_addition_or_removal',
        addition_action: sbxAddRemoveAction,
        description_en: sbxAddRemoveAction === 'add' ? `Add ${sbxReplacementFoodId} (${grams}g)` : `Remove ${firstItem?.food_name_en || 'item'}`,
        day_number: 1,
        meal_id: firstMeal?.id,
        target_item_id: sbxAddRemoveAction === 'remove' ? firstItem?.id : undefined,
        replacement_food_id: sbxAddRemoveAction === 'add' ? sbxReplacementFoodId : undefined,
        new_raw_weight_g: grams,
      });
    } else if (sbxOpType === 'meal_timing_adjustment') {
      ops.push({
        operation_id: nowId,
        operation_type: 'meal_timing_adjustment',
        description_en: `Adjust meal time for ${firstMeal?.meal_type || 'meal'} to ${sbxMealTime}`,
        day_number: 1,
        meal_id: firstMeal?.id,
        new_scheduled_time: sbxMealTime,
      });
    } else if (sbxOpType === 'meal_redistribution') {
      ops.push({
        operation_id: nowId,
        operation_type: 'meal_redistribution',
        description_en: `Redistribute ${firstItem?.food_name_en || 'item'} to ${secondMeal?.meal_type || 'next meal'}`,
        day_number: 1,
        source_meal_id: firstMeal?.id,
        target_meal_id: secondMeal?.id || firstMeal?.id,
        target_item_id: firstItem?.id,
      });
    } else if (sbxOpType === 'recipe_modification') {
      ops.push({
        operation_id: nowId,
        operation_type: 'recipe_modification',
        description_en: `Adjust recipe servings to ${sbxRecipeServings}`,
        day_number: 1,
        meal_id: firstMeal?.id,
        recipe_servings: Number(sbxRecipeServings),
      });
    } else if (sbxOpType === 'hydration_adjustment') {
      ops.push({
        operation_id: nowId,
        operation_type: 'hydration_adjustment',
        description_en: `Adjust hydration schedule to ${sbxHydrationMl} mL/day`,
        new_hydration_ml: Number(sbxHydrationMl),
      });
    } else if (sbxOpType === 'supplement_review') {
      ops.push({
        operation_id: nowId,
        operation_type: 'supplement_review',
        description_en: 'Simulate R4 protocol supplement review',
        proposed_r4_protocol: r4Protocol || undefined,
      });
    } else if (sbxOpType === 'flexible_prescription_modification') {
      ops.push({
        operation_id: nowId,
        operation_type: 'flexible_prescription_modification',
        description_en: 'Simulate Flexible Prescription & delivery configuration adjustment',
        proposed_flexible_rx: selectedClinicalFlexibleRx || undefined,
        proposed_delivery_mode: weeklyDietPlan?.delivery_mode || 'hybrid',
      });
    } else if (sbxOpType === 'combined_multi_intervention') {
      ops.push({
        operation_id: nowId,
        operation_type: 'combined_multi_intervention',
        description_en: `Combined: ${sbxGrams}g portion + ${sbxFastingHours}h fasting`,
        sub_operations: [
          {
            operation_id: `${nowId}_sub1`,
            operation_type: 'portion_adjustment',
            description_en: `Adjust ${firstItem?.food_name_en || 'item'} to ${sbxGrams}g`,
            day_number: 1,
            meal_id: firstMeal?.id,
            target_item_id: firstItem?.id,
            new_raw_weight_g: Number(sbxGrams),
          },
          {
            operation_id: `${nowId}_sub2`,
            operation_type: 'fasting_window_modification',
            description_en: `Simulate ${sbxFastingHours}h fasting window`,
            new_fasting_hours: Number(sbxFastingHours),
          },
        ],
      });
    } else {
      const hrs = Number(sbxFastingHours);
      if (!Number.isFinite(hrs) || hrs < 0 || hrs > 24) {
        setStatusBanner({ ok: false, text: bn ? 'উপবাসের ঘণ্টা ০–২৪ এর মধ্যে হতে হবে।' : 'Fasting hours must be between 0 and 24.' });
        return;
      }
      ops.push({
        operation_id: nowId,
        operation_type: 'fasting_window_modification',
        description_en: `Simulate ${hrs}h fasting window`,
        new_fasting_hours: hrs,
      });
    }

    const res = runR16Sandbox(ops);
    if (!res.ok) {
      setStatusBanner({ ok: false, text: res.error || 'Sandbox execution failed.' });
    } else {
      setStatusBanner({
        ok: true,
        text: bn
          ? `স্যান্ডবক্স সিমুলেশন সম্পন্ন (${res.session?.classification})। মূল অনুমোদিত পরিকল্পনা অপরিবর্তিত আছে।`
          : `Sandbox simulation complete (${res.session?.classification}). Approved baseline remains untouched.`,
      });
    }
  };

  const tabs: Array<{ id: R16Section; labelEn: string; labelBn: string; icon: React.ReactNode }> = [
    { id: 'overview', labelEn: 'Safety Overview', labelBn: 'নিরাপত্তা সারসংক্ষেপ', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: 'sandbox', labelEn: 'Safety Sandbox', labelBn: 'সেফটি স্যান্ডবক্স', icon: <FlaskConical className="h-3.5 w-3.5" /> },
    { id: 'uncertainty', labelEn: 'Uncertainty Review', labelBn: 'অনিশ্চয়তা পর্যালোচনা', icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    { id: 'evidence', labelEn: 'Evidence Registry', labelBn: 'প্রমাণ নিবন্ধন', icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'stress', labelEn: 'Stress Tests', labelBn: 'স্ট্রেস টেস্ট', icon: <Activity className="h-3.5 w-3.5" /> },
  ];

  const missing = r16UncertaintyAssessment.food_db_missing_counts;
  const unresolvedLongitudinal = (r10LongitudinalRecord?.reassessment_findings || []).filter(
    f => f.resolution_status === 'unresolved' || f.resolution_status === 'deferred'
  );

  return (
    <div data-testid="r16-safety-studio" className="space-y-4">
      <div className="bg-card border border-border rounded-2xl p-4 shadow-subtle flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <span>{bn ? 'ক্লিনিক্যাল নিরাপত্তা, প্রমাণ ও অনিশ্চয়তা স্টুডিও' : 'Clinical Safety, Living Evidence & Uncertainty Studio'}</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            {bn
              ? 'সফটওয়্যার বিশ্লেষণ ও সিমুলেশন দেখায়; চিকিৎসক যাচাই ও চূড়ান্ত সিদ্ধান্ত নেন।'
              : 'Clinician-only sandbox, evidence currency, and uncertainty review. Never auto-modifies active prescriptions.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              data-testid={`r16-tab-${t.id}`}
              onClick={() => setSection(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                section === t.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary/60 text-foreground hover:bg-secondary'
              }`}
            >
              {t.icon}
              <span>{bn ? t.labelBn : t.labelEn}</span>
            </button>
          ))}
        </div>
      </div>

      {r16CorruptionDetected && (
        <div
          data-testid="r16-corruption-banner"
          className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>R16 Persistence Corruption Detected:</strong> {r16CorruptionReason || 'Storage checksum or scope mismatch. Patient release is fail-closed.'}
          </span>
          <button
            type="button"
            data-testid="r16-btn-recover-corruption"
            onClick={() => {
              const recRes = recoverCorruptedR16State();
              setStatusBanner({ ok: recRes.ok, text: recRes.ok ? 'Recovered R16 state safely.' : (recRes.error || 'Recovery failed.') });
            }}
            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
          >
            Recover State
          </button>
        </div>
      )}

      {!currentClinician && (
        <div
          data-testid="r16-auth-warning"
          className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs"
        >
          {bn
            ? 'স্যান্ডবক্স স্থানান্তর, অনিশ্চয়তা যাচাই ও প্রমাণ লাইফসাইকেল পরিবর্তনের জন্য অনুমোদিত চিকিৎসক লগইন প্রয়োজন।'
            : 'Authorized clinician sign-in is required before reconciling uncertainty, updating evidence governance, or transferring sandbox drafts.'}
        </div>
      )}

      {r16PersistedState.storage_warning && (
        <div className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700">
          {r16PersistedState.storage_warning}
        </div>
      )}

      {statusBanner && (
        <div
          data-testid="r16-status-banner"
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            statusBanner.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button type="button" onClick={() => setStatusBanner(null)} className="underline ml-3">
            {bn ? 'বন্ধ করুন' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* 1. SAFETY OVERVIEW */}
      {section === 'overview' && (
        <div data-testid="r16-overview-panel" className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-card border border-border rounded-2xl p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-foreground">
              {bn ? 'বর্তমান নিরাপত্তা ও অনুমোদন অবস্থা' : 'Active Safety & Release Governance'}
            </h3>
            <div className="text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{bn ? 'হার্ড স্টপ সংখ্যা:' : 'Active Hard Stops:'}</span>
                <span className="font-bold text-rose-600">{clinicalSafetyEvaluation?.hardStops?.length || 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{bn ? 'বাধ্যতামূলক পর্যালোচনা (U33):' : 'Mandatory Uncertainty Reviews:'}</span>
                <span className="font-bold text-amber-600">{r16UncertaintyAssessment.mandatory_review_count}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{bn ? 'অমীমাংসিত R10 পুনঃমূল্যায়ন:' : 'Unresolved Longitudinal Findings:'}</span>
                <span className="font-bold">{unresolvedLongitudinal.length}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{bn ? 'চূড়ান্ত প্রেসক্রিপশন মুক্তিযোগ্যতা:' : 'Current Release Eligibility:'}</span>
                <span className={`font-bold ${reportReleaseGate.isEligible && !r16UncertaintyAssessment.has_blocking_uncertainty ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {reportReleaseGate.isEligible && !r16UncertaintyAssessment.has_blocking_uncertainty
                    ? (bn ? 'যোগ্য' : 'Eligible')
                    : (bn ? 'স্থগিত / পর্যালোচনা প্রয়োজন' : 'Blocked / Review Required')}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-card border border-border rounded-2xl p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-foreground">
              {bn ? 'খাদ্য ডেটাবেস পুষ্টি সীমাবদ্ধতা ও প্রমাণ অবস্থা' : 'Food Nutrient Limitations & Evidence Currency'}
            </h3>
            <p className="text-xs text-muted-foreground">
              {bn
                ? `মোট ${missing.total_foods}টি খাবারের মধ্যে অজানা (null) মান:`
                : `Live counts across ${missing.total_foods} foods (null = unmeasured, never coerced to 0):`}
            </p>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <div>Vitamin K null: <strong>{missing.vitamin_k_mcg_null}</strong></div>
              <div>Vitamin B12 null: <strong>{missing.vitamin_b12_mcg_null}</strong></div>
              <div>Saturated Fat null: <strong>{missing.saturated_fat_g_null}</strong></div>
              <div>Phosphorus / K+ null: <strong>{missing.phosphorus_mg_null} / {missing.potassium_mg_null}</strong></div>
            </div>
            <div className="text-xs text-muted-foreground pt-1 border-t border-border">
              {bn ? 'প্রমাণ নিবন্ধন:' : 'Evidence Registry:'}{' '}
              <strong>{evidenceList.filter(e => e.review_status === 'approved').length}/{evidenceList.length}</strong>{' '}
              {bn ? 'অনুমোদিত' : 'approved'},{' '}
              <strong>{evidenceList.filter(e => e.incomplete_metadata_review_required).length}</strong>{' '}
              {bn ? 'মেটাডেটা পর্যালোচনা বাকি' : 'pending metadata review'}
            </div>
          </div>
        </div>
      )}

      {/* 2. CLINICAL SAFETY SANDBOX */}
      {section === 'sandbox' && (
        <div data-testid="r16-sandbox-panel" className="space-y-4">
          <div className="bg-card border border-border rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-foreground">
              {bn ? 'অ-ক্ষতিকারক ক্লিনিক্যাল সেফটি স্যান্ডবক্স (U31)' : 'Non-Destructive Clinical Safety Sandbox (U31)'}
            </h3>
            <p className="text-xs text-muted-foreground">
              {bn
                ? 'বেসলাইন অনুমোদিত পরিকল্পনা ক্লোন করে পরিবর্তন পরীক্ষা করুন। মূল পরিকল্পনা কখনো পরিবর্তিত হয় না।'
                : `Baseline: ${basePlan ? `${basePlan.plan_id} (v${basePlan.version}, ${basePlan.status})` : 'No active weekly plan'}. Simulations never mutate approved plans.`}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-semibold mb-1">{bn ? 'অপারেশন ধরন' : 'Operation'}</label>
                <select
                  data-testid="r16-sbx-op-type"
                  value={sbxOpType}
                  onChange={e => setSbxOpType(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                >
                  <option value="food_substitution">{bn ? 'খাবার পরিবর্তন' : 'Food Substitution'}</option>
                  <option value="portion_adjustment">{bn ? 'পরিমাণ পরিবর্তন' : 'Portion Adjustment'}</option>
                  <option value="food_addition_or_removal">{bn ? 'খাবার যোগ / অপসারণ' : 'Food Add / Remove'}</option>
                  <option value="meal_timing_adjustment">{bn ? 'খাবারের সময় পরিবর্তন' : 'Meal Timing'}</option>
                  <option value="meal_redistribution">{bn ? 'খাবার পুনর্বণ্টন' : 'Meal Redistribution'}</option>
                  <option value="cooking_oil_substitution">{bn ? 'রান্নার তেল পরিবর্তন' : 'Cooking Oil Swap'}</option>
                  <option value="recipe_modification">{bn ? 'রেসিপি পরিবেশন পরিবর্তন' : 'Recipe Servings'}</option>
                  <option value="fasting_window_modification">{bn ? 'উপবাস সময় পরিবর্তন' : 'Fasting Window'}</option>
                  <option value="hydration_adjustment">{bn ? 'পানি/তরল পরিবর্তন' : 'Hydration (mL)'}</option>
                  <option value="supplement_review">{bn ? 'সাপ্লিমেন্ট পর্যালোচনা' : 'Supplement Review'}</option>
                  <option value="flexible_prescription_modification">{bn ? 'ফ্লেক্সিবল / ডেলিভারি পরিবর্তন' : 'Flexible / Delivery Mode'}</option>
                  <option value="combined_multi_intervention">{bn ? 'সম্মিলিত পরিবর্তন' : 'Combined Intervention'}</option>
                </select>
              </div>

              {(sbxOpType === 'food_substitution' || sbxOpType === 'cooking_oil_substitution' || (sbxOpType === 'food_addition_or_removal' && sbxAddRemoveAction === 'add')) && (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">{bn ? 'বিকল্প খাবার' : 'Food Selection'}</label>
                  <select
                    data-testid="r16-sbx-food-select"
                    value={sbxReplacementFoodId}
                    onChange={e => setSbxReplacementFoodId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  >
                    {allFoods.slice(0, 80).map(f => (
                      <option key={f.id} value={f.id}>
                        {bn ? f.name_bn : f.name_en}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {sbxOpType === 'food_addition_or_removal' && (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Action</label>
                  <select
                    value={sbxAddRemoveAction}
                    onChange={e => setSbxAddRemoveAction(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  >
                    <option value="add">Add Food</option>
                    <option value="remove">Remove Item</option>
                  </select>
                </div>
              )}

              {sbxOpType === 'meal_timing_adjustment' ? (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Scheduled Time (HH:MM)</label>
                  <input
                    type="text"
                    value={sbxMealTime}
                    onChange={e => setSbxMealTime(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  />
                </div>
              ) : sbxOpType === 'hydration_adjustment' ? (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Hydration (mL/day)</label>
                  <input
                    type="number"
                    value={sbxHydrationMl}
                    onChange={e => setSbxHydrationMl(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  />
                </div>
              ) : sbxOpType === 'recipe_modification' ? (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Servings</label>
                  <input
                    type="number"
                    value={sbxRecipeServings}
                    onChange={e => setSbxRecipeServings(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  />
                </div>
              ) : sbxOpType !== 'fasting_window_modification' ? (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">{bn ? 'পরিমাণ (গ্রাম)' : 'Raw Grams'}</label>
                  <input
                    data-testid="r16-sbx-grams-input"
                    type="number"
                    value={sbxGrams}
                    onChange={e => setSbxGrams(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold mb-1">{bn ? 'উপবাস (ঘণ্টা)' : 'Fasting Hours'}</label>
                  <input
                    data-testid="r16-sbx-fasting-input"
                    type="number"
                    value={sbxFastingHours}
                    onChange={e => setSbxFastingHours(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border border-border bg-background text-xs"
                  />
                </div>
              )}

              <button
                type="button"
                data-testid="r16-btn-run-sandbox"
                onClick={handleRunSandbox}
                className="px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:opacity-90"
              >
                {bn ? 'সিমুলেশন চালান' : 'Run Sandbox Simulation'}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {sandboxSessions.map(sess => (
              <div key={sess.sandbox_id} data-testid={`r16-sbx-card-${sess.sandbox_id}`} className="bg-card border border-border rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold">{sess.sandbox_id}</span>
                    <span
                      data-testid="r16-sbx-classification"
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                        sess.classification === 'blocked_by_hard_constraint' || sess.classification === 'infeasible'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : sess.classification === 'insufficient_information' || sess.classification === 'clinical_review_required'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {sess.classification}
                    </span>
                    {sess.is_stale && (
                      <span data-testid="r16-sbx-stale-badge" className="px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-700 text-[11px] font-bold">
                        STALE
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`r16-btn-transfer-sandbox-${sess.sandbox_id}`}
                      disabled={sess.is_stale || sess.classification === 'blocked_by_hard_constraint' || sess.classification === 'infeasible'}
                      onClick={() => {
                        const r = transferR16SandboxToDraft(sess.sandbox_id);
                        setStatusBanner({
                          ok: r.ok,
                          text: r.ok
                            ? (bn ? 'খসড়া হিসেবে ওয়ার্কস্পেসে স্থানান্তরিত হয়েছে (চূড়ান্ত অনুমোদন বাকি)।' : 'Transferred to unapproved draft workspace. Requires normal validation and Final Approval.')
                            : (r.error || 'Transfer blocked.'),
                        });
                      }}
                      className="px-3 py-1 rounded-xl bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {bn ? 'খসড়ায় স্থানান্তর করুন' : 'Transfer to Draft'}
                    </button>
                    <button
                      type="button"
                      data-testid={`r16-btn-discard-sandbox-${sess.sandbox_id}`}
                      onClick={() => discardR16Sandbox(sess.sandbox_id)}
                      className="p-1.5 rounded-xl bg-secondary text-muted-foreground hover:text-rose-600"
                      title="Discard scenario"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="text-xs text-muted-foreground">
                  {sess.operations.map(o => o.description_en).join('; ') || 'Baseline snapshot check'}
                </div>

                {sess.comparison.nutrient_deltas.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-1">
                    {sess.comparison.nutrient_deltas.slice(0, 4).map(d => (
                      <div key={d.nutrient_id} className="p-2 rounded-xl bg-secondary/40">
                        <div className="font-semibold">{d.label_en}</div>
                        <div>
                          {d.baseline_daily_avg} → {d.candidate_daily_avg} {d.unit} ({d.delta >= 0 ? `+${d.delta}` : d.delta})
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {sess.cross_protocol_gate.blocking_reasons_en.length > 0 && (
                  <ul className="text-xs text-rose-600 list-disc pl-4">
                    {sess.cross_protocol_gate.blocking_reasons_en.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. UNCERTAINTY REVIEW */}
      {section === 'uncertainty' && (
        <div data-testid="r16-uncertainty-panel" className="space-y-3">
          {r16UncertaintyAssessment.records.length === 0 ? (
            <div className="bg-card border border-border rounded-2xl p-6 text-center text-xs text-muted-foreground">
              {bn ? 'কোনো ক্লিনিক্যাল অনিশ্চয়তা রেকর্ড পাওয়া যায়নি।' : 'No clinical uncertainty records detected for this visit.'}
            </div>
          ) : (
            r16UncertaintyAssessment.records.map(rec => (
              <div key={rec.uncertainty_id} data-testid={`r16-unc-card-${rec.uncertainty_id}`} className="bg-card border border-border rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-foreground">{bn ? rec.label_bn : rec.label_en}</span>
                    <div className="text-[11px] text-muted-foreground">
                      {rec.domain} • {rec.verification_status} • {rec.clinical_relevance} • {rec.source}
                      {rec.observation_date ? ` (${rec.observation_date})` : ''}
                    </div>
                  </div>
                  <span
                    data-testid={`r16-unc-status-${rec.uncertainty_id}`}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                      rec.resolution_status === 'clinician_reconciled'
                        ? 'bg-emerald-500/15 text-emerald-700'
                        : 'bg-amber-500/15 text-amber-700'
                    }`}
                  >
                    {rec.resolution_status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{bn ? rec.limitation_note_bn : rec.limitation_note_en}</p>

                {rec.clinical_relevance !== 'existing_hard_stop' && (
                  <div className="flex flex-wrap gap-2 items-center pt-1">
                    <input
                      type="text"
                      data-testid={`r16-input-unc-rationale-${rec.uncertainty_id}`}
                      placeholder={bn ? 'চিকিৎসক ব্যাখ্যা লিখুন...' : 'Clinician rationale required...'}
                      value={uncRationales[rec.uncertainty_id] || ''}
                      onChange={e => setUncRationales(prev => ({ ...prev, [rec.uncertainty_id]: e.target.value }))}
                      className="flex-1 min-w-[200px] px-2.5 py-1 rounded-xl border border-border bg-background text-xs"
                    />
                    <button
                      type="button"
                      disabled={Boolean(rec.requires_verified_clinical_data)}
                      title={
                        rec.requires_verified_clinical_data
                          ? 'Requires verified clinical/lab/food data — cannot override by bare confirmation'
                          : undefined
                      }
                      data-testid={`r16-btn-reconcile-${rec.uncertainty_id}`}
                      onClick={() => {
                        const r = reconcileR16Uncertainty({
                          record: rec,
                          decision: 'clinician_confirmed',
                          rationale: uncRationales[rec.uncertainty_id] || '',
                        });
                        setStatusBanner({
                          ok: r.ok,
                          text: r.ok
                            ? (bn ? 'অনিশ্চয়তা যাচাই সংরক্ষিত হয়েছে।' : 'Uncertainty reconciliation recorded.')
                            : (r.error || 'Reconciliation failed.'),
                        });
                      }}
                      className="px-3 py-1 rounded-xl bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-40"
                    >
                      {bn ? 'নিশ্চিত করুন' : 'Clinician Confirm'}
                    </button>
                    <button
                      type="button"
                      data-testid={`r16-btn-defer-${rec.uncertainty_id}`}
                      onClick={() => {
                        const r = reconcileR16Uncertainty({
                          record: rec,
                          decision: 'deferred',
                          rationale: uncRationales[rec.uncertainty_id] || 'Deferred pending clinical data verification',
                        });
                        setStatusBanner({
                          ok: r.ok,
                          text: r.ok
                            ? (bn ? 'পুনর্মূল্যায়নের জন্য স্থগিত রাখা হয়েছে।' : 'Deferred pending verified clinical data.')
                            : (r.error || 'Deferral failed.'),
                        });
                      }}
                      className="px-3 py-1 rounded-xl bg-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-semibold"
                    >
                      {bn ? 'স্থগিত রাখুন' : 'Defer'}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. EVIDENCE REGISTRY */}
      {section === 'evidence' && (
        <div data-testid="r16-evidence-panel" className="space-y-3">
          <div className="bg-card border border-border rounded-2xl p-4 flex flex-wrap gap-2 items-center">
            <input
              type="text"
              data-testid="r16-evidence-search"
              placeholder={bn ? 'নিয়ম, সংস্থা বা শিরোনাম খুঁজুন...' : 'Search rule ID, guideline title, or organization...'}
              value={evSearch}
              onChange={e => setEvSearch(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-xl border border-border bg-background text-xs"
            />
            <input
              type="text"
              data-testid="r16-evidence-rationale"
              placeholder={bn ? 'লাইফসাইকেল পরিবর্তনের কারণ...' : 'Lifecycle transition rationale...'}
              value={evRationale}
              onChange={e => setEvRationale(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-xl border border-border bg-background text-xs"
            />
          </div>

          {filteredEvidence.map(ev => (
            <div key={ev.evidence_id} data-testid={`r16-ev-card-${ev.evidence_id}`} className="bg-card border border-border rounded-2xl p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-foreground">{ev.title}</span>
                  <div className="text-[11px] text-muted-foreground">
                    {ev.clinical_rule_id} • {ev.organization} ({ev.publication_year ?? 'year pending'}) • v{ev.guideline_version}
                  </div>
                </div>
                <span data-testid={`r16-ev-status-${ev.evidence_id}`} className="px-2 py-0.5 rounded-lg bg-secondary text-xs font-bold">
                  {ev.review_status}
                </span>
              </div>
              <p className="text-xs text-foreground">{bn ? ev.recommendation_bn : ev.recommendation_en}</p>
              <p className="text-[11px] text-muted-foreground">{bn ? ev.limitations_bn : ev.limitations_en}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                <span>
                  {ev.source_identifier ? (
                    <a href={ev.source_identifier} target="_blank" rel="noreferrer" className="text-primary underline">
                      {ev.source_identifier}
                    </a>
                  ) : (
                    <span className="text-amber-600">{bn ? 'উৎস URL/DOI যাচাই বাকি' : 'Source URL/DOI verification pending'}</span>
                  )}
                </span>
                <div className="flex gap-1.5">
                  {(['reviewed', 'approved', 'disputed'] as EvidenceLifecycleStatus[]).map(st => (
                    <button
                      key={st}
                      type="button"
                      data-testid={`r16-btn-ev-${ev.evidence_id}-${st}`}
                      onClick={() => {
                        const r = updateR16EvidenceLifecycle({
                          record: ev,
                          newStatus: st,
                          rationale: evRationale,
                        });
                        setStatusBanner({
                          ok: r.ok,
                          text: r.ok
                            ? `Evidence ${ev.evidence_id} transitioned to ${st} (active rules unchanged).`
                            : (r.error || 'Lifecycle transition failed.'),
                        });
                      }}
                      className="px-2 py-0.5 rounded-lg bg-secondary hover:bg-primary hover:text-primary-foreground font-semibold transition"
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 5. CLINICAL STRESS TESTS */}
      {section === 'stress' && (
        <div data-testid="r16-stress-panel" className="space-y-3">
          <div className="bg-card border border-border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {bn ? 'সিন্থেটিক ক্লিনিক্যাল স্ট্রেস টেস্টিং (U34)' : 'Deterministic Clinical Stress Testing (U34)'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {bn
                  ? '৫২টি সিন্থেটিক নিরাপত্তা দৃশ্যপট যাচাই করে। এটি ক্লিনিক্যাল কার্যকারিতার প্রমাণ নয়।'
                  : 'Runs 52 synthetic safety & governance scenarios. Pass rate verifies software safety gates, not clinical efficacy.'}
              </p>
            </div>
            <button
              type="button"
              data-testid="r16-btn-run-stress"
              disabled={stressRunning}
              onClick={() => {
                setStressRunning(true);
                setTimeout(() => {
                  try {
                    setStressResults(runAllClinicalStressScenarios());
                  } finally {
                    setStressRunning(false);
                  }
                }, 150);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${stressRunning ? 'animate-spin' : ''}`} />
              <span>{stressRunning ? (bn ? 'চালানো হচ্ছে...' : 'Running...') : (bn ? 'স্ট্রেস টেস্ট চালান' : 'Run 52 Stress Scenarios')}</span>
            </button>
          </div>

          {stressResults && (
            <div data-testid="r16-stress-results-list" className="bg-card border border-border rounded-2xl p-4 space-y-2">
              <div className="text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  {stressResults.filter(r => r.passed).length}/{stressResults.length} PASSED
                </span>
              </div>
              <div className="max-h-[420px] overflow-y-auto divide-y divide-border text-xs">
                {stressResults.map(r => (
                  <div key={r.scenario_id} className="py-2 flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold">
                        {r.scenario_id}: {r.title}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Rule: {r.relevant_rule} • Actual: {r.actual_result}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold shrink-0 ${r.passed ? 'bg-emerald-500/15 text-emerald-700' : 'bg-rose-500/15 text-rose-700'}`}>
                      {r.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
