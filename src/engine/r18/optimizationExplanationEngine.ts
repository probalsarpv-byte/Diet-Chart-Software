/**
 * SHUDDHO Phase R18 — Optimization Explanation & Trade-off Engine
 */

import type {
  R18CompiledConstraints,
  R18FeasibilityStatus,
  R18OptimizationCandidate,
  R18OptimizationContract,
} from '../../types/r18PrecisionOptimization';

export function buildCandidateTradeOffExplanation(
  candidate: Omit<R18OptimizationCandidate, 'trade_off_explanation_en' | 'trade_off_explanation_bn'>,
  contract: R18OptimizationContract
): { en: string; bn: string } {
  const costText =
    candidate.estimated_weekly_cost_bdt !== null
      ? `৳${candidate.estimated_weekly_cost_bdt}/week (${candidate.cost_provenance})`
      : 'Cost incomplete (missing market prices)';
  const budgetNote =
    contract.budget_constraints.weekly_budget_bdt !== null &&
    candidate.estimated_weekly_cost_bdt !== null &&
    candidate.estimated_weekly_cost_bdt > contract.budget_constraints.weekly_budget_bdt
      ? ` Exceeds weekly budget target (৳${contract.budget_constraints.weekly_budget_bdt}) while protecting clinical hard constraints.`
      : '';

  if (candidate.profile === 'clinical_priority') {
    return {
      en: `Clinical Priority: maximizes alignment with R17 therapeutic nutrient priorities and matrix quality (${candidate.calculated_exposure.avg_daily_kcal} kcal/day, ${costText}).${budgetNote}`,
      bn: `ক্লিনিক্যাল অগ্রাধিকার: R17 থেরাপিউটিক পুষ্টি ও ফুড ম্যাট্রিক্স মান সর্বোচ্চ রাখে (${candidate.calculated_exposure.avg_daily_kcal} কিলোক্যালরি/দিন)।`,
    };
  }
  if (candidate.profile === 'budget_priority') {
    return {
      en: `Budget Priority: favors lower-cost Bangladeshi staples satisfying all clinical hard constraints (${costText}).${budgetNote}`,
      bn: `বাজেট অগ্রাধিকার: সব নিরাপত্তা সীমা বজায় রেখে তুলনামূলক সাশ্রয়ী স্থানীয় খাবার নির্বাচন করে (${costText})।`,
    };
  }
  return {
    en: `Adherence Priority: prioritizes familiar Bangladeshi staple patterns and lower cooking burden (${candidate.preparation_burden} prep burden, ${costText}).${budgetNote}`,
    bn: `অনুসরণ সহজতা: পরিচিত বাংলাদেশি খাবার ও সহজ প্রস্তুতির ওপর গুরুত্ব দেয়।`,
  };
}

