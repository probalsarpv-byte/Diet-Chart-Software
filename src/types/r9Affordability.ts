/**
 * SHUDDHO CLINICAL FUNCTIONAL NUTRITION PLATFORM
 * PHASE R9: HYBRID BANGLADESH FOOD PRICE INTELLIGENCE, FLEXIBLE PRESCRIPTION & FAMILY KITCHEN TYPES
 * Registered Feature IDs: U09, U10, U12, U13
 */

import { FoodItem, WeeklyDietPlan } from './index';

export type R9BaselineAffordabilityTier =
  | 'economy'
  | 'moderate'
  | 'premium'
  | 'luxury'
  | 'unclassified';

export type R9DynamicAffordabilityTier =
  | 'current_economy'
  | 'current_moderate'
  | 'current_premium'
  | 'current_luxury'
  | 'temporarily_expensive'
  | 'temporarily_inexpensive'
  | 'insufficient_price_data';

export type R9MarketProfile =
  | 'local_wet_market'
  | 'govt_retail_reference'
  | 'supermarket_retail'
  | 'online_grocery'
  | 'mixed_market'
  | 'relative_affordability_only';

export type R9PriceFreshnessStatus =
  | 'fresh'
  | 'recent'
  | 'stale'
  | 'very_stale'
  | 'estimated'
  | 'unpriced';

export type R9PriceVerificationStatus =
  | 'govt_official_verified'
  | 'direct_retailer_verified'
  | 'aggregator_sourced'
  | 'admin_reviewed'
  | 'admin_override'
  | 'clinician_local'
  | 'patient_reported_local'
  | 'provisional_seed'
  | 'staged_pending_review'
  | 'unverified'
  | 'rejected';

export interface R9BaselineClassificationRecord {
  food_id: string;
  comparison_group: string;
  baseline_tier: R9BaselineAffordabilityTier;
  classification_method: 'historical_median_group_ratio' | 'comparable_group_benchmark' | 'admin_reviewed' | 'insufficient_data';
  evidence_or_rationale: string;
  reference_period: string;
  geographical_scope: string;
  confidence: 'high' | 'moderate' | 'low' | 'provisional';
  admin_review_status: 'approved' | 'provisional_seed' | 'suggested_reclassification' | 'unclassified';
  last_reviewed_date: string;
  classification_version: number;
}

export interface R9FoodPriceObservation {
  price_observation_id: string;
  food_id: string;
  source_commodity_id: string;
  source_commodity_name: string;
  source_commodity_variant?: string;
  source_name: string;
  source_url?: string;
  source_document_id?: string;
  source_document_hash?: string;
  source_observation_date: string;
  published_at?: string;
  retrieved_at: string;
  effective_from: string;
  effective_until?: string;
  division: string;
  district?: string;
  upazila?: string;
  market?: string;
  price_type: 'retail' | 'wholesale';
  currency: 'BDT';
  purchase_unit: 'kg' | 'g' | 'L' | 'mL' | 'piece' | 'packet';
  purchase_quantity: number;
  price_min?: number;
  price_max?: number;
  reference_price: number;
  normalized_price: number; // BDT per base unit (kg, L, piece, or packet)
  weight_basis: 'as_purchased' | 'edible_portion';
  verification_status: R9PriceVerificationStatus;
  mapping_confidence: 'exact' | 'high' | 'moderate' | 'ambiguous' | 'unmapped';
  freshness_status: R9PriceFreshnessStatus;
  price_source_version: string;
  created_by: string;
  reviewed_by?: string;
  notes?: string;
  is_midpoint_estimate?: boolean;
  liquid_density_g_per_ml?: number;
  known_unit_weight_g?: number;
  market_profile?: R9MarketProfile;
  shop_name?: string;
  is_promotional_price?: boolean;
  regular_price?: number;
  promotional_price?: number;
}

export interface R9ManualPriceOverride {
  override_id: string;
  food_id: string;
  division: string;
  district?: string;
  market?: string;
  override_value_bdt: number;
  purchase_unit: 'kg' | 'g' | 'L' | 'mL' | 'piece' | 'packet';
  purchase_quantity: number;
  reason: string;
  source: string;
  created_at: string;
  effective_from: string;
  effective_until?: string;
  admin_id: string;
  previous_value_bdt?: number;
  is_active: boolean;
  discrepancy_flagged?: boolean;
  official_conflicting_price_bdt?: number;
}

