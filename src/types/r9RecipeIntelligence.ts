/**
 * SHUDDHO PHASE R9-G: PERSONALIZED CLINICAL RECIPE INTELLIGENCE,
 * DIET CHART-TO-RECIPE DERIVATION, INGREDIENT LEDGER & PATIENT RECIPE HISTORY TYPES
 */

import { R8ComputedRecipeAnalysis, R8Recipe } from './r8FoodKnowledge';
import { NutritionPrescriptionMode } from './r9Affordability';

export type R9RecipeAllocationMode =
  | 'preparation_only'
  | 'replace_meal_items'
  | 'add_additional_recipe';

export type R9PatientRecipeHistoryStatus =
  | 'draft'
  | 'approved'
  | 'stale_needs_review'
  | 'archived';

export interface R9IngredientAllocationEntry {
  day_number: number;
  meal_id: string;
  source_item_id: string;
  food_id: string;
  food_name_en: string;
  prescribed_raw_g: number;
  allocated_to_recipe_raw_g: number;
  shared_kitchen_seasoning?: boolean;
  clinician_seasoning_allowance_id?: string;
}

export interface R9AuthorizedSeasoningAllowance {
  allowance_id: string;
  food_id: string;
  food_name_en?: string;
  max_raw_g: number;
  consumes_fluid_ml?: number;
}

export interface R9DietChartRecipeCandidate {
  candidate_id: string;
  day_number: number;
  meal_id: string;
  meal_title_en: string;
  meal_title_bn: string;
  matched_template_id?: string;
  recipe: R8Recipe;
  matched_food_ids: string[];
  matched_item_ids: string[];
  allocation_ledger: R9IngredientAllocationEntry[];
  unallocated_meal_item_ids: string[];
  match_reason_en: string;
  match_reason_bn: string;
  safety: R8ComputedRecipeAnalysis['safety'];
  estimated_cost_bdt: number | null;
}

export interface R9RecommendedRecipeEntry {
  recipe: R8Recipe;
  prescription_mode: NutritionPrescriptionMode;
  match_score: number;
  eligibility_ok: boolean;
  rationale_en: string;
  rationale_bn: string;
  cost_per_serving_bdt: number | null;
}

export interface R9PatientRecipeRecord {
  history_id: string;
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  plan_id?: string;
  plan_version?: number;
  source_diet_signature: string;
  recipe: R8Recipe;
  recipe_version: number;
  origin: 'standard_library' | 'custom_builder' | 'diet_chart_derived' | 'personalized_recommendation';
  allocation_mode: R9RecipeAllocationMode;
  linked_day_number?: number;
  linked_meal_id?: string;
  linked_source_item_ids?: string[];
  allocation_ledger?: R9IngredientAllocationEntry[];
  prescribed_servings?: number;
  authorized_recipe_fingerprint?: string;
  flexible_prescription_id?: string;
  flexible_prescription_version?: number;
  flexible_selection_fingerprint?: string;
  resulting_recipe_item_id?: string;
  original_plan_id?: string;
  original_plan_version?: number;
  original_source_items_snapshot?: Array<{
    item_id: string;
    food_id: string;
    food_name_en: string;
    raw_weight_g: number;
  }>;
  reconciliation_status?: 'valid' | 'requires_review';
  status: R9PatientRecipeHistoryStatus;
  is_approved: boolean;
  approved_by?: string;
  approval_role?: string;
  approved_at?: string;
  clinical_context_signature?: string;
  stale_reason?: string;
  include_in_patient_report: boolean;
  created_at: string;
  updated_at: string;
}
