/**
 * SHUDDHO Phase R17 — U35: Clinical Conflict Map
 * Extends R5 Multimorbidity reasoning across diseases, population groups,
 * medications, adequacy vs restriction, fasting, supplements, fluids, allergies,
 * functional interventions, and affordability without designating a dominant disease
 * or silently averaging incompatible hard constraints.
 */

import type { PatientProfile } from '../../types';
import type {
  ExpandedClinicalPathwayId,
  R5MedicationRecord,
  R5NutritionAdjustmentContract,
} from '../../types/r5Systems';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R16UncertaintyAssessment } from '../../types/r16SafetyIntelligence';
import type {
  R17ClinicalConflictMap,
  R17ConflictRecord,
} from '../../types/r17NutrientIntelligence';
import { resolveExplicitNutrientAuthorization } from '../ca01/clinicalEvidenceAuthority';
import { resolveMultimorbidityConflicts } from '../r5MultimorbidityEngine';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';

function hasAnyCondition(conds: string[], pattern: RegExp): boolean {
  return conds.some(c => pattern.test(c));
}

export function buildClinicalConflictMap(params: {
  patient: PatientProfile;
  visitId: string;
  pathwayIds?: ExpandedClinicalPathwayId[];
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  uncertaintyAssessment?: R16UncertaintyAssessment | null;
  reconciledConflicts?: Record<string, {
    clinician_id: string;
    rationale: string;
    resolved_at: string;
    patient_id?: string;
    visit_id?: string;
    workspace_id?: string;
    context_fingerprint?: string;
    supporting_clinical_data_attached?: boolean;
  }>;
  workspaceId?: string;
  contextFingerprint?: string;
  explicitAuthorizedBounds?: {
    protein_min_g?: number | null;
    protein_max_g?: number | null;
    potassium_min_mg?: number | null;
    potassium_max_mg?: number | null;
    fluid_min_ml?: number | null;
    fluid_max_ml?: number | null;
  };
}): R17ClinicalConflictMap {
  const {
    patient,
    visitId,
    pathwayIds = [],
    medications = [],
    r5Contract,
    r4Protocol,
    uncertaintyAssessment,
    reconciledConflicts = {},
    workspaceId = 'ws_auto',
    contextFingerprint,
    explicitAuthorizedBounds,
  } = params;

  const selected = [...(patient.selected_conditions || [])];
  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications);
  const labSummary = evaluateR7LaboratoryIntelligence({
    patient,
    visitId,
  });

  const conflicts: R17ConflictRecord[] = [];
  let compatiblePairCount = 0;

  const pushConflict = (rec: Omit<R17ConflictRecord, 'reconciled_by' | 'reconciled_at' | 'reconciliation_rationale'>) => {
    const existingRec = reconciledConflicts[rec.conflict_id];
    const scopeMatches =
      Boolean(existingRec) &&
      (!existingRec.patient_id || existingRec.patient_id === patient.id) &&
      (!existingRec.visit_id || existingRec.visit_id === visitId) &&
      (!existingRec.workspace_id || existingRec.workspace_id === workspaceId) &&
      (!contextFingerprint || !existingRec.context_fingerprint || existingRec.context_fingerprint === contextFingerprint);
    const staleInvalidated = Boolean(existingRec) && !scopeMatches;

    // S03: Generic rationale alone MUST NOT resolve missing essential clinical info or non-overridable/infeasible constraints
    const canBeReconciled =
      scopeMatches &&
      rec.classification !== 'infeasible_combined_requirements' &&
      rec.classification !== 'existing_non_overridable_restriction' &&
      (rec.classification !== 'missing_information' || Boolean(existingRec?.supporting_clinical_data_attached));

    conflicts.push({
      ...rec,
      resolution_status: canBeReconciled ? 'clinician_reconciled' : rec.resolution_status,
      reconciled_by: canBeReconciled ? existingRec.clinician_id : undefined,
      reconciled_at: canBeReconciled ? existingRec.resolved_at : undefined,
      reconciliation_rationale: canBeReconciled ? existingRec.rationale : undefined,
      reconciled_context_fingerprint: canBeReconciled ? existingRec.context_fingerprint : undefined,
      stale_reconciliation_invalidated: staleInvalidated || undefined,
      blocks_verified_feasibility:
        rec.classification === 'infeasible_combined_requirements' ||
        (rec.classification === 'conflicting_authorized_constraints' && !canBeReconciled) ||
        (rec.classification === 'missing_information' && !canBeReconciled),
    });
  };

  // 1. Reuse R5 Multimorbidity Engine directly (never duplicate)
  const r5Conflicts = resolveMultimorbidityConflicts({
    pathway_ids: pathwayIds,
    medications: unifiedMeds.active_records,
    condition_ids: selected,
    has_fluid_restriction: Boolean(patient.fluid_prescription?.total_fluid_limit_ml || patient.clinical_safety?.fluid_restriction?.is_restricted),
  });
  for (const r5c of r5Conflicts) {
    pushConflict({
      conflict_id: `r5_${r5c.conflict_id}`,
      axis: 'medication_compatibility',
      classification: r5c.hard_safety_boundary_en ? 'existing_non_overridable_restriction' : 'adjustable_tradeoff',
      affected_conditions: r5c.competing_conditions,
      affected_observations: [r5c.parameter],
      nutrient_or_intervention: r5c.parameter,
      applicable_constraints: r5c.hard_safety_boundary_en ? [r5c.hard_safety_boundary_en] : [],
      clinical_rationale_en: r5c.clinical_decision_rationale_en,
      clinical_rationale_bn: r5c.clinical_decision_rationale_bn,
      evidence_references: ['R5 Multimorbidity Conflict Resolution Engine'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: [r5c.resolved_priority_recommendation_en],
      suggested_clinician_actions_bn: [r5c.resolved_priority_recommendation_bn],
      resolution_status: r5c.requires_clinician_verification ? 'unresolved_review_required' : 'compatible_no_action',
      provenance: 'r5_multimorbidity_engine',
      blocks_verified_feasibility: false,
    });
  }

  const hasT2D = hasAnyCondition(selected, /t2d|diabetes/i);
  const hasCKD = hasAnyCondition(selected, /ckd|renal/i);
  const hasMalnutrition = hasAnyCondition(selected, /malnutrition|underweight|sarcopenia/i) || pathwayIds.includes('underweight_malnutrition');
  const hasAnemia = hasAnyCondition(selected, /anemia|iron_deficiency/i) || ((labSummary.observations?.ferritin?.normalized_value ?? 99) < 15);
  const hasDyslip = hasAnyCondition(selected, /dyslipidemia|hyperlipidemia|masld|fatty_liver/i);
  const hasPCOS = hasAnyCondition(selected, /pcos/i);
  const hasHF = hasAnyCondition(selected, /heart_failure|hf/i);
  const hasIBS = hasAnyCondition(selected, /ibs|gut_dysbiosis/i);
  const hasHTN = hasAnyCondition(selected, /hypertension|htn/i);
  const isPregnant = patient.population_group === 'pregnancy';

  // 2. Irreconcilable explicit authorized bounds (NEVER average or relax!)
  const pMin = explicitAuthorizedBounds?.protein_min_g ?? null;
  const pMax =
    explicitAuthorizedBounds?.protein_max_g ??
    (typeof r5Contract?.nutrient_constraints?.protein_g_per_kg_max === 'number' && patient.weight_kg > 0 && ['clinician_approved','prescriber_documented'].includes(r5Contract.nutrient_constraints.protein_g_per_kg_max_provenance || '')
      ? Math.round(r5Contract.nutrient_constraints.protein_g_per_kg_max * patient.weight_kg * 10) / 10
      : null);

  if (pMin !== null && pMax !== null && pMin > pMax) {
    pushConflict({
      conflict_id: 'R17_INFEASIBLE_PROTEIN_BOUNDS',
      axis: 'adequacy_vs_restriction',
      classification: 'infeasible_combined_requirements',
      affected_conditions: selected,
      affected_observations: [`authorized_protein_min_g=${pMin}`, `authorized_protein_max_g=${pMax}`],
      nutrient_or_intervention: 'protein',
      applicable_constraints: [`PROTEIN_MIN_G:${pMin}`, `PROTEIN_MAX_G:${pMax}`],
      clinical_rationale_en: `Authorized minimum protein (${pMin} g/day) exceeds authorized maximum protein (${pMax} g/day). System will not average or silently relax either constraint.`,
      clinical_rationale_bn: `অনুমোদিত ন্যূনতম প্রোটিন (${pMin} গ্রাম) অনুমোদিত সর্বোচ্চ সীমার (${pMax} গ্রাম) চেয়ে বেশি; সিস্টেম গড় বা শিথিল করবে না।`,
      evidence_references: ['R17 Non-Averaging Constraint Policy'],
      uncertainty_notes: ['Requires explicit clinician reconciliation of competing therapeutic targets.'],
      suggested_clinician_actions_en: ['Review and reconcile protein prescription bounds explicitly with nephrology/clinical team.'],
      suggested_clinician_actions_bn: ['চিকিৎসক কর্তৃক প্রোটিনের ন্যূনতম ও সর্বোচ্চ সীমা পর্যালোচনা ও সমন্বয় করুন।'],
      resolution_status: 'blocked_infeasible',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: true,
    });
  }

  const fMin = explicitAuthorizedBounds?.fluid_min_ml ?? null;
  const fMax = explicitAuthorizedBounds?.fluid_max_ml ?? r5Contract?.nutrient_constraints?.fluid_ml_max ?? patient.fluid_prescription?.total_fluid_limit_ml ?? null;
  if (fMin !== null && fMax !== null && fMin > fMax) {
    pushConflict({
      conflict_id: 'R17_INFEASIBLE_FLUID_BOUNDS',
      axis: 'fluid_requirement',
      classification: 'infeasible_combined_requirements',
      affected_conditions: selected,
      affected_observations: [`fluid_min_ml=${fMin}`, `fluid_max_ml=${fMax}`],
      nutrient_or_intervention: 'fluid',
      applicable_constraints: [`FLUID_MIN_ML:${fMin}`, `FLUID_MAX_ML:${fMax}`],
      clinical_rationale_en: `Required minimum fluid (${fMin} mL/day) conflicts with authorized fluid ceiling (${fMax} mL/day).`,
      clinical_rationale_bn: `প্রয়োজনীয় ন্যূনতম তরল (${fMin} মি.লি.) অনুমোদিত সর্বোচ্চ তরল সীমার (${fMax} মি.লি.) সাথে সাংঘর্ষিক।`,
      evidence_references: ['R17 Fluid Safety Boundary'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Obtain clinician reconciliation before generating hydration/diet plan.'],
      suggested_clinician_actions_bn: ['তরল সীমা নিয়ে চিকিৎসকের চূড়ান্ত সিদ্ধান্ত নিন।'],
      resolution_status: 'blocked_infeasible',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: true,
    });
  }

  // 3. Diabetes + CKD
  if (hasT2D && hasCKD) {
    const potassiumAuthorization = resolveExplicitNutrientAuthorization({
      constraints: r5Contract?.nutrient_constraints,
      nutrient: 'potassium',
    });
    const hasMissingAuthK = !potassiumAuthorization.is_explicit;
    pushConflict({
      conflict_id: 'R17_CONFLICT_T2D_CKD',
      axis: 'disease_nutrient_requirement',
      classification: hasMissingAuthK ? 'missing_information' : 'adjustable_tradeoff',
      affected_conditions: ['t2d_ir', 'ckd'],
      affected_observations: [
        ...(labSummary.observations?.reported_egfr ? [`eGFR:${labSummary.observations.reported_egfr.normalized_value}`] : []),
        ...(labSummary.observations?.hba1c ? [`HbA1c:${labSummary.observations.hba1c.normalized_value}`] : []),
      ],
      nutrient_or_intervention: 'carbohydrate_and_potassium',
      applicable_constraints: [
        ...(potassiumAuthorization.is_explicit && potassiumAuthorization.value !== null ? [`K_MAX:${potassiumAuthorization.value}mg`] : []),
        ...(resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'phosphorus' }).is_explicit
          ? [`P_MAX:${resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'phosphorus' }).value}mg`]
          : []),
      ],
      clinical_rationale_en: hasMissingAuthK
        ? 'Diabetes + CKD co-exist, but individualized renal potassium ceiling is missing from authorized R5 constraints.'
        : 'Diabetes favors high-fiber whole grains/legumes while CKD restricts potassium and phosphorus density; balance with low-K/P glycemic-compatible staples.',
      clinical_rationale_bn: hasMissingAuthK
        ? 'ডায়াবেটিস ও সিকেডি একসাথে রয়েছে, কিন্তু অনুমোদিত পটাশিয়াম সীমা নির্ধারিত হয়নি।'
        : 'ডায়াবেটিসে ফাইবার ও শস্য গুরুত্বপূর্ণ, তবে সিকেডিতে পটাশিয়াম ও ফসফরাস সীমিত রাখতে হয়—কম পটাশিয়ামযুক্ত উপযোগী খাবার বাছাই প্রয়োজন।',
      evidence_references: ['KDIGO Diabetes-CKD Guideline', 'ADA Standards of Care'],
      uncertainty_notes: hasMissingAuthK ? ['Individualized potassium authorization missing (never defaults to universal 2000 mg).'] : [],
      suggested_clinician_actions_en: [
        hasMissingAuthK
          ? 'Authorize individualized potassium/phosphorus targets based on serum labs and CKD stage.'
          : 'Review glycemic carb distribution alongside authorized renal mineral limits.',
      ],
      suggested_clinician_actions_bn: [
        hasMissingAuthK
          ? 'রক্তের পটাশিয়াম ও ফসফরাস অনুযায়ী অনুমোদিত সীমা নির্ধারণ করুন।'
          : 'রেনাল খনিজ সীমার সাথে কার্বোহাইড্রেট বণ্টন পর্যালোচনা করুন।',
      ],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 4. CKD + Malnutrition (competing protein adequacy vs restriction)
  if (hasCKD && hasMalnutrition) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_CKD_MALNUTRITION',
      axis: 'adequacy_vs_restriction',
      classification: 'conflicting_authorized_constraints',
      affected_conditions: ['ckd', 'malnutrition'],
      affected_observations: [
        ...(patient.weight_kg ? [`weight_kg:${patient.weight_kg}`] : []),
        ...(labSummary.observations?.reported_egfr ? [`eGFR:${labSummary.observations.reported_egfr.normalized_value}`] : []),
      ],
      nutrient_or_intervention: 'protein_and_energy',
      applicable_constraints: pMax != null ? [`PROTEIN_MAX_G:${pMax}`] : [],
      clinical_rationale_en: 'CKD protein moderation conflicts with malnutrition/sarcopenia protein-energy repletion; clinical priority cannot be auto-resolved by averaging.',
      clinical_rationale_bn: 'সিকেডিতে প্রোটিন সীমাবদ্ধতা এবং অপুষ্টি/সারকোপেনিয়ায় উচ্চ প্রোটিন চাহিদা পরস্পরবিরোধী; গড় করে সমাধান করা যাবে না।',
      evidence_references: ['KDOQI Nutrition in CKD 2020', 'ESPEN Clinical Nutrition in Kidney Disease'],
      uncertainty_notes: ['Requires clinician verification of dialysis status and acute catabolic priority.'],
      suggested_clinician_actions_en: ['Confirm clinician-authorized protein target balancing catabolic repletion vs uremic load.'],
      suggested_clinician_actions_bn: ['ডায়ালাইসিস ও অপুষ্টির তীব্রতা বিবেচনায় চিকিৎসক কর্তৃক নির্দিষ্ট প্রোটিন মাত্রা নির্ধারণ করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 5. CKD + Iron Deficiency Anemia
  if (hasCKD && hasAnemia) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_CKD_ANEMIA',
      axis: 'disease_nutrient_requirement',
      classification: 'adjustable_tradeoff',
      affected_conditions: ['ckd', 'iron_deficiency_anemia'],
      affected_observations: [],
      nutrient_or_intervention: 'iron_vs_potassium_phosphorus',
      applicable_constraints: [],
      clinical_rationale_en: 'Many plant iron sources (lentils, dark leafy greens) carry substantial potassium/phosphorus; select lower-K/P iron strategies and assess clinician-directed iron therapy.',
      clinical_rationale_bn: 'অনেক উদ্ভিজ্জ আয়রন উৎসে পটাশিয়াম/ফসফরাস বেশি থাকে; কম পটাশিয়ামযুক্ত আয়রন উৎস ও প্রয়োজনে চিকিৎসকের পরামর্শে সাপ্লিমেন্ট মূল্যায়ন করুন।',
      evidence_references: ['KDIGO Anemia in CKD Guideline'],
      uncertainty_notes: ['Evaluate ferritin/TSAT before supplementing iron.'],
      suggested_clinician_actions_en: ['Verify iron indices and coordinate dietary non-heme iron enhancers within K+ bounds.'],
      suggested_clinician_actions_bn: ['ফেরিটিন ও আয়রন স্ট্যাটাস যাচাই করে পটাশিয়াম সীমার মধ্যে আয়রন সমন্বয় করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 6. Diabetes + Pregnancy
  if (hasT2D && isPregnant) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_T2D_PREGNANCY',
      axis: 'population_requirement',
      classification: 'existing_non_overridable_restriction',
      affected_conditions: ['t2d_ir', 'pregnancy'],
      affected_observations: [`population_group:${patient.population_group}`],
      nutrient_or_intervention: 'energy_carbohydrates_fasting',
      applicable_constraints: ['NO_HYPOCALORIC_DEFICIT', 'NO_FASTING_PREGNANCY'],
      clinical_rationale_en: 'Pregnancy strictly prohibits hypocaloric deficits and fasting while requiring even carbohydrate distribution for maternal-fetal glycemic control.',
      clinical_rationale_bn: 'গর্ভাবস্থায় ক্যালোরি ঘাটতি ও উপবাস সম্পূর্ণ নিষিদ্ধ, পাশাপাশি রক্তের গ্লুকোজ নিয়ন্ত্রণে সুষম কার্বোহাইড্রেট বণ্টন প্রয়োজন।',
      evidence_references: ['ADA Management of Diabetes in Pregnancy', 'R5 Population Safety Engine'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Maintain pregnancy energy adequacy and distribute carbohydrates evenly without fasting.'],
      suggested_clinician_actions_bn: ['উপবাস ছাড়া গর্ভাবস্থার উপযোগী শক্তি ও কার্বোহাইড্রেট বণ্টন নিশ্চিত করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 7. Heart Failure + CKD
  if (hasHF && hasCKD) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_HF_CKD',
      axis: 'fluid_requirement',
      classification: fMax != null ? 'adjustable_tradeoff' : 'missing_information',
      affected_conditions: ['heart_failure', 'ckd'],
      affected_observations: [],
      nutrient_or_intervention: 'sodium_fluid_potassium',
      applicable_constraints: fMax != null ? [`FLUID_MAX_ML:${fMax}`] : [],
      clinical_rationale_en: 'Cardiorenal syndrome imposes concurrent sodium, fluid, and potassium sensitivity requiring unified non-duplicative fluid and mineral accounting.',
      clinical_rationale_bn: 'হার্ট ফেইলিউর ও সিকেডি একসাথে থাকলে সোডিয়াম, তরল ও পটাশিয়ামের সম্মিলিত নিয়ন্ত্রণ অপরিহার্য।',
      evidence_references: ['ESC Heart Failure Guideline', 'KDIGO CKD Guideline'],
      uncertainty_notes: fMax == null ? ['Explicit authorized fluid limit missing for cardiorenal syndrome.'] : [],
      suggested_clinician_actions_en: ['Confirm unified fluid and sodium ceiling across cardiology and nephrology inputs.'],
      suggested_clinician_actions_bn: ['হৃদরোগ ও কিডনি নির্দেশনা সমন্বয় করে নির্দিষ্ট তরল ও সোডিয়াম সীমা অনুমোদন করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 8. Diabetes + Dyslipidemia (complementary)
  if (hasT2D && hasDyslip && !hasCKD) {
    compatiblePairCount += 1;
    pushConflict({
      conflict_id: 'R17_COMP_T2D_DYSLIP',
      axis: 'disease_nutrient_requirement',
      classification: 'complementary',
      affected_conditions: ['t2d_ir', 'dyslipidemia'],
      affected_observations: [],
      nutrient_or_intervention: 'soluble_fiber_and_unsaturated_fats',
      applicable_constraints: [],
      clinical_rationale_en: 'T2D and dyslipidemia have complementary nutrition goals: intact fiber, refined carb moderation, and saturated/trans-fat avoidance.',
      clinical_rationale_bn: 'ডায়াবেটিস ও ডিসলিপিডেমিয়ার পুষ্টি লক্ষ্য পরস্পরের পরিপূরক—ফাইবার বৃদ্ধি ও ট্রান্স/স্যাচুরেটেড ফ্যাট পরিহার উভয় ক্ষেত্রেই সহায়ক।',
      evidence_references: ['ADA / AHA Cardiometabolic Guidance'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['No conflict; align meal fiber and unsaturated oil choices.'],
      suggested_clinician_actions_bn: ['কোনো সাংঘর্ষিক সীমা নেই; ফাইবার ও স্বাস্থ্যকর তেল নির্বাচন করুন।'],
      resolution_status: 'compatible_no_action',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 9. PCOS + IR + Anemia
  if (hasPCOS && hasAnemia) {
    compatiblePairCount += 1;
    pushConflict({
      conflict_id: 'R17_COMP_PCOS_ANEMIA',
      axis: 'disease_nutrient_requirement',
      classification: 'complementary',
      affected_conditions: ['pcos', 'anemia'],
      affected_observations: [],
      nutrient_or_intervention: 'iron_and_glycemic_quality',
      applicable_constraints: [],
      clinical_rationale_en: 'Low-glycemic iron-rich whole foods with vitamin C pairing support both PCOS insulin sensitivity and anemia repletion; monitor Metformin B12 if prescribed.',
      clinical_rationale_bn: 'লো-গ্লাইসেমিক আয়রনসমৃদ্ধ খাবার ও ভিটামিন সি একসাথে পিসিওএস এবং রক্তস্বল্পতা উভয়ের জন্যই অনুকূল।',
      evidence_references: ['International PCOS Guideline', 'WHO IDA Guidance'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Coordinate tea/coffee timing away from iron-rich meals.'],
      suggested_clinician_actions_bn: ['আয়রনসমৃদ্ধ খাবারের সাথে চা/কফির ব্যবধান রাখুন।'],
      resolution_status: 'compatible_no_action',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 10. IBS + Nutritional Inadequacy
  if (hasIBS) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_IBS_ADEQUACY',
      axis: 'allergy_and_intolerance',
      classification: 'adjustable_tradeoff',
      affected_conditions: ['ibs'],
      affected_observations: [],
      nutrient_or_intervention: 'fodmap_restriction_vs_fiber_adequacy',
      applicable_constraints: [],
      clinical_rationale_en: 'Prolonged strict FODMAP elimination risks microbiome and micronutrient inadequacy; restrict only poorly tolerated triggers and use soaking/cooking methods.',
      clinical_rationale_bn: 'দীর্ঘমেয়াদী কঠোর ফডম্যাপ বর্জন পুষ্টি ঘাটতি তৈরি করতে পারে; কেবল অসহনীয় খাবার সাময়িকভাবে সীমিত করে ভিজানো ও রান্নার পদ্ধতি ব্যবহার করুন।',
      evidence_references: ['ACG / BSG IBS Dietary Guideline'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Schedule reintroduction phase and preserve dietary variety.'],
      suggested_clinician_actions_bn: ['সহনশীলতা অনুযায়ী ধাপে ধাপে খাবার পুনঃপ্রবর্তন পরিকল্পনা করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 11. Compatible baseline multi-disease check (e.g. HTN + Dyslipidemia without renal/HF)
  if (selected.length >= 2 && conflicts.length === 0) {
    compatiblePairCount += 1;
    pushConflict({
      conflict_id: 'R17_COMPATIBLE_MULTIDISEASE',
      axis: 'disease_nutrient_requirement',
      classification: 'compatible',
      affected_conditions: selected,
      affected_observations: [],
      nutrient_or_intervention: 'overall_diet_pattern',
      applicable_constraints: [],
      clinical_rationale_en: `Selected conditions (${selected.join(', ')}) are compatible without conflicting nutrient restrictions.`,
      clinical_rationale_bn: `নির্বাচিত অবস্থাগুলো (${selected.join(', ')}) পরস্পরের সাথে সামঞ্জস্যপূর্ণ; কোনো সাংঘর্ষিক পুষ্টি সীমা নেই।`,
      evidence_references: ['R5/R17 Integrated Multimorbidity Check'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Proceed with integrated nutrient prioritization.'],
      suggested_clinician_actions_bn: ['সমন্বিত পুষ্টি অগ্রাধিকার অনুযায়ী এগিয়ে যান।'],
      resolution_status: 'compatible_no_action',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // 12. Supplement cumulative UL or R16 blocking uncertainty surfaced as conflict
  const suppExp = calculateR7SupplementExposure({ supplements: r4Protocol?.supplements || [], patient });
  const ulExceeded = Object.entries(suppExp.exposures_by_nutrient).filter(([, b]) => b.exceeds_ul);
  if (ulExceeded.length > 0 || suppExp.safety_blocks.length > 0) {
    pushConflict({
      conflict_id: 'R17_CONFLICT_SUPPLEMENT_UL',
      axis: 'supplement_cumulative_exposure',
      classification: 'existing_non_overridable_restriction',
      affected_conditions: selected,
      affected_observations: ulExceeded.map(([n, b]) => `${n}: ${b.combined_daily}${b.unit} > UL ${b.tolerable_upper_limit ?? '?'}${b.unit}`),
      nutrient_or_intervention: 'supplement_upper_limit',
      applicable_constraints: ulExceeded.map(([n]) => `SUPP_UL_EXCEEDED:${n}`),
      clinical_rationale_en: 'Cumulative active supplement elemental dose exceeds Tolerable Upper Intake Level (UL).',
      clinical_rationale_bn: 'একাধিক সাপ্লিমেন্ট মিলিয়ে নিরাপদ সর্বোচ্চ সীমা (UL) অতিক্রম করেছে।',
      evidence_references: ['R7 Supplement Intelligence UL Gate'],
      uncertainty_notes: [],
      suggested_clinician_actions_en: ['Eliminate duplicate/excess supplement products before releasing prescription.'],
      suggested_clinician_actions_bn: ['অতিরিক্ত বা দ্বৈত সাপ্লিমেন্ট বাদ দিয়ে প্রেসক্রিপশন অনুমোদন করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  if (uncertaintyAssessment?.records.some(r => r.uncertainty_id.includes('unc_missing_auth_')) && !hasT2D) {
    // Missing CKD K+/P auth without T2D
    pushConflict({
      conflict_id: 'R17_MISSING_AUTH_RENAL_CEILING',
      axis: 'disease_nutrient_requirement',
      classification: 'missing_information',
      affected_conditions: selected,
      affected_observations: [],
      nutrient_or_intervention: 'potassium_and_phosphorus',
      applicable_constraints: [],
      clinical_rationale_en: 'Renal condition active without authorized potassium or phosphorus ceiling; cannot assume universal 2000 mg / 800 mg caps.',
      clinical_rationale_bn: 'কিডনি রোগ সক্রিয় থাকলেও অনুমোদিত পটাশিয়াম বা ফসফরাস সীমা দেওয়া হয়নি; কাল্পনিক সীমা ধরা যাবে না।',
      evidence_references: ['R16 E01 Fail-Closed Policy'],
      uncertainty_notes: ['Clinician authorization required.'],
      suggested_clinician_actions_en: ['Enter individualized renal potassium/phosphorus limits.'],
      suggested_clinician_actions_bn: ['রোগী-নির্দিষ্ট পটাশিয়াম ও ফসফরাস সীমা নির্ধারণ করুন।'],
      resolution_status: 'unresolved_review_required',
      provenance: 'r17_cross_domain_conflict_map',
      blocks_verified_feasibility: false,
    });
  }

  // Silence unused HTN lint safely if used purely in condition check
  void hasHTN;

  return {
    patient_id: patient.id,
    visit_id: visitId,
    selected_conditions: selected,
    conflicts,
    has_unresolved_conflict: conflicts.some(c => c.resolution_status === 'unresolved_review_required' || c.resolution_status === 'blocked_infeasible'),
    has_infeasible_conflict: conflicts.some(c => c.classification === 'infeasible_combined_requirements' || c.resolution_status === 'blocked_infeasible'),
    compatible_pair_count: compatiblePairCount,
  };
}
