'use client';

import React, { useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Download,
  FlaskConical,
  Home,
  Settings,
  ShoppingCart,
  TrendingDown,
} from 'lucide-react';
import { usePractice } from '@/context/PracticeContext';
import { R8_BASELINE_FOODS } from '@/engine/r8/foodFoundation';
import { R8_REPRESENTATIVE_RECIPES } from '@/data/r8RecipesData';
import {
  buildProposalSubmissionFromOptResult,
  calculateDayPlanMarketCost,
  optimizeDietAffordability,
} from '@/engine/r9/affordabilityOptimizer';
import { planHouseholdSharedRecipe } from '@/engine/r9/familyKitchenEngine';
import { buildSmartGroceryPlan, exportGroceryPlanCsv } from '@/engine/r9/groceryPlanner';
import { rankFoodsByNutrientAffordability } from '@/engine/r9/nutrientAffordability';
import { resolveFoodMarketPrice } from '@/engine/r9/priceResolution';
import { simulateWhatIfScenario } from '@/engine/r9/scenarioSimulator';
import {
  NutritionPrescriptionMode,
  R9Household,
  R9OptimizationMode,
} from '@/types/r9Affordability';

type ClinicianR9SubTab = 'market' | 'nutrient_cost' | 'optimizer' | 'family' | 'grocery' | 'whatif';

const DIVISIONS = ['Dhaka', 'Chattogram', 'Rajshahi', 'Sylhet', 'Khulna'];