export function buildOverallOptimizationExplanation(params: {
  overallFeasibility: R18FeasibilityStatus;
  compiled: R18CompiledConstraints;
  candidates: R18OptimizationCandidate[];
  contract: R18OptimizationContract;
}): {
  summaryEn: string;
  summaryBn: string;
  actionsEn: string[];
  actionsBn: string[];
} {
  const { overallFeasibility, compiled, candidates, contract } = params;

  if (overallFeasibility === 'optimization_cancelled') {
    return {
      summaryEn: 'Optimization was cancelled before completion; active workspace prescription remains unchanged.',
      summaryBn: 'অপ্টিমাইজেশন সম্পন্ন হওয়ার আগে বাতিল করা হয়েছে; বর্তমান প্রেসক্রিপশন অপরিবর্তিত রয়েছে।',
      actionsEn: ['Re-run optimization when ready.'],
      actionsBn: ['প্রস্তুত হলে পুনরায় অপ্টিমাইজেশন চালান।'],
    };
  }

  if (overallFeasibility === 'no_solution_found_within_search_limits') {
    const budgetCap = contract.budget_constraints.weekly_budget_bdt;
    const budgetActions = budgetCap !== null
      ? ['Weekly budget target (৳' + budgetCap + ') could not be evaluated before search timeout; review budget and search limits.']
      : [];
    return {
      summaryEn:
        'Search iteration or time limit reached before finding a fully verified candidate. Timeout is NOT proof of mathematical infeasibility.',
      summaryBn:
        'নির্ধারিত সময় বা ধাপের সীমা শেষ হয়েছে; এর অর্থ এই নয় যে কোনো সমাধান অসম্ভব।',
      actionsEn: ['Increase search iteration limit or simplify locked slot constraints.', ...budgetActions],
      actionsBn: ['সার্চ সীমা বাড়ান অথবা লক করা অংশ পর্যালোচনা করুন।'],
    };
  }

  const budgetCap = contract.budget_constraints.weekly_budget_bdt;
  const allOverBudget =
    budgetCap !== null &&
    (candidates.length === 0 ||
      candidates.every(c => c.estimated_weekly_cost_bdt === null || c.estimated_weekly_cost_bdt > budgetCap));

  if (overallFeasibility === 'infeasible_hard_constraints') {
    const firstErr = compiled.pre_search_infeasibilities[0] || candidates[0]?.constraint_verification.violations[0];
    const actionsEn = [firstErr?.suggested_clinician_action_en || 'Review and reconcile conflicting authorized constraints.'];
    const actionsBn = [firstErr?.suggested_clinician_action_bn || 'সাংঘর্ষিক অনুমোদিত সীমা সমন্বয় করুন।'];
    if (allOverBudget && budgetCap !== null) {
      actionsEn.push(`Weekly budget target (৳${budgetCap}) could not be satisfied under active clinical constraints.`);
      actionsBn.push(`সক্রিয় ক্লিনিক্যাল সীমার মধ্যে সাপ্তাহিক বাজেট (৳${budgetCap}) পূরণ সম্ভব হয়নি।`);
    }
    return {
      summaryEn: `Infeasible under active hard constraints: ${firstErr?.explanation_en || 'Conflicting authorized restrictions prevent a valid draft.'}`,
      summaryBn: `সক্রিয় কঠোর সীমার কারণে সমাধান সম্ভব হয়নি: ${firstErr?.explanation_bn || 'সাংঘর্ষিক অনুমোদিত সীমা রয়েছে।'}`,
      actionsEn,
      actionsBn,
    };
  }

  const actionsEn: string[] = [];
  const actionsBn: string[] = [];
  if (allOverBudget) {
    actionsEn.push(`Weekly budget target (৳${budgetCap}) could not be met without sacrificing clinical hard constraints; consider adjusting budget or protein/produce expectations.`);
    actionsBn.push(`নিরাপত্তা সীমা বজায় রেখে সাপ্তাহিক বাজেট (৳${budgetCap}) পূরণ করা যায়নি; বাজেট বা উপকরণ সমন্বয় করুন।`);
  }
  if (overallFeasibility === 'insufficient_information' || overallFeasibility === 'conditional_review_required') {
    actionsEn.push('Resolve missing nutrient ceilings or review indeterminate food composition coverage before final patient release.');
    actionsBn.push('চূড়ান্ত অনুমোদনের আগে অজানা পুষ্টি তথ্য বা অনুমোদিত সীমা পর্যালোচনা করুন।');
  }

  return {
    summaryEn: `Generated ${candidates.length} distinct unapproved draft candidate(s) with status: ${overallFeasibility}.`,
    summaryBn: `${candidates.length}টি স্বতন্ত্র খসড়া বিকল্প তৈরি হয়েছে (অবস্থা: ${overallFeasibility})।`,
    actionsEn: actionsEn.length > 0 ? actionsEn : ['Review candidate trade-offs and apply chosen draft for clinical sign-off.'],
    actionsBn: actionsBn.length > 0 ? actionsBn : ['খসড়া বিকল্পগুলো তুলনা করে প্রয়োগ ও চূড়ান্ত অনুমোদনের জন্য বেছে নিন।'],
  };
}