export interface R9CommodityMappingEntry {
  mapping_id: string;
  source_name: 'DAM' | 'TCB' | 'CSV_IMPORT' | 'XLSX_IMPORT' | 'MANUAL' | 'BAZARDOR' | 'AGORA' | 'SHWAPNO' | 'DAAM_KEMON';
  source_commodity_label_bn: string;
  source_commodity_label_en: string;
  variety?: string;
  processing_state?: string;
  grade?: string;
  purchase_basis: 'as_purchased' | 'edible_portion';
  default_unit: 'kg' | 'g' | 'L' | 'mL' | 'piece' | 'packet';
  canonical_food_ids: string[];
  mapping_confidence: 'exact' | 'high' | 'moderate' | 'ambiguous' | 'unresolved';
  admin_confirmed: boolean;
  is_one_to_many_reference?: boolean;
  notes?: string;
}

export interface R9FreshnessThresholds {
  fresh_max_days: number; // default 3
  recent_max_days: number; // default 7
  stale_max_days: number; // default 30
}

export interface R9SyncSourceRecord {
  source_id:
    | 'DAM_PORTAL'
    | 'DAM_DIVISION_REPORT'
    | 'TCB_DAILY'
    | 'TCB_30DAY'
    | 'BAZARDOR_AGGREGATOR'
    | 'AGORA_ONLINE'
    | 'SHWAPNO_ONLINE'
    | 'DAAM_KEMON_AGGREGATOR';
  name: string;
  url: string;
  market_profile?: R9MarketProfile;
  rate_limit_ms?: number;
  access_mode: 'live_if_available' | 'manual_import_fallback';
  last_attempt_at?: string;
  last_successful_sync_at?: string;
  latest_observation_date?: string;
  status: 'operational' | 'tls_or_network_blocked' | 'portal_js_only' | 'offline_fallback';
  status_note: string;
  imported_count: number;
  mapped_count: number;
  rejected_count: number;
  unresolved_count: number;
}

export interface R9PriceSnapshot {
  snapshot_version: string;
  published_at: string;
  published_by: string;
  observations: R9FoodPriceObservation[];
  historical_series: R9FoodPriceObservation[];
  baseline_tiers: R9BaselineClassificationRecord[];
  commodity_mappings: R9CommodityMappingEntry[];
  manual_overrides: R9ManualPriceOverride[];
  sync_sources: R9SyncSourceRecord[];
}

export interface R9ResolvedPrice {
  food_id: string;
  resolved_price_bdt_per_kg_or_unit: number | null;
  purchase_unit: 'kg' | 'L' | 'piece' | 'packet' | 'unpriced';
  liquid_density_g_per_ml?: number;
  price_min?: number;
  price_max?: number;
  is_midpoint_estimate: boolean;
  resolution_tier:
    | 'active_admin_override'
    | 'clinician_local_price'
    | 'verified_local_retail'
    | 'verified_district_division'
    | 'verified_national_reference'
    | 'stale_verified_reference'
    | 'modeled_estimate'
    | 'patient_reported_local'
    | 'baseline_tier_only'
    | 'unpriced';
  freshness_status: R9PriceFreshnessStatus;
  baseline_tier: R9BaselineAffordabilityTier;
  dynamic_tier: R9DynamicAffordabilityTier;
  source_name: string;
  source_observation_date?: string;
  retrieved_at?: string;
  effective_scope: string;
  market_profile?: R9MarketProfile;
  shop_name?: string;
  discrepancy_warning?: string;
  notes?: string;
}

export interface R9ServingCostResult {
  food_id: string;
  prescribed_edible_g: number;
  verified_edible_fraction: number;
  required_purchase_g: number;
  serving_cost_bdt: number | null;
  cost_min_bdt?: number;
  cost_max_bdt?: number;
  is_available: boolean;
  unavailable_reason?: string;
  resolved_price: R9ResolvedPrice;
}

export interface R9NutrientCostMetric {
  food_id: string;
  food_name_en: string;
  food_name_bn: string;
  nutrient_key: string;
  target_amount: number;
  target_unit: string;
  required_edible_g: number | null;
  required_purchase_g: number | null;
  cost_for_target_bdt: number | null;
  is_available: boolean;
  unavailable_reason?: string;
  is_clinically_eligible: boolean;
  clinical_exclusion_reason?: string;
  baseline_tier: R9BaselineAffordabilityTier;
  dynamic_tier: R9DynamicAffordabilityTier;
  freshness_status: R9PriceFreshnessStatus;
  source_provenance: string;
}

export type R9OptimizationMode =
  | 'exact_budget'
  | 'relative_economy'
  | 'balanced'
  | 'minimal_change'
  | 'price_resilience';

