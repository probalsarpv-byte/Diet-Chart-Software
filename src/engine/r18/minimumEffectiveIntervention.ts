/**
 * SHUDDHO Phase R18 — Stage F (U41): Minimum Effective Intervention Engine
 * Simplifies overly burdensome multimorbidity diets, meal rules, and redundant supplements
 * while preserving clinically necessary interventions and NEVER autonomously discontinuing treatment.
 */

import type { PatientProfile } from '../../types';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type {
  R18InterventionItemAudit,
  R18MinimumEffectiveSummary,
  R18OptimizationContract,
} from '../../types/r18PrecisionOptimization';

export function evaluateMinimumEffectiveIntervention(params: {
  contract: R18OptimizationContract;
  patient: PatientProfile;
  r4Protocol?: R4ProtocolStudioData | null;
}): R18MinimumEffectiveSummary {
  const { contract, patient, r4Protocol } = params;
  const items: R18InterventionItemAudit[] = [];

  // 1. Consolidate compatible disease dietary rules
  const conds = contract.selected_conditions || [];
  if (conds.some(c => /t2d|diabetes/i.test(c)) && conds.some(c => /dyslipidemia|fatty_liver|pcos/i.test(c))) {
    items.push({
      item_id: 'mei_consolidate_metabolic',
      category: 'dietary_restriction',
      label_en: 'Unified High-Fiber / Unsaturated-Fat Pattern (T2D + Dyslipidemia/PCOS)',
      label_bn: 'একীভূত ফাইবার ও স্বাস্থ্যকর তেলভিত্তিক খাদ্যপদ্ধতি',
      retention_status: 'consolidated_compatible',
      rationale_en: 'One unified whole-grain, high-fiber, unsaturated-oil pattern satisfies diabetes, dyslipidemia, and PCOS simultaneously without separate disease diets.',
      rationale_bn: 'একটি সমন্বিত খাদ্যপদ্ধতিতেই ডায়াবেটিস, লিপিড ও পিসিওএস-এর লক্ষ্যমাত্রা পূরণ হয়।',
      burden_level: 'low',
      autonomously_stopped: false,
    });
  }

  // 2. Family-pot consolidation check
  if (patient.population_group === 'adult_standard' && !conds.some(c => /ckd_stage_4|celiac/i.test(c))) {
    items.push({
      item_id: 'mei_family_kitchen',
      category: 'meal_rule',
      label_en: 'Shared Family-Pot Meal Preparation',
      label_bn: 'পরিবারের মূল রান্নার সাথে সামঞ্জস্যপূর্ণ মিল',
      retention_status: 'consolidated_compatible',
      rationale_en: 'Adapt portion sizes and cooking oil from standard Bangladeshi family meals instead of demanding separate special cooking.',
      rationale_bn: 'আলাদা বিশেষ রান্নার পরিবর্তে পরিবারের স্বাভাবিক রান্না থেকেই উপযোগী পরিমাণ নির্ধারণ করা যায়।',
      burden_level: 'low',
      autonomously_stopped: false,
    });
  }

  // 3. Protect essential safety restrictions (NEVER simplify away)
  for (const r of contract.non_overridable_safety_restrictions.slice(0, 6)) {
    items.push({
      item_id: `mei_essential_${r.slice(0, 24)}`,
      category: 'food_exclusion',
      label_en: r,
      label_bn: r,
      retention_status: 'essential_retained',
      rationale_en: 'Non-overridable clinical safety gate; retained unconditionally.',
      rationale_bn: 'অ-পরিবর্তনযোগ্য নিরাপত্তা নিয়ম; অপরিহার্যভাবে বহাল থাকবে।',
      burden_level: 'moderate',
      autonomously_stopped: false,
    });
  }

  // 4. Flag redundant or duplicate supplements for clinician review (NEVER autonomously discontinue)
  const activeSupps = (r4Protocol?.supplements || []).filter(
    s => s.approval_status !== 'discontinued' && s.approval_status !== 'rejected'
  );
  const seenNutrients = new Map<string, number>();
  for (const s of activeSupps) {
    const key = (s.generic_nutrient || '').toLowerCase();
    seenNutrients.set(key, (seenNutrients.get(key) || 0) + 1);
  }
  for (const s of activeSupps) {
    const key = (s.generic_nutrient || '').toLowerCase();
    const isDuplicate = (seenNutrients.get(key) || 0) > 1;
    items.push({
      item_id: `mei_supp_${s.id}`,
      category: 'supplement',
      label_en: `${s.generic_nutrient} (${s.total_compound_dose})`,
      label_bn: `${s.generic_nutrient} (${s.total_compound_dose})`,
      retention_status: isDuplicate ? 'review_for_simplification' : 'essential_retained',
      rationale_en: isDuplicate
        ? `Multiple products deliver ${s.generic_nutrient}; clinician review recommended for deprescribing overlap (never auto-stopped).`
        : 'Retained per active clinical protocol.',
      rationale_bn: isDuplicate
        ? `একাধিক পণ্যে ${s.generic_nutrient} রয়েছে; কমানোর জন্য চিকিৎসক পর্যালোচনা প্রয়োজন (স্বয়ংক্রিয়ভাবে বন্ধ করা হয়নি)।`
        : 'সক্রিয় ক্লিনিক্যাল প্রোটোকল অনুযায়ী বহাল।',
      burden_level: isDuplicate ? 'high' : 'low',
      autonomously_stopped: false,
    });
  }

  const guidanceEn: string[] = [];
  const guidanceBn: string[] = [];
  if (items.some(i => i.retention_status === 'review_for_simplification')) {
    guidanceEn.push('Consolidate overlapping supplements after clinician review to lower cost and pill burden.');
    guidanceBn.push('খরচ ও ওষুধের চাপ কমাতে চিকিৎসকের অনুমোদনে দ্বৈত সাপ্লিমেন্ট সরলীকরণ বিবেচনা করুন।');
  }
  guidanceEn.push('Use one integrated Bangladeshi dietary pattern across coexisting conditions rather than stacking separate disease rules.');
  guidanceBn.push('একাধিক রোগের জন্য আলাদা ডায়েট না করে একটি সমন্বিত বাংলাদেশি খাদ্যতালিকা অনুসরণ করুন।');

  return {
    total_active_interventions: items.length,
    essential_retained_count: items.filter(i => i.retention_status === 'essential_retained').length,
    simplification_candidates_count: items.filter(i => i.retention_status === 'review_for_simplification').length,
    items,
    consolidated_guidance_en: guidanceEn,
    consolidated_guidance_bn: guidanceBn,
  };
}
