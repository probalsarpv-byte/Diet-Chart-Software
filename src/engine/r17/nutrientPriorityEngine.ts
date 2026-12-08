/**
 * SHUDDHO Phase R17 — U37: Explainable Nutrient Priority Intelligence
 * Produces non-collapsed patient-specific nutrient priorities across restriction,
 * adequacy, confirmed deficiency, therapeutic target, monitoring, and missing-data states.
 * Never infers biochemical deficiency solely from symptoms or functional scores.
 */

import type { PatientProfile, WeeklyDietPlan } from '../../types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { R16UncertaintyAssessment } from '../../types/r16SafetyIntelligence';
import type {
  R17ClinicalConflictMap,
  R17NutrientPriorityCategory,
  R17NutrientPriorityRecord,
  R17NutrientPrioritySummary,
} from '../../types/r17NutrientIntelligence';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { resolveExplicitNutrientAuthorization } from '../ca01/clinicalEvidenceAuthority';

function extractWeeklyDailyAvg(
  uncertaintyAssessment: R16UncertaintyAssessment | null | undefined,
  nutrientId: string
): { avgDaily: number | null; provenance: R17NutrientPriorityRecord['intake_provenance'] } {
  if (!uncertaintyAssessment) return { avgDaily: null, provenance: 'not_planned' };
  const weekSummary = uncertaintyAssessment.nutrient_exposure_summaries.find(
    s => s.scope === 'week' && s.nutrient_id === nutrientId
  );
  if (!weekSummary) return { avgDaily: null, provenance: 'not_planned' };
  const total = weekSummary.known_measured_subtotal + weekSummary.estimated_contribution;
  if (weekSummary.unknown_item_count > 0 && total === 0) return { avgDaily: null, provenance: 'missing_unknown' };
  const prov: R17NutrientPriorityRecord['intake_provenance'] =
    weekSummary.unknown_item_count > 0 ||
    (weekSummary.calculated_estimate_contribution ?? 0) > 0 ||
    (weekSummary.category_estimate_contribution ?? 0) > 0 ||
    (weekSummary.borrowed_contribution ?? 0) > 0
      ? 'mixed_or_estimated'
      : 'measured_only';
  return { avgDaily: Math.round((total / 7) * 10) / 10, provenance: prov };
}

export function validatePriorityOverride(
  record: R17NutrientPriorityRecord,
  newCategory: R17NutrientPriorityCategory,
  rationale: string,
  clinicianId: string
): { ok: boolean; error?: string; updated?: R17NutrientPriorityRecord } {
  if (!clinicianId || !clinicianId.trim() || clinicianId.trim() === 'Clinician') {
    return { ok: false, error: 'Authorized named clinician identity is required to modify nutrient priority.' };
  }
  if (!rationale || rationale.trim().length < 5) {
    return { ok: false, error: 'Explicit clinical rationale is required to override nutrient priority.' };
  }
  if (record.adjustability === 'protected') {
    return {
      ok: false,
      error: `Cannot override protected safety-critical priority for ${record.nutrient_id}. Non-overridable constraints remain locked.`,
    };
  }
  if (
    ['potassium', 'phosphorus', 'sodium'].includes(record.nutrient_id) &&
    newCategory === 'routine_nutritional_adequacy'
  ) {
    return {
      ok: false,
      error: `Cannot downgrade unresolved ${record.nutrient_id} safety authorization to routine nutritional adequacy.`,
    };
  }
  return {
    ok: true,
    updated: {
      ...record,
      priority_category: newCategory,
      clinician_override: {
        overridden_category: newCategory,
        rationale: rationale.trim(),
        clinician_id: clinicianId.trim(),
        updated_at: new Date().toISOString(),
      },
    },
  };
}

