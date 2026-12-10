import { populationInputProblems } from '../clinicalCorrection/ca0407Safety';
/**
 * SHUDDHO Phase R18 — Stage B: Deterministic Constraint Compiler
 * Compiles non-overridable safety restrictions, authorized nutrient bounds,
 * meal carbohydrate limits, fluid limits, fasting rules, and locked component checks
 * BEFORE search begins. Never averages or relaxes incompatible hard constraints.
 */

import type { PatientProfile } from '../../types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type {
  R18CompiledConstraints,
  R18HardConstraintViolation,
  R18OptimizationContract,
} from '../../types/r18PrecisionOptimization';
import { evaluateFastingEligibility } from '../../clinical-safety/fastingSafetyEngine';
import { validNonnegative } from '../clinicalCorrection/constraintAudit';

export function compileR18Constraints(params: {
  contract: R18OptimizationContract;
  patient: PatientProfile;
  r5Contract?: R5NutritionAdjustmentContract | null;
  medications?: R5MedicationRecord[];
}): R18CompiledConstraints {
  const { contract, patient, r5Contract, medications = [] } = params;

  const excludedIds = new Set<string>(contract.excluded_food_ids || []);
  const dailyMax: R18CompiledConstraints['daily_nutrient_max'] = {};
  const dailyMin: R18CompiledConstraints['daily_nutrient_min'] = {};
  const mealCarbMax: Record<string, number> = {};
  const missingAuth: string[] = [];
  const legacyBounds = r5Contract?.nutrient_constraints;
  if (legacyBounds?.carbohydrate_g_max != null && !['clinician_approved','prescriber_documented'].includes(legacyBounds.carbohydrate_g_max_provenance || '') && legacyBounds.carbohydrate_consistency_required) missingAuth.push('carbohydrate_max_authorization_requires_review');
  if (legacyBounds?.protein_g_per_kg != null && (patient.selected_conditions || []).some(c=>/ckd|renal/i.test(c)) && !['clinician_approved','prescriber_documented'].includes(legacyBounds.protein_g_per_kg_max_provenance || '')) missingAuth.push('renal_protein_target_vs_ceiling_review');
  if (legacyBounds?.potassium_mg_max != null && !['clinician_approved','prescriber_documented'].includes(legacyBounds.potassium_mg_max_provenance || '')) missingAuth.push('potassium_max_authorization_requires_review');
  if (legacyBounds?.phosphorus_mg_max != null && !['clinician_approved','prescriber_documented'].includes(legacyBounds.phosphorus_mg_max_provenance || '')) missingAuth.push('phosphorus_max_authorization_requires_review');
  if (legacyBounds?.sodium_mg_max != null && !['clinician_approved','prescriber_documented'].includes(legacyBounds.sodium_mg_max_provenance || '')) missingAuth.push('sodium_max_authorization_requires_review');
  if (legacyBounds?.fluid_ml_max != null && !['clinician_approved','prescriber_documented'].includes(legacyBounds.fluid_ml_max_provenance || '')) missingAuth.push('fluid_max_authorization_requires_review');
  const preSearchInfeasibilities: R18HardConstraintViolation[] = [];
  for (const problem of populationInputProblems(patient)) {
    preSearchInfeasibilities.push({ code: 'POPULATION_INPUT_REVIEW', scope: 'contract', scope_id: patient.id, nutrient_or_rule: 'population', explanation_en: problem, explanation_bn: 'বয়স, পরিমাপ ও জনগোষ্ঠীভিত্তিক পুষ্টি চাহিদা যাচাই প্রয়োজন।', suggested_clinician_action_en: 'Reconcile data or use a validated population-specific pathway.', suggested_clinician_action_bn: 'তথ্য সংশোধন অথবা যাচাইকৃত বিশেষ পুষ্টি পরিকল্পনা ব্যবহার করুন।' });
  }

  // Feeding route block
  const feedingRouteBlocked =
    patient.feeding_status?.route === 'npo_nil_per_os' ||
    patient.feeding_status?.route === 'unknown' ||
    patient.feeding_status?.oral_intake_permitted === false;
  if (feedingRouteBlocked) {
    preSearchInfeasibilities.push({
      code: 'FEEDING_ROUTE_BLOCK',
      scope: 'contract',
      scope_id: patient.id,
      nutrient_or_rule: 'feeding_route',
      explanation_en: `Oral diet optimization blocked due to feeding status (${patient.feeding_status?.route || 'oral_intake_permitted=false'}).`,
      explanation_bn: `খাদ্য গ্রহণের পথ (${patient.feeding_status?.route || 'অনির্ধারিত'}) অনুমোদিত না থাকায় মৌখিক ডায়েট অপ্টিমাইজেশন বন্ধ।`,
      suggested_clinician_action_en: 'Verify enteral/parenteral or safe oral feeding clearance first.',
      suggested_clinician_action_bn: 'প্রথমে নিরাপদ খাদ্য গ্রহণের পথ যাচাই করুন।',
    });
  }

  // Compile authorized ranges from R17 structured handover ONLY when genuinely authorized/non-overridable
  for (const [nid, spec] of Object.entries(contract.authorized_nutrient_ranges || {})) {
    const isAuthorized =
      spec.authorization_status === 'clinician_authorized' ||
      spec.authorization_status === 'non_overridable_safety' ||
      spec.authorization_kind === 'population_reference_requirement';
    if (!isAuthorized) continue;
    if (spec.scope !== 'day') { missingAuth.push(`unsupported_constraint_scope:${nid}:${spec.scope}`); continue; }
    if ((spec.min !== null && !validNonnegative(spec.min)) || (spec.max !== null && !validNonnegative(spec.max)) || !spec.unit) { missingAuth.push(`invalid_bound:${nid}`); continue; } // never reinterpret as daily

    if (spec.max !== null && Number.isFinite(spec.max)) {
      dailyMax[nid] = { limit: spec.max, source: spec.source, unit: spec.unit };
    }
    if (spec.min !== null && Number.isFinite(spec.min)) {
      dailyMin[nid] = { limit: spec.min, source: spec.source, unit: spec.unit };
    }
    if (spec.min !== null && spec.max !== null && spec.min > spec.max) {
      preSearchInfeasibilities.push({
        code: `INFEASIBLE_BOUNDS_${nid.toUpperCase()}`,
        scope: 'contract',
        scope_id: patient.id,
        nutrient_or_rule: nid,
        actual_value: spec.min,
        limit_value: spec.max,
        unit: spec.unit,
        explanation_en: `Authorized minimum ${nid} (${spec.min} ${spec.unit}) exceeds authorized maximum (${spec.max} ${spec.unit}).`,
        explanation_bn: `${nid}-এর অনুমোদিত ন্যূনতম মান (${spec.min}) সর্বোচ্চ সীমার (${spec.max}) চেয়ে বেশি।`,
        suggested_clinician_action_en: `Reconcile authorized min/max bounds for ${nid}.`,
        suggested_clinician_action_bn: `${nid}-এর ন্যূনতম ও সর্বোচ্চ সীমা চিকিৎসক কর্তৃক সমন্বয় করুন।`,
      });
    }
  }

  // Also preserve explicit meal carb caps from R5 contract
  for (const [slot, mSpec] of Object.entries(contract.meal_carb_constraints || {})) {
    if ((mSpec.min_g !== null && !validNonnegative(mSpec.min_g)) || (mSpec.max_g !== null && !validNonnegative(mSpec.max_g))) { missingAuth.push(`invalid_meal_carb_bound:${slot}`); continue; }
    if (mSpec.max_g !== null && Number.isFinite(mSpec.max_g)) {
      mealCarbMax[slot] = mSpec.max_g;
    }
    if (mSpec.min_g !== null && mSpec.max_g !== null && mSpec.min_g > mSpec.max_g) {
      preSearchInfeasibilities.push({
        code: `INFEASIBLE_MEAL_CARB_${slot.toUpperCase()}`,
        scope: 'meal',
        scope_id: slot,
        nutrient_or_rule: 'carbohydrates_g',
        actual_value: mSpec.min_g,
        limit_value: mSpec.max_g,
        unit: 'g',
        explanation_en: `Meal ${slot} minimum carbs (${mSpec.min_g}g) exceeds maximum carbs (${mSpec.max_g}g).`,
        explanation_bn: `${slot} বেলার ন্যূনতম কার্বোহাইড্রেট সর্বোচ্চ সীমার চেয়ে বেশি।`,
        suggested_clinician_action_en: `Reconcile meal carbohydrate bounds for ${slot}.`,
        suggested_clinician_action_bn: `${slot} বেলার কার্বোহাইড্রেট সীমা ঠিক করুন।`,
      });
    }
  }

  // Check unresolved missing essential clinical authorizations (e.g. CKD without K+ auth)
  for (const req of contract.r17_conflicts || []) {
    if (req.classification === 'infeasible_combined_requirements' && req.resolution_status === 'blocked_infeasible') {
      if (!preSearchInfeasibilities.some(v => v.nutrient_or_rule === req.nutrient_or_intervention)) {
        preSearchInfeasibilities.push({
          code: req.conflict_id,
          scope: 'contract',
          scope_id: patient.id,
          nutrient_or_rule: req.nutrient_or_intervention,
          explanation_en: req.clinical_rationale_en,
          explanation_bn: req.clinical_rationale_bn,
          suggested_clinician_action_en: req.suggested_clinician_actions_en[0] || 'Reconcile conflicting authorized constraints.',
          suggested_clinician_action_bn: req.suggested_clinician_actions_bn[0] || 'সাংঘর্ষিক সীমা সমন্বয় করুন।',
        });
      }
    }
    if (req.classification === 'missing_information' && req.resolution_status === 'unresolved_review_required') {
      missingAuth.push(req.nutrient_or_intervention);
    }
  }

  // Check clinician-locked foods against excluded_food_ids (allergy / RED contraindication)
  for (const locked of contract.locked_components.locked_items || []) {
    if (excludedIds.has(locked.food_id)) {
      preSearchInfeasibilities.push({
        code: 'LOCKED_FOOD_VIOLATES_HARD_EXCLUSION',
        scope: 'meal',
        scope_id: locked.meal_id,
        nutrient_or_rule: locked.food_id,
        explanation_en: `Clinician-locked food (${locked.food_id}) in day ${locked.day_number} ${locked.meal_id} violates an active allergy or hard contraindication; optimizer will not silently unlock or replace it.`,
        explanation_bn: `লক করা খাবার (${locked.food_id}) অ্যালার্জি বা কঠোর নিষেধাজ্ঞার পরিপন্থী; সিস্টেম স্বয়ংক্রিয়ভাবে এটি পরিবর্তন করবে না।`,
        suggested_clinician_action_en: 'Unlock or replace the unsafe locked item manually before re-optimizing.',
        suggested_clinician_action_bn: 'পুনরায় অপ্টিমাইজ করার আগে লক করা অনিরাপদ খাবারটি আনলক বা পরিবর্তন করুন।',
      });
    }
  }

  // Fasting safety evaluation reuse
  const fastingEval = evaluateFastingEligibility(patient);
  void medications;

  // Check if R5 contract explicitly carries energy floor
  const bmr = patient.calculated?.bmr;
  if (dailyMin.energy_kcal && dailyMin.energy_kcal.unit !== 'kcal' && (patient.bmr_floor_strategy === 'clamped_to_bmr' || patient.bmr_floor_strategy === 'clinician_custom')) missingAuth.push('energy_floor_unit_reconciliation');
  if (
    patient.population_group !== 'pediatric' &&
    patient.population_group !== 'pregnancy' &&
    patient.bmr_floor_strategy === 'clamped_to_bmr' &&
    typeof bmr === 'number' &&
    Number.isFinite(bmr) &&
    bmr > 0
  ) {
    dailyMin.energy_kcal = {
      limit: Math.max(bmr, dailyMin.energy_kcal?.unit === 'kcal' ? dailyMin.energy_kcal.limit : 0),
      source: 'bmr_floor_strategy',
      unit: 'kcal',
    };
  }

  if (patient.bmr_floor_strategy === 'clinician_custom' && typeof patient.custom_calorie_floor === 'number' && Number.isFinite(patient.custom_calorie_floor) && patient.custom_calorie_floor > 0) dailyMin.energy_kcal = { limit: Math.max(patient.custom_calorie_floor, dailyMin.energy_kcal?.unit === 'kcal' ? dailyMin.energy_kcal.limit : 0), source: 'clinician_custom', unit: 'kcal' };
  void r5Contract;

  return {
    patient_id: contract.patient_id,
    visit_id: contract.visit_id,
    excluded_food_ids: excludedIds,
    confirmed_allergies: [...(patient.confirmed_allergies || [])],
    feeding_route_blocked: feedingRouteBlocked,
    feeding_route_reason: feedingRouteBlocked ? `route=${patient.feeding_status?.route}` : undefined,
    daily_nutrient_max: dailyMax,
    daily_nutrient_min: dailyMin,
    meal_carb_max_g: mealCarbMax,
    fluid_limit_ml: contract.fluid_limit_ml,
    fasting_prohibited: !fastingEval.eligibility.is_eligible_for_fasting,
    fasting_max_hours: fastingEval.eligibility.max_allowable_fasting_hours ?? null,
    missing_essential_authorizations: missingAuth,
    pre_search_infeasibilities: preSearchInfeasibilities,
  };
}
