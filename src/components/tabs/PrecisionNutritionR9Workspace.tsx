'use client';

import React, { useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Download,
  FlaskConical,
  Home,
  Plus,
  Printer,
  Settings,
  ShoppingCart,
  Trash2,
  TrendingDown,
} from 'lucide-react';
import { usePractice } from '@/context/PracticeContext';
import { R8_BASELINE_FOODS } from '@/engine/r8/foodFoundation';
import { ALL_REVIEWED_BD_RECIPES } from '@/data/r8RecipesData';
import {
  buildProposalSubmissionFromOptResult,
  buildProposalSubmissionFromWeeklyOptResult,
  calculateDayPlanMarketCost,
  calculateWeeklyPlanMarketCost,
  optimizeDietAffordability,
  optimizeWeeklyDietAffordability,
} from '@/engine/r9/affordabilityOptimizer';
import {
  buildHouseholdMemberFromPatient,
  createInitialHouseholdForPatient,
  planHouseholdSharedRecipe,
} from '@/engine/r9/familyKitchenEngine';
import { buildSmartGroceryPlan, exportGroceryPlanCsv } from '@/engine/r9/groceryPlanner';
import { rankFoodsByNutrientAffordability } from '@/engine/r9/nutrientAffordability';
import { resolveFoodMarketPrice } from '@/engine/r9/priceResolution';
import { buildProposalSubmissionFromWhatIf, simulateWhatIfScenario } from '@/engine/r9/scenarioSimulator';
import {
  NutritionPrescriptionMode,
  R9Household,
  R9HouseholdMember,
  R9OptimizationMode,
  R9PatientVisitConfig,
  R9WhatIfScenario,
} from '@/types/r9Affordability';

type ClinicianR9SubTab = 'market' | 'nutrient_cost' | 'optimizer' | 'family' | 'grocery' | 'whatif';

const DIVISIONS = ['Dhaka', 'Chattogram', 'Rajshahi', 'Sylhet', 'Khulna'];

