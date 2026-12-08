import type { R5NutritionAdjustmentContract } from '../../types/r5Systems';

export type ClinicalRuleAuthorityClass =
  | 'population_reference_requirement'
  | 'calculated_nutritional_target'
  | 'guideline_derived_recommendation'
  | 'clinician_authorized_therapeutic_target'
  | 'clinician_authorized_minimum'
  | 'clinician_authorized_maximum'
  | 'established_contraindication'
  | 'non_overridable_safety_restriction'
  | 'conditional_recommendation'
  | 'monitoring_requirement'
  | 'exploratory_hypothesis'
  | 'traditional_complementary_concept'
  | 'unsupported_or_unverified';

export type ExplicitNutrientAuthorizationResult = {
  is_explicit: boolean;
  authority: ClinicalRuleAuthorityClass;
  value: number | null;
  unit: string;
  scope: 'meal' | 'day' | 'week' | 'unspecified';
  provenance: string | null;
  authorized_by: string | null;
  authorized_at: string | null;
  requires_review: boolean;
};

function positiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function resolveExplicitNutrientAuthorization(options: {
  constraints: R5NutritionAdjustmentContract['nutrient_constraints'] | null | undefined;
  nutrient: 'potassium' | 'phosphorus' | 'sodium' | 'fluid' | 'protein';
  scope?: 'meal' | 'day' | 'week' | 'unspecified';
}): ExplicitNutrientAuthorizationResult {
  const { constraints, nutrient, scope = 'day' } = options;
  if (!constraints) {
    return {
      is_explicit: false,
      authority: 'unsupported_or_unverified',
      value: null,
      unit: nutrient === 'fluid' ? 'mL' : nutrient === 'protein' ? 'g/kg/day' : 'mg',
      scope,
      provenance: null,
      authorized_by: null,
      authorized_at: null,
      requires_review: true,
    };
  }

  const config =
    nutrient === 'potassium'
      ? { value: constraints.potassium_mg_max, unit: 'mg', provenance: constraints.potassium_mg_max_provenance, by: constraints.potassium_mg_max_authorized_by, at: constraints.potassium_mg_max_authorized_at }
      : nutrient === 'phosphorus'
        ? { value: constraints.phosphorus_mg_max, unit: 'mg', provenance: constraints.phosphorus_mg_max_provenance, by: constraints.phosphorus_mg_max_authorized_by, at: constraints.phosphorus_mg_max_authorized_at }
        : nutrient === 'sodium'
          ? { value: constraints.sodium_mg_max, unit: 'mg', provenance: constraints.sodium_mg_max_provenance, by: constraints.sodium_mg_max_authorized_by, at: constraints.sodium_mg_max_authorized_at }
          : nutrient === 'fluid'
            ? { value: constraints.fluid_ml_max, unit: 'mL', provenance: constraints.fluid_ml_max_provenance, by: constraints.fluid_ml_max_authorized_by, at: constraints.fluid_ml_max_authorized_at }
            : { value: constraints.protein_g_per_kg_max, unit: 'g/kg/day', provenance: constraints.protein_g_per_kg_max_provenance, by: undefined, at: undefined };

  const value = positiveFinite(config.value) ? config.value : null;
  const provenance = config.provenance || null;
  const explicit =
    value !== null &&
    (provenance === 'clinician_approved' || provenance === 'prescriber_documented');

  return {
    is_explicit: explicit,
    authority: explicit ? 'clinician_authorized_maximum' : 'unsupported_or_unverified',
    value,
    unit: config.unit,
    scope,
    provenance,
    authorized_by: config.by || null,
    authorized_at: config.at || null,
    requires_review: value === null || !explicit,
  };
}

export function rejectInvalidAuthorizationNumber(value: unknown): number | null {
  return positiveFinite(value) ? value : null;
}
