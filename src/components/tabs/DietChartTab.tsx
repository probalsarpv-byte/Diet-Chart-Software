'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { usePractice } from '@/context/PracticeContext';
import { R18OptimizationStudio } from '@/components/precision-optimization/R18OptimizationStudio';
import { 
  Utensils, 
  RotateCcw, 
  Plus, 
  Trash2, 
  RefreshCw, 
  AlertTriangle, 
  Check, 
  Sparkles, 
  Info,
  Layers,
  ChevronDown,
  CookingPot,
  ShieldAlert,
  ShieldCheck,
  Lock,
  Unlock,
  AlertOctagon,
  CheckCircle2,
  AlertCircle,
  Copy,
  Calendar,
  FileText,
  Sliders,
  CheckSquare,
  Eye,
  Clock,
  Sun,
  Moon,
  Flame
} from 'lucide-react';
import { FoodExchangeItem, FoodItem } from '@/types';
import { evaluateFoodSubstitutions } from '@/engine/r8/substitutionEngine';
import { foodBelongsToCategory } from '@/engine/r8/foodFoundation';
import { normalizeRotationMode,summarizeWeeklyFoodRotation,type FoodRotationMode } from '@/engine/mealScaler';
import { R8SubstitutionMode } from '@/types/r8FoodKnowledge';
import {
  evaluateRealTimeDietFeedback,
  generateDietCandidateSuggestions,
  ClinicalAuthoringMode,
  ClinicalDeliveryMode
} from '@/engine/r91/authoringEngine';
import { evaluateFastingEligibility } from '@/clinical-safety/fastingSafetyEngine';
import { parseTimeString } from '@/clinical-safety/mealTimingEngine';
import { evaluateMenstrualCycleNutritionContext } from '@/engine/r91/menstrualCycleEngine';

