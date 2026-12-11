/**
 * SHUDDHO Phase R18 — U40 Deterministic Multiobjective Precision Diet Optimizer
 * Lexicographic bounded search + realistic culinary portion rounding + post-rounding
 * canonical constraint revalidation. Supports up to 3 distinct candidate profiles,
 * cancellation without partial mutation, timeout distinct from infeasibility, and
 * non-blocking async execution suitable for 8 GB RAM hardware.
 */

import { foodRotationKey } from '../mealScaler';
import foodsData from '../../data/foods.json';
import type { FoodItem, PatientProfile } from '../../types';
import type {
  R18CandidateProfileType,
  R18FeasibilityStatus,
  R18OptimizationCandidate,
  R18OptimizationResult,
  R18OptimizationRunParams,
} from '../../types/r18PrecisionOptimization';
import { compileR18Constraints } from './constraintCompiler';
import { scoreAllFoodCandidates } from './foodCandidateEngine';
import { auditFlexibleRxCombinations, buildCandidatePlanForProfile } from './portionOptimizationEngine';
import { validateOptimizationCandidateFeasibility } from './feasibilityValidator';
import { evaluateMinimumEffectiveIntervention } from './minimumEffectiveIntervention';
import { buildChronobiologySchedule } from './chronobiologyEngine';
import {
  buildCandidateTradeOffExplanation,
  buildOverallOptimizationExplanation,
} from './optimizationExplanationEngine';

const ALL_CANONICAL_FOODS = foodsData as unknown as FoodItem[];

function buildResultEnvelope(
  params: R18OptimizationRunParams,
  partial: Pick<
    R18OptimizationResult,
    | 'overall_feasibility'
    | 'compiled_constraints'
    | 'candidates'
    | 'minimum_effective_summary'
    | 'chronobiology_plan'
    | 'benchmark'
  >
): R18OptimizationResult {
  const expl = buildOverallOptimizationExplanation({
    overallFeasibility: partial.overall_feasibility,
    compiled: partial.compiled_constraints,
    candidates: partial.candidates,
    contract: params.contract,
  });

  return {
    result_id: `r18_opt_${params.contract.patient_id}_${params.contract.visit_id}`,
    patient_id: params.contract.patient_id,
    visit_id: params.contract.visit_id,
    workspace_id: params.contract.workspace_id,
    context_fingerprint: params.contract.context_fingerprint,
    authoring_mode: params.contract.authoring_mode,
    delivery_mode: params.contract.delivery_mode,
    overall_feasibility: partial.overall_feasibility,
    compiled_constraints: partial.compiled_constraints,
    candidates: partial.candidates,
    minimum_effective_summary: partial.minimum_effective_summary,
    chronobiology_plan: partial.chronobiology_plan,
    explanation_summary_en: expl.summaryEn,
    explanation_summary_bn: expl.summaryBn,
    suggested_clinician_actions_en: expl.actionsEn,
    suggested_clinician_actions_bn: expl.actionsBn,
    benchmark: partial.benchmark,
    generated_at: new Date().toISOString(),
  };
}