export function PrecisionNutritionR9Workspace() {
  const {
    language,
    patient,
    savedPatients,
    currentClinician,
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
    r8RecipeDrafts,
    activeHousehold,
    saveHousehold,
    r9SavedScenarios,
    saveWhatIfScenario,
    deleteWhatIfScenario,
    setActiveTab,
  } = usePractice();
  const bn = language === 'bn';

  const [subTab, setSubTab] = useState<ClinicianR9SubTab>('optimizer');
  const [division, setDivision] = useState(activeR9Config.selected_division || 'Dhaka');
  const [nutrientKey, setNutrientKey] = useState<'protein' | 'energy' | 'iron' | 'calcium' | 'fiber'>('protein');
  const [optMode, setOptMode] = useState<R9OptimizationMode>('exact_budget');
  const [optScope, setOptScope] = useState<'day1' | 'weekly'>('day1');
  const [dailyBudgetBdt, setDailyBudgetBdt] = useState('150');

  // U10 Family Kitchen local draft controls
  const [selectedHouseholdRecipeId, setSelectedHouseholdRecipeId] = useState<string>(
    activeHousehold?.selected_recipe_ids?.[0] || ALL_REVIEWED_BD_RECIPES[0].recipe_id
  );
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRel, setNewMemberRel] = useState('Family Member');
  const [newMemberServings, setNewMemberServings] = useState('1');
  const [newMemberAllergies, setNewMemberAllergies] = useState('');
  const [newMemberIsPediatric, setNewMemberIsPediatric] = useState(false);
  const [newMemberAge, setNewMemberAge] = useState('');
  const [newMemberKLimit, setNewMemberKLimit] = useState('');
  const [linkPatientId, setLinkPatientId] = useState('');

  // U12 Smart Grocery & Batch Prep controls
  const [groceryScope, setGroceryScope] = useState<'all' | 'days_1_3'>('all');
  const [includeHouseholdInGrocery, setIncludeHouseholdInGrocery] = useState(false);
  const [pantryStockMap, setPantryStockMap] = useState<Record<string, number>>({ f_01_0012: 200 });
  const [packageSizesMap, setPackageSizesMap] = useState<Record<string, number>>({ f_01_0012: 1000, f_02_0008: 500 });

  // U13 Multi-Scenario What-If controls
  const [whatIfLabel, setWhatIfLabel] = useState('Price & Swap Scenario');
  const [whatIfInflationPct, setWhatIfInflationPct] = useState('10');
  const [whatIfDivision, setWhatIfDivision] = useState(division);
  const [whatIfBudgetBdt, setWhatIfBudgetBdt] = useState('');
  const [whatIfSwapTarget, setWhatIfSwapTarget] = useState(''); // "mealId::itemId"
  const [whatIfSwapFoodId, setWhatIfSwapFoodId] = useState('');
  const [whatIfSwapGrams, setWhatIfSwapGrams] = useState('100');

  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const availableRecipes = useMemo(() => {
    const merged = [...Object.values(r8RecipeDrafts || {}), ...ALL_REVIEWED_BD_RECIPES];
    const seen = new Set<string>();
    return merged.filter(r => {
      if (seen.has(r.recipe_id)) return false;
      seen.add(r.recipe_id);
      return true;
    });
  }, [r8RecipeDrafts]);

  const effectiveHousehold: R9Household = useMemo(
    () => activeHousehold || createInitialHouseholdForPatient(patient, division),
    [activeHousehold, patient, division]
  );

  // R9-D Guarded Computations: NEVER run module computations when disabled in config
  const r9Enabled = activeR9Config.enable_r9_intelligence;

  const baselineDayCost = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_budget_optimization || !weeklyDietPlan?.days?.[0]) return null;
    return calculateDayPlanMarketCost({
      day: weeklyDietPlan.days[0],
      division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      snapshot: r9PriceSnapshot,
    });
  }, [r9Enabled, activeR9Config.enable_budget_optimization, activeR9Config.use_regional_market_prices, weeklyDietPlan, division, r9PriceSnapshot]);

  const weeklyCostSummary = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_budget_optimization || !weeklyDietPlan?.days?.length) return null;
    return calculateWeeklyPlanMarketCost({
      plan: weeklyDietPlan,
      division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      snapshot: r9PriceSnapshot,
    });
  }, [r9Enabled, activeR9Config.enable_budget_optimization, activeR9Config.use_regional_market_prices, weeklyDietPlan, division, r9PriceSnapshot]);

  const nutrientRankings = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_nutrient_cost_intelligence) return [];
    const target = nutrientKey === 'protein' ? 10 : nutrientKey === 'energy' ? 100 : nutrientKey === 'calcium' ? 100 : nutrientKey === 'iron' ? 1 : 10;
    const unit = nutrientKey === 'energy' ? 'kcal' : nutrientKey === 'protein' || nutrientKey === 'fiber' ? 'g' : 'mg';
    return rankFoodsByNutrientAffordability({
      nutrient_key: nutrientKey,
      target_amount: target,
      target_unit: unit,
      division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      snapshot: r9PriceSnapshot,
      patient,
      r5_contract: r5NutritionContract,
      only_clinically_eligible: true,
    }).slice(0, 12);
  }, [r9Enabled, activeR9Config.enable_nutrient_cost_intelligence, activeR9Config.use_regional_market_prices, nutrientKey, division, r9PriceSnapshot, patient, r5NutritionContract]);

  const optResult = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_budget_optimization || !weeklyDietPlan) return null;
    return optimizeDietAffordability({
      request: {
        plan: weeklyDietPlan,
        day_number: 1,
        mode: optMode,
        daily_budget_bdt: Number(dailyBudgetBdt) || undefined,
        division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      },
      patient,
      snapshot: r9PriceSnapshot,
      trafficLight,
      r5_contract: r5NutritionContract,
    });
  }, [r9Enabled, activeR9Config.enable_budget_optimization, activeR9Config.use_regional_market_prices, weeklyDietPlan, optMode, dailyBudgetBdt, division, patient, r9PriceSnapshot, trafficLight, r5NutritionContract]);

  const weeklyOptResult = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_budget_optimization || optScope !== 'weekly' || !weeklyDietPlan) return null;
    return optimizeWeeklyDietAffordability({
      plan: weeklyDietPlan,
      mode: optMode,
      daily_budget_bdt: Number(dailyBudgetBdt) || undefined,
      division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      patient,
      snapshot: r9PriceSnapshot,
      trafficLight,
      r5_contract: r5NutritionContract,
    });
  }, [r9Enabled, activeR9Config.enable_budget_optimization, activeR9Config.use_regional_market_prices, optScope, weeklyDietPlan, optMode, dailyBudgetBdt, division, patient, r9PriceSnapshot, trafficLight, r5NutritionContract]);

  const activeHouseholdRecipe = useMemo(
    () => availableRecipes.find(r => r.recipe_id === selectedHouseholdRecipeId) || availableRecipes[0],
    [availableRecipes, selectedHouseholdRecipeId]
  );

  const familyAllocation = useMemo(() => {
    if (!r9Enabled || !activeR9Config.enable_family_kitchen || !activeHouseholdRecipe) return null;
    return planHouseholdSharedRecipe({
      household: effectiveHousehold,
      recipe: activeHouseholdRecipe,
      snapshot: r9PriceSnapshot,
    });
  }, [r9Enabled, activeR9Config.enable_family_kitchen, effectiveHousehold, activeHouseholdRecipe, r9PriceSnapshot]);

  const groceryPlan = useMemo(() => {
    if (!r9Enabled || !activeR9Config.generate_grocery_list || !weeklyDietPlan) return null;
    const dayNumbers = groceryScope === 'days_1_3' ? [1, 2, 3] : undefined;
    const totalHouseholdServings = effectiveHousehold.members.reduce((s, m) => s + (m.portion_servings || 0), 0);
    return buildSmartGroceryPlan({
      plans: [weeklyDietPlan],
      day_numbers: dayNumbers,
      division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
      snapshot: r9PriceSnapshot,
      pantry_stock_g: pantryStockMap,
      package_sizes_g: packageSizesMap,
      household: includeHouseholdInGrocery ? effectiveHousehold : null,
      household_recipe_batches:
        includeHouseholdInGrocery && activeHouseholdRecipe
          ? [{ recipe: activeHouseholdRecipe, total_servings: totalHouseholdServings }]
          : undefined,
      household_allocations: includeHouseholdInGrocery && familyAllocation ? [familyAllocation] : undefined,
    });
  }, [r9Enabled, activeR9Config.generate_grocery_list, activeR9Config.use_regional_market_prices, weeklyDietPlan, groceryScope, division, r9PriceSnapshot, pantryStockMap, packageSizesMap, includeHouseholdInGrocery, effectiveHousehold, activeHouseholdRecipe, familyAllocation]);

  const day1MealItems = useMemo(() => {
    const d1 = weeklyDietPlan?.days?.[0];
    if (!d1) return [];
    return d1.meals.flatMap(m =>
      m.items
        .filter(it => !it.is_locked && !it.is_recipe_item)
        .map(it => ({
          key: `${m.id}::${it.id}`,
          meal_id: m.id,
          meal_title: m.title_en,
          item_id: it.id,
          food_id: it.food_id,
          food_name_en: it.food_name_en,
          raw_weight_g: it.raw_weight_g,
        }))
    );
  }, [weeklyDietPlan]);

  const liveWhatIfScenario = useMemo<R9WhatIfScenario | null>(() => {
    if (!r9Enabled || !activeR9Config.enable_what_if_simulator || !weeklyDietPlan) return null;
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const swaps: NonNullable<R9WhatIfScenario['food_swaps']> = [];
    if (whatIfSwapTarget && whatIfSwapFoodId && Number(whatIfSwapGrams) > 0) {
      const [meal_id, item_id] = whatIfSwapTarget.split('::');
      if (meal_id && item_id) {
        swaps.push({
          day_number: 1,
          meal_id,
          item_id,
          new_food_id: whatIfSwapFoodId,
          new_raw_g: Number(whatIfSwapGrams),
        });
      }
    }
    return {
      scenario_id: `sim_live_${Date.now()}`,
      patient_id: patient.id,
      visit_id: visitId,
      plan_id: weeklyDietPlan.plan_id,
      plan_version: weeklyDietPlan.version,
      price_snapshot_version: r9PriceSnapshot.snapshot_version,
      label_en: whatIfLabel.trim() || `Hypothetical +${whatIfInflationPct}% scenario`,
      created_at: new Date().toISOString(),
      day_number: 1,
      food_swaps: swaps.length > 0 ? swaps : undefined,
      price_inflation_pct: Number(whatIfInflationPct) || 0,
      override_division: whatIfDivision !== division ? whatIfDivision : undefined,
      new_budget_bdt: Number(whatIfBudgetBdt) > 0 ? Number(whatIfBudgetBdt) : undefined,
    };
  }, [r9Enabled, activeR9Config.enable_what_if_simulator, weeklyDietPlan, currentVisit, patient, r9PriceSnapshot.snapshot_version, whatIfLabel, whatIfInflationPct, whatIfDivision, division, whatIfBudgetBdt, whatIfSwapTarget, whatIfSwapFoodId, whatIfSwapGrams]);

  const whatIfResult = useMemo(() => {
    if (!liveWhatIfScenario || !weeklyDietPlan) return null;
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    return simulateWhatIfScenario({
      scenario: liveWhatIfScenario,
      plan: weeklyDietPlan,
      patient,
      visitId,
      snapshot: r9PriceSnapshot,
      division,
      r5_contract: r5NutritionContract,
    });
  }, [liveWhatIfScenario, weeklyDietPlan, currentVisit, patient, r9PriceSnapshot, division, r5NutritionContract]);

  const handleMasterEnableToggle = (checked: boolean) => {
    if (checked) {
      const allOff =
        !activeR9Config.enable_nutrient_cost_intelligence &&
        !activeR9Config.enable_budget_optimization &&
        !activeR9Config.enable_family_kitchen &&
        !activeR9Config.generate_grocery_list &&
        !activeR9Config.enable_meal_prep_planning &&
        !activeR9Config.enable_what_if_simulator;
      updateR9Config({
        enable_r9_intelligence: true,
        ...(allOff
          ? {
              show_affordability_classification: true,
              use_regional_market_prices: true,
              enable_nutrient_cost_intelligence: true,
              enable_budget_optimization: true,
              enable_family_kitchen: true,
              generate_grocery_list: true,
              enable_meal_prep_planning: true,
              enable_what_if_simulator: true,
            }
          : {}),
      });
    } else {
      updateR9Config({ enable_r9_intelligence: false });
    }
  };

  const handleApplyOptimizedDraft = () => {
    const submission =
      optScope === 'weekly' && weeklyOptResult && weeklyOptResult.proposed_swaps.length > 0
        ? buildProposalSubmissionFromWeeklyOptResult(weeklyOptResult)
        : optResult && optResult.proposed_swaps.length > 0
        ? buildProposalSubmissionFromOptResult(optResult)
        : null;
    if (!submission) return;
    const res = applyR9ProposalAsDraft(submission);
    setActionNotice(
      res.ok
        ? res.message_en
        : `Blocked (${res.failed_checks.join('; ')}): ${res.reason}`
    );
  };

  const handleAuthorizeFlexibleMode = () => {
    if (!currentClinician?.name) {
      setActionNotice('Flexible Prescription authorization blocked: Active licensed clinician sign-in required.');
      return;
    }
    if (currentClinician.role === 'ASSISTANT_DIETITIAN') {
      setActionNotice('Flexible Prescription authorization blocked: Assistant Dietitians cannot approve clinical prescriptions.');
      return;
    }
    const draft = generateFlexibleRxDraft();
    if (!draft) {
      setActionNotice('Blocked: No active patient or visit context.');
      return;
    }
    const res = approveFlexibleRx(currentClinician.name, draft);
    if (res.ok) {
      setActionNotice(`Authorized Flexible Prescription v${res.approved.version} (${res.approved.prescription_mode} mode).`);
    } else if (res.requires_clinician_reauthorization && res.corrected_draft) {
      setActionNotice(`Requires clinician reauthorization: ${res.reason}. A corrected draft (v${res.corrected_draft.version}) has been prepared for review.`);
    } else {
      setActionNotice(`Flexible Prescription authorization blocked: ${res.reason}`);
    }
  };

  const handleAddHouseholdMember = () => {
    if (!newMemberName.trim()) return;
    const allergies = newMemberAllergies
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const member: R9HouseholdMember = {
      member_id: `m_${Date.now()}`,
      name: newMemberName.trim(),
      relationship: newMemberRel.trim() || 'Family Member',
      is_pediatric: newMemberIsPediatric,
      age_years: newMemberAge ? Number(newMemberAge) : undefined,
      clinical_needs_unknown: newMemberIsPediatric,
      confirmed_allergies: allergies,
      disallowed_foods: [],
      potassium_limit_mg: newMemberKLimit ? Number(newMemberKLimit) : undefined,
      portion_servings: Math.max(0.25, Number(newMemberServings) || 1),
      is_clinically_authorized: !newMemberIsPediatric && allergies.length === 0 && !newMemberKLimit,
    };
    saveHousehold({
      ...effectiveHousehold,
      members: [...effectiveHousehold.members, member],
      selected_recipe_ids: activeHouseholdRecipe ? [activeHouseholdRecipe.recipe_id] : effectiveHousehold.selected_recipe_ids,
    });
    setNewMemberName('');
    setNewMemberAllergies('');
    setNewMemberKLimit('');
    setActionNotice(`Added ${member.name} to household "${effectiveHousehold.household_name}".`);
  };

  const handleLinkSavedPatientToHousehold = () => {
    if (!linkPatientId) return;
    const foundRecord = savedPatients.find(p => p.patient.id === linkPatientId);
    if (!foundRecord) return;
    const found = foundRecord.patient;
    if (effectiveHousehold.members.some(m => m.linked_patient_id === found.id)) {
      setActionNotice(`${found.name} is already linked to this household.`);
      return;
    }
    const member = buildHouseholdMemberFromPatient(found, 'Linked Clinic Patient', 1.0);
    saveHousehold({
      ...effectiveHousehold,
      members: [...effectiveHousehold.members, member],
    });
    setLinkPatientId('');
    setActionNotice(`Linked patient ${found.name} into household.`);
  };

  const toggleReportSectionFlag = (key: keyof R9PatientVisitConfig['report_sections'], checked: boolean) => {
    updateR9Config({
      report_sections: {
        ...activeR9Config.report_sections,
        [key]: checked,
      },
    });
  };

  const activeOptProposedSwaps =
    optScope === 'weekly' && weeklyOptResult ? weeklyOptResult.proposed_swaps : optResult?.proposed_swaps || [];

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
                onChange={e => handleMasterEnableToggle(e.target.checked)}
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

        {/* Independent R9 Sub-Module & Patient Report Section Flags (R9-D) */}
        {r9Enabled && (
          <div className="rounded-xl border border-border bg-secondary/20 p-3 space-y-2 text-[11px]" data-testid="r9-module-toggles">
            <div className="font-bold text-foreground">Granular R9 Feature & Patient Report Controls</div>
            <div className="flex flex-wrap gap-3">
              {(
                [
                  { k: 'use_regional_market_prices', label: 'Regional Market Prices' },
                  { k: 'show_affordability_classification', label: 'Affordability Tiers' },
                  { k: 'enable_nutrient_cost_intelligence', label: 'Nutrient Cost Intelligence' },
                  { k: 'enable_budget_optimization', label: 'Budget Optimizer' },
                  { k: 'enable_family_kitchen', label: 'Family Kitchen' },
                  { k: 'generate_grocery_list', label: 'Smart Grocery' },
                  { k: 'enable_meal_prep_planning', label: 'Meal Prep Guide' },
                  { k: 'enable_what_if_simulator', label: 'What-If Simulator' },
                ] as const
              ).map(item => (
                <label key={item.k} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid={`r9-flag-${item.k}`}
                    checked={Boolean(activeR9Config[item.k])}
                    onChange={e => updateR9Config({ [item.k]: e.target.checked })}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-3 pt-1 border-t border-border/60" data-testid="r9-report-section-toggles">
              <span className="font-semibold text-muted-foreground">Patient Report Sections:</span>
              {(
                [
                  { k: 'structured_diet_chart', label: 'Structured Menu' },
                  { k: 'flexible_food_selection_guide', label: 'Flexible Guide' },
                  { k: 'budget_guidance', label: 'Budget Guidance' },
                  { k: 'family_kitchen_instructions', label: 'Family Prep Rules' },
                  { k: 'grocery_list', label: 'Grocery List' },
                  { k: 'meal_preparation_instructions', label: 'Batch Meal Prep' },
                  { k: 'recipe_and_prep_guide', label: 'Approved Patient Recipes' },
                ] as Array<{ k: keyof R9PatientVisitConfig['report_sections']; label: string }>
              ).map(sec => (
                <label key={sec.k} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid={`r9-report-flag-${sec.k}`}
                    checked={Boolean(activeR9Config.report_sections[sec.k])}
                    onChange={e => toggleReportSectionFlag(sec.k, e.target.checked)}
                  />
                  <span>{sec.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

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

      {!r9Enabled && (
        <div data-testid="r9-disabled-notice" className="rounded-2xl border border-border bg-card p-6 text-center space-y-1">
          <div className="font-bold text-sm text-foreground">
            {bn ? 'এই রোগীর জন্য R9 বিশ্লেষণ নিষ্ক্রিয় আছে' : 'R9 Precision Nutrition & Affordability Is Disabled for This Patient/Visit'}
          </div>
          <p className="text-xs text-muted-foreground">
            Enable R9 above only when this patient requires market affordability, flexible food construction, household planning, or grocery guidance.
          </p>
        </div>
      )}

      {r9Enabled && subTab === 'market' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-2 text-xs">
          <h2 className="font-bold text-sm">
            Resolved Regional Market Prices ({activeR9Config.use_regional_market_prices ? division : 'Dhaka Reference'})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {['f_01_0012', 'f_01_0010', 'f_02_0008', 'f_11_0001', 'f_09_0005', 'f_10_0006'].map(fid => {
              const f = R8_BASELINE_FOODS.find(x => x.id === fid)!;
              const res = resolveFoodMarketPrice({
                food_id: fid,
                comparison_group: f.exchange_group || f.category,
                division: activeR9Config.use_regional_market_prices ? division : 'Dhaka',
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

      {r9Enabled && subTab === 'nutrient_cost' && (
        !activeR9Config.enable_nutrient_cost_intelligence ? (
          <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
            Nutrient Cost Intelligence is disabled in R9 Config toggles above.
          </div>
        ) : (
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
        )
      )}

      {r9Enabled && subTab === 'optimizer' && (
        !activeR9Config.enable_budget_optimization ? (
          <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
            Budget Optimization is disabled in R9 Config toggles above.
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4 text-xs" data-testid="r9-optimizer-panel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-sm">U09 Precision Budget Optimizer</h2>
                <div className="text-muted-foreground" data-testid="r9-baseline-day-cost">
                  Baseline Day 1 Known Cost: {baselineDayCost ? `৳${baselineDayCost.known_cost_bdt.toFixed(2)}` : 'No Plan'}
                  {baselineDayCost && baselineDayCost.unpriced_food_ids.length > 0 && ` (${baselineDayCost.unpriced_food_ids.length} unpriced items)`}
                </div>
                {weeklyCostSummary && (
                  <div className="text-[11px] text-muted-foreground" data-testid="r9-baseline-weekly-cost">
                    Full {weeklyCostSummary.day_costs.length}-Day Summed Weekly Cost: <strong>৳{weeklyCostSummary.total_weekly_known_cost_bdt.toFixed(2)}</strong> (Avg ৳{weeklyCostSummary.average_daily_known_cost_bdt.toFixed(2)}/day across actual days)
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="r9-opt-scope-select"
                  value={optScope}
                  onChange={e => setOptScope(e.target.value as 'day1' | 'weekly')}
                  className="rounded-xl border border-border bg-background px-2.5 py-1.5"
                >
                  <option value="day1">Day 1 Only</option>
                  <option value="weekly">Full Weekly Plan (Days 1–7)</option>
                </select>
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    {optScope === 'weekly' && weeklyOptResult ? (
                      <>
                        Optimized Weekly Cost:{' '}
                        <strong>
                          {weeklyOptResult.is_qualitative_only
                            ? 'Qualitative Weekly Ranking (No fabricated BDT)'
                            : `৳${weeklyOptResult.optimized_weekly_cost_bdt?.toFixed(2)} (Weekly Savings: ৳${weeklyOptResult.estimated_weekly_savings_bdt?.toFixed(2)})`}
                        </strong>
                      </>
                    ) : (
                      <>
                        Optimized Day 1 Cost:{' '}
                        <strong>
                          {optResult.is_qualitative_only
                            ? 'Qualitative Economy Ranking (No fabricated BDT)'
                            : `৳${optResult.optimized_daily_cost_bdt?.toFixed(2)} (Savings: ৳${optResult.estimated_daily_savings_bdt?.toFixed(2)})`}
                        </strong>
                      </>
                    )}
                  </div>
                  {activeOptProposedSwaps.length > 0 && (
                    <button
                      type="button"
                      data-testid="r9-apply-opt-draft-btn"
                      onClick={handleApplyOptimizedDraft}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold"
                    >
                      Apply {optScope === 'weekly' ? 'Weekly' : 'Day 1'} Proposal as Draft (Invalidates Approval)
                    </button>
                  )}
                </div>
                {activeOptProposedSwaps.slice(0, 12).map(sw => (
                  <div key={`${sw.day_number}_${sw.item_id}`} className="p-2.5 rounded-xl border border-border bg-background flex justify-between">
                    <div>
                      <span className="font-mono text-[10px] mr-1.5 px-1.5 py-0.5 rounded bg-secondary">D{sw.day_number}</span>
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
        )
      )}

      {r9Enabled && subTab === 'family' && (
        !activeR9Config.enable_family_kitchen ? (
          <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
            Family Kitchen Planner is disabled in R9 Config toggles above.
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4 text-xs" data-testid="r9-family-kitchen-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h2 className="font-bold text-sm">
                  U10 Family Kitchen Planner — {effectiveHousehold.household_name}
                </h2>
                <div className="text-muted-foreground">
                  {familyAllocation && (
                    <>
                      Recipe: <strong>{familyAllocation.recipe_name_en}</strong> | Prep Mode: <strong>{familyAllocation.prep_mode}</strong> | Total Batch: <strong>{familyAllocation.total_batch_raw_g}g</strong>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  data-testid="r9-household-name-input"
                  value={effectiveHousehold.household_name}
                  onChange={e => saveHousehold({ ...effectiveHousehold, household_name: e.target.value })}
                  className="rounded-xl border border-border bg-background px-2.5 py-1 text-xs"
                  placeholder="Household name"
                />
                <select
                  data-testid="r9-household-recipe-select"
                  value={selectedHouseholdRecipeId}
                  onChange={e => {
                    setSelectedHouseholdRecipeId(e.target.value);
                    saveHousehold({ ...effectiveHousehold, selected_recipe_ids: [e.target.value] });
                  }}
                  className="rounded-xl border border-border bg-background px-2.5 py-1 text-xs"
                >
                  {availableRecipes.map(r => (
                    <option key={r.recipe_id} value={r.recipe_id}>{r.name_en}</option>
                  ))}
                </select>
              </div>
            </div>

            {familyAllocation?.cross_contact_warning_en && (
              <div className="p-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold">
                {familyAllocation.cross_contact_warning_en}
              </div>
            )}

            <div className="space-y-2">
              {effectiveHousehold.members.map(member => {
                const alloc = familyAllocation?.member_allocations.find(a => a.member_id === member.member_id);
                return (
                  <div key={member.member_id} className="p-2.5 rounded-xl border border-border bg-background flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <div className="font-bold">
                        {member.name} ({member.relationship}) · {member.portion_servings} servings
                        {alloc ? ` · ${alloc.edible_portion_g}g edible` : ''}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Allergies: {member.confirmed_allergies.length > 0 ? member.confirmed_allergies.join(', ') : 'None'}
                        {member.potassium_limit_mg ? ` · K limit: ${member.potassium_limit_mg}mg` : ''}
                      </div>
                      {alloc?.note_en && <div className="text-[11px] text-amber-600">{alloc.note_en}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={member.is_clinically_authorized}
                          onChange={e =>
                            saveHousehold({
                              ...effectiveHousehold,
                              members: effectiveHousehold.members.map(m =>
                                m.member_id === member.member_id
                                  ? { ...m, is_clinically_authorized: e.target.checked, clinical_needs_unknown: !e.target.checked && m.is_pediatric }
                                  : m
                              ),
                            })
                          }
                        />
                        <span>Clinically Authorized</span>
                      </label>
                      <span className="px-2 py-0.5 rounded bg-secondary font-bold">{alloc?.clinical_status || 'pending'}</span>
                      {effectiveHousehold.members.length > 1 && member.linked_patient_id !== patient.id && (
                        <button
                          type="button"
                          aria-label={`Remove ${member.name}`}
                          onClick={() =>
                            saveHousehold({
                              ...effectiveHousehold,
                              members: effectiveHousehold.members.filter(m => m.member_id !== member.member_id),
                            })
                          }
                          className="p-1 text-rose-600 hover:bg-rose-500/10 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Persistent Add Household Member / Link Saved Patient */}
            <div className="rounded-xl border border-border bg-secondary/20 p-3 space-y-2">
              <div className="font-bold">Add Family Member or Link Registered Patient</div>
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                <input
                  data-testid="r9-member-name-input"
                  value={newMemberName}
                  onChange={e => setNewMemberName(e.target.value)}
                  placeholder="Member name"
                  className="rounded-lg border border-border bg-background px-2 py-1"
                />
                <input
                  value={newMemberRel}
                  onChange={e => setNewMemberRel(e.target.value)}
                  placeholder="Relationship"
                  className="rounded-lg border border-border bg-background px-2 py-1"
                />
                <input
                  data-testid="r9-member-allergy-input"
                  value={newMemberAllergies}
                  onChange={e => setNewMemberAllergies(e.target.value)}
                  placeholder="Allergies (comma sep)"
                  className="rounded-lg border border-border bg-background px-2 py-1"
                />
                <input
                  type="number"
                  value={newMemberKLimit}
                  onChange={e => setNewMemberKLimit(e.target.value)}
                  placeholder="K limit mg (opt)"
                  className="rounded-lg border border-border bg-background px-2 py-1"
                />
                <input
                  type="number"
                  step="0.25"
                  value={newMemberServings}
                  onChange={e => setNewMemberServings(e.target.value)}
                  placeholder="Servings"
                  className="rounded-lg border border-border bg-background px-2 py-1"
                />
                <button
                  type="button"
                  data-testid="r9-add-member-btn"
                  onClick={handleAddHouseholdMember}
                  className="px-3 py-1 rounded-lg bg-primary text-primary-foreground font-bold flex items-center justify-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Member</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={newMemberIsPediatric}
                    onChange={e => setNewMemberIsPediatric(e.target.checked)}
                  />
                  <span>Pediatric / Unverified Clinical Needs</span>
                </label>
                {newMemberIsPediatric && (
                  <input
                    type="number"
                    value={newMemberAge}
                    onChange={e => setNewMemberAge(e.target.value)}
                    placeholder="Child age"
                    className="w-20 rounded-lg border border-border bg-background px-2 py-0.5"
                  />
                )}
                {savedPatients.length > 1 && (
                  <div className="flex items-center gap-1.5 ml-auto">
                    <select
                      value={linkPatientId}
                      onChange={e => setLinkPatientId(e.target.value)}
                      className="rounded-lg border border-border bg-background px-2 py-1"
                    >
                      <option value="">Link existing patient...</option>
                      {savedPatients
                        .filter(p => p.patient.id !== patient.id)
                        .map(p => (
                          <option key={p.patient.id} value={p.patient.id}>{p.patient.name}</option>
                        ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleLinkSavedPatientToHousehold}
                      className="px-2.5 py-1 rounded-lg border border-border bg-card font-semibold"
                    >
                      Link Patient
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      )}

      {r9Enabled && subTab === 'grocery' && (
        !activeR9Config.generate_grocery_list ? (
          <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
            Smart Grocery Planner is disabled in R9 Config toggles above.
          </div>
        ) : groceryPlan ? (
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4 text-xs" data-testid="r9-grocery-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-sm">
                  U12 Smart Grocery & Meal Preparation ({groceryPlan.is_draft_derived ? 'DRAFT-DERIVED' : 'APPROVED PLAN'})
                </h2>
                <div className="text-muted-foreground">
                  Known Subtotal: <strong>৳{groceryPlan.known_subtotal_bdt.toFixed(2)}</strong> | Unpriced Items: {groceryPlan.unpriced_count}
                  {groceryPlan.included_household_name ? ` · + Household Batch (${groceryPlan.included_household_name})` : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="r9-grocery-scope-select"
                  value={groceryScope}
                  onChange={e => setGroceryScope(e.target.value as 'all' | 'days_1_3')}
                  className="rounded-xl border border-border bg-background px-2 py-1"
                >
                  <option value="all">Full Weekly Plan</option>
                  <option value="days_1_3">Days 1–3 Only</option>
                </select>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    data-testid="r9-grocery-include-household"
                    checked={includeHouseholdInGrocery}
                    onChange={e => setIncludeHouseholdInGrocery(e.target.checked)}
                  />
                  <span>Include Household Batch</span>
                </label>
                <label className="flex items-center gap-1">
                  <span>Pantry Rice (g):</span>
                  <input
                    data-testid="r9-pantry-rice-input"
                    type="number"
                    value={pantryStockMap['f_01_0012'] ?? 0}
                    onChange={e =>
                      setPantryStockMap(prev => ({ ...prev, f_01_0012: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-20 rounded-xl border border-border bg-background px-2 py-1"
                  />
                </label>
                <button
                  type="button"
                  data-testid="r9-print-grocery-btn"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-xl border border-border bg-background font-bold flex items-center gap-1"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print</span>
                </button>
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
                    <th className="p-2">Pkg / Rounded</th>
                    <th className="p-2">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {groceryPlan.items.map(it => (
                    <tr key={it.food_id}>
                      <td className="p-2 font-medium">{it.food_name_en}</td>
                      <td className="p-2">{it.raw_edible_required_g}</td>
                      <td className="p-2">{it.as_purchased_required_g}</td>
                      <td className="p-2">
                        <input
                          type="number"
                          value={pantryStockMap[it.food_id] ?? 0}
                          onChange={e =>
                            setPantryStockMap(prev => ({
                              ...prev,
                              [it.food_id]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-16 rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
                        />
                      </td>
                      <td className="p-2 font-bold">{it.remaining_to_purchase_g}</td>
                      <td className="p-2">
                        {it.rounded_purchase_packages !== undefined
                          ? `${it.rounded_purchase_packages} x ${it.package_size_g}g (${it.rounded_purchase_g}g)`
                          : `${it.rounded_purchase_g}g`}
                      </td>
                      <td className="p-2">{it.estimated_cost_bdt !== null ? `৳${it.estimated_cost_bdt.toFixed(2)}` : 'Unpriced'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {activeR9Config.enable_meal_prep_planning && groceryPlan.meal_prep_schedule && groceryPlan.meal_prep_schedule.length > 0 && (
              <div className="pt-2 border-t border-border space-y-2" data-testid="r9-batch-prep-panel">
                <div className="font-bold text-sm">Batch Meal Prep & Food Safety Schedule</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {groceryPlan.meal_prep_schedule.map((mp, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl border border-border bg-background space-y-1">
                      <div className="font-bold">{bn ? mp.category_bn : mp.category_en}</div>
                      <div className="text-[11px] text-muted-foreground">{bn ? mp.prep_task_bn : mp.prep_task_en}</div>
                      {mp.separate_prep_members && mp.separate_prep_members.length > 0 && (
                        <div className="text-[11px] text-rose-600 font-semibold">
                          Separate Allergen/Limit Cookware: {mp.separate_prep_members.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null
      )}

      {r9Enabled && subTab === 'whatif' && (
        !activeR9Config.enable_what_if_simulator ? (
          <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
            What-If Simulator is disabled in R9 Config toggles above.
          </div>
        ) : whatIfResult && liveWhatIfScenario ? (
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4 text-xs" data-testid="r9-whatif-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-sm">U13 Non-Destructive Multi-Scenario Nutrition What-If Simulator</h2>
              <button
                type="button"
                data-testid="r9-save-scenario-btn"
                onClick={() => {
                  saveWhatIfScenario({ scenario: liveWhatIfScenario, result: whatIfResult });
                  setActionNotice(`Saved scenario "${liveWhatIfScenario.label_en}" for comparison.`);
                }}
                className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground font-bold"
              >
                Save Scenario for Comparison
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Scenario Name</span>
                <input
                  value={whatIfLabel}
                  onChange={e => setWhatIfLabel(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-2 py-1"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Price Inflation %</span>
                <input
                  data-testid="r9-whatif-inflation-input"
                  type="number"
                  value={whatIfInflationPct}
                  onChange={e => setWhatIfInflationPct(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-2 py-1"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Market Region</span>
                <select
                  value={whatIfDivision}
                  onChange={e => setWhatIfDivision(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-2 py-1"
                >
                  {DIVISIONS.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Target Budget BDT (Optional)</span>
                <input
                  type="number"
                  value={whatIfBudgetBdt}
                  onChange={e => setWhatIfBudgetBdt(e.target.value)}
                  placeholder="e.g. 140"
                  className="w-full rounded-xl border border-border bg-background px-2 py-1"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-xl border border-border bg-secondary/20">
              <select
                data-testid="r9-whatif-swap-target"
                value={whatIfSwapTarget}
                onChange={e => setWhatIfSwapTarget(e.target.value)}
                className="rounded-lg border border-border bg-background px-2 py-1"
              >
                <option value="">(Optional) Swap Meal Item...</option>
                {day1MealItems.map(it => (
                  <option key={it.key} value={it.key}>
                    {it.meal_title}: {it.food_name_en} ({it.raw_weight_g}g)
                  </option>
                ))}
              </select>
              <select
                data-testid="r9-whatif-swap-food"
                value={whatIfSwapFoodId}
                onChange={e => setWhatIfSwapFoodId(e.target.value)}
                className="rounded-lg border border-border bg-background px-2 py-1"
              >
                <option value="">Replacement Food...</option>
                {R8_BASELINE_FOODS.slice(0, 60).map(f => (
                  <option key={f.id} value={f.id}>{f.name_en}</option>
                ))}
              </select>
              <input
                type="number"
                value={whatIfSwapGrams}
                onChange={e => setWhatIfSwapGrams(e.target.value)}
                placeholder="Grams raw"
                className="rounded-lg border border-border bg-background px-2 py-1"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl border border-border bg-background">
                <div className="text-muted-foreground">Baseline Day Cost</div>
                <div className="text-lg font-bold">৳{whatIfResult.baseline_cost_bdt?.toFixed(2) ?? 'N/A'}</div>
              </div>
              <div className="p-3 rounded-xl border border-border bg-background">
                <div className="text-muted-foreground">Simulated Day Cost (+{whatIfInflationPct}%)</div>
                <div className="text-lg font-bold text-amber-600">৳{whatIfResult.simulated_cost_bdt?.toFixed(2) ?? 'N/A'}</div>
                {whatIfResult.budget_variance_bdt !== null && whatIfResult.budget_variance_bdt !== undefined && (
                  <div className="text-[11px] text-muted-foreground">
                    Budget delta: {whatIfResult.budget_variance_bdt > 0 ? `+৳${whatIfResult.budget_variance_bdt}` : `৳${whatIfResult.budget_variance_bdt}`}
                  </div>
                )}
              </div>
              <div className="p-3 rounded-xl border border-border bg-background">
                <div className="text-muted-foreground">Safety & Price Coverage</div>
                <div className="text-lg font-bold">{whatIfResult.safety_compliant ? 'SAFE' : 'BLOCKED'} ({whatIfResult.price_coverage_pct}%)</div>
                {whatIfResult.safety_violations.length > 0 && (
                  <div className="text-[11px] text-rose-600 mt-0.5">{whatIfResult.safety_violations[0]}</div>
                )}
              </div>
            </div>

            {r9SavedScenarios.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-border" data-testid="r9-saved-scenarios-list">
                <div className="font-bold">Saved Scenario Comparison ({r9SavedScenarios.length})</div>
                <div className="space-y-1.5">
                  {r9SavedScenarios.map(entry => (
                    <div key={entry.scenario.scenario_id} className="p-2.5 rounded-xl border border-border bg-background flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold">{entry.scenario.label_en}</span>
                        <span className="ml-2 text-muted-foreground">
                          ৳{entry.result.baseline_cost_bdt?.toFixed(2)} → ৳{entry.result.simulated_cost_bdt?.toFixed(2)} ({entry.result.safety_compliant ? 'SAFE' : 'UNSAFE'})
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {entry.scenario.food_swaps && entry.scenario.food_swaps.length > 0 && weeklyDietPlan && (
                          <button
                            type="button"
                            onClick={() => {
                              const sub = buildProposalSubmissionFromWhatIf(entry.scenario, weeklyDietPlan);
                              if (!sub) return;
                              const res = applyR9ProposalAsDraft(sub);
                              setActionNotice(res.ok ? res.message_en : `Blocked: ${res.reason}`);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold text-[11px]"
                          >
                            Apply Swap as Draft
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteWhatIfScenario(entry.scenario.scenario_id)}
                          className="p-1 text-rose-600 hover:bg-rose-500/10 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              Simulated scenarios are non-destructive and never write to the central market price database. Food swaps can be promoted only through validated Draft application.
            </p>
          </div>
        ) : null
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