export const DietChartTab: React.FC = () => {
  const { 
    patient,
    updatePatient,
    currentVisit,
    p2AnalysisResult,
    r5NutritionContract,
    r4Protocol,
    dietChart, 
    isDietPlanDirty,
    recalculateDietPlan,
    dismissDirtyWarning,
    updateMealItemRawGrams, 
    swapMealItemAlternative, 
    removeMealItem, 
    addMealItem, 
    resetDietChartToAutoScaled, 
    allFoods, 
    trafficLight, 
    language,
    clinicalSafetyEvaluation,
    interventionApproval,
    approveCurrentIntervention,
    lockState,
    toggleItemLock,
    // Step 05: 7-Day Planning & E09 Independent Workspaces
    weeklyDietPlan,
    visitPrescriptionWorkspace,
    workspaceStatusBadges,
    pendingWorkspaceInitMode,
    workspaceActionError,
    clearWorkspaceActionError,
    dietAuthoringMode,
    setDietAuthoringMode,
    dietDeliveryMode,
    setDietDeliveryMode,
    createManualWeeklyPlan,
    initializeHybridWorkspace,
    confirmResetActiveWorkspace,
    recoverPreviousActiveWorkspaceRevision,
    selectPrescriptionWorkspaceForReport,
    activeDayNumber,
    setActiveDayNumber,
    generateWeeklyPlan,
    regenerateDay,
    updateDayMealItemRawGrams,
    swapDayMealItemAlternative,
    removeDayMealItem,
    addDayMealItem,
    toggleDayLock,
    toggleMealLockInDay,
    toggleItemLockInDay,
    copyDayPlan,
    approveWeeklyPlan,
    weeklyPlanApprovalError,
    clearWeeklyPlanApprovalError,
    activeFlexibleRx,
    generateFlexibleRxDraft,
    r17Contract,
    setActiveTab
  } = usePractice();

  const bn = language === 'bn';
  const [varietyChoice,setVarietyChoice]=useState<FoodRotationMode|undefined>(undefined);
  const varietyMode=varietyChoice??normalizeRotationMode(weeklyDietPlan?.food_variety_mode);
  useEffect(()=>{setVarietyChoice(undefined);},[patient?.id,patient?.current_visit_id,dietAuthoringMode]);
  const foodVariety=useMemo(()=>summarizeWeeklyFoodRotation(weeklyDietPlan?.days||[],allFoods),[weeklyDietPlan?.days,allFoods]);
  const [isClientMounted, setIsClientMounted] = useState(false);
  useEffect(() => {
    setIsClientMounted(true);
  }, []);
  const [selectedMealForAdd, setSelectedMealForAdd] = useState<string | null>(null);
  const [selectedFoodIdToAdd, setSelectedFoodIdToAdd] = useState<string>('');
  const [addFoodGrams, setAddFoodGrams] = useState<number>(100);
  const [foodSearchQuery, setFoodSearchQuery] = useState<string>('');
  const [foodCategoryFilter, setFoodCategoryFilter] = useState<string>('all');
  const [foodSafetyFilter, setFoodSafetyFilter] = useState<'all' | 'green' | 'yellow'>('all');

  // Copy Day Modal state
  const [isCopyModalOpen, setIsCopyModalOpen] = useState<boolean>(false);
  const [showR18Studio, setShowR18Studio] = useState<boolean>(false);
  const [copySourceDay, setCopySourceDay] = useState<number>(activeDayNumber);
  const [copyTargetDay, setCopyTargetDay] = useState<number>(activeDayNumber === 1 ? 2 : 1);

  // Clinician Sign-Off Modal state
  const [isSignOffModalOpen, setIsSignOffModalOpen] = useState<boolean>(false);
  const [clinicianIdInput, setClinicianIdInput] = useState<string>('DR_NUTRITION_01');
  const [clinicianNotesInput, setClinicianNotesInput] = useState<string>('');
  const [approvalFeedback, setApprovalFeedback] = useState<string | null>(null);
  const [pendingConfirmResetAction, setPendingConfirmResetAction] = useState<'blank_manual' | 'regenerate_auto' | null>(null);

  // R8 Smart Substitution Modal state
  const [r8SwapTarget, setR8SwapTarget] = useState<{
    mealId: string;
    itemId: string;
    foodId: string;
    foodName: string;
    rawGrams: number;
  } | null>(null);
  const [r8SwapMode, setR8SwapMode] = useState<R8SubstitutionMode>('energy_matched');
  const [r8SwapError, setR8SwapError] = useState<string | null>(null);

  const activeDayPlan = weeklyDietPlan?.days?.find(d => d.day_number === activeDayNumber);

  const r8SwapResponse = useMemo(() => {
    if (!r8SwapTarget || !patient) return null;
    const currentMeal = activeDayPlan?.meals?.find(m => m.id === r8SwapTarget.mealId);
    const currentMealItems = (currentMeal?.items || []).map(i => ({
      item_id: i.id,
      food_id: i.food_id,
      raw_weight_g: i.raw_weight_g,
      is_recipe_item: i.is_recipe_item,
      recipe_reference: i.recipe_reference,
    }));
    const currentDailyItems = (activeDayPlan?.meals || []).flatMap(m =>
      (m.items || []).map(i => ({
        item_id: i.id,
        meal_id: m.id,
        food_id: i.food_id,
        raw_weight_g: i.raw_weight_g,
        is_recipe_item: i.is_recipe_item,
        recipe_reference: i.recipe_reference,
      }))
    );
    return evaluateFoodSubstitutions(
      {
        original_food_id: r8SwapTarget.foodId,
        original_raw_grams: r8SwapTarget.rawGrams,
        target_day_number: activeDayNumber,
        meal_id: r8SwapTarget.mealId,
        target_item_id: r8SwapTarget.itemId,
        patient,
        visit_id: currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id,
        mode: r8SwapMode,
        max_results: 6,
        current_meal_items: currentMealItems,
        current_daily_items: currentDailyItems,
        traffic_light: trafficLight,
        r5_nutrition_contract: r5NutritionContract,
      },
      allFoods
    );
  }, [r8SwapTarget, r8SwapMode, patient, currentVisit, activeDayPlan, activeDayNumber, trafficLight, r5NutritionContract, allFoods]);

  // Auto-generate weekly plan ONLY when Automatic authoring mode is active and has not been created yet
  useEffect(() => {
    if (
      !weeklyDietPlan &&
      patient?.id &&
      dietAuthoringMode === 'automatic' &&
      !visitPrescriptionWorkspace?.workspaces?.automatic
    ) {
      generateWeeklyPlan();
    }
  }, [weeklyDietPlan, patient?.id, dietAuthoringMode, visitPrescriptionWorkspace, generateWeeklyPlan]);

  // Keep copySourceDay in sync with activeDayNumber
  useEffect(() => {
    setCopySourceDay(activeDayNumber);
    setCopyTargetDay(activeDayNumber === 1 ? 2 : 1);
  }, [activeDayNumber]);

  const currentDayPlan = weeklyDietPlan?.days?.find(d => d.day_number === activeDayNumber) || weeklyDietPlan?.days?.[0];
  const activeMeals = currentDayPlan ? currentDayPlan.meals : dietChart;

  // Active Day Totals & Variances
  const totalKcal = currentDayPlan?.summary?.calories ?? activeMeals.reduce((sum, m) => sum + m.meal_calories, 0);
  const totalProtein = currentDayPlan?.summary?.protein_g ?? Math.round(activeMeals.reduce((sum, m) => sum + m.meal_protein_g, 0) * 10) / 10;
  const totalCarbs = currentDayPlan?.summary?.carbs_g ?? Math.round(activeMeals.reduce((sum, m) => sum + m.meal_carbs_g, 0) * 10) / 10;
  const totalFat = currentDayPlan?.summary?.fat_g ?? Math.round(activeMeals.reduce((sum, m) => sum + m.meal_fat_g, 0) * 10) / 10;
  const totalFiber = currentDayPlan?.summary?.fiber_g ?? Math.round(activeMeals.reduce((sum, m) => sum + m.items.reduce((isum, item) => isum + item.fiber_g, 0), 0) * 10) / 10;
  const avgGl = currentDayPlan?.summary?.gl ?? Math.round(activeMeals.reduce((sum, m) => sum + m.meal_gl, 0));
  const totalPral = currentDayPlan?.summary?.pral ?? Math.round(activeMeals.reduce((sum, m) => sum + m.meal_pral, 0) * 10) / 10;

  const targetKcal = weeklyDietPlan?.target_macros?.calories ?? patient.calculated.target_calories;
  const targetProtein = weeklyDietPlan?.target_macros?.protein_g ?? patient.calculated.target_protein_g;
  const targetCarbs = weeklyDietPlan?.target_macros?.carbs_g ?? patient.calculated.target_carbs_g;
  const targetFat = weeklyDietPlan?.target_macros?.fat_g ?? patient.calculated.target_fat_g;

  // Step 05 Phase 6: Meal Structure, Fasting Schedule & Nutritional Adequacy
  const currentStructure = currentDayPlan?.meal_structure || weeklyDietPlan?.meal_structure || '3_meals_1_snack';
  const currentFasting = currentDayPlan?.fasting_schedule || weeklyDietPlan?.fasting_schedule;
  const currentAdequacy = currentDayPlan?.nutritional_adequacy || weeklyDietPlan?.nutritional_adequacy;

  // Dynamic fasting schedule formatters (never hard-code 12 PM - 8 PM unless provided in schedule)
  const fastingScheduleTextEn = useMemo(() => {
    if (!currentFasting) return '';
    const start = currentFasting.eating_window_start || currentFasting.first_meal_time;
    const end = currentFasting.eating_window_end || currentFasting.last_meal_time;
    const hours = currentFasting.planned_fasting_hours || currentFasting.actual_fasting_hours || 16;
    if (start && end) {
      return `${start} – ${end} (${hours}h Fast)`;
    }
    return '(Schedule to be set with patient)';
  }, [currentFasting]);

  const fastingScheduleTextBn = useMemo(() => {
    if (!currentFasting) return '';
    const start = currentFasting.eating_window_start || currentFasting.first_meal_time;
    const end = currentFasting.eating_window_end || currentFasting.last_meal_time;
    const hours = currentFasting.planned_fasting_hours || currentFasting.actual_fasting_hours || 16;
    if (start && end) {
      return `${start} – ${end} (${hours} ঘণ্টা উপবাস)`;
    }
    return '(রোগীর সাথে সময় নির্ধারণ সাপেক্ষ)';
  }, [currentFasting]);

  const structureLabels: Record<string, { en: string; bn: string }> = {
    '3_meals': { en: '3 Regular Meals', bn: '৩টি নিয়মিত প্রধান আহার' },
    '3_meals_1_snack': { en: '3 Meals + 1 Snack', bn: '৩টি আহার + ১টি নাস্তা' },
    '5_meals_traditional': { en: '5 Meals (Ayurvedic/Morning Protocol)', bn: '৫টি আহার (ভোরের প্রোটোকলসহ)' },
    'intermittent_fasting_16_8': {
      en: currentFasting?.planned_fasting_hours
        ? `${currentFasting.planned_fasting_hours}:${24 - currentFasting.planned_fasting_hours} Time-Restricted Eating`
        : 'Time-Restricted Fasting Window',
      bn: currentFasting?.planned_fasting_hours
        ? `${currentFasting.planned_fasting_hours}:${24 - currentFasting.planned_fasting_hours} টাইম-রেস্ট্রিক্টেড ফাস্টিং`
        : 'নির্ধারিত উপবাস উইন্ডো'
    }
  };

  // Dynamic R9.1-D Fasting Eligibility, Menstrual Cycle & Timeline Geometry
  const [showFastingConfigurator, setShowFastingConfigurator] = useState(false);
  const [fastRegimenDraft, setFastRegimenDraft] = useState<string>(
    patient.fasting_regimen?.regimen_type || (patient.dietary_preferences?.meal_structure === 'intermittent_fasting_16_8' ? 'intermittent_fasting_16_8' : 'none')
  );
  const [fastStartDraft, setFastStartDraft] = useState<string>(
    patient.fasting_regimen?.eating_window_start || (patient.shift_worker ? '06:00 PM' : '12:00 PM')
  );
  const [fastEndDraft, setFastEndDraft] = useState<string>(
    patient.fasting_regimen?.eating_window_end || (patient.shift_worker ? '02:00 AM' : '08:00 PM')
  );
  const [fastHoursDraft, setFastHoursDraft] = useState<number>(
    patient.fasting_regimen?.planned_fasting_hours || 16
  );

  // Sync fasting draft state whenever active patient, consultation visit, or clinical fasting regimen changes
  useEffect(() => {
    setFastRegimenDraft(
      patient.fasting_regimen?.regimen_type ||
        (patient.dietary_preferences?.meal_structure === 'intermittent_fasting_16_8' ? 'intermittent_fasting_16_8' : 'none')
    );
    setFastStartDraft(
      patient.fasting_regimen?.eating_window_start || (patient.shift_worker ? '06:00 PM' : '12:00 PM')
    );
    setFastEndDraft(
      patient.fasting_regimen?.eating_window_end || (patient.shift_worker ? '02:00 AM' : '08:00 PM')
    );
    setFastHoursDraft(patient.fasting_regimen?.planned_fasting_hours || 16);
  }, [
    patient.id,
    patient.current_visit_id,
    patient.fasting_regimen?.regimen_type,
    patient.fasting_regimen?.eating_window_start,
    patient.fasting_regimen?.eating_window_end,
    patient.fasting_regimen?.planned_fasting_hours,
    patient.dietary_preferences?.meal_structure,
    patient.shift_worker
  ]);

  const liveFastingEval = useMemo(
    () => evaluateFastingEligibility(patient, fastRegimenDraft === 'none' ? undefined : fastHoursDraft),
    [patient, fastRegimenDraft, fastHoursDraft]
  );
  const liveCycleEval = useMemo(
    () => evaluateMenstrualCycleNutritionContext(patient),
    [patient]
  );

  const timelineSegments = useMemo(() => {
    const startStr = currentFasting?.is_fasting || currentStructure === 'intermittent_fasting_16_8'
      ? (currentFasting?.eating_window_start || currentFasting?.first_meal_time || '12:00 PM')
      : '07:00 AM';
    const endStr = currentFasting?.is_fasting || currentStructure === 'intermittent_fasting_16_8'
      ? (currentFasting?.eating_window_end || currentFasting?.last_meal_time || '09:00 PM')
      : '09:00 PM';
    const pStart = parseTimeString(startStr);
    const pEnd = parseTimeString(endStr);
    if (!pStart || !pEnd) {
      return [{ leftPct: 29.16, widthPct: 58.33, label: '7 AM – 9 PM' }];
    }
    const startPct = (pStart.totalMinutes / 1440) * 100;
    const endPct = (pEnd.totalMinutes / 1440) * 100;
    if (pStart.totalMinutes <= pEnd.totalMinutes) {
      return [{ leftPct: startPct, widthPct: Math.max(4, endPct - startPct), label: `${pStart.display12h} – ${pEnd.display12h}` }];
    }
    return [
      { leftPct: startPct, widthPct: Math.max(2, 100 - startPct), label: `${pStart.display12h} →` },
      { leftPct: 0, widthPct: Math.max(2, endPct), label: `→ ${pEnd.display12h}` }
    ];
  }, [currentFasting, currentStructure]);

  const applyFastingConfiguration = (scope: 'full_week' | 'day_only') => {
    const isFasting = fastRegimenDraft !== 'none';
    const existingReg = patient.fasting_regimen || {
      is_prescribed_fasting: isFasting,
      regimen_type: fastRegimenDraft as any,
      planned_fasting_hours: isFasting ? fastHoursDraft : 0,
      eating_window_start: fastStartDraft,
      eating_window_end: fastEndDraft,
      day_specific_overrides: {}
    };
    const nextRegimen = scope === 'full_week'
      ? {
          ...existingReg,
          is_prescribed_fasting: isFasting,
          regimen_type: fastRegimenDraft as any,
          planned_fasting_hours: isFasting ? fastHoursDraft : 0,
          eating_window_start: fastStartDraft,
          eating_window_end: fastEndDraft,
          is_shift_work_overnight: Boolean(patient.shift_worker)
        }
      : {
          ...existingReg,
          day_specific_overrides: {
            ...(existingReg.day_specific_overrides || {}),
            [activeDayNumber]: {
              is_fasting: isFasting,
              regimen_type: fastRegimenDraft as any,
              planned_fasting_hours: isFasting ? fastHoursDraft : 0,
              eating_window_start: fastStartDraft,
              eating_window_end: fastEndDraft,
              reason: `Day ${activeDayNumber} individualized override`
            }
          }
        };
    updatePatient({
      fasting_regimen: nextRegimen,
      fasting_eligibility: evaluateFastingEligibility(
        { ...patient, fasting_regimen: nextRegimen },
        isFasting ? fastHoursDraft : undefined
      ).eligibility,
      dietary_preferences: {
        ...patient.dietary_preferences,
        meal_structure: scope === 'full_week'
          ? (isFasting ? 'intermittent_fasting_16_8' : '3_meals_1_snack')
          : patient.dietary_preferences?.meal_structure
      }
    });
  };

  const greenIds = useMemo(() => new Set(trafficLight.green.map(g => g.id)), [trafficLight.green]);
  const yellowIds = useMemo(() => new Set(trafficLight.yellow.map(y => y.id)), [trafficLight.yellow]);
  const redIds = useMemo(() => new Set(trafficLight.red.map(r => r.id)), [trafficLight.red]);

  // Fluid Guidance: Align with patient.fluid_prescription, R4 Protocol Hydration & Hydration Engine bounds
  const fluidPrescription = p2AnalysisResult?.p3PlanningContext?.prescriptions?.fluid;
  const patientFluidRestriction = patient.clinical_safety?.fluid_restriction;
  const patientOrderLimit = patient.fluid_prescription?.total_fluid_limit_ml;
  const r4HydrationLimit = r4Protocol?.hydration?.is_restricted ? r4Protocol.hydration.clinician_fluid_limit_ml : undefined;
  const hasFluidLimit = Boolean(
    (patient.fluid_prescription?.is_restricted && patientOrderLimit && patientOrderLimit > 0) ||
    (r4Protocol?.hydration?.is_restricted && r4HydrationLimit && r4HydrationLimit > 0) ||
    (fluidPrescription && fluidPrescription.hasConfirmedLimit && fluidPrescription.numericalLimit) ||
    (patientFluidRestriction && patientFluidRestriction.is_restricted && patientFluidRestriction.limit_ml)
  );
  const fluidLimitMl =
    (patientOrderLimit && patientOrderLimit > 0 ? patientOrderLimit : undefined) ||
    (r4HydrationLimit && r4HydrationLimit > 0 ? r4HydrationLimit : undefined) ||
    fluidPrescription?.numericalLimit ||
    patientFluidRestriction?.limit_ml;
  const fluidLimitReason =
    (patient.fluid_prescription as any)?.clinical_reason ||
    (patient.fluid_prescription as any)?.restriction_reason_en ||
    r4Protocol?.hydration?.restriction_reason_en ||
    fluidPrescription?.clinicalReason ||
    patientFluidRestriction?.condition ||
    '';

  const hasWeight = typeof patient.weight_kg === 'number' && patient.weight_kg > 0;
  const actOffset =
    patient.activity_level === 'very_active' ? 600 : patient.activity_level === 'moderately_active' ? 300 : 0;
  const isPediatricPatient = (patient.age !== undefined && patient.age < 18) || patient.population_group === 'pediatric';
  const clampedHydroTarget = (() => {
    if (r4Protocol?.hydration?.baseline_fluid_target_ml && r4Protocol.hydration.baseline_fluid_target_ml > 0) {
      return r4Protocol.hydration.baseline_fluid_target_ml;
    }
    if (!hasWeight) return null;
    const w = patient.weight_kg;
    if (isPediatricPatient) {
      const ped = w <= 10 ? w * 100 : w <= 20 ? 1000 + (w - 10) * 50 : 1500 + (w - 20) * 20;
      return Math.max(800, Math.round(ped)) + actOffset;
    }
    let adultBase = Math.round((w * 32) / 50) * 50;
    adultBase = w < 50 ? Math.max(1400, adultBase) : Math.max(1800, adultBase);
    adultBase = Math.min(2800, adultBase);
    return adultBase + actOffset;
  })();
  const estimatedMinFluid = clampedHydroTarget ? Math.max(800, clampedHydroTarget - 150) : null;
  const estimatedMaxFluid = clampedHydroTarget ? clampedHydroTarget + 150 : null;

  const fluidTitle = hasFluidLimit
    ? (bn ? 'ক্লিনিক্যাল তরল সীমা (নির্ধারিত):' : 'Clinical Fluid Prescription:')
    : hasWeight
    ? (bn ? 'শারীরবৃত্তীয় তরল চাহিদা (আনুমানিক ৩০-৩৫ মি.লি./কেজি):' : 'Physiological Baseline (30-35 mL/kg):')
    : (bn ? 'দৈনিক তরল হিসাব (Hydration):' : 'Hydration Guidance:');

  const fluidDisplayText = hasFluidLimit
    ? (bn ? `${fluidLimitMl} মিলি / দিন (ক্লিনিক্যাল সীমা)` : `${fluidLimitMl} mL / day (Prescribed Limit)`)
    : hasWeight
    ? (bn ? `${estimatedMinFluid} - ${estimatedMaxFluid} মিলি / দিন (অনুমান)` : `${estimatedMinFluid} - ${estimatedMaxFluid} mL / day (Advisory Baseline)`)
    : (bn ? 'স্বাভাবিক তৃষ্ণা অনুযায়ী গ্রহণ (Ad Libitum)' : 'Ad Libitum (Thirst-guided)');

  const fluidSubText = hasFluidLimit
    ? (bn ? `⚠️ চিকিৎসকের নির্দেশিত সর্বোচ্চ সীমা অতিক্রম করবেন না${fluidLimitReason ? ` (${fluidLimitReason})` : ''}` : `⚠️ Strictly capped by clinical prescription${fluidLimitReason ? ` (${fluidLimitReason})` : ''}`)
    : hasWeight
    ? (bn ? `রোগীর ওজন (${patient.weight_kg} কেজি) ভিত্তিক আনুমানিক চাহিদা; তৃষ্ণা ও আবহাওয়া অনুযায়ী গ্রহণ করুন` : `Advisory estimate for ${patient.weight_kg}kg body weight; adjust for climate and thirst`)
    : (bn ? 'কোনো বিশেষ তরল সীমাবদ্ধতা বা প্রেসক্রিপশন নির্ধারিত নেই' : 'No individual fluid restriction established');

  const fluidBadgeColor = hasFluidLimit
    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    : hasWeight
    ? 'border-sky-500/30 bg-sky-500/5 text-sky-700 dark:text-sky-300'
    : 'border-muted bg-muted/40 text-muted-foreground';

  // Available food categories for Add Food Modal (including cross-listed secondary categories like Cow Ghee in Dairy)
  const availableCategories = useMemo(() => {
    const cats = new Set<string>();
    allFoods.forEach(f => {
      if (f.category) cats.add(f.category);
      (f.secondary_categories || []).forEach(sc => cats.add(sc));
    });
    return Array.from(cats).sort();
  }, [allFoods]);

  // Filtered Food Candidates for Add Food Modal
  const filteredFoodCandidates = useMemo(() => {
    return allFoods.filter(f => {
      const isRed = redIds.has(f.id);
      if (foodSafetyFilter === 'green' && !greenIds.has(f.id)) return false;
      if (foodSafetyFilter === 'yellow' && !yellowIds.has(f.id)) return false;
      if (foodCategoryFilter !== 'all' && !foodBelongsToCategory(f, foodCategoryFilter)) return false;

      if (foodSearchQuery.trim()) {
        const q = foodSearchQuery.toLowerCase().trim();
        const matchesNameBn = (f.name_bn || '').toLowerCase().includes(q);
        const matchesNameEn = (f.name_en || '').toLowerCase().includes(q);
        const matchesCat = (f.category || '').toLowerCase().includes(q);
        return matchesNameBn || matchesNameEn || matchesCat;
      }

      if (isRed && !foodSearchQuery.trim()) return false;
      return true;
    });
  }, [allFoods, redIds, greenIds, yellowIds, foodCategoryFilter, foodSafetyFilter, foodSearchQuery]);

  const selectedFoodObj = useMemo(() => {
    if (!selectedFoodIdToAdd) return null;
    return allFoods.find(f => f.id === selectedFoodIdToAdd) || null;
  }, [allFoods, selectedFoodIdToAdd]);

  const selectedFoodTraffic = useMemo(() => {
    if (!selectedFoodObj) return null;
    if (redIds.has(selectedFoodObj.id)) return 'RED';
    if (greenIds.has(selectedFoodObj.id)) return 'GREEN';
    if (yellowIds.has(selectedFoodObj.id)) return 'YELLOW';
    return 'NEUTRAL';
  }, [selectedFoodObj, redIds, greenIds, yellowIds]);

  const handleCopyDay = () => {
    if (copySourceDay === copyTargetDay) return;
    const success = copyDayPlan(copySourceDay, copyTargetDay);
    if (success) {
      setIsCopyModalOpen(false);
      setActiveDayNumber(copyTargetDay);
    }
  };

  const handleApprovePlan = () => {
    if (!clinicianIdInput.trim()) return;
    const success = approveWeeklyPlan(clinicianIdInput.trim(), clinicianNotesInput.trim());
    if (success) {
      setApprovalFeedback(bn ? 'সফলভাবে অনুমোদিত হয়েছে!' : 'Plan successfully approved!');
      setTimeout(() => {
        setIsSignOffModalOpen(false);
        setApprovalFeedback(null);
      }, 1000);
    } else {
      setApprovalFeedback(
        weeklyPlanApprovalError || (bn 
          ? 'অনুমোদন ব্যর্থ হয়েছে। সক্রিয় হার্ড স্টপ, P2 অনুমোদন বা লাইসেন্স আইডি পরীক্ষা করুন।' 
          : 'Approval failed. Verify clinician ID, P2 assessment approval, or resolve active hard stops.')
      );
    }
  };

  const isWeeklyPlanApproved = Boolean(weeklyDietPlan && weeklyDietPlan.status === 'approved' && weeklyDietPlan.is_approved === true);
  const isRequiresReview = Boolean(weeklyDietPlan && weeklyDietPlan.status === 'requires_review');
  const hasIncompleteTargets = Boolean(
    weeklyDietPlan?.target_completeness_status === 'incomplete_requires_reconciliation' ||
      !weeklyDietPlan?.target_macros?.calories ||
      weeklyDietPlan.target_macros.calories <= 0
  );
  const hasHardStop = weeklyDietPlan
    ? weeklyDietPlan.overall_safety_status === 'HARD_STOP'
    : clinicalSafetyEvaluation.overallDecision === 'HARD_STOP';
  const isApprovalBlocked = hasHardStop || hasIncompleteTargets;

  return (
    <div className="ui03-diet space-y-6 pb-12" data-testid="diet-chart-workspace">
      
      {/* ── Top Clinical Traceability Bar ────────────────────────────────────────── */}
      <div className="ui03-traceability bg-card border border-border rounded-2xl p-5 space-y-3.5" data-testid="clinical-traceability-bar">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary border border-primary/20 shadow-subtle">
              <Calendar className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold text-foreground tracking-tight">
                  {patient.name}
                </h1>
                <span className="text-xs px-2 py-0.5 rounded-md bg-secondary text-muted-foreground font-mono border border-border">
                  {patient.id}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-md bg-primary/10 text-primary font-semibold border border-primary/20">
                  {bn ? `পর্যায় ${patient.current_phase || 1}` : `Phase ${patient.current_phase || 1}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground mt-1">
                <span>
                  <strong>{bn ? 'ভিজিট আইডি:' : 'Visit ID:'}</strong>{' '}
                  <span className="font-mono">{patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'vis_baseline'}</span>
                </span>
                <span>•</span>
                <span>
                  <strong>{bn ? 'তারিখ:' : 'Date:'}</strong> <span className="tabular-numbers">{patient.visit_date}</span>
                </span>
                <span>•</span>
                <span>
                  <strong>{bn ? 'পি২ অবস্থা:' : 'P2 Status:'}</strong>{' '}
                  {p2AnalysisResult?.report?.isApproved ? (
                    <span className="text-primary font-semibold inline-flex items-center gap-1">
                      <Check className="h-3 w-3" />
                      {bn ? `অনুমোদিত (${p2AnalysisResult.report.approvedBy})` : `Approved (${p2AnalysisResult.report.approvedBy})`}
                    </span>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400 font-semibold">
                      {bn ? 'খসড়া / ড্রাফট' : 'Pending / Draft'}
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Target Macros Badge Matrix */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs shadow-2xs">
              <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'ক্যালোরি লক্ষ্য' : 'Target Cal'}</span>
              <span className="font-bold text-foreground font-mono tabular-numbers">{targetKcal} kcal</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs shadow-2xs">
              <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'প্রোটিন লক্ষ্য' : 'Target Protein'}</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-numbers">{targetProtein}g</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs shadow-2xs">
              <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'শর্করা লক্ষ্য' : 'Target Carbs'}</span>
              <span className="font-bold text-blue-600 dark:text-blue-400 font-mono tabular-numbers">{targetCarbs}g</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs shadow-2xs">
              <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'চর্বি লক্ষ্য' : 'Target Fat'}</span>
              <span className="font-bold text-amber-600 dark:text-amber-400 font-mono tabular-numbers">{targetFat}g</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs shadow-2xs">
              <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'নিরাপত্তা স্থিতি' : 'Safety Status'}</span>
              <span className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded-md ${
                hasHardStop ? 'bg-destructive text-destructive-foreground' : 'bg-primary/10 text-primary border border-primary/20'
              }`}>
                {weeklyDietPlan?.overall_safety_status || clinicalSafetyEvaluation.overallDecision}
              </span>
            </div>
          </div>
        </div>

        {/* FN-02: live variety review; mode affects only the next explicit weekly regeneration. */}
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl border border-border bg-card text-xs" data-testid="fn02-variety-review">
          <label className="flex items-center gap-2 font-semibold">
            {bn?'খাবারের বৈচিত্র্য':'Food variety'}
            <select value={varietyMode} disabled={dietAuthoringMode==='manual_assisted'} data-testid="fn02-variety-mode"
              onChange={e=>setVarietyChoice(normalizeRotationMode(e.target.value))} className="rounded-md border border-border bg-background text-foreground px-2 py-1">
              <option value="simple">{bn?'সহজ':'Simple'}</option><option value="balanced">{bn?'ভারসাম্যপূর্ণ':'Balanced'}</option><option value="maximum">{bn?'সর্বাধিক':'Maximum'}</option>
            </select>
          </label>
          <span className="text-muted-foreground">{bn?'পরবর্তী ৭ দিনের তৈরিতে প্রযোজ্য':'Applies on next weekly generation'}</span>
          {weeklyDietPlan&&<span>{bn?'প্রোটিনের উৎস':'Protein foods'}: {foodVariety.uniqueProtein} · {bn?'সবজি':'Vegetables'}: {foodVariety.uniqueVegetable} · {bn?'ফল':'Fruits'}: {foodVariety.uniqueFruit} · {bn?'একই মেনুর জোড়া':'Identical day pairs'}: {foodVariety.identicalDayPairs}</span>}
          {weeklyDietPlan&&foodVariety.identicalDayPairs>0&&<span className="text-muted-foreground">{bn?'নিরাপদ বিকল্প সীমিত হলে খাবার পুনরাবৃত্তি হতে পারে।':'Repetition may be necessary when safe options are limited.'}</span>}
          {foodVariety.unresolvedItems>0&&<span className="text-muted-foreground">{bn?'অমীমাংসিত খাদ্য আইডি':'Unresolved food IDs'}: {foodVariety.unresolvedItems}</span>}
        </div>
        {/* Action Controls & Governance Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="btn-regenerate-day"
              disabled={dietAuthoringMode === 'manual_assisted' || !weeklyDietPlan}
              onClick={() => regenerateDay(activeDayNumber, true)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 shadow-sm ${
                dietAuthoringMode === 'manual_assisted' || !weeklyDietPlan
                  ? 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
                  : 'bg-secondary/60 hover:bg-secondary text-foreground'
              }`}
              title={
                dietAuthoringMode === 'manual_assisted'
                  ? 'Automatic day regeneration is disabled in Manual Assisted mode to protect clinician entries'
                  : 'Regenerate this specific day while keeping locked items and other days intact'
              }
            >
              <RotateCcw className="h-3.5 w-3.5 text-primary" />
              <span>{bn ? `চলতি দিন (${activeDayNumber}) পুনঃগণনা` : `Regenerate Day ${activeDayNumber}`}</span>
            </button>

            <button
              type="button"
              data-testid="btn-regenerate-weekly-plan"
              disabled={dietAuthoringMode === 'manual_assisted'}
              onClick={() => {
                if (weeklyDietPlan && (weeklyDietPlan.days?.some(d => d.meals.some(m => m.items.length > 0)) || weeklyDietPlan.is_approved)) {
                  setPendingConfirmResetAction('regenerate_auto');
                } else {
                  generateWeeklyPlan(true,varietyMode);
                }
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 shadow-sm ${
                dietAuthoringMode === 'manual_assisted'
                  ? 'bg-muted text-muted-foreground cursor-not-allowed opacity-60 border'
                  : 'bg-primary text-primary-foreground hover:opacity-90'
              }`}
              title={
                dietAuthoringMode === 'manual_assisted'
                  ? 'Automatic 7-day generation is disabled inside Manual Assisted mode'
                  : 'Recompute all 7 days inside this active workspace only'
              }
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{bn ? '৭ দিনের সম্পূর্ণ প্ল্যান তৈরি' : 'Regenerate 7-Day Plan'}</span>
            </button>

            {visitPrescriptionWorkspace?.workspaces?.[dietAuthoringMode]?.previous_revision && (
              <button
                type="button"
                data-testid="btn-recover-workspace-revision"
                onClick={() => recoverPreviousActiveWorkspaceRevision()}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition"
              >
                {bn ? 'পূর্ববর্তী সংস্করণ পুনরুদ্ধার' : 'Recover Previous Revision'}
              </button>
            )}

            <button
              type="button"
              data-testid="btn-lock-day"
              onClick={() => toggleDayLock(activeDayNumber)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 ${
                currentDayPlan?.is_locked || lockState.locked_days.includes(activeDayNumber)
                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40'
                  : 'bg-background hover:bg-secondary text-foreground'
              }`}
            >
              {currentDayPlan?.is_locked || lockState.locked_days.includes(activeDayNumber) ? (
                <>
                  <Lock className="h-3.5 w-3.5 text-amber-500" />
                  <span>{bn ? 'দিনটি লকড' : 'Day Locked'}</span>
                </>
              ) : (
                <>
                  <Unlock className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{bn ? 'দিন লক করুন' : 'Lock Day'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="btn-open-copy-modal"
              onClick={() => setIsCopyModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-background hover:bg-secondary text-foreground transition flex items-center gap-1.5"
            >
              <Copy className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{bn ? 'অন্য দিনে কপি' : 'Copy Day'}</span>
            </button>

            <button
              type="button"
              data-testid="btn-proceed-to-protocol"
              onClick={() => setActiveTab('protocol_studio')}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary transition flex items-center gap-1.5"
            >
              <span>{bn ? 'প্রোটোকল স্টুডিওতে যান →' : 'Protocol Studio →'}</span>
            </button>

            <button
              type="button"
              data-testid="btn-proceed-to-final-prescription"
              onClick={() => setActiveTab('report')}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 transition flex items-center gap-1.5"
            >
              <span>{bn ? 'চূড়ান্ত রোগী প্রেসক্রিপশন হাব →' : 'Final Patient Prescription →'}</span>
            </button>
          </div>

          {/* Clinician Approval Button & Status Badges */}
          <div className="flex items-center gap-2">
            {isWeeklyPlanApproved ? (
              <div 
                data-testid="badge-approved-plan"
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 shadow-sm"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>
                  {bn 
                    ? `অনুমোদিত প্ল্যান (${weeklyDietPlan?.approved_by || 'Verified'})` 
                    : `Approved Plan (${weeklyDietPlan?.approved_by || 'Verified'})`}
                </span>
              </div>
            ) : isRequiresReview ? (
              <div className="flex items-center gap-2">
                <div 
                  data-testid="badge-requires-review"
                  className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5 shadow-sm"
                  title={weeklyDietPlan?.invalidation_reason ? `Invalidated: ${weeklyDietPlan.invalidation_reason}` : undefined}
                >
                  <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                  <span>{bn ? 'পুনঃনিরীক্ষণ প্রয়োজন (পরিমার্জিত)' : 'Requires Re-review (Modified)'}</span>
                </div>
                <button
                  type="button"
                  data-testid="btn-approve-weekly-plan"
                  disabled={isApprovalBlocked}
                  onClick={() => {
                    clearWeeklyPlanApprovalError();
                    setIsSignOffModalOpen(true);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm ${
                    isApprovalBlocked
                      ? 'bg-muted text-muted-foreground cursor-not-allowed border'
                      : 'bg-amber-600 text-white hover:bg-amber-700'
                  }`}
                  title={
                    hasHardStop
                      ? 'Cannot approve: Clinical hard stops exist'
                      : hasIncompleteTargets
                      ? 'Cannot approve: Nutrition targets incomplete — reconcile anthropometrics/targets first'
                      : 'Re-approve modified 7-day diet prescription'
                  }
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span>{bn ? 'পুনরায় অনুমোদন করুন' : 'Re-Approve Sign-Off'}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="btn-approve-weekly-plan"
                disabled={isApprovalBlocked}
                onClick={() => {
                  clearWeeklyPlanApprovalError();
                  setIsSignOffModalOpen(true);
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm ${
                  isApprovalBlocked
                    ? 'bg-muted text-muted-foreground cursor-not-allowed border'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                }`}
                title={
                  hasHardStop
                    ? 'Cannot approve: Clinical hard stops exist'
                    : hasIncompleteTargets
                    ? 'Cannot approve: Nutrition targets incomplete — reconcile anthropometrics/targets first'
                    : 'Sign-off and approve 7-day diet prescription'
                }
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>{bn ? 'ক্লিনিক্যাল অনুমোদন সাইন-অফ' : 'Clinician Sign-Off'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── R9.1 Dual-Axis Mode Switcher (Authoring × Delivery) & Live Feedback ── */}
      {(() => {
        const liveFeedback = evaluateRealTimeDietFeedback(
          currentDayPlan,
          { calories: targetKcal, protein_g: targetProtein, carbs_g: targetCarbs, fat_g: targetFat },
          patient,
          allFoods,
          trafficLight,
          r5NutritionContract
        );
        const candidates = generateDietCandidateSuggestions(allFoods, trafficLight, activeDayNumber);

        return (
          <div className="space-y-3">
            {/* R17 Advanced Nutrient Intelligence Advisory Strip (Non-Mutating, Preserves Locked Items & Modes) */}
            <div data-testid="diet-r17-advisory" className="bg-card border border-border rounded-2xl p-3.5 shadow-subtle space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-foreground flex items-center gap-2">
                  <span>{bn ? 'R17 পুষ্টি অগ্রাধিকার ও দ্বন্দ্ব পরামর্শ' : 'R17 Nutrient Priorities, Conflicts & Matrix Advisory'}</span>
                  <span className="px-2 py-0.5 rounded-lg bg-secondary font-mono text-[10px]">{r17Contract.feasibility_status}</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    data-testid="diet-btn-r18-optimizer"
                    onClick={() => setShowR18Studio(prev => !prev)}
                    className="px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-bold hover:opacity-90"
                  >
                    {showR18Studio ? (bn ? 'R18 অপ্টিমাইজার লুকান' : 'Hide R18 Optimizer') : (bn ? 'R18 প্রিসিশন অপ্টিমাইজার' : 'Open R18 Optimizer')}
                  </button>
                  <button
                    type="button"
                    data-testid="diet-btn-open-r17"
                    onClick={() => setActiveTab('conditions')}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    {bn ? 'R17 স্টুডিও দেখুন →' : 'Open R17 Studio →'}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {r17Contract.nutrient_priorities.records.slice(0, 5).map(p => (
                  <span key={p.nutrient_id} className="px-2 py-0.5 rounded-lg border border-border bg-background/80 text-[11px]">
                    {bn ? p.nutrient_label_bn : p.nutrient_label_en}: <strong>{p.priority_category}</strong>
                  </span>
                ))}
              </div>
              {r17Contract.clinical_conflicts.conflicts.length > 0 && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                  {bn ? 'সক্রিয় দ্বন্দ্ব/সমন্বয় নোট: ' : 'Active conflict/trade-off notes: '}
                  {r17Contract.clinical_conflicts.conflicts.map(c => c.nutrient_or_intervention).join(', ')}
                </div>
              )}
              {r17Contract.applicable_interactions.length > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  {bn ? 'ইন্টারঅ্যাকশন সতর্কতা: ' : 'Interactions: '}
                  {r17Contract.applicable_interactions.map(i => `${i.entity_a}↔${i.entity_b} (${i.action_classification})`).join('; ')}
                </div>
              )}
              {r17Contract.dependency_graph.reassessment_triggers.length > 0 && (
                <div className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                  {bn ? 'টার্গেটেড পুনর্মূল্যায়ন প্রয়োজন: ' : 'Targeted Reassessment Requested: '}
                  {r17Contract.dependency_graph.reassessment_triggers.map(t => (bn ? t.change_summary_bn : t.change_summary_en)).join(' | ')}
                </div>
              )}
            </div>

            {showR18Studio && <R18OptimizationStudio />}

            {/* Independent Authoring Mode × Delivery Mode Bar (E09 Non-Destructive Workspaces) */}
            <div data-testid="diet-authoring-delivery-bar" className="bg-card border border-border rounded-2xl p-4 shadow-subtle space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mr-1">
                    {bn ? 'লেখার ধরন (Authoring):' : 'Authoring Mode:'}
                  </span>
                  {([
                    { id: 'automatic', en: 'Automatic', bn: 'স্বয়ংক্রিয়' },
                    { id: 'manual_assisted', en: 'Manual Assisted', bn: 'ম্যানুয়াল অ্যাসিস্টেড' },
                    { id: 'hybrid', en: 'Hybrid', bn: 'হাইব্রিড' }
                  ] as Array<{ id: ClinicalAuthoringMode; en: string; bn: string }>).map(m => {
                    const badge = workspaceStatusBadges[m.id];
                    const badgeTone =
                      badge.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : badge.status === 'persistence_error'
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
                        : badge.status === 'stale_review_required' || badge.status === 'unsaved_changes'
                        ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                        : badge.status === 'saved_draft'
                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'bg-muted text-muted-foreground';
                    return (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`btn-authoring-mode-${m.id}`}
                        onClick={() => setDietAuthoringMode(m.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 ${
                          dietAuthoringMode === m.id
                            ? 'bg-primary text-primary-foreground border-primary shadow-2xs'
                            : 'bg-secondary/60 text-muted-foreground hover:text-foreground border-border'
                        }`}
                      >
                        <span>{bn ? m.bn : m.en}</span>
                        <span
                          data-testid={`workspace-badge-${m.id}`}
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                            dietAuthoringMode === m.id ? 'bg-background/20 text-primary-foreground' : badgeTone
                          }`}
                        >
                          {bn ? badge.label_bn : badge.label_en}
                        </span>
                        {badge.is_selected_for_clinical_rx && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold uppercase">
                            {bn ? 'নির্বাচিত' : 'Selected'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {(dietAuthoringMode === 'manual_assisted' || dietAuthoringMode === 'hybrid') && weeklyDietPlan && (
                    <button
                      type="button"
                      data-testid="btn-start-blank-manual-plan"
                      onClick={() => setPendingConfirmResetAction('blank_manual')}
                      className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border border-border bg-background hover:bg-secondary text-foreground"
                    >
                      {bn ? 'খালি শিট রিসেট' : 'Reset to Blank Sheet'}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mr-1">
                    {bn ? 'প্রদান ধরন (Delivery):' : 'Delivery Mode:'}
                  </span>
                  {([
                    { id: 'structured', en: 'Structured', bn: 'নির্দিষ্ট চার্ট' },
                    { id: 'flexible', en: 'Flexible', bn: 'ফ্লেক্সিবল' },
                    { id: 'hybrid', en: 'Hybrid', bn: 'হাইব্রিড' }
                  ] as Array<{ id: ClinicalDeliveryMode; en: string; bn: string }>).map(d => (
                    <button
                      key={d.id}
                      type="button"
                      data-testid={`btn-delivery-mode-${d.id}`}
                      onClick={() => setDietDeliveryMode(d.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                        dietDeliveryMode === d.id
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                          : 'bg-secondary/60 text-muted-foreground hover:text-foreground border-border'
                      }`}
                    >
                      {bn ? d.bn : d.en}
                    </button>
                  ))}
                </div>
              </div>

              {/* Functional Cooking Oil & Fat Preference Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mr-1">
                    {bn ? 'রান্নার তেল / ফ্যাট:' : 'Cooking Oil / Fat:'}
                  </span>
                  {([
                    { id: 'mustard', en: 'Mustard Oil', bn: 'খাঁটি সরিষার তেল' },
                    { id: 'desi_ghee', en: 'Desi Cow Ghee', bn: 'দেশি গরুর ঘি' },
                    { id: 'olive', en: 'Olive / Soybean', bn: 'অলিভ / সয়াবিন তেল' }
                  ] as const).map(oilOpt => {
                    const currentOil = patient.dietary_preferences?.preferred_oil || 'mustard';
                    const isSelected = currentOil === oilOpt.id;
                    return (
                      <button
                        key={oilOpt.id}
                        type="button"
                        aria-pressed={isSelected}
                        data-testid={`btn-preferred-oil-${oilOpt.id}`}
                        onClick={() =>
                          updatePatient({
                            dietary_preferences: {
                              ...patient.dietary_preferences,
                              preferred_oil: oilOpt.id as any
                            }
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          isSelected
                            ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                            : 'bg-secondary/50 text-muted-foreground hover:text-foreground border-border'
                        }`}
                      >
                        {bn ? oilOpt.bn : oilOpt.en}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Compact Governance & Save State Row */}
              {(() => {
                const activeBadge = workspaceStatusBadges[dietAuthoringMode];
                const savedRec = visitPrescriptionWorkspace?.workspaces?.[dietAuthoringMode];
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60 text-[11px] text-muted-foreground">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {bn ? 'বর্তমান সম্পাদনা:' : 'Editing:'} {dietAuthoringMode.replace('_', ' ')}
                      </span>
                      {savedRec?.last_saved_at && isClientMounted && (
                        <span>
                          • {bn ? 'সর্বশেষ সংরক্ষণ:' : 'Last saved:'}{' '}
                          <span className="font-mono">{new Date(savedRec.last_saved_at).toLocaleTimeString()}</span>
                        </span>
                      )}
                      {activeBadge.is_selected_for_clinical_rx && (
                        <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold">
                          {bn ? 'চূড়ান্ত প্রেসক্রিপশনের জন্য নির্বাচিত' : 'Selected for Clinical Prescription'}
                        </span>
                      )}
                      {activeBadge.is_approved_for_report && (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                          {bn ? 'রিপোর্টে অন্তর্ভুক্তির জন্য অনুমোদিত' : 'Approved for Report Inclusion'}
                        </span>
                      )}
                    </div>
                    {savedRec && !activeBadge.is_selected_for_clinical_rx && (
                      <button
                        type="button"
                        data-testid="btn-select-workspace-for-report"
                        onClick={() => selectPrescriptionWorkspaceForReport(dietAuthoringMode)}
                        className="px-2.5 py-1 rounded-lg bg-secondary hover:bg-primary/10 text-foreground border border-border text-[11px] font-semibold"
                      >
                        {bn ? 'এটিকে মূল প্রেসক্রিপশন হিসেবে নির্বাচন করুন' : 'Select This Workspace for Clinical Prescription'}
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>

            {workspaceActionError && (
              <div data-testid="workspace-action-error-banner" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
                <span><strong>{bn ? 'সতর্কতা:' : 'Workspace Notice:'}</strong> {workspaceActionError}</span>
                <button type="button" onClick={clearWorkspaceActionError} className="underline font-semibold">
                  {bn ? 'বন্ধ করুন' : 'Dismiss'}
                </button>
              </div>
            )}

            {pendingConfirmResetAction && (
              <div data-testid="workspace-confirm-reset-banner" className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  {pendingConfirmResetAction === 'blank_manual'
                    ? (bn
                      ? 'বর্তমান ম্যানুয়াল ওয়ার্কস্পেস খালি করে নতুন শিট শুরু করবেন? অন্যান্য মোড (Automatic/Hybrid) অক্ষত থাকবে এবং পূর্ববর্তী সংস্করণ পুনরুদ্ধারযোগ্য থাকবে।'
                      : 'Reset ONLY the active workspace to a blank sheet? Automatic and Hybrid workspaces remain intact, and the prior revision is archived for recovery.')
                    : (bn
                      ? 'বর্তমান ওয়ার্কস্পেসের ৭-দিনের প্ল্যানটি পুনঃগণনা করবেন? অন্যান্য ওয়ার্কস্পেস অপরিবর্তিত থাকবে।'
                      : 'Regenerate the active workspace 7-day plan? Other authoring workspaces remain untouched, and the prior revision is archived for recovery.')}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="btn-confirm-workspace-reset"
                    onClick={() => {
                      if (pendingConfirmResetAction === 'blank_manual') {
                        createManualWeeklyPlan();
                      } else {
                        confirmResetActiveWorkspace(varietyMode);
                      }
                      setPendingConfirmResetAction(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-amber-600 text-white font-bold"
                  >
                    {bn ? 'নিশ্চিত করুন' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-cancel-workspace-reset"
                    onClick={() => setPendingConfirmResetAction(null)}
                    className="px-3 py-1 rounded-lg border border-border bg-background text-foreground font-semibold"
                  >
                    {bn ? 'বাতিল' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}

            {/* Non-destructive Initializer when Manual Assisted has never been created yet */}
            {dietAuthoringMode === 'manual_assisted' && (!weeklyDietPlan || pendingWorkspaceInitMode === 'manual_assisted') && (
              <div data-testid="manual-workspace-init-card" className="p-5 rounded-2xl border border-primary/30 bg-primary/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs space-y-1">
                  <div className="font-bold text-foreground">
                    {bn ? 'ম্যানুয়াল অ্যাসিস্টেড ওয়ার্কস্পেস প্রস্তুত করুন' : 'Initialize Manual Assisted Workspace'}
                  </div>
                  <p className="text-muted-foreground">
                    {bn
                      ? 'এখানে খালি ৭-দিনের চার্ট তৈরি করলে আপনার স্বয়ংক্রিয় বা হাইব্রিড চার্ট মুছে যাবে না।'
                      : 'Creates a blank 7-day clinician-built sheet independently without altering your Automatic or Hybrid workspaces.'}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="btn-init-manual-workspace"
                  onClick={() => createManualWeeklyPlan()}
                  className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold shrink-0"
                >
                  {bn ? 'খালি ম্যানুয়াল ওয়ার্কস্পেস তৈরি করুন' : 'Initialize Blank Manual Workspace'}
                </button>
              </div>
            )}

            {/* Explicit Hybrid Workspace Initialization Options (E09 Section 6) */}
            {dietAuthoringMode === 'hybrid' && (!weeklyDietPlan || pendingWorkspaceInitMode === 'hybrid') && (
              <div data-testid="hybrid-workspace-init-card" className="p-5 rounded-2xl border border-primary/30 bg-card space-y-3 shadow-subtle">
                <div className="text-xs space-y-1">
                  <div className="font-bold text-foreground">
                    {bn ? 'হাইব্রিড ওয়ার্কস্পেস শুরু করুন (স্বতন্ত্র কপি)' : 'Initialize Independent Hybrid Workspace'}
                  </div>
                  <p className="text-muted-foreground">
                    {bn
                      ? 'উৎস নির্বাচন করুন — মূল প্রেসক্রিপশন অপরিবর্তিত থাকবে এবং অনুমোদন কপি হবে না।'
                      : 'Choose how to initialize Hybrid editing. Source workspaces remain isolated and untouched; Hybrid begins as a new Draft.'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="btn-hybrid-init-copy-auto"
                    disabled={!visitPrescriptionWorkspace?.workspaces?.automatic}
                    onClick={() => initializeHybridWorkspace('copy_automatic')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                      visitPrescriptionWorkspace?.workspaces?.automatic
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
                    }`}
                  >
                    {bn ? 'স্বয়ংক্রিয় চার্ট কপি করুন' : 'Copy Existing Automatic Prescription'}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-hybrid-init-copy-manual"
                    disabled={!visitPrescriptionWorkspace?.workspaces?.manual_assisted}
                    onClick={() => initializeHybridWorkspace('copy_manual')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                      visitPrescriptionWorkspace?.workspaces?.manual_assisted
                        ? 'bg-secondary text-foreground border-border hover:bg-muted'
                        : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
                    }`}
                  >
                    {bn ? 'ম্যানুয়াল চার্ট কপি করুন' : 'Copy Existing Manual Prescription'}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-hybrid-init-new-draft"
                    onClick={() => initializeHybridWorkspace('generate_new_draft')}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-border bg-background hover:bg-secondary text-foreground"
                  >
                    {bn ? 'নতুন স্বয়ংক্রিয় খসড়া দিয়ে শুরু' : 'Generate Fresh Automatic Draft for Hybrid'}
                  </button>
                </div>
              </div>
            )}

            {/* Real-Time Clinical Safety & Nutrient Adequacy Feedback Strip (W15) */}
            <div data-testid="live-diet-feedback-strip" className={`rounded-2xl p-3.5 border text-xs flex flex-col gap-2 ${
              liveFeedback.overall_status === 'HARD_STOP'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : liveFeedback.overall_status === 'REVIEW_REQUIRED'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold flex items-center gap-2">
                  <span>{bn ? 'লাইভ ক্লিনিক্যাল ফিডব্যাক:' : 'Real-Time Clinical Check:'} {liveFeedback.overall_status}</span>
                  {liveFeedback.is_empty_draft && (
                    <span className="px-2 py-0.5 rounded-md bg-background/60 text-[11px] font-semibold">
                      {bn ? 'খালি ম্যানুয়াল ওয়ার্কস্পেস — খাবার যুক্ত করুন' : 'Empty Manual Workspace — Add foods or apply suggestions'}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px]">
                  {liveFeedback.macro_adequacy.target_calories > 0
                    ? `${liveFeedback.macro_adequacy.calories}/${liveFeedback.macro_adequacy.target_calories} kcal (${liveFeedback.macro_adequacy.calorie_pct}%)`
                    : `${liveFeedback.macro_adequacy.calories} kcal (Target Incomplete)`}{' '}
                  • P {liveFeedback.macro_adequacy.protein_g}g{liveFeedback.macro_adequacy.protein_pct !== null ? ` (${liveFeedback.macro_adequacy.protein_pct}%)` : ''}{' '}
                  • C {liveFeedback.macro_adequacy.carbs_g}g{liveFeedback.macro_adequacy.carbs_pct !== null ? ` (${liveFeedback.macro_adequacy.carbs_pct}%)` : ''}{' '}
                  • F {liveFeedback.macro_adequacy.fat_g}g{liveFeedback.macro_adequacy.fat_pct !== null ? ` (${liveFeedback.macro_adequacy.fat_pct}%)` : ''}
                </div>
              </div>
              {liveFeedback.target_completeness_status === 'incomplete_requires_reconciliation' && (
                <div data-testid="missing-nutrition-targets-banner" className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/30">
                  {bn
                    ? 'পুষ্টি লক্ষ্যমাত্রা অসম্পূর্ণ (কোনো কৃত্রিম ১৮০০ ক্যালরি ব্যবহার করা হয়নি) — অনুমোদনের আগে রোগীর ওজন/উচ্চতা বা লক্ষ্যমাত্রা সমন্বয় করুন।'
                    : 'Missing authoritative nutritional targets (zero fabricated defaults) — complete patient anthropometrics or clinical targets before approval.'}
                </div>
              )}
              {(liveFeedback.allergen_alerts_en.length > 0 ||
                liveFeedback.red_food_alerts_en.length > 0 ||
                liveFeedback.nutrient_cap_alerts_en.length > 0 ||
                liveFeedback.medication_timing_alerts_en.length > 0 ||
                liveFeedback.missing_target_alerts_en.length > 0) && (
                <div className="text-[11px] space-y-0.5">
                  {[
                    ...liveFeedback.allergen_alerts_en,
                    ...liveFeedback.red_food_alerts_en,
                    ...liveFeedback.nutrient_cap_alerts_en,
                    ...liveFeedback.medication_timing_alerts_en,
                    ...liveFeedback.missing_target_alerts_en
                  ].slice(0, 4).map((msg, idx) => (
                    <div key={idx}>• {msg}</div>
                  ))}
                </div>
              )}
            </div>

            {/* Delivery Mode Flexible/Hybrid Standalone Support (E04 Section 26) */}
            {(dietDeliveryMode === 'flexible' || dietDeliveryMode === 'hybrid') && (
              <div data-testid="diet-delivery-flexible-card" className="bg-card border border-emerald-500/30 rounded-2xl p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-foreground">
                    {dietDeliveryMode === 'flexible'
                      ? (bn ? 'স্বতন্ত্র ফ্লেক্সিবল খাদ্য প্রেসক্রিপশন সক্রিয়' : 'Standalone Flexible Food Selection Delivery Active')
                      : (bn ? 'হাইব্রিড ডেলিভারি (নির্দিষ্ট চার্ট + ফ্লেক্সিবল নির্দেশিকা)' : 'Hybrid Delivery (Requires Structured + Flexible Approval)')}
                  </span>
                  <span className="ml-2 text-muted-foreground">
                    {activeFlexibleRx?.is_approved
                      ? (bn ? '✓ ফ্লেক্সিবল প্রেসক্রিপশন অনুমোদিত' : '✓ Flexible Prescription Approved')
                      : activeFlexibleRx
                      ? (bn ? '• ফ্লেক্সিবল খসড়া পর্যালোচনার অপেক্ষায়' : '• Flexible Draft awaiting clinician approval')
                      : (bn ? '• এখনো ফ্লেক্সিবল খসড়া তৈরি হয়নি' : '• No Flexible Prescription draft initialized yet')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {!activeFlexibleRx && (
                    <button
                      type="button"
                      data-testid="btn-create-standalone-flexible-rx"
                      onClick={() => generateFlexibleRxDraft()}
                      className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-semibold text-[11px]"
                    >
                      {bn ? 'ফ্লেক্সিবল প্রেসক্রিপশন খসড়া তৈরি করুন' : 'Generate Standalone Flexible Draft'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('precision_affordability')}
                    className="px-3 py-1 rounded-lg border border-border bg-secondary text-foreground font-semibold text-[11px]"
                  >
                    {bn ? 'ফ্লেক্সিবল স্পেস ও অনুমোদন খুলুন →' : 'Review / Approve Flexible Rx →'}
                  </button>
                </div>
              </div>
            )}

            {/* Candidate Suggestions Drawer for Manual Assisted & Hybrid */}
            {(dietAuthoringMode === 'manual_assisted' || dietAuthoringMode === 'hybrid') && currentDayPlan && (
              <div data-testid="diet-candidate-suggestions-panel" className="bg-card border border-primary/25 rounded-2xl p-4 space-y-2.5 shadow-subtle">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-foreground flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <span>{bn ? `দিন ${activeDayNumber} — প্রস্তাবিত নিরাপদ খাদ্য ক্যান্ডিডেট (ক্লিক করে যুক্ত করুন)` : `Day ${activeDayNumber} — Assisted Clinical Food Candidates (Click to Apply)`}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {candidates.map(cand => {
                    const targetMeal = currentDayPlan.meals.find(m => m.meal_type === cand.meal_slot) || currentDayPlan.meals[0];
                    return (
                      <div key={`${cand.meal_slot}_${cand.food_id}`} className="flex items-start justify-between gap-2 p-2.5 rounded-xl bg-secondary/40 border border-border text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-foreground truncate">{bn ? cand.name_bn : cand.name_en}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {cand.meal_slot.replace('_', ' ')} • Ref {cand.suggested_raw_grams}g ({cand.kcal_est} kcal, P {cand.protein_est_g}g, C {cand.carbs_est_g}g, F {cand.fat_est_g}g) • {cand.eligibility_status === 'safe_green' ? 'GREEN' : 'YELLOW CAUTION'}
                          </div>
                          <div className="text-[10px] text-muted-foreground/90">
                            {bn ? cand.rationale_bn : cand.rationale_en} • <span className="italic">{cand.portion_provenance.replace(/_/g, ' ')}</span>
                          </div>
                          {cand.restrictions_en.length > 0 && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-300">
                              ⚠ {cand.restrictions_en[0]}
                            </div>
                          )}
                          {cand.uncertainty_note_en && (
                            <div className="text-[9px] text-muted-foreground/80">
                              {cand.uncertainty_note_en}
                            </div>
                          )}
                        </div>
                        {targetMeal && (
                          <button
                            type="button"
                            data-testid={`btn-apply-candidate-${cand.meal_slot}-${cand.food_id}`}
                            onClick={() => addDayMealItem(activeDayNumber, targetMeal.id, cand.food_id, cand.suggested_raw_grams)}
                            className="px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-bold shrink-0 hover:bg-primary-hover"
                          >
                            + {bn ? 'যুক্ত' : 'Add'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Assessment Dirty Notification Banner ─────────────────────────────── */}
      {isDietPlanDirty && (
        <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-bold text-amber-600 dark:text-amber-400">
                {bn ? 'রোগীর মূল্যায়ন পরিবর্তিত হয়েছে — ডায়েট চার্ট সমন্বয় প্রয়োজন' : 'Clinical Assessment Updated — Diet Plan Synchronization Required'}
              </h4>
              <p className="text-xs text-muted-foreground mt-0.5">
                {bn 
                  ? 'রোগীর রোগ, অ্যালার্জি, ল্যাব বা পরিমাপ পরিবর্তিত হয়েছে। নতুন ক্লিনিক্যাল প্রোটোকল অনুযায়ী ডায়েট চার্টটি পুনঃগণনা করুন।' 
                  : 'Anthropometrics, conditions, allergies, or medications have changed. Re-synchronize the diet plan.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => generateWeeklyPlan(true,varietyMode)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:opacity-90 transition flex items-center gap-1.5 shadow-sm"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{bn ? 'নতুন নিয়মে পুনঃগণনা' : 'Regenerate Plan'}</span>
            </button>
            <button
              type="button"
              onClick={dismissDirtyWarning}
              className="px-2 py-1.5 rounded-xl text-xs text-muted-foreground hover:text-foreground"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ── Studio Layout: Main Meal Planner (65%) vs Sticky Inspector Rail (35%) ── */}
      <div className="ui02-section-links no-print" role="group" aria-label={bn ? 'ডায়েট পরিকল্পনার অংশ' : 'Diet workspace sections'}>
        <a href="#ui03-meal-planner">{bn ? 'দিন ও খাবার' : 'Meals & days'}</a>
        <a href="#ui03-weekly-summary">{bn ? 'সাপ্তাহিক সারাংশ' : 'Weekly summary'}</a>
        <a href="#ui03-nutrient-inspector">{bn ? 'পুষ্টি ও নিরাপত্তা' : 'Nutrition & safety'}</a>
      </div>
      <div className="ui03-diet-grid grid grid-cols-1 gap-5 items-start">
        
        {/* ── Left Column: Main Meal Planning Studio (8 cols / ~65%) ── */}
        <div id="ui03-meal-planner" tabIndex={-1} className="ui03-meal-planner min-w-0 space-y-6">
          
          {weeklyDietPlan?.patient_id===patient.id && weeklyDietPlan.p2_handoff_summary?.iciDraftReview?.visitId===weeklyDietPlan.visit_id && !!weeklyDietPlan.p2_handoff_summary?.iciDraftReview?.actions.length && (
            <details className="rounded-xl border border-border bg-card p-3 no-print" data-testid="ici-d-diet-review">
              <summary className="cursor-pointer text-sm font-semibold">{bn?'ব্যক্তিকেন্দ্রিক খাদ্য পরিকল্পনার ক্লিনিক্যাল কারণ — পর্যালোচনা':'Individualized diet rationale — review'}</summary>
              <p className="text-xs text-muted-foreground mt-2">{bn?'খসড়া পর্যালোচনা, অনুমোদিত পুষ্টি লক্ষ্য নয়।':'Draft review only; not a new prescribed nutrient target.'}</p>
              <ul className="mt-2 space-y-2 text-sm">{(weeklyDietPlan.p2_handoff_summary?.iciDraftReview?.actions||[]).filter(a=>a.channels.includes('diet')||a.channels.includes('food_alternatives')).map(a=><li key={a.ruleId}>{bn?a.review_bn:a.review_en}<span className="block text-xs text-muted-foreground">{a.ruleId}</span></li>)}</ul>
            </details>
          )}
          {weeklyDietPlan?.patient_id===patient.id && !!weeklyDietPlan.p2_handoff_summary?.iciDietReviewNotes?.length && <details className="rounded-lg border border-border p-3 no-print" data-testid="ici-de-adaptive-plan-notes"><summary className="cursor-pointer font-semibold text-sm">{bn?'আগের প্রতিক্রিয়া ও পরিকল্পনা পুনর্মূল্যায়ন':'Previous response & draft review'}</summary>{weeklyDietPlan.p2_handoff_summary.iciDietReviewNotes.map((note,i)=><p key={i} className="text-xs mt-1">{note}</p>)}</details>}
          {/* 7-Day Rotation Rail Tabs */}
          <div className="bg-card border border-border/80 rounded-2xl p-3 shadow-subtle">
            <div className="flex items-center justify-between mb-2.5 px-1">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5 uppercase tracking-wider">
                <Calendar className="h-3.5 w-3.5 text-primary" />
                <span>{bn ? '৭ দিনের পরিকল্পনা' : '7-day plan'}</span>
              </span>
              <span className="text-[11px] text-muted-foreground font-mono">
                {bn ? `সক্রিয় দিন: ${activeDayNumber} / ৭` : `Active: Day ${activeDayNumber} / 7`}
              </span>
            </div>

            <div className="ui03-day-tabs grid gap-2" role="tablist" aria-label={bn ? 'ডায়েটের দিন' : 'Diet plan days'}>
              {[1, 2, 3, 4, 5, 6, 7].map(dayNum => {
                const dayData = weeklyDietPlan?.days?.find(d => d.day_number === dayNum);
                const isActive = activeDayNumber === dayNum;
                const isLocked = Boolean(dayData?.is_locked || lockState.locked_days.includes(dayNum));
                const calories = dayData?.summary?.calories ?? 0;
                const variance = dayData?.summary?.calorie_variance ?? 0;

                const nameBn = dayData?.day_name_bn || `${dayNum}ম দিন`;
                const nameEn = dayData?.day_name_en || `Day ${dayNum}`;

                return (
                  <button
                    key={dayNum}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`day-tab-${dayNum}`}
                    onClick={() => setActiveDayNumber(dayNum)}
                    className={`p-3 rounded-xl border text-left transition-all relative overflow-hidden flex flex-col justify-between min-h-[76px] ${
                      isActive
                        ? 'border-primary bg-primary/10 shadow-subtle ring-2 ring-primary/20'
                        : 'border-border bg-card hover:bg-secondary/60 hover:border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span className={`text-xs font-bold truncate ${isActive ? 'text-primary' : 'text-foreground'}`}>
                        {bn ? nameBn : nameEn}
                      </span>
                      {isLocked && (
                        <span title="Day locked" className="p-0.5 rounded bg-amber-500/10 border border-amber-500/30">
                          <Lock className="h-3 w-3 text-amber-500 shrink-0" />
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex items-baseline justify-between w-full">
                      <span className="text-sm font-extrabold text-foreground tabular-numbers font-mono">
                        {calories > 0 ? calories : '—'}{' '}
                        <span className="text-[10px] font-normal text-muted-foreground font-sans">kcal</span>
                      </span>
                      {calories > 0 && (
                        <span className={`text-[10px] font-semibold tabular-numbers font-mono ${
                          Math.abs(variance) <= 50 ? 'text-emerald-500' : 'text-amber-500'
                        }`}>
                          {variance > 0 ? `+${variance}` : variance}
                        </span>
                      )}
                    </div>

                    {dayData?.safety_decision === 'HARD_STOP' && (
                      <span className="absolute bottom-0 left-0 right-0 h-1 bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" title="Clinical Hard Stop" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Day Section Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
            <div>
              <h2 className="text-base font-bold text-foreground tracking-tight flex items-center gap-2">
                <CookingPot className="h-4 w-4 text-primary" />
                <span>
                  {bn 
                    ? `${currentDayPlan?.day_name_bn || `দিন ${activeDayNumber}`} — আহার সময়সূচি ও পরিমাণ`
                    : `${currentDayPlan?.day_name_en || `Day ${activeDayNumber}`} — Meal Plan Studio`}
                </span>
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                {bn 
                  ? 'কাঁচা গ্রাম (Raw) ও রান্না করা পারিবারিক পাত্রের মাপ (Cooked) উভয় প্রদর্শিত হচ্ছে।' 
                  : 'Raw grams and cooked household portions side-by-side with 1-click food exchanges.'}
              </p>
            </div>
          </div>

      {/* ── Structured Meals Workspace for Selected Day ─────────────────────────── */}
      <div className="space-y-5" data-testid="active-day-meals">
        {activeMeals.map(meal => {
          const isMealLocked = Boolean(meal.is_locked || lockState.locked_meal_ids.includes(meal.id));

          return (
            <div key={meal.id} className="bg-card border border-border/80 rounded-2xl shadow-sm overflow-hidden transition-all hover:border-border" data-testid={`meal-card-${meal.id}`}>
              
              {/* Meal Header */}
              <div className="p-4 bg-secondary/30 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 font-mono font-bold text-xs shadow-2xs tabular-numbers flex items-center gap-1.5">
                    <Clock className="h-3 w-3" />
                    <span>{meal.target_time}</span>
                  </span>
                  <div>
                    <h3 className="font-bold text-sm text-foreground tracking-tight flex items-center gap-2">
                      <span>{bn ? meal.title_bn : meal.title_en}</span>
                    </h3>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-0.5 tabular-numbers font-medium">
                      <span className="font-bold text-foreground">{meal.meal_calories} kcal</span>
                      <span>•</span>
                      <span className="text-emerald-500 font-semibold">P: {meal.meal_protein_g}g</span>
                      <span>•</span>
                      <span className="text-blue-500 font-semibold">C: {meal.meal_carbs_g}g</span>
                      <span>•</span>
                      <span className="text-amber-500 font-semibold">F: {meal.meal_fat_g}g</span>
                    </div>
                  </div>
                </div>

                {/* Meal Level Badges & Actions */}
                <div className="flex items-center gap-2">
                  <span className="text-[10px] px-2 py-0.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20 font-semibold tabular-numbers">
                    GL: {meal.meal_gl}
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-lg font-semibold border tabular-numbers ${
                    meal.meal_pral < 0 
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' 
                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                  }`}>
                    PRAL: {meal.meal_pral}
                  </span>
                  
                  <button
                    type="button"
                    data-testid={`btn-lock-meal-${meal.id}`}
                    onClick={() => toggleMealLockInDay(activeDayNumber, meal.id)}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs transition-all flex items-center gap-1.5 shadow-2xs hover:scale-[1.02] ${
                      isMealLocked
                        ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40 font-semibold ring-1 ring-amber-500/20'
                        : 'bg-background hover:bg-secondary text-muted-foreground hover:text-foreground border-border/80'
                    }`}
                    title={isMealLocked ? 'Meal locked from regeneration' : 'Lock meal'}
                  >
                    {isMealLocked ? <Lock className="h-3.5 w-3.5 text-amber-500" /> : <Unlock className="h-3.5 w-3.5" />}
                    <span className="text-[10px] hidden sm:inline">{isMealLocked ? (bn ? 'লকড' : 'Locked') : (bn ? 'আনলক' : 'Lock')}</span>
                  </button>

                  <button
                    onClick={() => setSelectedMealForAdd(meal.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary hover:bg-primary-hover text-primary-foreground transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{bn ? 'খাবার যুক্ত' : 'Add Food'}</span>
                  </button>
                </div>
              </div>

              {/* Slot Constraint Errors if present */}
              {meal.slot_errors && meal.slot_errors.length > 0 && (
                <div className="bg-rose-500/10 border-b border-rose-500/20 px-4 py-3 space-y-2">
                  {meal.slot_errors.map((err, errIdx) => (
                    <div key={errIdx} className="text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
                      <AlertOctagon className="h-4 w-4 shrink-0 mt-0.5" />
                      <div>
                        <strong className="block">{bn ? `খাদ্য স্লট সতর্কতা (${err.slot_name}):` : `Slot Safety Constraint (${err.slot_name}):`}</strong>
                        <span>{bn ? err.reason_bn : err.reason_en}</span>
                        {err.violated_constraints.length > 0 && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            {err.violated_constraints.join(' • ')}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Incompatible Pair Warnings */}
              {meal.incompatible_warnings && meal.incompatible_warnings.length > 0 && (
                <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-2.5 space-y-1">
                  {meal.incompatible_warnings.map((w, wIdx) => (
                    <div key={wIdx} className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-2 font-medium">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{bn ? w.warning_bn : w.warning_en}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Items Table */}
              <div className="ui03-meal-table overflow-x-auto" tabIndex={0} role="region" aria-label={bn ? meal.title_bn : meal.title_en}>
                <table className="w-full text-left text-xs">
                  <thead className="bg-secondary/20 text-muted-foreground border-b border-border/60 text-[11px]">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">{bn ? 'খাবারের নাম' : 'Food Name'}</th>
                      <th className="py-2.5 px-3 font-semibold">{bn ? 'কাঁচা ওজন (Raw g)' : 'Raw (g)'}</th>
                      <th className="py-2.5 px-3 font-semibold">{bn ? 'রান্না করা পরিমাপ (Family Pot Portion)' : 'Cooked Household Measure'}</th>
                      <th className="py-2.5 px-3 font-semibold">Kcal</th>
                      <th className="py-2.5 px-3 font-semibold">P / C / F</th>
                      <th className="py-2.5 px-3 font-semibold">{bn ? 'নিরাপদ সমতুল্য বিকল্প (Food Exchanges)' : 'Safe Equivalents'}</th>
                      <th className="py-2.5 px-3 font-semibold text-center">{bn ? 'লক' : 'Lock'}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{bn ? 'মুছুন' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {meal.items.map(item => {
                      const isItemLocked = Boolean(item.is_locked || lockState.locked_food_ids.includes(item.id));

                      return (
                        <tr key={item.id} className="hover:bg-accent/30 transition">
                          
                          {/* Name & Prep */}
                          <td className="py-3 px-4">
                            <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                              <span>{bn ? item.food_name_bn : item.food_name_en}</span>
                              {item.traffic_status === 'YELLOW' && (
                                <span className="text-[9px] px-1.5 py-0.5 bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded-md font-semibold">
                                  CONDITIONAL
                                </span>
                              )}
                              {item.traffic_status === 'RED' && (
                                <span className="text-[9px] px-1.5 py-0.5 bg-rose-500 text-white rounded-md font-bold shadow-xs">
                                  CONTRAINDICATED (RED)
                                </span>
                              )}
                            </div>
                            {item.traffic_status === 'RED' && item.contraindicated_reasons && item.contraindicated_reasons.length > 0 && (
                              <div className="text-[10px] text-rose-600 dark:text-rose-400 font-medium mt-0.5">
                                ⚠ {bn ? item.contraindicated_reasons_bn?.join('; ') || item.contraindicated_reasons.join('; ') : item.contraindicated_reasons.join('; ')}
                              </div>
                            )}
                            <div className="text-[10px] text-muted-foreground mt-0.5 max-w-xs">
                              {bn ? item.prep_note_bn : item.prep_note_en}
                            </div>
                          </td>

                          {/* Raw Grams Input */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="1"
                                step="5"
                                value={item.raw_weight_g}
                                onChange={e => updateDayMealItemRawGrams(activeDayNumber, meal.id, item.id, Number(e.target.value))}
                                className="w-16 px-2 py-1 text-xs font-semibold font-mono bg-background border border-border/80 rounded-xl focus:ring-2 focus:ring-emerald-500/30 text-center shadow-inner tabular-numbers"
                              />
                              <span className="text-[11px] text-muted-foreground font-mono">g</span>
                            </div>
                          </td>

                          {/* Cooked Display */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5 font-medium text-foreground">
                              <CookingPot className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                              <span>{bn ? item.cooked_display_bn : item.cooked_display_en}</span>
                            </div>
                          </td>

                          {/* Kcal */}
                          <td className="py-3 px-3 font-bold text-foreground font-mono tabular-numbers">
                            {item.kcal}
                          </td>

                          {/* Macros */}
                          <td className="py-3 px-3 text-[11px] font-mono tabular-numbers">
                            <span className="text-emerald-500 font-semibold">{item.protein_g}p</span> / 
                            <span className="text-blue-500 font-semibold"> {item.carbs_g}c</span> / 
                            <span className="text-amber-500 font-semibold"> {item.fat_g}f</span>
                          </td>

                          {/* Food Exchange Alternatives */}
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.alternatives && item.alternatives.length > 0 && item.alternatives.slice(0, 2).map((alt, aIdx) => (
                                <button
                                  key={aIdx}
                                  type="button"
                                  onClick={() => swapDayMealItemAlternative(activeDayNumber, meal.id, item.id, alt)}
                                  title={bn ? `${alt.name_bn} (${alt.cooked_display_bn}) দিয়ে বদলান` : `Swap with ${alt.name_en}`}
                                  className="px-2.5 py-0.5 rounded-lg border border-border/80 bg-background/80 hover:bg-emerald-500/10 hover:border-emerald-500/30 text-[10px] text-muted-foreground hover:text-emerald-600 transition-all flex items-center gap-1 shadow-2xs"
                                >
                                  <RefreshCw className="h-2.5 w-2.5 text-emerald-500" />
                                  <span>{bn ? alt.name_bn : alt.name_en} ({alt.raw_weight_g}g)</span>
                                </button>
                              ))}
                              <button
                                type="button"
                                data-testid={`r8-smart-swap-btn-${item.id}`}
                                disabled={Boolean(item.is_recipe_item || item.recipe_reference)}
                                title={item.is_recipe_item || item.recipe_reference ? 'Edit recipes via Recipe Studio' : undefined}
                                onClick={() => {
                                  setR8SwapMode('energy_matched');
                                  setR8SwapError(null);
                                  setR8SwapTarget({
                                    mealId: meal.id,
                                    itemId: item.id,
                                    foodId: item.food_id,
                                    foodName: bn ? item.food_name_bn : item.food_name_en,
                                    rawGrams: item.raw_weight_g,
                                  });
                                }}
                                className="px-2 py-0.5 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] font-semibold text-primary transition-all flex items-center gap-1"
                              >
                                <Sliders className="h-2.5 w-2.5" />
                                <span>{bn ? 'স্মার্ট বদল (R8)' : 'Smart Swap (R8)'}</span>
                              </button>
                            </div>
                          </td>

                          {/* Item Lock Toggle */}
                          <td className="py-3 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => toggleItemLockInDay(activeDayNumber, item.id)}
                              className={`p-1.5 rounded-lg border text-[10px] transition-all shadow-2xs ${
                                isItemLocked
                                  ? 'bg-amber-500/20 text-amber-600 border-amber-500/40 font-semibold'
                                  : 'text-muted-foreground hover:text-foreground border-transparent hover:border-border'
                              }`}
                              title={isItemLocked ? 'Item locked' : 'Lock item'}
                            >
                              {isItemLocked ? <Lock className="h-3 w-3 text-amber-500" /> : <Unlock className="h-3 w-3" />}
                            </button>
                          </td>

                          {/* Delete Action */}
                          <td className="py-3 px-3 text-right">
                            <button
                              onClick={() => removeDayMealItem(activeDayNumber, meal.id, item.id)}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                              title="Remove item"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>

                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

            </div>
          );
        })}
      </div>

      {/* ── 7-Day Nutrition Overview Matrix ─────────────────────────────────────── */}
      <div className="bg-card border border-border/80 rounded-3xl p-6 shadow-sm hover:shadow-md transition-all space-y-5" id="ui03-weekly-summary" tabIndex={-1} data-testid="weekly-overview-matrix">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20">
              <Sliders className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-foreground tracking-tight">
                {bn ? '৭ দিনের সাপ্তাহিক পুষ্টি ম্যাট্রিক্স ও সমন্বিত সামারি' : '7-Day Longitudinal Nutrition Matrix & Weekly Summary'}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {bn ? 'সকল দিনের ক্যালোরি ও ম্যাক্রো সামঞ্জস্য নিরীক্ষা' : 'Cross-day variance, macro stability and safety compliance'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-secondary/80 text-muted-foreground border border-border/60">
              {weeklyDietPlan?.days?.length || 0} / 7 Days Mapped
            </span>
          </div>
        </div>

        <div className="ui03-weekly-table overflow-x-auto rounded-2xl border border-border/60" tabIndex={0} role="region" aria-label={bn ? 'সাপ্তাহিক পুষ্টি টেবিল' : 'Weekly nutrition table'}>
          <table className="w-full text-left text-xs" data-testid="weekly-overview-table">
            <thead className="bg-secondary/40 text-muted-foreground border-b border-border/60 text-[11px]">
              <tr>
                <th className="py-3 px-3.5 font-bold uppercase tracking-wider">{bn ? 'দিন' : 'Day'}</th>
                <th className="py-3 px-3 font-semibold">{bn ? 'নাম' : 'Day Name'}</th>
                <th className="py-3 px-3 font-semibold">Calories</th>
                <th className="py-3 px-3 font-semibold">{bn ? 'ক্যালোরি পার্থক্য' : 'Variance'}</th>
                <th className="py-3 px-3 font-semibold">Protein</th>
                <th className="py-3 px-3 font-semibold">Carbs</th>
                <th className="py-3 px-3 font-semibold">Fat</th>
                <th className="py-3 px-3 font-semibold">Est. GL</th>
                <th className="py-3 px-3 font-semibold">PRAL</th>
                <th className="py-3 px-3 font-semibold">{bn ? 'নিরাপত্তা' : 'Safety'}</th>
                <th className="py-3 px-3.5 font-semibold text-right">{bn ? 'অ্যাকশন' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {[1, 2, 3, 4, 5, 6, 7].map(num => {
                const dayPlan = weeklyDietPlan?.days?.find(d => d.day_number === num);
                const isSelected = activeDayNumber === num;
                const cal = dayPlan?.summary?.calories ?? 0;
                const varCal = dayPlan?.summary?.calorie_variance ?? 0;
                const p = dayPlan?.summary?.protein_g ?? 0;
                const c = dayPlan?.summary?.carbs_g ?? 0;
                const f = dayPlan?.summary?.fat_g ?? 0;
                const gl = dayPlan?.summary?.gl ?? 0;
                const pral = dayPlan?.summary?.pral ?? 0;
                const safety = dayPlan?.safety_decision || 'SAFE';

                return (
                  <tr 
                    key={num} 
                    className={`transition-colors cursor-pointer group ${
                      isSelected ? 'bg-primary/10 font-medium' : 'hover:bg-accent/40'
                    }`}
                    onClick={() => setActiveDayNumber(num)}
                  >
                    <td className="py-3 px-3.5 font-bold text-foreground font-mono">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          isSelected ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-secondary text-muted-foreground'
                        }`}>
                          {num}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-foreground font-medium">
                      {bn ? dayPlan?.day_name_bn || `${num}ম দিন` : dayPlan?.day_name_en || `Day ${num}`}
                      {dayPlan?.is_locked && <Lock className="inline h-3 w-3 ml-1.5 text-amber-500" />}
                    </td>
                    <td className="py-3 px-3 font-bold text-foreground font-mono tabular-numbers">
                      {cal} <span className="text-[10px] text-muted-foreground font-normal">kcal</span>
                    </td>
                    <td className={`py-3 px-3 font-semibold font-mono tabular-numbers ${
                      Math.abs(varCal) <= 50 ? 'text-emerald-500' : 'text-amber-500'
                    }`}>
                      {varCal > 0 ? `+${varCal}` : varCal} kcal
                    </td>
                    <td className="py-3 px-3 text-emerald-500 font-semibold font-mono tabular-numbers">{p}g</td>
                    <td className="py-3 px-3 text-blue-500 font-semibold font-mono tabular-numbers">{c}g</td>
                    <td className="py-3 px-3 text-amber-500 font-semibold font-mono tabular-numbers">{f}g</td>
                    <td className="py-3 px-3 text-purple-500 font-mono tabular-numbers">{gl}</td>
                    <td className={`py-3 px-3 font-semibold font-mono tabular-numbers ${pral < 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {pral}
                    </td>
                    <td className="py-3 px-3">
                      <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider inline-flex items-center gap-1 shadow-2xs ${
                        safety === 'HARD_STOP'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                          : safety === 'CLINICAL_REVIEW_REQUIRED'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${
                          safety === 'HARD_STOP' ? 'bg-rose-500' : safety === 'CLINICAL_REVIEW_REQUIRED' ? 'bg-amber-500' : 'bg-emerald-500'
                        }`} />
                        {safety}
                      </span>
                    </td>
                    <td className="py-3 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveDayNumber(num);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-secondary/80 hover:bg-secondary text-foreground border border-border/60 hover:border-border transition shadow-2xs"
                      >
                        {bn ? 'দেখুন' : 'View'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

    </div>

    {/* ── Right Column: Sticky Nutrition & Safety Inspector (4 cols / ~35%) ── */}
    <div id="ui03-nutrient-inspector" tabIndex={-1} className="ui03-inspector min-w-0 space-y-5">
      
      {/* Card 1: Macro Targets & Energy Distribution */}
      <div className="bg-card border border-border/80 rounded-2xl p-5 shadow-subtle space-y-4">
        <div className="flex items-center justify-between border-b border-border/60 pb-3">
          <div className="flex items-center gap-2">
            <Utensils className="h-4 w-4 text-primary" />
            <h3 className="font-bold text-sm text-foreground tracking-tight">
              {bn ? 'ম্যাক্রো টার্গেট ও এনার্জি বিভাজন' : 'Macro Targets & Energy'}
            </h3>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border">
            {bn ? `দিন ${activeDayNumber}` : `Day ${activeDayNumber}`}
          </span>
        </div>

        {/* Continuous Segmented Macro Balance Bar */}
        <div className="p-3 rounded-xl bg-secondary/30 border border-border/80 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[11px] font-semibold text-foreground flex items-center gap-1">
              <Sliders className="h-3 w-3 text-primary" />
              <span>{bn ? 'শক্তি বিভাজন' : 'Energy Split'}</span>
            </span>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-numbers">
              <span className="text-blue-500 font-bold">{Math.round((totalCarbs * 4 / Math.max(1, totalKcal)) * 100)}% C</span>
              <span className="text-emerald-500 font-bold">{Math.round((totalProtein * 4 / Math.max(1, totalKcal)) * 100)}% P</span>
              <span className="text-amber-500 font-bold">{Math.round((totalFat * 9 / Math.max(1, totalKcal)) * 100)}% F</span>
            </div>
          </div>
          <div className="h-2 w-full rounded-full overflow-hidden flex bg-secondary/60 shadow-inner">
            <div 
              style={{ width: `${Math.round((totalCarbs * 4 / Math.max(1, totalKcal)) * 100)}%` }} 
              className="bg-blue-500 h-full transition-all duration-300" 
              title={`Carbs: ${Math.round((totalCarbs * 4 / Math.max(1, totalKcal)) * 100)}%`}
            />
            <div 
              style={{ width: `${Math.round((totalProtein * 4 / Math.max(1, totalKcal)) * 100)}%` }} 
              className="bg-emerald-500 h-full transition-all duration-300" 
              title={`Protein: ${Math.round((totalProtein * 4 / Math.max(1, totalKcal)) * 100)}%`}
            />
            <div 
              style={{ width: `${Math.round((totalFat * 9 / Math.max(1, totalKcal)) * 100)}%` }} 
              className="bg-amber-500 h-full transition-all duration-300" 
              title={`Fat: ${Math.round((totalFat * 9 / Math.max(1, totalKcal)) * 100)}%`}
            />
          </div>
        </div>

        {/* Target vs Actual Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          {/* Calories */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-1 shadow-2xs">
            <div className="text-[10px] text-muted-foreground flex items-center justify-between">
              <span>{bn ? 'ক্যালোরি' : 'Calories'}</span>
              <Flame className="h-3 w-3 text-amber-500" />
            </div>
            <div className="text-sm font-bold font-mono tabular-numbers text-foreground flex items-baseline justify-between">
              <span>{totalKcal}</span>
              <span className="text-[10px] text-muted-foreground font-normal">/ {targetKcal}</span>
            </div>
            <div className="w-full bg-secondary h-1 rounded-full overflow-hidden">
              <div 
                className={`h-full transition-all duration-300 ${Math.abs(totalKcal - targetKcal) <= 50 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                style={{ width: `${Math.min(100, (totalKcal / Math.max(1, targetKcal)) * 100)}%` }}
              />
            </div>
          </div>

          {/* Protein */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-1 shadow-2xs">
            <div className="text-[10px] text-muted-foreground flex items-center justify-between">
              <span>{bn ? 'প্রোটিন' : 'Protein'}</span>
              <ShieldCheck className="h-3 w-3 text-emerald-500" />
            </div>
            <div className="text-sm font-bold font-mono tabular-numbers text-emerald-500 flex items-baseline justify-between">
              <span>{totalProtein}g</span>
              <span className="text-[10px] text-muted-foreground font-normal">/ {targetProtein}g</span>
            </div>
            <div className="w-full bg-secondary h-1 rounded-full overflow-hidden">
              <div 
                className="bg-emerald-500 h-full transition-all duration-300"
                style={{ width: `${Math.min(100, (totalProtein / Math.max(1, targetProtein)) * 100)}%` }}
              />
            </div>
          </div>

          {/* Carbs */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-1 shadow-2xs">
            <div className="text-[10px] text-muted-foreground flex items-center justify-between">
              <span>{bn ? 'শর্করা' : 'Carbs'}</span>
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            </div>
            <div className="text-sm font-bold font-mono tabular-numbers text-blue-500 flex items-baseline justify-between">
              <span>{totalCarbs}g</span>
              <span className="text-[10px] text-muted-foreground font-normal">/ {targetCarbs}g</span>
            </div>
            <div className="w-full bg-secondary h-1 rounded-full overflow-hidden">
              <div 
                className="bg-blue-500 h-full transition-all duration-300"
                style={{ width: `${Math.min(100, (totalCarbs / Math.max(1, targetCarbs)) * 100)}%` }}
              />
            </div>
          </div>

          {/* Fat */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-1 shadow-2xs">
            <div className="text-[10px] text-muted-foreground flex items-center justify-between">
              <span>{bn ? 'ফ্যাট' : 'Fat'}</span>
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            </div>
            <div className="text-sm font-bold font-mono tabular-numbers text-amber-500 flex items-baseline justify-between">
              <span>{totalFat}g</span>
              <span className="text-[10px] text-muted-foreground font-normal">/ {targetFat}g</span>
            </div>
            <div className="w-full bg-secondary h-1 rounded-full overflow-hidden">
              <div 
                className="bg-amber-500 h-full transition-all duration-300"
                style={{ width: `${Math.min(100, (totalFat / Math.max(1, targetFat)) * 100)}%` }}
              />
            </div>
          </div>

          {/* GL Score */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-0.5 shadow-2xs">
            <div className="text-[10px] text-muted-foreground">{bn ? 'গ্লাইসেমিক লোড (GL)' : 'Glycemic Load (GL)'}</div>
            <div className="text-sm font-bold font-mono tabular-numbers text-purple-500">{avgGl}</div>
            <div className="text-[9px] text-muted-foreground">
              {avgGl < 50 ? (bn ? 'লো GL (আদর্শ)' : 'Low (Optimal)') : (bn ? 'মাঝারি' : 'Moderate')}
            </div>
          </div>

          {/* PRAL Score */}
          <div className="p-3 rounded-xl border border-border bg-background space-y-0.5 shadow-2xs">
            <div className="text-[10px] text-muted-foreground">PRAL Score</div>
            <div className={`text-sm font-bold font-mono tabular-numbers ${totalPral < 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
              {totalPral}
            </div>
            <div className="text-[9px] text-muted-foreground">
              {totalPral < 0 ? (bn ? 'ক্ষারীয় (Alkaline)' : 'Alkaline') : (bn ? 'অ্যাসিডিক' : 'Net Acidic')}
            </div>
          </div>
        </div>
      </div>

      {/* Card 2: Meal Architecture & Circadian Fasting Timeline */}
      <div className="bg-card border border-border/80 rounded-2xl p-5 shadow-subtle space-y-3.5">
        <div className="flex items-center justify-between border-b border-border/60 pb-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <h3 className="font-bold text-sm text-foreground tracking-tight">
              {bn ? 'সার্কেডিয়ান উইন্ডো ও আহার আর্কিটেকচার' : 'Circadian & Fasting Window'}
            </h3>
          </div>
        </div>

        {/* Badges */}
        <div className="space-y-2">
          {/* Meal Structure */}
          <div 
            data-testid="meal-structure-badge"
            className="p-2.5 rounded-xl border border-border bg-secondary/40 text-xs font-semibold flex items-center gap-2.5"
          >
            <Utensils className="h-4 w-4 text-emerald-500 shrink-0" />
            <div>
              <span className="text-[10px] text-muted-foreground block uppercase font-bold tracking-wider">
                {bn ? 'খাবারের কাঠামো' : 'Meal Structure'}
              </span>
              <span className="text-foreground font-bold">
                {bn ? (structureLabels[currentStructure]?.bn || currentStructure) : (structureLabels[currentStructure]?.en || currentStructure)}
              </span>
            </div>
          </div>

          {/* Fasting Schedule & Safety Panel */}
          <div
            data-testid="fasting-status-badge"
            className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2.5 transition-all ${
              currentFasting?.decision_status === 'fasting_contraindicated' || (currentFasting?.reasons_en && currentFasting.reasons_en.length > 0 && !currentFasting.is_fasting)
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : currentFasting?.decision_status === 'fasting_approved'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : currentFasting?.decision_status === 'fasting_requires_review'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : currentFasting?.is_fasting || currentStructure === 'intermittent_fasting_16_8' || currentFasting?.decision_status === 'fasting_proposed_draft'
                ? 'border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300'
                : 'border-slate-500/20 bg-secondary/30 text-muted-foreground'
            }`}
          >
            {currentFasting?.decision_status === 'fasting_contraindicated' ? (
              <AlertOctagon className="h-4 w-4 text-rose-500 shrink-0" />
            ) : currentFasting?.decision_status === 'fasting_approved' ? (
              <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
            ) : currentFasting?.decision_status === 'fasting_requires_review' ? (
              <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            ) : currentFasting?.is_fasting || currentStructure === 'intermittent_fasting_16_8' || currentFasting?.decision_status === 'fasting_proposed_draft' ? (
              <Clock className="h-4 w-4 text-purple-500 shrink-0" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
            )}
            <div>
              <span className="text-[10px] text-muted-foreground block uppercase font-bold tracking-wider">
                {bn ? 'উপবাস স্থিতি' : 'Fasting Status'}
              </span>
              <span className="font-bold">
                {currentFasting?.decision_status === 'fasting_contraindicated'
                  ? (bn ? `উপবাস নিষিদ্ধ: ${currentFasting.reasons_bn?.[0] || 'ঝুঁকিপূর্ণ'}` : `Contraindicated: ${currentFasting.reasons_en?.[0] || 'High Risk'}`)
                  : currentFasting?.decision_status === 'fasting_approved'
                  ? (bn ? `${currentFasting.planned_fasting_hours || 16}:${24 - (currentFasting.planned_fasting_hours || 16)} অনুমোদিত: ${fastingScheduleTextBn}` : `${currentFasting.planned_fasting_hours || 16}:${24 - (currentFasting.planned_fasting_hours || 16)} Approved: ${fastingScheduleTextEn}`)
                  : currentFasting?.decision_status === 'fasting_requires_review'
                  ? (bn ? 'উপবাস চিকিৎসকের রিভিউ প্রয়োজন' : 'Requires Clinician Review')
                  : currentFasting?.decision_status === 'fasting_proposed_draft'
                  ? (bn ? `${currentFasting.planned_fasting_hours || 16}:${24 - (currentFasting.planned_fasting_hours || 16)} প্রস্তাবিত: ${fastingScheduleTextBn}` : `${currentFasting.planned_fasting_hours || 16}:${24 - (currentFasting.planned_fasting_hours || 16)} Proposed: ${fastingScheduleTextEn}`)
                  : (currentFasting?.is_fasting || currentStructure === 'intermittent_fasting_16_8')
                  ? (bn ? `উপবাস সক্রিয় (${currentFasting?.planned_fasting_hours || 16}:${24 - (currentFasting?.planned_fasting_hours || 16)}): ${fastingScheduleTextBn}` : `Active ${currentFasting?.planned_fasting_hours || 16}:${24 - (currentFasting?.planned_fasting_hours || 16)}: ${fastingScheduleTextEn}`)
                  : (bn ? 'নিয়মিত আহার (উপবাস পরিহার্য)' : 'Regular Schedule')}
              </span>
            </div>
          </div>

          {/* Nutritional Adequacy */}
          <div
            data-testid="nutritional-adequacy-badge"
            className={`p-2.5 rounded-xl border text-xs font-bold flex items-center gap-2.5 ${
              currentAdequacy?.is_adequate !== false
                ? 'border-emerald-500/30 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {currentAdequacy?.is_adequate !== false ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            )}
            <div>
              <span className="text-[10px] opacity-80 block uppercase tracking-wider font-semibold">
                {bn ? 'পুষ্টি পর্যাপ্ততা' : 'Nutritional Adequacy'}
              </span>
              <span>
                {currentAdequacy?.status_label_en
                  ? (bn ? (currentAdequacy.status_label_bn || currentAdequacy.status_label_en) : currentAdequacy.status_label_en)
                  : (currentAdequacy?.is_adequate !== false
                    ? (bn ? 'পুষ্টির লক্ষ্যমাত্রা অর্জিত' : 'Targets Achieved')
                    : (bn ? 'লক্ষ্যমাত্রা ঘাটতি' : 'Target Deficit'))}
              </span>
            </div>
          </div>
        </div>

        {/* Visual Circadian 24-Hour Timeline Bar (R9.1-D Dynamic & Midnight-Aware) */}
        <div className="pt-2 border-t border-border/60 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="font-semibold text-foreground">{bn ? '২৪ ঘণ্টার চক্র' : '24h Circadian Timeline'}</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono">
                {currentStructure === 'intermittent_fasting_16_8'
                  ? `${currentFasting?.planned_fasting_hours || 16}:${24 - (currentFasting?.planned_fasting_hours || 16)} Fast${currentFasting?.spans_midnight ? ' (Overnight)' : ''}`
                  : 'Standard'}
              </span>
              <button
                type="button"
                data-testid="toggle-fasting-configurator"
                onClick={() => setShowFastingConfigurator(v => !v)}
                className="px-2 py-0.5 rounded bg-secondary hover:bg-secondary/80 text-[10px] font-bold text-foreground border border-border"
              >
                {showFastingConfigurator ? (bn ? 'বন্ধ করুন' : 'Hide Config') : (bn ? 'সময় ও উপবাস কনফিগার' : 'Configure Window')}
              </button>
            </div>
          </div>

          <div className="relative h-6 bg-slate-900/90 dark:bg-slate-950 rounded-xl overflow-hidden border border-slate-800 flex items-center p-0.5 shadow-inner">
            <div className="absolute inset-0 flex justify-between px-2 text-[8px] font-mono text-slate-500 pointer-events-none select-none items-center">
              <span>12A</span>
              <span>6A</span>
              <span>12P</span>
              <span>6P</span>
              <span>12A</span>
            </div>

            {timelineSegments.map((seg, idx) => (
              <div
                key={idx}
                style={{ left: `${seg.leftPct}%`, width: `${seg.widthPct}%` }}
                className={`absolute h-5 top-0.5 rounded-lg shadow-md flex items-center justify-center text-[10px] font-bold text-slate-950 transition-all duration-300 ${
                  currentStructure === 'intermittent_fasting_16_8' || currentFasting?.is_fasting
                    ? 'bg-gradient-to-r from-amber-400 via-emerald-500 to-teal-400'
                    : 'bg-gradient-to-r from-emerald-500/80 via-teal-400/80 to-emerald-500/80'
                }`}
                title={fastingScheduleTextEn || seg.label}
              >
                <div className="flex items-center gap-1 px-1 truncate">
                  {currentFasting?.spans_midnight ? <Moon className="h-3 w-3 shrink-0 text-amber-950" /> : <Sun className="h-3 w-3 shrink-0 text-amber-950" />}
                  <span className="truncate text-[9px]">{seg.label}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Decision Category, Cycle Note & Stop Criteria Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span data-testid="fasting-decision-category" className="font-bold uppercase tracking-wider text-foreground">
              {bn ? 'ক্লিনিক্যাল শ্রেণি:' : 'Eligibility Class:'} {(liveFastingEval.eligibility.decision_category || 'eligible_for_consideration').replace(/_/g, ' ')}
            </span>
            {liveCycleEval.is_applicable && (
              <span className="text-rose-700 dark:text-rose-300 font-medium">
                {bn ? liveCycleEval.nutrition_focus_bn[0] || liveCycleEval.cycle_caveat_bn : liveCycleEval.nutrition_focus_en[0] || liveCycleEval.cycle_caveat_en}
              </span>
            )}
          </div>

          {showFastingConfigurator && (
            <div data-testid="fasting-configurator-panel" className="p-3 rounded-xl bg-secondary/40 border border-border space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <select
                  value={fastRegimenDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFastRegimenDraft(val);
                    if (val === 'circadian_12_12') setFastHoursDraft(12);
                    else if (val === 'time_restricted_14_10') setFastHoursDraft(14);
                    else if (val === 'intermittent_fasting_16_8') setFastHoursDraft(16);
                    else if (val === 'time_restricted_18_6') setFastHoursDraft(18);
                  }}
                  className="px-2 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold"
                >
                  <option value="none">No Fasting (Regular Meals)</option>
                  <option value="circadian_12_12">12:12 Gentle Circadian Rest</option>
                  <option value="time_restricted_14_10">14:10 Time-Restricted</option>
                  <option value="intermittent_fasting_16_8">16:8 Intermittent Fasting</option>
                  <option value="time_restricted_18_6">18:6 Supervised Fasting</option>
                  <option value="custom">Custom / Shift-Work Window</option>
                </select>
                <input
                  type="text"
                  value={fastStartDraft}
                  onChange={(e) => setFastStartDraft(e.target.value)}
                  placeholder="Start (e.g. 12:00 PM)"
                  className="px-2 py-1.5 rounded-lg border border-border bg-card text-xs"
                />
                <input
                  type="text"
                  value={fastEndDraft}
                  onChange={(e) => setFastEndDraft(e.target.value)}
                  placeholder="End (e.g. 08:00 PM)"
                  className="px-2 py-1.5 rounded-lg border border-border bg-card text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={fastHoursDraft}
                  onChange={(e) => setFastHoursDraft(Number(e.target.value) || 0)}
                  className="px-2 py-1.5 rounded-lg border border-border bg-card text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => applyFastingConfiguration('full_week')}
                  className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-[11px] font-bold"
                >
                  {bn ? 'পুরো সপ্তাহে প্রয়োগ করুন' : 'Apply to Full Week Config'}
                </button>
                <button
                  type="button"
                  onClick={() => applyFastingConfiguration('day_only')}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-[11px] font-bold hover:bg-secondary"
                >
                  {bn ? `শুধু দিন ${activeDayNumber}-এ প্রয়োগ` : `Override Day ${activeDayNumber} Only`}
                </button>
              </div>

              {liveFastingEval.eligibility.stop_criteria_en && (
                <div className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
                  <span className="font-bold block mb-0.5">{bn ? 'জরুরি বিরতি ও পর্যবেক্ষণ নির্দেশিকা:' : 'Safety Stop Criteria & Monitoring:'}</span>
                  <span>{liveFastingEval.eligibility.stop_criteria_en[0]}</span>
                  {liveFastingEval.eligibility.monitoring_cadence_en?.[0] && (
                    <span className="block mt-0.5 opacity-90">{liveFastingEval.eligibility.monitoring_cadence_en[0]}</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Card 3: Foundations, Salt & Hydration Limits */}
      <div className="bg-card border border-border/80 rounded-2xl p-5 shadow-subtle space-y-3">
        <div className="flex items-center justify-between border-b border-border/60 pb-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <h3 className="font-bold text-sm text-foreground tracking-tight">
              {bn ? 'হাইড্রেশন ও সুরক্ষা বেসলাইন' : 'Hydration & Baseline Limits'}
            </h3>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <div className="p-2.5 rounded-xl bg-secondary/40 border border-border">
            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'বিএমআর নিরাপদ ফ্লোর' : 'BMR Energy Floor'}</span>
            <span className="font-bold text-foreground font-mono">{patient.calculated.bmr} kcal/day</span>
            <span className={`text-[10px] font-medium block mt-0.5 ${
              totalKcal >= patient.calculated.bmr ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}>
              {totalKcal >= patient.calculated.bmr 
                ? (bn ? '✓ বিএমআরের চেয়ে বেশি (নিরাপদ)' : '✓ Met (>= BMR)')
                : (bn ? `⚠️ ঘাটতি: ${patient.calculated.bmr - totalKcal} kcal` : `⚠️ Deficit: ${patient.calculated.bmr - totalKcal} kcal`)}
            </span>
          </div>

          <div className="p-2.5 rounded-xl bg-secondary/40 border border-border">
            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{bn ? 'দৈনিক বাড়তি লবণ (Salt Limit)' : 'Added Cooking Salt'}</span>
            <span className="font-bold text-foreground">5g (~1967 mg Na)</span>
            <span className="text-[10px] text-muted-foreground block mt-0.5">
              {bn ? '১ চা চামচ সমান' : '1 level teaspoon daily limit'}
            </span>
          </div>

          <div className={`p-2.5 rounded-xl border text-xs ${fluidBadgeColor}`} data-testid="hydration-guidance-card">
            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">{fluidTitle}</span>
            <span className="font-bold text-foreground">{fluidDisplayText}</span>
            <span className="text-[10px] text-muted-foreground block mt-0.5">
              {fluidSubText}
            </span>
          </div>
        </div>
      </div>

    </div>

  </div>

      {/* ── Add Custom Food Item Modal ─────────────────────────────────────────── */}
      {selectedMealForAdd && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-50 flex items-center justify-center p-4" data-testid="add-food-modal">
          <div className="bg-card border border-border/80 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center border-b border-border/60 pb-3.5 shrink-0">
              <div>
                <h3 className="font-bold text-sm text-foreground tracking-tight">
                  {bn ? 'ক্লিনিক্যাল খাদ্য নির্বাচন ও সংযোজন' : 'Add Clinically Safe Food'}
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {bn ? `নির্বাচিত মিল: ${selectedMealForAdd} • দিন: ${activeDayNumber}` : `Target Meal: ${selectedMealForAdd} • Day ${activeDayNumber}`}
                </p>
              </div>
              <button 
                onClick={() => {
                  setSelectedMealForAdd(null);
                  setSelectedFoodIdToAdd('');
                  setFoodSearchQuery('');
                }}
                className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 overflow-y-auto pr-1 flex-1">
              {/* Search & Filter Row */}
              <div className="space-y-2.5">
                <div>
                  <input
                    type="text"
                    data-testid="input-food-search"
                    placeholder={bn ? "খাবারের নাম বা ক্যাটাগরি খুঁজুন (বাংলা / English)..." : "Search food by name or category (Bn/En)..."}
                    value={foodSearchQuery}
                    onChange={e => setFoodSearchQuery(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 text-foreground"
                  />
                </div>

                <div className="flex gap-2 items-center">
                  <div className="flex-1">
                    <select
                      data-testid="select-food-category"
                      value={foodCategoryFilter}
                      onChange={e => setFoodCategoryFilter(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 text-foreground"
                    >
                      <option value="all">{bn ? '-- সকল ক্যাটাগরি --' : '-- All Categories --'}</option>
                      {availableCategories.map((cat: string) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex gap-1.5 shrink-0 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setFoodSafetyFilter('all')}
                      className={`px-2.5 py-1 rounded-lg border text-xs transition shadow-2xs ${foodSafetyFilter === 'all' ? 'bg-primary text-primary-foreground font-semibold border-primary' : 'bg-background hover:bg-muted text-muted-foreground border-border/80'}`}
                    >
                      {bn ? 'সকল' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFoodSafetyFilter('green')}
                      className={`px-2.5 py-1 rounded-lg border text-xs transition shadow-2xs ${foodSafetyFilter === 'green' ? 'bg-emerald-600 text-white font-semibold border-emerald-600' : 'bg-background hover:bg-muted text-emerald-600 border-border/80'}`}
                    >
                      🟢 {bn ? 'সুপারিশ' : 'Rec'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFoodSafetyFilter('yellow')}
                      className={`px-2.5 py-1 rounded-lg border text-xs transition shadow-2xs ${foodSafetyFilter === 'yellow' ? 'bg-amber-600 text-white font-semibold border-amber-600' : 'bg-background hover:bg-muted text-amber-600 border-border/80'}`}
                    >
                      🟡 {bn ? 'সতর্ক' : 'Caution'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Candidates List */}
              <div className="border border-border/80 rounded-2xl max-h-48 overflow-y-auto divide-y divide-border/60 bg-background/50">
                {filteredFoodCandidates.length === 0 ? (
                  <div className="p-4 text-center text-xs text-muted-foreground">
                    {bn ? 'কোনো খাবার পাওয়া যায়নি।' : 'No matching foods found.'}
                  </div>
                ) : (
                  filteredFoodCandidates.map((f: FoodItem) => {
                    const isRed = redIds.has(f.id);
                    const isGreen = greenIds.has(f.id);
                    const isYellow = yellowIds.has(f.id);
                    const isSelected = selectedFoodIdToAdd === f.id;

                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSelectedFoodIdToAdd(f.id)}
                        className={`w-full text-left p-2.5 text-xs flex items-center justify-between transition-colors hover:bg-muted/60 ${
                          isSelected ? 'bg-primary/10 border-l-4 border-l-primary' : ''
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-semibold text-foreground truncate">
                            {bn ? f.name_bn : f.name_en}
                            {f.name_en !== f.name_bn && (
                              <span className="text-[10px] text-muted-foreground font-normal ml-1">
                                ({bn ? f.name_en : f.name_bn})
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground tabular-numbers mt-0.5">
                            {f.category} • {f.per_100g.kcal} kcal, P: {f.per_100g.protein_g}g, C: {f.per_100g.carbs_g}g, F: {f.per_100g.fat_g}g
                          </div>
                        </div>

                        <div className="shrink-0 text-[10px] font-medium">
                          {isRed ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 border border-rose-500/30 font-semibold">
                              🔴 {bn ? 'নিষিদ্ধ' : 'Contraindicated'}
                            </span>
                          ) : isGreen ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/30 font-semibold">
                              🟢 {bn ? 'সুপারিশকৃত' : 'Recommended'}
                            </span>
                          ) : isYellow ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/30 font-semibold">
                              🟡 {bn ? 'সতর্কতা' : 'Caution'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border/60">
                              ⚪ {bn ? 'সাধারণ' : 'General'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Selected Item Portion & Macro Preview */}
              {selectedFoodObj && (
                <div className="p-3.5 rounded-2xl border border-border/80 bg-card space-y-2.5 shadow-2xs">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-foreground">
                      {bn ? selectedFoodObj.name_bn : selectedFoodObj.name_en}
                    </span>
                    <span className="text-[10px] text-muted-foreground px-2 py-0.5 rounded-md bg-secondary">
                      {selectedFoodObj.category}
                    </span>
                  </div>

                  {selectedFoodTraffic === 'RED' ? (
                    <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
                      ⛔ {bn 
                        ? 'ক্লিনিক্যাল সতর্কতা: এই খাদ্যটি রোগীর বর্তমান বায়োমার্কার বা অবস্থার সাথে সরাসরি সাংঘর্ষিক (Contraindicated)। এটি খাদ্য তালিকায় যোগ করা নিষিদ্ধ।'
                        : 'Clinical Warning: This food is strictly contraindicated for the patient\'s active clinical conditions/biomarkers. Addition is blocked.'}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-medium text-muted-foreground shrink-0">
                          {bn ? 'কাঁচা ওজন (গ্রাম):' : 'Raw Weight (g):'}
                        </label>
                        <input
                          type="number"
                          data-testid="input-add-food-grams"
                          step="5"
                          min="5"
                          value={addFoodGrams}
                          onChange={e => setAddFoodGrams(Number(e.target.value))}
                          className="w-24 px-2.5 py-1 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 text-center font-bold font-mono tabular-numbers"
                        />
                      </div>

                      {/* Live calculated macros for portion */}
                      {addFoodGrams > 0 && (
                        <div className="text-[11px] grid grid-cols-5 gap-1.5 text-center bg-secondary/30 p-2.5 rounded-xl border border-border/40 font-mono tabular-numbers">
                          <div>
                            <div className="text-muted-foreground text-[9px] font-sans font-medium">{bn ? 'ক্যালোরি' : 'Kcal'}</div>
                            <div className="font-bold text-foreground">{Math.round(((selectedFoodObj.per_100g.kcal ?? 0) * addFoodGrams) / 100)}</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground text-[9px] font-sans font-medium">{bn ? 'প্রোটিন' : 'Protein'}</div>
                            <div className="font-bold text-emerald-500">{Math.round((((selectedFoodObj.per_100g.protein_g ?? 0) * addFoodGrams) / 100) * 10) / 10}g</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground text-[9px] font-sans font-medium">{bn ? 'কার্ব' : 'Carbs'}</div>
                            <div className="font-bold text-blue-500">{Math.round((((selectedFoodObj.per_100g.carbs_g ?? 0) * addFoodGrams) / 100) * 10) / 10}g</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground text-[9px] font-sans font-medium">{bn ? 'ফ্যাট' : 'Fat'}</div>
                            <div className="font-bold text-amber-500">{Math.round((((selectedFoodObj.per_100g.fat_g ?? 0) * addFoodGrams) / 100) * 10) / 10}g</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground text-[9px] font-sans font-medium">{bn ? 'ফাইবার' : 'Fiber'}</div>
                            <div className="font-bold text-purple-500">{Math.round((((selectedFoodObj.per_100g.fiber_g ?? 0) * addFoodGrams) / 100) * 10) / 10}g</div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border/60 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedMealForAdd(null);
                  setSelectedFoodIdToAdd('');
                  setFoodSearchQuery('');
                }}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-border/80 hover:bg-secondary transition"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="btn-submit-add-food"
                disabled={!selectedFoodIdToAdd || selectedFoodTraffic === 'RED' || addFoodGrams <= 0 || isNaN(addFoodGrams)}
                onClick={() => {
                  if (selectedFoodIdToAdd && selectedFoodTraffic !== 'RED' && addFoodGrams > 0) {
                    addDayMealItem(activeDayNumber, selectedMealForAdd, selectedFoodIdToAdd, addFoodGrams);
                    setSelectedMealForAdd(null);
                    setSelectedFoodIdToAdd('');
                    setFoodSearchQuery('');
                  }
                }}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 transition shadow-sm"
              >
                {bn ? 'যুক্ত করুন' : 'Add Item'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Copy Day Modal ────────────────────────────────────────────────────── */}
      {isCopyModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-50 flex items-center justify-center p-4" data-testid="copy-day-modal">
          <div className="bg-card border border-border/80 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <div className="flex justify-between items-center border-b border-border/60 pb-3">
              <h3 className="font-bold text-sm text-foreground tracking-tight">
                {bn ? 'ডায়েট প্ল্যান কপি করুন' : 'Copy Day Meal Plan'}
              </h3>
              <button 
                onClick={() => setIsCopyModalOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {bn ? 'উৎস দিন (Source Day):' : 'Source Day:'}
                </label>
                <select
                  value={copySourceDay}
                  onChange={e => setCopySourceDay(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 text-foreground"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map(num => (
                    <option key={num} value={num}>
                      {bn ? `${num}ম দিন` : `Day ${num}`} ({weeklyDietPlan?.days?.[num - 1]?.summary?.calories || 0} kcal)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {bn ? 'গন্তব্য দিন (Target Day):' : 'Target Day:'}
                </label>
                <select
                  value={copyTargetDay}
                  onChange={e => setCopyTargetDay(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 text-foreground"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map(num => (
                    <option key={num} value={num} disabled={num === copySourceDay}>
                      {bn ? `${num}ম দিন` : `Day ${num}`} {num === copySourceDay ? `(${bn ? 'উৎস' : 'Source'})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-[11px] text-muted-foreground bg-secondary/30 p-2.5 rounded-xl border border-border/40">
                {bn 
                  ? 'গন্তব্য দিনের খাবারসমূহ নতুন উপাদান আইডি দিয়ে প্রতিস্থাপিত হবে এবং সম্পূর্ণ ক্লিনিক্যাল সেফটি নিয়মাবলি পুনঃযাচাই করা হবে।' 
                  : 'Target day items will receive fresh unique IDs and undergo full safety revalidation.'}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border/60">
              <button
                type="button"
                onClick={() => setIsCopyModalOpen(false)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-border/80 hover:bg-secondary transition"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="btn-submit-copy-day"
                onClick={handleCopyDay}
                disabled={copySourceDay === copyTargetDay}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 transition shadow-sm"
              >
                {bn ? 'কপি সম্পন্ন করুন' : 'Confirm Copy'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Clinician Sign-Off Modal ───────────────────────────────────────────── */}
      {isSignOffModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-50 flex items-center justify-center p-4" data-testid="sign-off-modal">
          <div className="bg-card border border-border/80 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex justify-between items-center border-b border-border/60 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                  <CheckSquare className="h-4 w-4" />
                </div>
                <h3 className="font-bold text-sm text-foreground tracking-tight">
                  {bn ? '৭ দিনের ডায়েট প্রেসক্রিপশন ক্লিনিক্যাল অনুমোদন' : '7-Day Nutrition Prescription Sign-Off'}
                </h3>
              </div>
              <button 
                onClick={() => setIsSignOffModalOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {bn ? 'লাইসেন্সধারী ক্লিনিক্যাল নিউট্রিশনিস্ট / চিকিৎসক আইডি:' : 'Licensed Clinician / Nutritionist ID:'}
                </label>
                <input
                  type="text"
                  data-testid="input-clinician-id"
                  value={clinicianIdInput}
                  onChange={e => setClinicianIdInput(e.target.value)}
                  placeholder="e.g. BMDC_A-12345 or DR_NUTRITION_01"
                  className="w-full px-3.5 py-2 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 font-mono text-foreground"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {bn ? 'ক্লিনিক্যাল মন্তব্য / নির্দেশিকা (ঐচ্ছিক):' : 'Clinician Notes / Prescription Rationale (Optional):'}
                </label>
                <textarea
                  rows={3}
                  value={clinicianNotesInput}
                  onChange={e => setClinicianNotesInput(e.target.value)}
                  placeholder={bn ? 'রোগীর বিশেষ নির্দেশিকা লিখুন...' : 'Enter clinical directions or rationale...'}
                  className="w-full px-3.5 py-2 text-xs bg-background border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none text-foreground"
                />
              </div>

              {approvalFeedback && (
                <div className={`p-3 rounded-xl text-xs font-semibold ${
                  approvalFeedback.includes('failed') || approvalFeedback.includes('ব্যর্থ')
                    ? 'bg-rose-500/15 text-rose-600 border border-rose-500/30'
                    : 'bg-emerald-500/15 text-emerald-600 border border-emerald-500/30'
                }`}>
                  {approvalFeedback}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border/60">
              <button
                type="button"
                onClick={() => setIsSignOffModalOpen(false)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-border/80 hover:bg-secondary transition"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="btn-submit-approval"
                onClick={handleApprovePlan}
                disabled={!clinicianIdInput.trim() || hasHardStop}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition shadow-sm"
              >
                {bn ? 'চূড়ান্ত অনুমোদন প্রদান' : 'Approve & Sign-Off'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* R8 Smart Substitution Modal */}
      {r8SwapTarget && r8SwapResponse && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4" data-testid="r8-swap-modal">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
                  R8 Clinical Food Substitution Engine (U11)
                </div>
                <h3 className="text-base font-bold text-foreground mt-0.5">
                  {bn ? 'স্মার্ট বিকল্প নির্বাচন:' : 'Smart Substitution for:'} {r8SwapTarget.foodName} ({r8SwapTarget.rawGrams}g raw)
                </h3>
              </div>
              <button
                type="button"
                data-testid="r8-swap-modal-close"
                onClick={() => {
                  setR8SwapTarget(null);
                  setR8SwapError(null);
                }}
                className="px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
              >
                {bn ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>

            {r8SwapError && (
              <div
                data-testid="r8-swap-modal-error"
                className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                {r8SwapError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-muted-foreground">
                {bn ? 'ম্যাচিং মোড:' : 'Matching Mode:'}
              </label>
              <select
                data-testid="r8-swap-mode-select"
                value={r8SwapMode}
                onChange={e => setR8SwapMode(e.target.value as R8SubstitutionMode)}
                className="px-3 py-1.5 rounded-xl border border-border bg-background text-xs font-semibold"
              >
                <option value="energy_matched">Energy-Matched (kcal)</option>
                <option value="carb_matched">Carbohydrate-Matched (g)</option>
                <option value="protein_matched">Protein-Matched (g)</option>
                <option value="multinutrient_balanced">Multi-Nutrient Balanced</option>
                <option value="clinical_restriction_aware">Clinical Restriction-Aware</option>
                <option value="manual_clinician_review">Manual Clinician Review</option>
              </select>
            </div>

            {r8SwapResponse.ranked_candidates.length === 0 ? (
              <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                {r8SwapResponse.no_match_reason_en || 'No suitable safe equivalent found.'}
              </div>
            ) : (
              <div className="space-y-3">
                {r8SwapResponse.ranked_candidates.map((cand, idx) => {
                  const kcalDelta = cand.nutrient_deltas.find(d => d.nutrient_id === 'energy');
                  const protDelta = cand.nutrient_deltas.find(d => d.nutrient_id === 'protein');
                  const kDelta = cand.nutrient_deltas.find(d => d.nutrient_id === 'potassium');
                  return (
                    <div
                      key={cand.candidate_food.id}
                      data-testid={`r8-swap-candidate-${cand.candidate_food.id}`}
                      data-cand-name={cand.candidate_food.name_en}
                      data-cand-name-bn={cand.candidate_food.name_bn}
                      data-cand-grams={Math.round(cand.proposed_raw_grams)}
                      className="p-3.5 rounded-xl border border-border bg-background/70 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-foreground">
                            #{idx + 1} {cand.candidate_food.name_en} ({Math.round(cand.proposed_raw_grams)}g raw)
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {cand.candidate_food.name_bn} · {cand.household_portion_en}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              cand.traffic_status === 'GREEN'
                                ? 'bg-emerald-500/15 text-emerald-600'
                                : 'bg-amber-500/15 text-amber-600'
                            }`}
                          >
                            {cand.traffic_status}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/15 text-primary">
                            Score {cand.nutritional_similarity_score}%
                          </span>
                          <button
                            type="button"
                            data-testid={`r8-confirm-swap-${cand.candidate_food.id}`}
                            disabled={cand.match_status === 'clinically_contraindicated' || Boolean(cand.impact?.acute_release_blocked)}
                            onClick={() => {
                              const exchange: FoodExchangeItem = {
                                food_id: cand.candidate_food.id,
                                name_bn: cand.candidate_food.name_bn,
                                name_en: cand.candidate_food.name_en,
                                raw_weight_g: Math.round(cand.proposed_raw_grams),
                                cooked_display_bn: cand.household_portion_bn,
                                cooked_display_en: cand.household_portion_en,
                                kcal: Math.round(kcalDelta?.candidate_amount ?? 0),
                                protein_g: Math.round((protDelta?.candidate_amount ?? 0) * 10) / 10,
                                traffic_status: cand.traffic_status === 'GREEN' ? 'GREEN' : 'YELLOW',
                                is_nutrient_incomplete: cand.missing_nutrient_ids.length > 0,
                                missing_nutrient_ids: cand.missing_nutrient_ids,
                                matching_mode: cand.matching_mode,
                                match_status: cand.match_status,
                                requires_clinician_review: cand.requires_clinician_review,
                                conditional_instructions_en: cand.conditional_instructions_en,
                                conditional_instructions_bn: cand.conditional_instructions_bn,
                                authorized_for_patient_id: patient?.id,
                                authorized_for_visit_id: currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id,
                                authorization_status: 'draft_candidate',
                              };
                              const res = swapDayMealItemAlternative(
                                activeDayNumber,
                                r8SwapTarget.mealId,
                                r8SwapTarget.itemId,
                                exchange
                              );
                              if (res.ok) {
                                setR8SwapError(null);
                                setR8SwapTarget(null);
                              } else {
                                setR8SwapError(res.reason);
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition"
                          >
                            {bn ? 'বদল নিশ্চিত করুন' : 'Confirm Swap'}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-3 text-[11px] font-mono text-muted-foreground">
                        <span>
                          Energy: {kcalDelta?.candidate_amount ?? 'N/A'} kcal (Δ {kcalDelta?.absolute_diff ?? 'N/A'})
                        </span>
                        <span>
                          Protein: {protDelta?.candidate_amount ?? 'N/A'} g (Δ {protDelta?.absolute_diff ?? 'N/A'})
                        </span>
                        <span>
                          K+: {kDelta?.candidate_amount ?? 'Unavailable'} mg
                        </span>
                      </div>

                      {cand.conditional_instructions_en.length > 0 && (
                        <div className="text-[11px] text-amber-600">
                          • {cand.conditional_instructions_en.join(' | ')}
                        </div>
                      )}
                      {cand.impact && cand.impact.constraint_violations_en.length > 0 && (
                        <div className="text-[11px] text-rose-600 font-semibold">
                          • Impact Alert: {cand.impact.constraint_violations_en.join(' ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