export function runPrecisionOptimization(
  params: R18OptimizationRunParams & { patient: PatientProfile }
): R18OptimizationResult {
  const t0 = Date.now();
  const {
    contract,
    patient,
    weeklyDietPlan,
    flexibleRx,
    r4Protocol,
    r5Contract,
    medications = [],
    r9Config,
    chronobiologyInput,
    foods = ALL_CANONICAL_FOODS,
    maxIterations = 36,
    maxDurationMs = 180000,
    shouldCancel,
    onProgress,
  } = params;

  onProgress?.(10, 'Compiling clinical constraints');
  const compiled = compileR18Constraints({ contract, patient, r5Contract, medications });
  const mei = evaluateMinimumEffectiveIntervention({ contract, patient, r4Protocol });
  const chrono = buildChronobiologySchedule({ contract, patient, medications, input: chronobiologyInput });

  if (shouldCancel?.()) {
    return buildResultEnvelope(params, {
      overall_feasibility: 'optimization_cancelled',
      compiled_constraints: compiled,
      candidates: [],
      minimum_effective_summary: mei,
      chronobiology_plan: chrono,
      benchmark: {
        runtime_ms: Date.now() - t0,
        foods_evaluated_count: 0,
        iterations_executed: 0,
        max_iterations: maxIterations,
        candidates_generated: 0,
        environment_note: 'Cancelled prior to corpus evaluation.',
      },
    });
  }

  onProgress?.(25, 'Scoring canonical food corpus');
  const scored = scoreAllFoodCandidates({ contract, compiled, patient, r9Config, foods });

  // Immediate proven infeasibility BEFORE search (e.g. protein_min > protein_max, NPO, locked unsafe food)
  if (compiled.pre_search_infeasibilities.length > 0) {
    return buildResultEnvelope(params, {
      overall_feasibility: 'infeasible_hard_constraints',
      compiled_constraints: compiled,
      candidates: [],
      minimum_effective_summary: mei,
      chronobiology_plan: chrono,
      benchmark: {
        runtime_ms: Date.now() - t0,
        foods_evaluated_count: scored.total_corpus_evaluated,
        iterations_executed: 0,
        max_iterations: maxIterations,
        candidates_generated: 0,
        environment_note: 'Deterministic local constraint compiler (zero cloud/AI).',
      },
    });
  }

  // Standalone Flexible Prescription path (no weeklyDietPlan when delivery_mode === 'flexible')
  if (contract.delivery_mode === 'flexible' && !weeklyDietPlan && flexibleRx) {
    const flexAudit = auditFlexibleRxCombinations({ flexibleRx, compiled, foods });
    const flexStatus: R18FeasibilityStatus =
      flexAudit && flexAudit.unsafe_combinations_found > 0
        ? 'infeasible_hard_constraints'
        : compiled.missing_essential_authorizations.length > 0
          ? 'insufficient_information'
          : 'conditional_review_required';
    const flexCand: R18OptimizationCandidate = {
      candidate_id: `cand_flex_${contract.patient_id}`,
      profile: 'clinical_priority',
      title_en: 'Candidate A — Flexible Prescription Combination Audit',
      title_bn: 'বিকল্প ক — ফ্লেক্সিবল প্রেসক্রিপশন কম্বিনেশন নিরীক্ষা',
      weekly_plan: null,
      flexible_combination_audit: flexAudit,
      calculated_exposure: {
        avg_daily_kcal: 0,
        avg_daily_protein_g: 0,
        avg_daily_carbs_g: 0,
        avg_daily_fat_g: 0,
        daily_potassium_measured_vs_estimated_mg: [],
        daily_phosphorus_measured_vs_estimated_mg: [],
        daily_sodium_measured_vs_estimated_mg: [],
      },
      target_deviations: { kcal_pct_diff: null, protein_pct_diff: null },
      estimated_weekly_cost_bdt: null,
      cost_provenance: 'incomplete_missing_prices',
      missing_price_food_count: 0,
      meal_variety_count: flexibleRx.meal_rules?.length || 0,
      preparation_burden: 'low',
      uncertainties: flexAudit?.unsafe_combination_notes || [],
      clinical_limitations: ['Standalone Flexible Prescription audited via bounded combination sampling.'],
      constraint_verification: {
        passed_all_hard_constraints: false, // bounded sampling cannot prove all flexible combinations safe
        violations:
          (flexAudit?.unsafe_combinations_found || 0) > 0
            ? [
                {
                  code: 'FLEXIBLE_UNSAFE_COMBINATION',
                  scope: 'day',
                  scope_id: 'flexible_combination',
                  nutrient_or_rule: 'potassium_or_mineral_ceiling',
                  explanation_en: flexAudit!.unsafe_combination_notes[0] || 'Unsafe flexible combination exceeds ceiling.',
                  explanation_bn: 'ফ্লেক্সিবল তালিকার কিছু খাবারের সমন্বয় নিরাপদ সীমা অতিক্রম করে।',
                  suggested_clinician_action_en: 'Restrict or adjust portions in conflicting Flexible Prescription options.',
                  suggested_clinician_action_bn: 'সাংঘর্ষিক ফ্লেক্সিবল বিকল্পগুলোর পরিমাণ সীমিত করুন।',
                },
              ]
            : [],
        indeterminate_ceilings: [],
      },
      feasibility_status: flexStatus,
      trade_off_explanation_en: 'Standalone Flexible Prescription combination verification without dummy weekly plan.',
      trade_off_explanation_bn: 'কৃত্রিম সাপ্তাহিক চার্ট ছাড়া স্বতন্ত্র ফ্লেক্সিবল কম্বিনেশন যাচাই।',
      context_fingerprint: contract.context_fingerprint,
      patient_id: contract.patient_id,
      visit_id: contract.visit_id,
      workspace_id: contract.workspace_id,
    };
    return buildResultEnvelope(params, {
      overall_feasibility: flexStatus,
      compiled_constraints: compiled,
      candidates: [flexCand],
      minimum_effective_summary: mei,
      chronobiology_plan: chrono,
      benchmark: {
        runtime_ms: Date.now() - t0,
        foods_evaluated_count: scored.total_corpus_evaluated,
        iterations_executed: 1,
        max_iterations: maxIterations,
        candidates_generated: 1,
        environment_note: 'Bounded Flexible combination verifier.',
      },
    });
  }

  // Generate up to 3 distinct candidate profiles via bounded deterministic scale search
  const profileConfigs: Array<{
    profile: R18CandidateProfileType;
    titleEn: string;
    titleBn: string;
    scales: number[];
    burden: 'low' | 'moderate' | 'high';
  }> = [
    {
      profile: 'clinical_priority',
      titleEn: 'Candidate A — Clinical Priority',
      titleBn: 'বিকল্প ক — ক্লিনিক্যাল অগ্রাধিকার',
      scales: [1.0, 0.9, 1.1],
      burden: 'moderate',
    },
    {
      profile: 'budget_priority',
      titleEn: 'Candidate B — Budget Priority',
      titleBn: 'বিকল্প খ — বাজেট অগ্রাধিকার',
      scales: [1.0, 0.9, 0.85],
      burden: 'low',
    },
    {
      profile: 'adherence_priority',
      titleEn: 'Candidate C — Adherence Priority',
      titleBn: 'বিকল্প গ — সহজ অনুসরণ অগ্রাধিকার',
      scales: [1.0, 0.95, 1.05],
      burden: 'low',
    },
  ];

  const candidates: R18OptimizationCandidate[] = [];
  const seenPlanSignatures = new Set<string>();
  let iterationsExecuted = 0;

  for (let pIdx = 0; pIdx < profileConfigs.length; pIdx++) {
    const cfg = profileConfigs[pIdx];
    onProgress?.(40 + pIdx * 18, `Optimizing ${cfg.titleEn}`);

    let bestForProfile: R18OptimizationCandidate | null = null;
    for (const scale of cfg.scales) {
      if (shouldCancel?.()) {
        return buildResultEnvelope(params, {
          overall_feasibility: 'optimization_cancelled',
          compiled_constraints: compiled,
          candidates: [],
          minimum_effective_summary: mei,
          chronobiology_plan: chrono,
          benchmark: {
            runtime_ms: Date.now() - t0,
            foods_evaluated_count: scored.total_corpus_evaluated,
            iterations_executed: iterationsExecuted,
            max_iterations: maxIterations,
            candidates_generated: 0,
            environment_note: 'Cancelled mid-search with zero partial prescription mutation.',
          },
        });
      }

      if (iterationsExecuted >= maxIterations || Date.now() - t0 > maxDurationMs) {
        if (candidates.length === 0) {
          return buildResultEnvelope(params, {
            overall_feasibility: 'no_solution_found_within_search_limits',
            compiled_constraints: compiled,
            candidates: [],
            minimum_effective_summary: mei,
            chronobiology_plan: chrono,
            benchmark: {
              runtime_ms: Date.now() - t0,
              foods_evaluated_count: scored.total_corpus_evaluated,
              iterations_executed: iterationsExecuted,
              max_iterations: maxIterations,
              candidates_generated: 0,
              environment_note: 'Search budget reached before finding candidate (not proven infeasible).',
            },
          });
        }
        break;
      }

      iterationsExecuted += 1;
      const plan = buildCandidatePlanForProfile({
        profile: cfg.profile,
        contract,
        compiled,
        patient,
        scoredCandidates: scored.eligible_candidates,
        baselinePlan: weeklyDietPlan,
        foods,
        scaleFactor: scale,
      });

      const validation = validateOptimizationCandidateFeasibility({
        candidatePlan: plan,
        contract,
        compiled,
        patient,
        r9Config,
        foods,
      });

      const byId=new Map(foods.map(f=>[f.id,f]));
      const uniqueFoodIds=new Set(plan.days.flatMap(d=>d.meals.flatMap(m=>m.items.flatMap(i=>{
        const ids=i.recipe_reference?.ingredients_snapshot.map(x=>x.food_id)||[i.food_id];
        return ids.flatMap(id=>{const f=byId.get(id);return f? [foodRotationKey(f)]:[];});
      }))));

      const rawCandidate: Omit<R18OptimizationCandidate, 'trade_off_explanation_en' | 'trade_off_explanation_bn'> = {
        candidate_id: `cand_${cfg.profile}_${contract.patient_id}_${iterationsExecuted}`,
        profile: cfg.profile,
        title_en: cfg.titleEn,
        title_bn: cfg.titleBn,
        weekly_plan: plan,
        calculated_exposure: validation.calculated_exposure,
        target_deviations: validation.target_deviations,
        estimated_weekly_cost_bdt: validation.estimated_weekly_cost_bdt,
        cost_provenance: validation.cost_provenance,
        missing_price_food_count: validation.missing_price_food_count,
        meal_variety_count: uniqueFoodIds.size,
        preparation_burden: cfg.burden,
        uncertainties: contract.r16_uncertainties.slice(0, 4).map(u => u.limitation_note_en),
        clinical_limitations:
          validation.indeterminate_ceilings.length > 0
            ? [`Incomplete FCTB nutrient coverage on: ${validation.indeterminate_ceilings.join(', ')}`]
            : [],
        constraint_verification: {
          passed_all_hard_constraints: validation.violations.length === 0 && validation.indeterminate_ceilings.length === 0 && ['feasible_verified','feasible_with_monitoring'].includes(validation.feasibility_status),
          violations: validation.violations,
          indeterminate_ceilings: validation.indeterminate_ceilings,
        },
        feasibility_status: validation.feasibility_status,
        context_fingerprint: contract.context_fingerprint,
        patient_id: contract.patient_id,
        visit_id: contract.visit_id,
        workspace_id: contract.workspace_id,
      };
      const expl = buildCandidateTradeOffExplanation(rawCandidate, contract);
      const fullCand: R18OptimizationCandidate = {
        ...rawCandidate,
        trade_off_explanation_en: expl.en,
        trade_off_explanation_bn: expl.bn,
      };

      if (!bestForProfile || (fullCand.constraint_verification.passed_all_hard_constraints && !bestForProfile.constraint_verification.passed_all_hard_constraints)) {
        bestForProfile = fullCand;
      }
      if (fullCand.constraint_verification.passed_all_hard_constraints) break;
    }

    if (bestForProfile) {
      const sig = JSON.stringify(
        bestForProfile.weekly_plan?.days.map(d=>[d.day_number,d.meals.map(m=>[m.meal_type,m.items.map(i=>[i.food_id,i.raw_weight_g,i.recipe_reference||null])])])
      );
      if (!seenPlanSignatures.has(sig) || bestForProfile.profile === 'clinical_priority') {
        seenPlanSignatures.add(sig);
        candidates.push(bestForProfile);
      }
    }
  }

  onProgress?.(100, 'Verification complete');

  const feasibleCandidates = candidates.filter(c => c.constraint_verification.passed_all_hard_constraints);
  let overallFeasibility: R18FeasibilityStatus = 'no_solution_found_within_search_limits';
  if (feasibleCandidates.length > 0) {
    overallFeasibility = feasibleCandidates[0].feasibility_status;
  } else if (candidates.length > 0) {
    overallFeasibility = candidates[0].feasibility_status === 'infeasible_hard_constraints' ? 'no_solution_found_within_search_limits' : candidates[0].feasibility_status;
  }

  return buildResultEnvelope(params, {
    overall_feasibility: overallFeasibility,
    compiled_constraints: compiled,
    candidates,
    minimum_effective_summary: mei,
    chronobiology_plan: chrono,
    benchmark: {
      runtime_ms: Date.now() - t0,
      foods_evaluated_count: scored.total_corpus_evaluated,
      iterations_executed: iterationsExecuted,
      max_iterations: maxIterations,
      candidates_generated: candidates.length,
      environment_note: 'Deterministic bounded lexicographic search (browser/Node JS, zero cloud/AI).',
    },
  });
}

/**
 * Non-blocking browser runner yielding to the Chromium event loop before heavy search.
 */
export async function runPrecisionOptimizationAsync(
  params: R18OptimizationRunParams & { patient: PatientProfile }
): Promise<R18OptimizationResult> {
  params.onProgress?.(5, 'Scheduling optimization');
  await new Promise(resolve => setTimeout(resolve, 16));
  return runPrecisionOptimization(params);
}