export interface R9BudgetOptimizationRequest {
  plan: WeeklyDietPlan;
  day_number?: number;
  mode: R9OptimizationMode;
  daily_budget_bdt?: number;
  weekly_budget_bdt?: number;
  division: string;
  district?: string;
  locked_item_ids?: string[];
  preferred_food_ids?: string[];
}

export interface R9OptimizationProposedSwap {
  day_number: number;
  meal_id: string;
  item_id: string;
  original_food_id: string;
  original_food_name_en: string;
  original_raw_g: number;
  original_cost_bdt: number | null;
  proposed_food_id: string;
  proposed_food_name_en: string;
  proposed_food_name_bn: string;
  proposed_raw_g: number;
  proposed_cost_bdt: number | null;
  baseline_tier: R9BaselineAffordabilityTier;
  dynamic_tier: R9DynamicAffordabilityTier;
  savings_bdt: number | null;
  rationale_en: string;
}

export interface R9WeeklyPlanCostSummary {
  day_costs: Array<{
    day_number: number;
    known_cost_bdt: number;
    cost_min_bdt: number;
    cost_max_bdt: number;
    priced_item_count: number;
    total_item_count: number;
    unpriced_food_ids: string[];
  }>;
  total_weekly_known_cost_bdt: number;
  average_daily_known_cost_bdt: number;
  total_weekly_cost_min_bdt: number;
  total_weekly_cost_max_bdt: number;
  priced_item_count: number;
  total_item_count: number;
  unique_unpriced_food_ids: string[];
}

export interface R9WeeklyOptimizationResult {
  proposal_id: string;
  patient_id: string;
  visit_id: string;
  baseline_plan_id: string;
  baseline_plan_version: number;
  price_snapshot_version: string;
  created_at: string;
  mode: R9OptimizationMode;
  is_qualitative_only: boolean;
  evaluated_day_numbers: number[];
  per_day_results: Array<{ day_number: number; result: R9BudgetOptimizationResult }>;
  baseline_weekly_cost_bdt: number | null;
  optimized_weekly_cost_bdt: number | null;
  estimated_weekly_savings_bdt: number | null;
  proposed_swaps: R9OptimizationProposedSwap[];
  rejected_cheaper_candidates: Array<{ food_id: string; food_name_en: string; reason: string }>;
  conflict_message_en?: string;
  safety_compliant: boolean;
}

export interface R9BudgetOptimizationResult {
  proposal_id: string;
  patient_id: string;
  visit_id: string;
  baseline_plan_id: string;
  baseline_plan_version: number;
  price_snapshot_version: string;
  created_at: string;
  mode: R9OptimizationMode;
  is_qualitative_only: boolean;
  baseline_daily_cost_bdt: number | null;
  optimized_daily_cost_bdt: number | null;
  estimated_daily_savings_bdt: number | null;
  unpriced_food_ids: string[];
  strict_budget_satisfied: boolean | null;
  conflict_message_en?: string;
  resilience_max_cost_bdt?: number | null;
  resilience_min_cost_bdt?: number | null;
  proposed_swaps: R9OptimizationProposedSwap[];
  rejected_cheaper_candidates: Array<{ food_id: string; food_name_en: string; reason: string }>;
  safety_compliant: boolean;
}

export interface R9ProposalMutationItem {
  day_number: number;
  meal_id: string;
  item_id: string;
  original_food_id: string;
  original_raw_g: number;
  proposed_food_id: string;
  proposed_raw_g: number;
}

export interface R9ProposalSubmission {
  proposal_id: string;
  patient_id: string;
  visit_id: string;
  baseline_plan_id: string;
  baseline_plan_version: number;
  price_snapshot_version?: string;
  created_at: string;
  label_en?: string;
  changes: R9ProposalMutationItem[];
}

export type R9ProposalApplyResult =
  | {
      ok: true;
      updated_plan_version: number;
      applied_count: number;
      draft_plan_id: string;
      message_en: string;
    }
  | {
      ok: false;
      reason: string;
      failed_checks: string[];
    };

export interface R9HouseholdMember {
  member_id: string;
  name: string;
  relationship: string;
  linked_patient_id?: string;
  is_pediatric: boolean;
  age_years?: number;
  clinical_needs_unknown?: boolean;
  confirmed_allergies: string[];
  disallowed_foods: string[];
  potassium_limit_mg?: number;
  sodium_limit_mg?: number;
  portion_servings: number;
  is_clinically_authorized: boolean;
}

export type R9HouseholdPrepMode =
  | 'fully_shared'
  | 'shared_base_separate_finishing'
  | 'shared_ingredients_separate_prep'
  | 'member_alternative'
  | 'separate_meal';