export function PrecisionNutritionR9Workspace() {
  const {
    language,
    patient,
    currentVisit,
    weeklyDietPlan,
    trafficLight,
    r5NutritionContract,
    r9PriceSnapshot,
    activeR9Config,
    updateR9Config,
    applyR9ProposalAsDraft,
    activeFlexibleRx,
    generateFlexibleRxDraft,
    approveFlexibleRx,
    setActiveTab,
  } = usePractice();
  const bn = language === 'bn';

  const [subTab, setSubTab] = useState<ClinicianR9SubTab>('optimizer');
  const [division, setDivision] = useState(activeR9Config.selected_division || 'Dhaka');
  const [nutrientKey, setNutrientKey] = useState<'protein' | 'energy' | 'iron' | 'calcium' | 'fiber'>('protein');
  const [optMode, setOptMode] = useState<R9OptimizationMode>('exact_budget');
  const [dailyBudgetBdt, setDailyBudgetBdt] = useState('150');
  const [pantryRiceG, setPantryRiceG] = useState('200');
  const [whatIfInflationPct, setWhatIfInflationPct] = useState('10');
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const baselineDayCost = useMemo(() => {
    if (!weeklyDietPlan?.days?.[0]) return null;
    return calculateDayPlanMarketCost({
      day: weeklyDietPlan.days[0],
      division,
      snapshot: r9PriceSnapshot,
    });
  }, [weeklyDietPlan, division, r9PriceSnapshot]);

  const nutrientRankings = useMemo(() => {
    const target = nutrientKey === 'protein' ? 10 : nutrientKey === 'energy' ? 100 : nutrientKey === 'calcium' ? 100 : nutrientKey === 'iron' ? 1 : 10;
    const unit = nutrientKey === 'energy' ? 'kcal' : nutrientKey === 'protein' || nutrientKey === 'fiber' ? 'g' : 'mg';
    return rankFoodsByNutrientAffordability({
      nutrient_key: nutrientKey,
      target_amount: target,
      target_unit: unit,
      division,
      snapshot: r9PriceSnapshot,
      patient,
      r5_contract: r5NutritionContract,
      only_clinically_eligible: true,
    }).slice(0, 12);
  }, [nutrientKey, division, r9PriceSnapshot, patient, r5NutritionContract]);

  const optResult = useMemo(() => {
    if (!weeklyDietPlan) return null;
    return optimizeDietAffordability({
      request: {
        plan: weeklyDietPlan,
        day_number: 1,
        mode: optMode,
        daily_budget_bdt: Number(dailyBudgetBdt) || undefined,
        division,
      },
      patient,
      snapshot: r9PriceSnapshot,
      trafficLight,
      r5_contract: r5NutritionContract,
    });
  }, [weeklyDietPlan, optMode, dailyBudgetBdt, division, patient, r9PriceSnapshot, trafficLight, r5NutritionContract]);

  const sampleHousehold: R9Household = useMemo(
    () => ({
      household_id: `hh_${patient.id || 'demo'}`,
      household_name: `${patient.name || 'Patient'} Household`,
      division,
      members: [
        {
          member_id: patient.id || 'm_primary',
          name: patient.name || 'Primary Patient',
          relationship: 'Self (Patient)',
          linked_patient_id: patient.id,
          is_pediatric: false,
          confirmed_allergies: patient.confirmed_allergies || [],
          disallowed_foods: patient.clinician_disallowed_foods || [],
          portion_servings: 1.0,
          is_clinically_authorized: true,
        },
        {
          member_id: 'm_spouse',
          name: 'Adult Family Member',
          relationship: 'Spouse',
          is_pediatric: false,
          confirmed_allergies: [],
          disallowed_foods: [],
          portion_servings: 1.5,
          is_clinically_authorized: true,
        },
        {
          member_id: 'm_child',
          name: 'Child Member (Age 8)',
          relationship: 'Child',
          is_pediatric: true,
          age_years: 8,
          clinical_needs_unknown: true,
          confirmed_allergies: [],
          disallowed_foods: [],
          portion_servings: 0.75,
          is_clinically_authorized: false,
        },
      ],
    }),
    [patient, division]
  );

  const familyAllocation = useMemo(
    () =>
      planHouseholdSharedRecipe({
        household: sampleHousehold,
        recipe: R8_REPRESENTATIVE_RECIPES[0],
        snapshot: r9PriceSnapshot,
      }),
    [sampleHousehold, r9PriceSnapshot]
  );

  const groceryPlan = useMemo(() => {
    if (!weeklyDietPlan) return null;
    return buildSmartGroceryPlan({
      plans: [weeklyDietPlan],
      division,
      snapshot: r9PriceSnapshot,
      pantry_stock_g: { f_01_0012: Number(pantryRiceG) || 0 },
    });
  }, [weeklyDietPlan, division, r9PriceSnapshot, pantryRiceG]);

  const whatIfResult = useMemo(() => {
    if (!weeklyDietPlan) return null;
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    return simulateWhatIfScenario({
      scenario: {
        scenario_id: 'sim_live_1',
        patient_id: patient.id,
        visit_id: visitId,
        plan_id: weeklyDietPlan.plan_id,
        plan_version: weeklyDietPlan.version,
        price_snapshot_version: r9PriceSnapshot.snapshot_version,
        label_en: `Hypothetical +${whatIfInflationPct}% price scenario`,
        created_at: new Date().toISOString(),
        price_inflation_pct: Number(whatIfInflationPct) || 0,
      },
      plan: weeklyDietPlan,
      patient,
      visitId,
      snapshot: r9PriceSnapshot,
      division,
      r5_contract: r5NutritionContract,
    });
  }, [weeklyDietPlan, currentVisit, patient, r9PriceSnapshot, whatIfInflationPct, division, r5NutritionContract]);

  const handleApplyOptimizedDraft = () => {
    if (!optResult || optResult.proposed_swaps.length === 0) return;
    const submission = buildProposalSubmissionFromOptResult(optResult);
    const res = applyR9ProposalAsDraft(submission);
    setActionNotice(
      res.ok
        ? res.message_en
        : `Blocked (${res.failed_checks.join('; ')}): ${res.reason}`
    );
  };

  const handleAuthorizeFlexibleMode = () => {
    const draft = generateFlexibleRxDraft();
    if (!draft) {
      setActionNotice('Blocked: No active patient or visit context.');
      return;
    }
    const res = approveFlexibleRx('DR_R9_FLEX_MD');
    if (res.ok) {
      setActionNotice(`Authorized Flexible Prescription v${res.approved.version} (${res.approved.prescription_mode} mode).`);
    } else {
      setActionNotice(`Flexible Prescription authorization blocked: ${res.reason}`);
    }
  };

  return (
    <div className="space-y-6" data-testid="r9-clinician-workspace">
      {/* Per-Patient / Per-Visit Optional R9 Configuration & 3 Prescription Modes */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
              R9 PRECISION NUTRITION & FAMILY KITCHEN (OPT-IN)
            </div>
            <h1 className="text-lg font-bold text-foreground">
              {bn ? 'আর্থিক ও পারিবারিক রান্নাঘর অপ্টিমাইজার (U09, U10, U12, U13)' : 'Precision Nutrition Affordability & Family Kitchen'}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="r9-master-enable-toggle"
                checked={activeR9Config.enable_r9_intelligence}
                onChange={e => updateR9Config({ enable_r9_intelligence: e.target.checked })}
              />
              <span>{bn ? 'এই রোগীর জন্য R9 সক্রিয় করুন' : 'Enable R9 for Patient/Visit'}</span>
            </label>
            <select
              data-testid="r9-division-select"
              value={division}
              onChange={e => {
                setDivision(e.target.value);
                updateR9Config({ selected_division: e.target.value });
              }}
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold"
            >
              {DIVISIONS.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>

        {/* 3 Prescription Modes + Independent Inclusion Controls */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-border text-xs">
          {(
            [
              { id: 'structured', title: 'Mode A: Structured 7-Day Diet', desc: 'Conventional prescribed meals & portions' },
              { id: 'flexible', title: 'Mode B: Flexible Food Selection', desc: 'Authorized meal-construction choices without rigid menu' },
              { id: 'hybrid', title: 'Mode C: Hybrid Precision Plan', desc: 'Reference Diet Plan + flexible authorized choices' },
            ] as Array<{ id: NutritionPrescriptionMode; title: string; desc: string }>
          ).map(m => (
            <button
              key={m.id}
              type="button"
              data-testid={`r9-mode-btn-${m.id}`}
              onClick={() => updateR9Config({ prescription_mode: m.id })}
              className={`p-3 rounded-xl border text-left transition ${
                activeR9Config.prescription_mode === m.id
                  ? 'border-primary bg-primary/10 font-bold'
                  : 'border-border bg-background hover:bg-secondary/40'
              }`}
            >
              <div>{m.title}</div>
              <div className="text-[11px] font-normal text-muted-foreground mt-0.5">{m.desc}</div>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 text-xs pt-1">
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="r9-toggle-patient-affordability"
                checked={activeR9Config.include_affordability_in_patient_report}
                onChange={e =>
                  updateR9Config({
                    include_affordability_in_patient_report: e.target.checked,
                    report_sections: {
                      ...activeR9Config.report_sections,
                      affordability_labels: e.target.checked,
                    },
                  })
                }
              />
              <span>Show Affordability Labels in Patient Report</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="r9-toggle-clinician-only"
                checked={activeR9Config.clinician_only_analysis_mode}
                onChange={e => updateR9Config({ clinician_only_analysis_mode: e.target.checked })}
              />
              <span>Clinician-Only Analysis Mode (Hide R9 from Patient Report)</span>
            </label>
          </div>
          {activeR9Config.prescription_mode !== 'structured' && (
            <div className="flex items-center gap-2">
              <span
                data-testid="r9-flexible-rx-status-badge"
                className={`px-2.5 py-1 rounded-lg font-bold ${
                  activeFlexibleRx?.is_approved && activeFlexibleRx.status === 'approved'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {activeFlexibleRx?.is_approved && activeFlexibleRx.status === 'approved'
                  ? `Flexible Rx Approved (v${activeFlexibleRx.version})`
                  : 'Flexible Rx Pending Clinician Sign-Off'}
              </span>
              <button
                type="button"
                data-testid="r9-authorize-flexible-btn"
                onClick={handleAuthorizeFlexibleMode}
                className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs"
              >
                Authorize Flexible Prescription
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
          {(
            [
              { id: 'market', label: 'Regional Market Prices', icon: Settings },
              { id: 'nutrient_cost', label: 'Nutrient Affordability (BDT)', icon: Calculator },
              { id: 'optimizer', label: 'U09 Budget Optimizer', icon: TrendingDown },
              { id: 'family', label: 'U10 Family Kitchen', icon: Home },
              { id: 'grocery', label: 'U12 Grocery & Prep', icon: ShoppingCart },
              { id: 'whatif', label: 'U13 What-If Simulator', icon: FlaskConical },
            ] as Array<{ id: ClinicianR9SubTab; label: string; icon: any }>
          ).map(t => (
            <button
              key={t.id}
              type="button"
              data-testid={`r9-tab-${t.id}`}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                subTab === t.id ? 'bg-primary text-primary-foreground' : 'bg-secondary/60 text-foreground'
              }`}
            >
              <t.icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {actionNotice && (
        <div data-testid="r9-clinician-action-notice" className="p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold">
          {actionNotice}
        </div>
      )}

      {subTab === 'market' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-2 text-xs">
          <h2 className="font-bold text-sm">Resolved Regional Market Prices ({division})</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {['f_01_0012', 'f_01_0010', 'f_02_0008', 'f_11_0001', 'f_09_0005', 'f_10_0006'].map(fid => {
              const f = R8_BASELINE_FOODS.find(x => x.id === fid)!;
              const res = resolveFoodMarketPrice({
                food_id: fid,
                comparison_group: f.exchange_group || f.category,
                division,
                snapshot: r9PriceSnapshot,
              });
              return (
                <div key={fid} className="p-3 rounded-xl border border-border bg-background space-y-1">
                  <div className="font-bold">{f.name_en}</div>
                  <div className="text-emerald-600 font-bold">
                    {res.resolved_price_bdt_per_kg_or_unit !== null
                      ? `৳${res.resolved_price_bdt_per_kg_or_unit} / ${res.purchase_unit}`
                      : 'Unpriced'}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Tier: {res.baseline_tier} | Dynamic: {res.dynamic_tier} | {res.freshness_status}
                  </div>
                  <div className="text-[10px] text-muted-foreground">{res.source_name} ({res.effective_scope})</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'nutrient_cost' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">Nutrient Affordability Explorer (Clinically Eligible Foods Only)</h2>
            <select
              data-testid="r9-nutrient-cost-select"
              value={nutrientKey}
              onChange={e => setNutrientKey(e.target.value as any)}
              className="rounded-xl border border-border bg-background px-3 py-1.5"
            >
              <option value="protein">Cost per 10g Protein</option>
              <option value="energy">Cost per 100 kcal</option>
              <option value="fiber">Cost per 10g Fiber</option>
              <option value="calcium">Cost per 100mg Calcium</option>
              <option value="iron">Cost per 1mg Iron</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-secondary/50 text-left">
                <tr>
                  <th className="p-2">Food</th>
                  <th className="p-2">Required Edible</th>
                  <th className="p-2">Purchase Qty</th>
                  <th className="p-2">Cost (BDT)</th>
                  <th className="p-2">Provenance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {nutrientRankings.map(r => (
                  <tr key={r.food_id}>
                    <td className="p-2 font-medium">{r.food_name_en}</td>
                    <td className="p-2">{r.required_edible_g !== null ? `${r.required_edible_g}g` : 'N/A'}</td>
                    <td className="p-2">{r.required_purchase_g !== null ? `${r.required_purchase_g}g` : 'N/A'}</td>
                    <td className="p-2 font-bold text-emerald-600">
                      {r.cost_for_target_bdt !== null ? `৳${r.cost_for_target_bdt.toFixed(2)}` : r.unavailable_reason}
                    </td>
                    <td className="p-2 text-muted-foreground">{r.source_provenance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'optimizer' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-4 text-xs" data-testid="r9-optimizer-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-sm">U09 Precision Budget Optimizer</h2>
              <div className="text-muted-foreground" data-testid="r9-baseline-day-cost">
                Baseline Day 1 Known Cost: {baselineDayCost ? `৳${baselineDayCost.known_cost_bdt.toFixed(2)}` : 'No Plan'}
                {baselineDayCost && baselineDayCost.unpriced_food_ids.length > 0 && ` (${baselineDayCost.unpriced_food_ids.length} unpriced items)`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                data-testid="r9-opt-mode-select"
                value={optMode}
                onChange={e => setOptMode(e.target.value as R9OptimizationMode)}
                className="rounded-xl border border-border bg-background px-2.5 py-1.5"
              >
                <option value="exact_budget">Exact Budget Mode</option>
                <option value="relative_economy">Relative Economy Mode (Qualitative)</option>
                <option value="balanced">Balanced Mode</option>
                <option value="minimal_change">Minimal-Change Mode</option>
                <option value="price_resilience">Price Resilience Mode</option>
              </select>
              <input
                data-testid="r9-daily-budget-input"
                type="number"
                value={dailyBudgetBdt}
                onChange={e => setDailyBudgetBdt(e.target.value)}
                className="w-24 rounded-xl border border-border bg-background px-2.5 py-1.5"
                placeholder="BDT/day"
              />
            </div>
          </div>

          {optResult && (
            <div className="space-y-3">
              {optResult.conflict_message_en && (
                <div className="p-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold">
                  {optResult.conflict_message_en}
                </div>
              )}
              <div className="flex items-center justify-between">
                <div>
                  Optimized Cost:{' '}
                  <strong>
                    {optResult.is_qualitative_only
                      ? 'Qualitative Economy Ranking (No fabricated BDT)'
                      : `৳${optResult.optimized_daily_cost_bdt?.toFixed(2)} (Savings: ৳${optResult.estimated_daily_savings_bdt?.toFixed(2)})`}
                  </strong>
                </div>
                {optResult.proposed_swaps.length > 0 && (
                  <button
                    type="button"
                    data-testid="r9-apply-opt-draft-btn"
                    onClick={handleApplyOptimizedDraft}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold"
                  >
                    Apply Proposal as Draft (Invalidates Approval)
                  </button>
                )}
              </div>
              {optResult.proposed_swaps.map(sw => (
                <div key={sw.item_id} className="p-2.5 rounded-xl border border-border bg-background flex justify-between">
                  <div>
                    <span className="font-bold">{sw.original_food_name_en} ({sw.original_raw_g}g)</span>
                    {' → '}
                    <span className="font-bold text-emerald-600">{sw.proposed_food_name_en} ({sw.proposed_raw_g}g)</span>
                    <div className="text-[11px] text-muted-foreground">{sw.rationale_en}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'family' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs" data-testid="r9-family-kitchen-panel">
          <h2 className="font-bold text-sm">U10 Family Kitchen Planner — {familyAllocation.recipe_name_en}</h2>
          <div className="text-muted-foreground">
            Prep Mode: <strong>{familyAllocation.prep_mode}</strong> | Total Batch: <strong>{familyAllocation.total_batch_raw_g}g</strong>
          </div>
          {familyAllocation.cross_contact_warning_en && (
            <div className="p-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold">
              {familyAllocation.cross_contact_warning_en}
            </div>
          )}
          <div className="space-y-2">
            {familyAllocation.member_allocations.map(m => (
              <div key={m.member_id} className="p-2.5 rounded-xl border border-border bg-background flex justify-between items-center">
                <div>
                  <div className="font-bold">{m.member_name} ({m.servings} servings · {m.edible_portion_g}g edible)</div>
                  {m.note_en && <div className="text-[11px] text-amber-600">{m.note_en}</div>}
                </div>
                <span className="px-2 py-0.5 rounded bg-secondary font-bold">{m.clinical_status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'grocery' && groceryPlan && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs" data-testid="r9-grocery-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm">
                U12 Smart Grocery & Meal Preparation ({groceryPlan.is_draft_derived ? 'DRAFT-DERIVED' : 'APPROVED PLAN'})
              </h2>
              <div className="text-muted-foreground">
                Known Subtotal: <strong>৳{groceryPlan.known_subtotal_bdt.toFixed(2)}</strong> | Unpriced Items: {groceryPlan.unpriced_count}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1">
                <span>Pantry Rice (g):</span>
                <input
                  data-testid="r9-pantry-rice-input"
                  type="number"
                  value={pantryRiceG}
                  onChange={e => setPantryRiceG(e.target.value)}
                  className="w-20 rounded-xl border border-border bg-background px-2 py-1"
                />
              </label>
              <button
                type="button"
                data-testid="r9-export-grocery-csv"
                onClick={() => {
                  const csv = exportGroceryPlanCsv(groceryPlan);
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `shuddho-grocery-${division.toLowerCase()}.csv`;
                  a.click();
                }}
                className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground font-bold flex items-center gap-1"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-xs">
              <thead className="bg-secondary/50 text-left">
                <tr>
                  <th className="p-2">Food</th>
                  <th className="p-2">Edible (g)</th>
                  <th className="p-2">As-Purchased (g)</th>
                  <th className="p-2">Pantry (g)</th>
                  <th className="p-2">To Buy (g)</th>
                  <th className="p-2">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {groceryPlan.items.map(it => (
                  <tr key={it.food_id}>
                    <td className="p-2 font-medium">{it.food_name_en}</td>
                    <td className="p-2">{it.raw_edible_required_g}</td>
                    <td className="p-2">{it.as_purchased_required_g}</td>
                    <td className="p-2">{it.pantry_stock_g}</td>
                    <td className="p-2 font-bold">{it.remaining_to_purchase_g}</td>
                    <td className="p-2">{it.estimated_cost_bdt !== null ? `৳${it.estimated_cost_bdt.toFixed(2)}` : 'Unpriced'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'whatif' && whatIfResult && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs" data-testid="r9-whatif-panel">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">U13 Non-Destructive Nutrition What-If Simulator</h2>
            <label className="flex items-center gap-2">
              <span>Hypothetical Price Inflation %:</span>
              <input
                data-testid="r9-whatif-inflation-input"
                type="number"
                value={whatIfInflationPct}
                onChange={e => setWhatIfInflationPct(e.target.value)}
                className="w-20 rounded-xl border border-border bg-background px-2 py-1"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl border border-border bg-background">
              <div className="text-muted-foreground">Baseline Day Cost</div>
              <div className="text-lg font-bold">৳{whatIfResult.baseline_cost_bdt?.toFixed(2) ?? 'N/A'}</div>
            </div>
            <div className="p-3 rounded-xl border border-border bg-background">
              <div className="text-muted-foreground">Simulated Day Cost (+{whatIfInflationPct}%)</div>
              <div className="text-lg font-bold text-amber-600">৳{whatIfResult.simulated_cost_bdt?.toFixed(2) ?? 'N/A'}</div>
            </div>
            <div className="p-3 rounded-xl border border-border bg-background">
              <div className="text-muted-foreground">Safety & Price Coverage</div>
              <div className="text-lg font-bold">{whatIfResult.safety_compliant ? 'SAFE' : 'BLOCKED'} ({whatIfResult.price_coverage_pct}%)</div>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Simulated scenarios are non-destructive and never write to the central market price database.
          </p>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setActiveTab('report')}
          className="px-4 py-2 rounded-xl border border-border bg-card hover:bg-secondary text-xs font-semibold flex items-center gap-1.5"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          <span>Go to Reports Hub</span>
        </button>
      </div>
    </div>
  );
}