export function evaluateNutrientPriorities(params: {
  patient: PatientProfile;
  visitId: string;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  uncertaintyAssessment?: R16UncertaintyAssessment | null;
  conflictMap?: R17ClinicalConflictMap | null;
  priorityOverrides?: Record<string, NonNullable<R17NutrientPriorityRecord['clinician_override']>>;
}): R17NutrientPrioritySummary {
  const {
    patient,
    visitId,
    medications = [],
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    uncertaintyAssessment,
    conflictMap,
    priorityOverrides = {},
  } = params;

  const conds = patient.selected_conditions || [];
  const hasCKD = conds.some(c => /ckd|renal/i.test(c));
  const hasT2D = conds.some(c => /t2d|diabetes/i.test(c));
  const hasDyslip = conds.some(c => /dyslipidemia|hyperlipidemia|masld|fatty_liver/i.test(c));
  const hasHTN = conds.some(c => /hypertension|htn|heart_failure/i.test(c));
  const isPregnant = patient.population_group === 'pregnancy' || patient.population_group === 'lactation';

  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications);
  const hasWarfarin = unifiedMeds.active_records.some(m => /warfarin/i.test(m.generic_name));
  const hasMetformin = unifiedMeds.active_records.some(m => /metformin/i.test(m.generic_name));

  const labSummary = evaluateR7LaboratoryIntelligence({
    patient,
    visitId,
    structuredEntries: (patient.labs as any)?.structured_entries || (patient as any).structured_lab_entries,
  });
  const obs = labSummary.observations || {};
  const suppExposure = calculateR7SupplementExposure({ supplements: r4Protocol?.supplements || [], patient });
  const avgKcal =
    weeklyDietPlan && weeklyDietPlan.days?.length
      ? Math.round(weeklyDietPlan.days.reduce((s, d) => s + (d.summary?.calories || 0), 0) / weeklyDietPlan.days.length)
      : null;
  const avgProtein =
    weeklyDietPlan && weeklyDietPlan.days?.length
      ? Math.round((weeklyDietPlan.days.reduce((s, d) => s + (d.summary?.protein_g || 0), 0) / weeklyDietPlan.days.length) * 10) / 10
      : null;

  const records: R17NutrientPriorityRecord[] = [];
  const calc = patient.calculated;
  const validNum = (n: number | null | undefined): number | null =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;

  const applyOverrideIfAllowed = (rec: R17NutrientPriorityRecord): R17NutrientPriorityRecord => {
    const ov = priorityOverrides[rec.nutrient_id];
    if (!ov || rec.adjustability === 'protected') return rec;
    return {
      ...rec,
      priority_category: ov.overridden_category,
      clinician_override: ov,
    };
  };

  // 1. Energy
  const bmrFloor =
    patient.population_group !== 'pediatric' &&
    patient.population_group !== 'pregnancy' &&
    patient.bmr_floor_strategy !== 'unrestricted_clinical_guidance'
      ? validNum(calc?.bmr)
      : null;
  const targetKcal = validNum(calc?.target_calories);
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'energy_kcal',
      nutrient_label_en: 'Daily Energy',
      nutrient_label_bn: 'দৈনিক ক্যালোরি',
      priority_category:
        targetKcal === null
          ? 'insufficient_information'
          : isPregnant || bmrFloor !== null
            ? 'safety_critical_adequacy'
            : 'therapeutic_target_priority',
      rationale_en:
        targetKcal === null
          ? 'Calculated energy target is missing; remains null rather than fabricating defaults.'
          : isPregnant
            ? 'Maternal energy adequacy is protected; hypocaloric deficits prohibited.'
            : bmrFloor !== null
              ? `BMR floor (${bmrFloor} kcal/day) protects lean mass and endocrine stability.`
              : 'Calculated daily energy target guides meal sizing.',
      rationale_bn:
        targetKcal === null
          ? 'শক্তির লক্ষ্যমাত্রা নির্ধারিত হয়নি; কাল্পনিক মান ধরা হয়নি।'
          : isPregnant
            ? 'গর্ভাবস্থায় পর্যাপ্ত ক্যালোরি নিশ্চিত করা সুরক্ষিত।'
            : 'বিএমআর-নিরাপদ ক্যালোরি ফ্লোর অনুসরণ করা হচ্ছে।',
      applicable_minimum: bmrFloor,
      applicable_target: targetKcal,
      applicable_maximum: null,
      unit: 'kcal',
      temporal_scope: 'day',
      authorization_status: targetKcal === null ? 'missing_unresolved' : 'calculated_candidate_only',
      source_clinical_conditions: conds,
      evidence_reference: 'Mifflin-St Jeor + R5 Energy Safety Engine',
      current_estimated_intake: avgKcal,
      intake_provenance: weeklyDietPlan ? 'mixed_or_estimated' : 'not_planned',
      applicable_supplement_contribution: null,
      conflicting_requirements: [],
      adjustability: isPregnant || bmrFloor !== null ? 'protected' : 'adjustable',
    })
  );

  // 2. Potassium
  const authK = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'potassium' }).is_explicit
    ? resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'potassium' }).value
    : null;
  const kIntake = extractWeeklyDailyAvg(uncertaintyAssessment, 'potassium');
  const serumK = obs.potassium?.normalized_value ?? patient.labs?.potassium ?? null;
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'potassium',
      nutrient_label_en: 'Potassium (K+)',
      nutrient_label_bn: 'পটাশিয়াম (K+)',
      priority_category:
        authK !== null
          ? 'safety_critical_restriction'
          : hasCKD
            ? 'insufficient_information'
            : hasHTN
              ? 'supportive_nutrient_consideration'
              : 'routine_nutritional_adequacy',
      rationale_en:
        authK !== null
          ? `Authorized potassium ceiling (${authK} mg/day) is active.`
          : hasCKD
            ? 'CKD is selected without an authorized individualized potassium ceiling; missing constraint cannot be guessed.'
            : 'No renal potassium restriction active.',
      rationale_bn:
        authK !== null
          ? `অনুমোদিত পটাশিয়াম সীমা (${authK} মি.গ্রা./দিন) সক্রিয়।`
          : hasCKD
            ? 'সিকেডি সক্রিয় থাকলেও অনুমোদিত পটাশিয়াম সীমা নির্ধারিত হয়নি।'
            : 'কোনো রেনাল পটাশিয়াম সীমা সক্রিয় নয়।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: authK,
      unit: 'mg',
      temporal_scope: 'day',
      authorization_status: authK !== null ? 'non_overridable_safety' : hasCKD ? 'missing_unresolved' : 'calculated_candidate_only',
      source_clinical_conditions: hasCKD ? ['ckd'] : conds,
      evidence_reference: 'R5/R16 Authorized Potassium Constraint',
      relevant_uncertainty: hasCKD && authK === null ? 'Missing individualized K+ authorization.' : serumK != null ? `Serum K+=${serumK} mmol/L` : undefined,
      current_estimated_intake: kIntake.avgDaily,
      intake_provenance: kIntake.provenance,
      applicable_supplement_contribution: suppExposure.exposures_by_nutrient.potassium?.combined_daily ?? null,
      conflicting_requirements: (conflictMap?.conflicts || []).filter(c => c.nutrient_or_intervention.includes('potassium')).map(c => c.conflict_id),
      adjustability: authK !== null ? 'protected' : 'adjustable',
    })
  );

  // 3. Phosphorus
  const authP = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'phosphorus' }).is_explicit
    ? resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'phosphorus' }).value
    : null;
  const pIntake = extractWeeklyDailyAvg(uncertaintyAssessment, 'phosphorus');
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'phosphorus',
      nutrient_label_en: 'Phosphorus',
      nutrient_label_bn: 'ফসফরাস',
      priority_category: authP !== null ? 'safety_critical_restriction' : hasCKD ? 'insufficient_information' : 'routine_nutritional_adequacy',
      rationale_en: authP !== null ? `Authorized phosphorus ceiling (${authP} mg/day) protects renal bone-mineral balance.` : hasCKD ? 'CKD active without authorized phosphorus ceiling.' : 'Routine dietary phosphorus adequacy.',
      rationale_bn: authP !== null ? `অনুমোদিত ফসফরাস সীমা (${authP} মি.গ্রা./দিন) সক্রিয়।` : hasCKD ? 'সিকেডি-র জন্য অনুমোদিত ফসফরাস সীমা নেই।' : 'সাধারণ খাদ্যতালিকাগত ফসফরাস।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: authP,
      unit: 'mg',
      temporal_scope: 'day',
      authorization_status: authP !== null ? 'non_overridable_safety' : hasCKD ? 'missing_unresolved' : 'calculated_candidate_only',
      source_clinical_conditions: hasCKD ? ['ckd'] : conds,
      evidence_reference: 'KDIGO CKD-MBD / R5 Contract',
      current_estimated_intake: pIntake.avgDaily,
      intake_provenance: pIntake.provenance,
      applicable_supplement_contribution: suppExposure.exposures_by_nutrient.phosphorus?.combined_daily ?? null,
      conflicting_requirements: [],
      adjustability: authP !== null ? 'protected' : 'adjustable',
    })
  );

  // 4. Sodium & Fluid
  const authNa = resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'sodium' }).is_explicit
    ? resolveExplicitNutrientAuthorization({ constraints: r5Contract?.nutrient_constraints, nutrient: 'sodium' }).value
    : null;
  const naIntake = extractWeeklyDailyAvg(uncertaintyAssessment, 'sodium');
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'sodium',
      nutrient_label_en: 'Sodium (Na+)',
      nutrient_label_bn: 'সোডিয়াম',
      priority_category: authNa !== null ? 'safety_critical_restriction' : hasHTN || hasCKD ? 'therapeutic_target_priority' : 'routine_nutritional_adequacy',
      rationale_en: authNa !== null ? `Authorized sodium ceiling (${authNa} mg/day).` : 'General sodium moderation.',
      rationale_bn: authNa !== null ? `অনুমোদিত সোডিয়াম সীমা (${authNa} মি.গ্রা./দিন)।` : 'সাধারণ সোডিয়াম নিয়ন্ত্রণ।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: authNa,
      unit: 'mg',
      temporal_scope: 'day',
      authorization_status: authNa !== null ? 'clinician_authorized' : 'calculated_candidate_only',
      source_clinical_conditions: conds,
      evidence_reference: 'AHA / KDIGO Sodium Guidance',
      current_estimated_intake: naIntake.avgDaily,
      intake_provenance: naIntake.provenance,
      applicable_supplement_contribution: null,
      conflicting_requirements: [],
      adjustability: authNa !== null ? 'protected' : 'adjustable',
    })
  );

  // 5. Protein (S01: Do NOT treat every protein_g_per_kg as a maximum ceiling unless renal/protein-restriction pathology is active)
  const proteinBounds = r5Contract?.nutrient_constraints;
  const authorizedProteinMax = proteinBounds?.protein_g_per_kg_max;
  const isRenalProteinCap = hasCKD && typeof authorizedProteinMax === 'number' && Number.isFinite(authorizedProteinMax) && authorizedProteinMax > 0 && ['clinician_approved','prescriber_documented'].includes(proteinBounds?.protein_g_per_kg_max_provenance || '');
  const authProteinFromR5 =
    r5Contract?.nutrient_constraints?.protein_g_per_kg != null && patient.weight_kg > 0
      ? Math.round(r5Contract.nutrient_constraints.protein_g_per_kg * patient.weight_kg * 10) / 10
      : null;
  const authPMax = isRenalProteinCap && patient.weight_kg > 0 ? Math.round(authorizedProteinMax! * patient.weight_kg * 10) / 10 : null;
  const authPTargetOrMin = !isRenalProteinCap ? authProteinFromR5 : null;
  const candProtein = validNum(calc?.target_protein_g);
  const proteinConflicts = (conflictMap?.conflicts || []).filter(c => c.nutrient_or_intervention.includes('protein')).map(c => c.conflict_id);
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'protein',
      nutrient_label_en: 'Protein',
      nutrient_label_bn: 'প্রোটিন',
      priority_category:
        authPMax !== null
          ? 'safety_critical_restriction'
          : isPregnant || conds.some(c => /malnutrition|underweight/i.test(c))
            ? 'safety_critical_adequacy'
            : authPTargetOrMin !== null || candProtein !== null
              ? 'therapeutic_target_priority'
              : 'insufficient_information',
      rationale_en:
        authPMax !== null
          ? `Authorized renal protein ceiling (${authPMax} g/day).`
          : authPTargetOrMin !== null
            ? `Authorized protein target (${authPTargetOrMin} g/day) without renal restriction ceiling.`
            : candProtein !== null
              ? 'Calculated protein target supports lean tissue maintenance.'
              : 'Protein target missing.',
      rationale_bn:
        authPMax !== null
          ? `অনুমোদিত রেনাল প্রোটিন সীমা (${authPMax} গ্রাম/দিন)।`
          : 'পেশি ও টিস্যু সুরক্ষায় প্রোটিন লক্ষ্যমাত্রা।',
      applicable_minimum: isPregnant ? (authPTargetOrMin ?? candProtein) : null,
      applicable_target: authPTargetOrMin ?? candProtein,
      applicable_maximum: authPMax,
      unit: 'g',
      temporal_scope: 'day',
      authorization_status: authPMax !== null || authPTargetOrMin !== null ? 'clinician_authorized' : candProtein !== null ? 'calculated_candidate_only' : 'missing_unresolved',
      source_clinical_conditions: conds,
      evidence_reference: 'R5 Protein / CKD Contract',
      current_estimated_intake: avgProtein,
      intake_provenance: weeklyDietPlan ? 'mixed_or_estimated' : 'not_planned',
      applicable_supplement_contribution: null,
      conflicting_requirements: proteinConflicts,
      adjustability: authPMax !== null || isPregnant ? 'protected' : 'adjustable',
    })
  );

  // 6. Iron (S02: Low Hb alone MUST NOT establish confirmed iron deficiency; distinguish confirmed vs possible vs unresolved anemia)
  const ferritinVal = obs.ferritin?.normalized_value ?? null;
  const ferritinVerified =
    obs.ferritin?.verification_status === 'clinician_verified' ||
    obs.ferritin?.verification_status === 'lab_document_reviewed';
  const hbVal = obs.hemoglobin?.normalized_value ?? null;
  const hasVerifiedIronDef = ferritinVal !== null && ferritinVerified && ferritinVal < 15;
  const hasPossibleIronDef = ferritinVal !== null && !ferritinVerified && ferritinVal < 15;
  const hasUnresolvedAnemia = hbVal !== null && hbVal < 11.5 && !hasVerifiedIronDef && !hasPossibleIronDef;
  const fatigueSymptomOnly = (patient.gut_profile?.energy_score ?? 10) < 5 && !hasVerifiedIronDef && !hasUnresolvedAnemia;

  const ironDefClass = hasVerifiedIronDef
    ? 'confirmed_deficiency'
    : hasPossibleIronDef
      ? 'possible_deficiency'
      : hasUnresolvedAnemia
        ? 'anemia_of_unresolved_cause'
        : fatigueSymptomOnly
          ? 'monitoring_indication'
          : 'not_applicable';

  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'iron',
      nutrient_label_en: 'Iron',
      nutrient_label_bn: 'আয়রন',
      priority_category: hasVerifiedIronDef
        ? 'confirmed_deficiency_priority'
        : hasPossibleIronDef || hasUnresolvedAnemia || fatigueSymptomOnly
          ? 'monitoring_required'
          : isPregnant
            ? 'safety_critical_adequacy'
            : 'routine_nutritional_adequacy',
      deficiency_classification: ironDefClass,
      rationale_en: hasVerifiedIronDef
        ? `Verified laboratory iron deficiency (ferritin=${ferritinVal} ng/mL, Hb=${hbVal ?? 'N/A'}).`
        : hasPossibleIronDef
          ? `Low unverified ferritin (${ferritinVal} ng/mL); verify lab document before confirming iron deficiency.`
          : hasUnresolvedAnemia
            ? `Low hemoglobin (${hbVal} g/dL) without iron studies — anemia of unresolved cause; do not assume iron deficiency.`
            : fatigueSymptomOnly
              ? 'Low energy/fatigue symptom noted, but biochemical iron deficiency is NOT confirmed without ferritin/CBC.'
              : 'Maintain dietary iron adequacy with supportive matrix pairing.',
      rationale_bn: hasVerifiedIronDef
        ? 'যাচাইকৃত ল্যাব রিপোর্ট অনুযায়ী আয়রনের ঘাটতি নিশ্চিত।'
        : hasUnresolvedAnemia
          ? 'হিমোগ্লোবিন কম থাকলেও আয়রন স্টাডি ছাড়া কারণ অনিশ্চিত; স্বয়ংক্রিয়ভাবে আয়রন ঘাটতি ধরা যাবে না।'
          : fatigueSymptomOnly
            ? 'ক্লান্তি লক্ষণ রয়েছে, তবে ল্যাব রিপোর্ট ছাড়া আয়রন ঘাটতি নির্ণয় করা যাবে না।'
            : 'স্বাভাবিক খাদ্যতালিকাগত আয়রন চাহিদা।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: null,
      unit: 'mg',
      temporal_scope: 'day',
      authorization_status: hasVerifiedIronDef ? 'clinician_authorized' : 'calculated_candidate_only',
      source_clinical_conditions: conds,
      evidence_reference: 'R7 Lab Foundation (Ferritin/CBC)',
      relevant_uncertainty: hasUnresolvedAnemia
        ? 'Low hemoglobin alone cannot distinguish iron deficiency from CKD/chronic-disease/B12/thalassemia anemia.'
        : fatigueSymptomOnly
          ? 'Cannot infer biochemical iron deficiency from fatigue symptom score alone.'
          : undefined,
      current_estimated_intake: null,
      intake_provenance: weeklyDietPlan ? 'missing_unknown' : 'not_planned',
      applicable_supplement_contribution: suppExposure.exposures_by_nutrient.iron?.combined_daily ?? null,
      conflicting_requirements: [],
      adjustability: 'adjustable',
    })
  );

  // 7. Vitamin B12 (S02: Verified vs unverified/possible vs monitoring)
  const b12Val = obs.vitamin_b12?.normalized_value ?? null;
  const b12Verified =
    obs.vitamin_b12?.verification_status === 'clinician_verified' ||
    obs.vitamin_b12?.verification_status === 'lab_document_reviewed';
  const b12Confirmed = b12Val !== null && b12Verified && b12Val < 200;
  const b12Possible = b12Val !== null && !b12Verified && b12Val < 200;
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'vitamin_b12',
      nutrient_label_en: 'Vitamin B12',
      nutrient_label_bn: 'ভিটামিন বি১২',
      priority_category: b12Confirmed
        ? 'confirmed_deficiency_priority'
        : b12Possible || hasMetformin
          ? 'monitoring_required'
          : 'routine_nutritional_adequacy',
      deficiency_classification: b12Confirmed
        ? 'confirmed_deficiency'
        : b12Possible
          ? 'possible_deficiency'
          : hasMetformin
            ? 'monitoring_indication'
            : 'not_applicable',
      rationale_en: b12Confirmed
        ? `Confirmed verified low serum B12 (${b12Val} pg/mL).`
        : b12Possible
          ? `Unverified low B12 (${b12Val} pg/mL); requires clinician/lab document verification.`
          : hasMetformin
            ? 'Chronic Metformin therapy warrants periodic serum B12 monitoring (do not assume deficiency without lab).'
            : 'Standard dietary B12 adequacy.',
      rationale_bn: b12Confirmed
        ? `যাচাইকৃত ল্যাব রিপোর্টে ভিটামিন বি১২ ঘাটতি (${b12Val} pg/mL) নিশ্চিত।`
        : hasMetformin
          ? 'মেটফরমিন ব্যবহারের কারণে বি১২ পর্যবেক্ষণ প্রয়োজন।'
          : 'স্বাভাবিক খাদ্যতালিকাগত বি১২।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: null,
      unit: 'mcg',
      temporal_scope: 'day',
      authorization_status: b12Confirmed ? 'clinician_authorized' : 'calculated_candidate_only',
      source_clinical_conditions: conds,
      evidence_reference: 'ADA Metformin B12 Monitoring',
      current_estimated_intake: extractWeeklyDailyAvg(uncertaintyAssessment, 'vitamin_b12').avgDaily,
      intake_provenance: extractWeeklyDailyAvg(uncertaintyAssessment, 'vitamin_b12').provenance,
      applicable_supplement_contribution: suppExposure.exposures_by_nutrient.vitamin_b12?.combined_daily ?? null,
      conflicting_requirements: [],
      adjustability: 'adjustable',
    })
  );

  // 8. Vitamin K (Warfarin consistency)
  const vitKIntake = extractWeeklyDailyAvg(uncertaintyAssessment, 'vitamin_k');
  records.push(
    applyOverrideIfAllowed({
      nutrient_id: 'vitamin_k',
      nutrient_label_en: 'Vitamin K',
      nutrient_label_bn: 'ভিটামিন কে',
      priority_category: hasWarfarin ? 'safety_critical_restriction' : 'routine_nutritional_adequacy',
      rationale_en: hasWarfarin
        ? 'Active Warfarin requires consistent day-to-day Vitamin K intake; avoid sudden greens spikes or sudden omission.'
        : 'Routine dietary Vitamin K.',
      rationale_bn: hasWarfarin
        ? 'ওয়ারফারিন চলমান থাকায় প্রতিদিন ভিটামিন কে-এর মাত্রা স্থিতিশীল রাখা বাধ্যতামূলক।'
        : 'সাধারণ ভিটামিন কে।',
      applicable_minimum: null,
      applicable_target: null,
      applicable_maximum: null,
      unit: 'mcg',
      temporal_scope: 'day',
      authorization_status: hasWarfarin ? 'non_overridable_safety' : 'calculated_candidate_only',
      source_clinical_conditions: hasWarfarin ? ['anticoagulation_warfarin'] : conds,
      evidence_reference: 'ACCP Warfarin-Vitamin K Consistency',
      current_estimated_intake: vitKIntake.avgDaily,
      intake_provenance: vitKIntake.provenance,
      applicable_supplement_contribution: suppExposure.exposures_by_nutrient.vitamin_k?.combined_daily ?? null,
      conflicting_requirements: [],
      adjustability: hasWarfarin ? 'protected' : 'adjustable',
    })
  );

  // 9. Saturated Fat / Carbohydrate consistency
  const satFatIntake = extractWeeklyDailyAvg(uncertaintyAssessment, 'saturated_fat');
  if (hasDyslip || hasT2D) {
    records.push(
      applyOverrideIfAllowed({
        nutrient_id: 'saturated_fat',
        nutrient_label_en: 'Saturated Fat & Trans Fat',
        nutrient_label_bn: 'স্যাচুরেটেড ও ট্রান্স ফ্যাট',
        priority_category: hasDyslip ? 'therapeutic_target_priority' : 'supportive_nutrient_consideration',
        rationale_en: 'Limit saturated/trans fats and favor unsaturated cooking oils (mustard/olive) for lipid/cardiometabolic risk.',
        rationale_bn: 'হৃদরোগ ও চর্বির ঝুঁকি কমাতে স্যাচুরেটেড/ট্রান্স ফ্যাট সীমিত রাখা প্রয়োজন।',
        applicable_minimum: null,
        applicable_target: null,
        applicable_maximum: null,
        unit: 'g',
        temporal_scope: 'day',
        authorization_status: 'calculated_candidate_only',
        source_clinical_conditions: conds,
        evidence_reference: 'AHA/EAS Dyslipidemia Nutrition',
        current_estimated_intake: satFatIntake.avgDaily,
        intake_provenance: satFatIntake.provenance,
        applicable_supplement_contribution: null,
        conflicting_requirements: [],
        adjustability: 'adjustable',
      })
    );
  }

  return {
    patient_id: patient.id,
    visit_id: visitId,
    records,
    protected_count: records.filter(r => r.adjustability === 'protected').length,
    insufficient_info_count: records.filter(r => r.priority_category === 'insufficient_information').length,
  };
}