export interface R9Household {
  household_id: string;
  owner_patient_id?: string;
  household_name: string;
  division: string;
  district?: string;
  weekly_budget_bdt?: number;
  selected_recipe_ids?: string[];
  created_at?: string;
  updated_at?: string;
  members: R9HouseholdMember[];
}

export interface R9HouseholdMealAllocation {
  recipe_id: string;
  recipe_name_en: string;
  recipe_name_bn: string;
  prep_mode: R9HouseholdPrepMode;
  cross_contact_warning_en?: string;
  total_batch_raw_g: number;
  total_batch_cost_bdt: number | null;
  member_allocations: Array<{
    member_id: string;
    member_name: string;
    servings: number;
    edible_portion_g: number;
    estimated_kcal: number | null;
    estimated_protein_g: number | null;
    allocated_cost_bdt: number | null;
    clinical_status: 'authorized' | 'review_required' | 'separate_prep_required';
    note_en?: string;
  }>;
}

export interface R9GroceryItem {
  food_id: string;
  food_name_en: string;
  food_name_bn: string;
  raw_edible_required_g: number;
  verified_edible_fraction: number;
  as_purchased_required_g: number;
  pantry_stock_g: number;
  remaining_to_purchase_g: number;
  package_size_g?: number;
  rounded_purchase_packages?: number;
  rounded_purchase_g: number;
  estimated_cost_bdt: number | null;
  cost_min_bdt?: number;
  cost_max_bdt?: number;
  price_source: string;
  is_unpriced: boolean;
}

export interface R9BatchPrepScheduleItem {
  category_en: string;
  category_bn: string;
  prep_task_en: string;
  prep_task_bn: string;
  foods: Array<{
    food_id: string;
    food_name_en: string;
    food_name_bn: string;
    total_raw_g: number;
    total_as_purchased_g: number;
  }>;
  separate_prep_members?: string[];
}

export interface R9GroceryPlan {
  is_draft_derived: boolean;
  division: string;
  day_numbers?: number[];
  included_household_name?: string;
  items: R9GroceryItem[];
  known_subtotal_bdt: number;
  unpriced_count: number;
  unpriced_food_names_en: string[];
  meal_prep_schedule?: R9BatchPrepScheduleItem[];
}

export interface R9WhatIfScenario {
  scenario_id: string;
  patient_id: string;
  visit_id: string;
  plan_id: string;
  plan_version: number;
  price_snapshot_version: string;
  label_en: string;
  created_at: string;
  day_number?: number;
  food_swaps?: Array<{ day_number: number; meal_id: string; item_id: string; new_food_id: string; new_raw_g: number }>;
  portion_changes?: Array<{ day_number: number; meal_id: string; item_id: string; new_raw_g: number }>;
  item_additions?: Array<{ day_number: number; meal_id: string; food_id: string; raw_weight_g: number }>;
  item_removals?: Array<{ day_number: number; meal_id: string; item_id: string }>;
  recipe_swaps?: Array<{ day_number: number; meal_id: string; item_id: string; new_recipe_id: string; servings: number }>;
  price_inflation_pct?: number;
  category_price_adjustments_pct?: Record<string, number>;
  override_division?: string;
  new_budget_bdt?: number;
  pantry_adjustments_g?: Record<string, number>;
}

export interface R9WhatIfResult {
  scenario_id: string;
  is_valid_context: boolean;
  rejection_reason?: string;
  baseline_cost_bdt: number | null;
  simulated_cost_bdt: number | null;
  cost_delta_bdt: number | null;
  budget_target_bdt?: number | null;
  budget_variance_bdt?: number | null;
  pantry_adjusted_grocery_savings_bdt?: number | null;
  nutrient_deltas: Record<string, { baseline: number; simulated: number; delta: number; unit: string; is_incomplete: boolean }>;
  safety_compliant: boolean;
  safety_violations: string[];
  indeterminate_reasons: string[];
  price_coverage_pct: number;
}

export interface R9SavedWhatIfEntry {
  scenario: R9WhatIfScenario;
  result: R9WhatIfResult;
}

// ── ADDENDUM: THREE PRESCRIPTION MODES & OPTIONAL R9 CONFIGURATION ───────────
export type NutritionPrescriptionMode = 'structured' | 'flexible' | 'hybrid';

export interface R9ReportInclusionFlags {
  structured_diet_chart: boolean;
  flexible_food_selection_guide: boolean;
  food_sensitivity_tolerance_guide: boolean;
  traffic_light_guide: boolean;
  food_exchange_guide: boolean;
  individual_portion_guide: boolean;
  affordability_labels: boolean;
  budget_guidance: boolean;
  family_kitchen_instructions: boolean;
  grocery_list: boolean;
  meal_preparation_instructions: boolean;
  recipe_and_prep_guide?: boolean;
}

export interface R9PatientVisitConfig {
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  authoring_mode?: 'automatic' | 'manual_assisted' | 'hybrid';
  plan_id?: string;
  clinician_id?: string;
  config_version: number;
  prescription_mode: NutritionPrescriptionMode;
  enable_r9_intelligence: boolean;
  show_affordability_classification: boolean;
  use_regional_market_prices: boolean;
  enable_nutrient_cost_intelligence: boolean;
  enable_budget_optimization: boolean;
  enable_family_kitchen: boolean;
  generate_grocery_list: boolean;
  enable_meal_prep_planning: boolean;
  enable_what_if_simulator: boolean;
  include_affordability_in_patient_report: boolean;
  clinician_only_analysis_mode: boolean;
  selected_division: string;
  selected_district?: string;
  report_sections: R9ReportInclusionFlags;
  created_at: string;
  updated_at: string;
}

export interface R9FlexibleMealRule {
  meal_slot: string;
  title_bn: string;
  title_en: string;
  allowed_food_groups_en: string[];
  required_food_groups_en: string[];
  optional_food_groups_en?: string[];
  min_selections_per_group?: number;
  max_selections_per_group?: number;
  fixed_required_foods?: Array<{
    food_id: string;
    name_bn: string;
    name_en: string;
    raw_weight_g: number;
  }>;
  portion_guidance_bn: string;
  portion_guidance_en: string;
  portion_basis_source: 'prescribed_meal_target' | 'patient_clinical_requirement' | 'exchange_equivalent' | 'reconciliation_required';
  daily_group_cap_en: string;
  frequency_rule_en: string;
  preparation_rule_bn: string;
  preparation_rule_en: string;
  authorized_options: Array<{
    food_id: string;
    name_bn: string;
    name_en: string;
    food_group_key: 'staple' | 'protein' | 'vegetable' | 'dairy';
    raw_weight_g: number;
    max_portion_g: number;
    household_portion_bn: string;
    household_portion_en: string;
    traffic_status: 'GREEN' | 'YELLOW';
    conditional_note_bn?: string;
    conditional_note_en?: string;
    preparation_condition_en?: string;
    preparation_condition_bn?: string;
    frequency_restriction_en?: string;
    frequency_restriction_bn?: string;
    mutually_exclusive_group: string;
    bangla_affordability_label?: string;
    english_affordability_label?: string;
  }>;
  combination_safety_status: 'validated_safe' | 'restricted_combinations' | 'blocked_unsafe_or_indeterminate' | 'requires_reconciliation';
  safety_compliant: boolean;
}

export interface R9FlexiblePrescriptionSnapshot {
  prescription_id: string;
  patient_id: string;
  visit_id: string;
  workspace_id?: string;
  authoring_mode?: 'automatic' | 'manual_assisted' | 'hybrid';
  version: number;
  status: 'draft' | 'approved' | 'requires_review';
  is_approved: boolean;
  approved_by?: string;
  approved_at?: string;
  approval_role?: string;
  approval_notes?: string;
  invalidated_at?: string;
  invalidation_reason?: string;
  clinical_context_signature: string;
  selection_fingerprint?: string;
  source_plan_id?: string;
  source_plan_version?: number;
  combination_validation_mode:
    | 'complete_bounded_enumeration'
    | 'conservative_envelope_and_narrowed'
    | 'blocked_or_reconciliation_required';
  evaluated_combinations_count: number;
  narrowed_excluded_foods?: Array<{ food_id: string; name_en: string; reason: string }>;
  prescription_mode: NutritionPrescriptionMode;
  meal_rules: R9FlexibleMealRule[];
  combination_rules_bn: string[];
  combination_rules_en: string[];
  food_sensitivity_summary: {
    confirmed_allergies: string[];
    clinically_established_intolerances: string[];
    patient_reported_responses: string[];
    clinician_disallowed_foods: string[];
    exploratory_notes_unrestricted: string[];
  };
  safety_compliant: boolean;
  requires_reconciliation: boolean;
  requires_structured_fallback: boolean;
  blocking_reasons_en: string[];
  created_at: string;
  updated_at: string;
}

export type R9FlexibleApprovalResult =
  | { ok: true; approved: R9FlexiblePrescriptionSnapshot }
  | {
      ok: false;
      reason: string;
      code?: 'requires_clinician_reauthorization' | 'validation_failed';
      requires_clinician_reauthorization?: boolean;
      corrected_draft?: R9FlexiblePrescriptionSnapshot;
    };

export type R9FoodLookupMap = Map<string, FoodItem>;
