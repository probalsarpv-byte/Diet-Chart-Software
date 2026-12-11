// Adaptive Question Engine
// -------------------------
// Provides pure, safe, deterministic utilities for evaluating questionnaire
// visibility rules without any eval() or new Function().
// Supports structured declarative operators: equals, notEquals, greaterThan,
// lessThan, greaterThanOrEqual, lessThanOrEqual, includes, exists, notExists,
// and nested boolean logic: AND, OR, NOT.

import {
  QuestionDefinition,
  DeclarativeCondition,
  VisibilityRule,
} from "../questionnaire/registry";

/**
 * Safely evaluates a single declarative condition object against current answers.
 * Zero dynamic code execution; completely deterministic.
 */
export function evaluateDeclarativeCondition(
  condition: DeclarativeCondition | string,
  answers: Record<string, any>
): boolean {
  if (!condition) return true;

  // Backwards compatibility for legacy string condition (e.g. "answers['foo'] === 'bar'")
  if (typeof condition === "string") {
    return evaluateLegacyStringCondition(condition, answers);
  }

  // CompoundCondition: AND
  if ("AND" in condition && Array.isArray(condition.AND)) {
    return condition.AND.every((sub) => evaluateDeclarativeCondition(sub, answers));
  }

  // CompoundCondition: OR
  if ("OR" in condition && Array.isArray(condition.OR)) {
    return condition.OR.some((sub) => evaluateDeclarativeCondition(sub, answers));
  }

  // CompoundCondition: NOT
  if ("NOT" in condition && condition.NOT) {
    return !evaluateDeclarativeCondition(condition.NOT, answers);
  }

  // SimpleCondition
  if ("field" in condition && condition.field) {
    const val = answers[condition.field];
    const target = condition.value;

    switch (condition.operator) {
      case "equals":
        return val === target;

      case "notEquals":
        return val !== target;

      case "greaterThan":
        return typeof val === "number" && typeof target === "number" && val > target;

      case "lessThan":
        return typeof val === "number" && typeof target === "number" && val < target;

      case "greaterThanOrEqual":
        return typeof val === "number" && typeof target === "number" && val >= target;

      case "lessThanOrEqual":
        return typeof val === "number" && typeof target === "number" && val <= target;

      case "includes":
        if (Array.isArray(val)) {
          return val.includes(target);
        }
        if (typeof val === "string") {
          return val.toLowerCase().includes(String(target).toLowerCase());
        }
        return false;

      case "exists":
        return val !== undefined && val !== null && val !== "" && !(Array.isArray(val) && val.length === 0);

      case "notExists":
        return val === undefined || val === null || val === "" || (Array.isArray(val) && val.length === 0);

      default:
        return false;
    }
  }

  return true;
}

/**
 * Safe fallback evaluator for legacy string expressions without using eval/new Function.
 * Parses simple patterns like `answers['key'] === 'val'`, `answers.key === 'val'`, or truthy checks.
 */
function evaluateLegacyStringCondition(expr: string, answers: Record<string, any>): boolean {
  const trimmed = expr.trim();

  // Pattern: answers['foo'] === 'bar' or answers["foo"] === "bar"
  const eqMatch = trimmed.match(/answers\[['"]([^'"]+)['"]\]\s*===?\s*['"]([^'"]+)['"]/);
  if (eqMatch) {
    const [, field, expected] = eqMatch;
    return String(answers[field]) === expected;
  }

  // Pattern: answers['foo'] !== 'bar'
  const neMatch = trimmed.match(/answers\[['"]([^'"]+)['"]\]\s*!==?\s*['"]([^'"]+)['"]/);
  if (neMatch) {
    const [, field, expected] = neMatch;
    return String(answers[field]) !== expected;
  }

  // Pattern: answers['foo'] > 10
  const gtMatch = trimmed.match(/answers\[['"]([^'"]+)['"]\]\s*>\s*(\d+(\.\d+)?)/);
  if (gtMatch) {
    const [, field, num] = gtMatch;
    return typeof answers[field] === "number" && answers[field] > parseFloat(num);
  }

  // Pattern: answers['foo'] === true
  const boolMatch = trimmed.match(/answers\[['"]([^'"]+)['"]\]\s*===?\s*(true|false)/);
  if (boolMatch) {
    const [, field, boolStr] = boolMatch;
    return Boolean(answers[field]) === (boolStr === "true");
  }

  // Pattern: answers['foo'] (truthy)
  const truthyMatch = trimmed.match(/answers\[['"]([^'"]+)['"]\]/);
  if (truthyMatch) {
    const [, field] = truthyMatch;
    return Boolean(answers[field]);
  }

  return false;
}

/**
 * Returns the subset of `questions` that are visible given the current `answers`
 * and optional quick-mode screening flag.
 */
export function filterVisibleQuestions(
  answers: Record<string, any>,
  questions: QuestionDefinition[],
  options?: { isQuickMode?: boolean; populationGroup?: string; clinicalPathways?: string[] }
): QuestionDefinition[] {
  return questions.filter((q) => {
    // In Quick Mode, only show high-value screening questions unless answered
    if (options?.isQuickMode && !q.isHighValueScreening && !answers[q.id]) {
      return false;
    }

    // FN-09: renal/oncology are clinical contexts, not biological life stages.
    // Keep legacy patient classifications readable; never erase their clinical context.
    const group = options?.populationGroup;
    const paths = (options?.clinicalPathways || []).map(canonicalHospitalPathway);
    const clinicalGroups = ['renal', 'oncology'];
    const appliesViaClinicalContext = (q.applicablePopulation || []).some(p =>
      clinicalGroups.includes(p) && (paths.includes(canonicalHospitalPathway(p)) || group === p));
    if (q.applicablePopulation && group &&
        !q.applicablePopulation.includes('all') &&
        !q.applicablePopulation.includes(group as any) && !appliesViaClinicalContext) return false;
    if (q.applicablePathways?.length && options?.clinicalPathways) {
      const matchesPathway = q.applicablePathways.some(p => paths.includes(canonicalHospitalPathway(p)) ||
        (clinicalGroups.includes(p) && group === p));
      if (!matchesPathway) return false;
    }

    // Declarative visibility rule check
    if (!q.visibility) return true;
    return evaluateDeclarativeCondition(q.visibility.condition, answers);
  });
}

/**
 * Returns all visible core screening questions.
 */
export function getVisibleCoreQuestions(
  answers: Record<string, any>,
  options?: { isQuickMode?: boolean; populationGroup?: string }
): QuestionDefinition[] {
  const { coreQuestions } = require("../questionnaire/registry");
  return filterVisibleQuestions(answers, coreQuestions as QuestionDefinition[], options);
}

// FN-09: shared projection of the existing question registry, not separate forms.
export type HospitalAssessmentMode = 'quick' | 'standard' | 'comprehensive' | 'followup';
/** Questionnaire registry has historical pathway keys; compare against actual R5 identifiers. */
export function canonicalHospitalPathway(id:string):string {
  switch(id){
    case 'renal': return 'renal_electrolyte';
    case 'underweight_restoration': return 'underweight_malnutrition';
    case 'metabolic': return 'metabolic_endocrine';
    case 'gastrointestinal_hepatic': return 'gastrointestinal_hepatobiliary';
    case 'surgical': return 'surgical_postoperative';
    case 'critical_care_specialized_support': return 'critical_care_specialized_feeding';
    default: return id;
  }
}
export const HOSPITAL_POPULATIONS = ['adult_standard','pediatric','adolescent','pregnancy','lactation','geriatric'] as const;
export function normalizeHospitalMode(value: unknown): HospitalAssessmentMode {
  return value === 'quick' || value === 'standard' || value === 'comprehensive' || value === 'followup' ? value : 'standard';
}
export function hasHospitalAnswer(value: unknown): boolean {
  return value !== null && value !== undefined && (typeof value !== 'string' || value.trim().length > 0) &&
    (typeof value !== 'number' || Number.isFinite(value)) && (!Array.isArray(value) || value.length > 0);
}
// These fields already have a dedicated editor in History/Safety or Population.
// Keep registry IDs and analysis inputs intact; only suppress repeated rendering.
export const HOSPITAL_DEDICATED_QUESTIONS = new Set([
  'chief_complaint','symptom_onset_timeline','trigger_event_history','safety_insulin_active',
  'safety_sulfonylurea_active','safety_prescribed_fluid_limit','safety_hospital_feeding_route',
  'safety_dysphagia_choking_risk','pregnancy_gestational_week'
]);
const standardQuestions = new Set([
  'family_chronic_history','surgical_history_past','symptom_progression_trend','weight_loss_amount_kg',
  'weight_trend_last_year','peripheral_edema_present','muscle_wasting_loss_strength',
  'excessive_thirst_polydipsia','reactive_hypoglycemia_timing','bloating_trigger_foods',
  'nausea_vomiting_frequency','chronic_constipation_straining','incomplete_evacuation_urgency',
  'lactose_dairy_symptom_types','gluten_wheat_tolerance_pattern','stool_color_typical',
  'infection_frequency_recovery','oral_aphthous_ulcers','cold_intolerance_sluggishness',
  'menstrual_regularity','hair_thinning_eyebrow_loss','post_exertional_recovery','brain_fog_severity',
  'sleep_onset_latency_minutes','snoring_apnea_gasping','emotional_eating_coping','meal_regularity_pattern',
  'chewing_eating_speed','daily_drinking_water_liters','cooking_oil_type_primary','late_night_eating_habit',
  'nsaid_painkiller_frequency','daily_sunlight_exposure','tobacco_smoking_usage',
  'dietary_daily_vegetable_servings','dietary_daily_fruit_servings','lifestyle_sedentary_sitting_hours',
  'lifestyle_resistance_exercise_weekly','dietary_egg_intake_weekly','dietary_dal_lentil_daily_bowls',
  'fn09_current_care_setting','fn09_reduced_intake_duration'
]);
export function filterHospitalAssessmentQuestions(
  answers: Record<string, any>, questions: QuestionDefinition[],
  options: { mode: HospitalAssessmentMode; populationGroup?: string; clinicalPathways?: string[] }
): QuestionDefinition[] {
  // Visibility and applicability rules remain authoritative in every mode.
  const applicable = filterVisibleQuestions(answers,questions,{populationGroup:options.populationGroup,clinicalPathways:options.clinicalPathways});
  const seen = new Set<string>();
  return applicable.filter(q => {
    if (seen.has(q.id) || HOSPITAL_DEDICATED_QUESTIONS.has(q.id)) return false;
    seen.add(q.id);
    if (options.mode === 'comprehensive') return true;
    if (q.required || q.isHighValueScreening || q.id.startsWith('safety_') || hasHospitalAnswer(answers[q.id])) return true;
    // Population/pathway-specific questions must not be lost in abbreviated modes.
    const activePath = q.applicablePathways?.some(p => (options.clinicalPathways || []).map(canonicalHospitalPathway).includes(canonicalHospitalPathway(p)) ||
      (['renal','oncology'].includes(p) && options.populationGroup === p));
    const activePopulation = q.applicablePopulation?.some(p => p !== 'all' && p === options.populationGroup);
    if (activePath || activePopulation) return true;
    // Escalate when relevant positive screening responses identify an area needing review.
    const positive = (key:string) => ['yes','often','severe','frequent','severe_post_meal'].includes(String(answers[key] ?? ''));
    if ((q.domain === 'gastrointestinal' || q.domain === 'microbiome') &&
        (positive('early_satiety') || positive('bloating_frequency') || positive('acid_reflux_frequency'))) return true;
    if (q.domain === 'anthropometrics' && positive('unintentional_weight_loss')) return true;
    if (q.id === 'fn09_reduced_intake_duration' && (positive('early_satiety') || positive('unintentional_weight_loss') || positive('restricted_energy_intake'))) return true;
    return options.mode === 'standard' && standardQuestions.has(q.id);
  });
}

export const HOSPITAL_MODE_LABELS = {
 quick:{en:'Rapid assessment',bn:'দ্রুত মূল্যায়ন'},
 standard:{en:'Standard assessment',bn:'নিয়মিত মূল্যায়ন'},
 comprehensive:{en:'Comprehensive assessment',bn:'পূর্ণাঙ্গ মূল্যায়ন'},
 followup:{en:'Follow-up assessment',bn:'পরবর্তী সাক্ষাতের মূল্যায়ন'}
} as const;

// FN-09 UI labels: stored values, clinical evidence and report units remain unchanged.
const HOSPITAL_VALUE_LABELS: Record<string, [string,string]> = {
 adult_standard:['Adult','প্রাপ্তবয়স্ক'], pediatric:['Infant or child','শিশু'], adolescent:['Adolescent','কিশোর-কিশোরী'], pregnancy:['Pregnancy','গর্ভাবস্থা'], lactation:['Lactation','স্তন্যদানকাল'], geriatric:['Older adult','প্রবীণ'],
 renal:['Renal clinical context','কিডনি-সংক্রান্ত পরিচর্যা'], oncology:['Oncology clinical context','ক্যান্সার-সংক্রান্ত পরিচর্যা'], malnutrition_risk:['Malnutrition risk','অপুষ্টির ঝুঁকি'],
 yes:['Yes','হ্যাঁ'], no:['No','না'], unknown:['Unknown','জানা নেই'], not_sure:['Not sure','নিশ্চিত নই'], not_assessed:['Not assessed','মূল্যায়ন করা হয়নি'], not_applicable:['Not applicable','প্রযোজ্য নয়'],
 oral_standard:['Normal oral diet','মুখে স্বাভাবিক খাবার'], modified_texture_soft:['Soft oral diet','মুখে নরম খাবার'], modified_texture_pureed:['Pureed oral diet','মুখে মিহি করা খাবার'], oral_nutritional_supplements:['Oral nutrition supplements','মুখে সম্পূরক পুষ্টি'],
 npo_nil_per_os:['Nothing by mouth','মুখে খাওয়া নিষিদ্ধ'], npo_strict:['Nothing by mouth','মুখে খাওয়া নিষিদ্ধ'], enteral_tube_nasogastric:['Nasogastric tube','নাকের নল দিয়ে খাদ্য'], enteral_tube_peg:['Gastrostomy tube','পাকস্থলীর নল দিয়ে খাদ্য'], enteral_ng_tube:['Nasogastric tube','নাকের নল দিয়ে খাদ্য'], enteral_peg_tube:['Gastrostomy tube','পাকস্থলীর নল দিয়ে খাদ্য'], parenteral_total_tpn:['Total parenteral nutrition','সম্পূর্ণ শিরাপথে পুষ্টি'], parenteral_partial_ppn:['Partial parenteral nutrition','আংশিক শিরাপথে পুষ্টি'],
 unverified:['Unverified','যাচাই করা হয়নি'], patient_reported:['Patient reported','রোগীর জানানো'], lab_document_reviewed:['Lab report reviewed','ল্যাব রিপোর্ট পর্যালোচিত'], clinician_verified:['Clinician verified','পেশাজীবীর যাচাইকৃত'], imported_unreconciled:['Imported, unreconciled','আমদানিকৃত, যাচাই বাকি'], disputed:['Disputed','বিতর্কিত ফল'],
 laboratory_provided:['Laboratory provided','পরীক্ষাগার প্রদত্ত'], guideline_fallback:['Guideline reference','নির্দেশিকার তুলনামূলক সীমা'], population_adapted:['Population adapted','জনগোষ্ঠী অনুযায়ী সমন্বিত'], unavailable:['Unavailable','পাওয়া যায়নি'], result_pending:['Result pending','ফল অপেক্ষমাণ'], unverified_result:['Unverified result','অযাচাইকৃত ফল'],
 within_reference_interval:['Within reference interval','তুলনামূলক সীমার মধ্যে'], below_reference_interval:['Below reference interval','তুলনামূলক সীমার নিচে'], above_reference_interval:['Above reference interval','তুলনামূলক সীমার ওপরে'], meets_clinical_decision_threshold:['Meets clinical decision threshold','ক্লিনিক্যাল সিদ্ধান্তের সীমা পূরণ'], critical_low:['Critically low','গুরুতরভাবে কম'], critical_high:['Critically high','গুরুতরভাবে বেশি'], indeterminate:['Indeterminate','অনির্ধারিত'], conflicting_results:['Conflicting results','পরস্পরবিরোধী ফল'], clinical_review_required:['Clinical review required','পেশাগত পর্যালোচনা প্রয়োজন'],
 calculated:['Calculated','হিসাবকৃত'], unverified_inputs:['Unverified inputs','উৎসের যাচাই বাকি'], verified:['Verified','যাচাইকৃত'], partially_verified:['Partially verified','আংশিক যাচাইকৃত'], insufficient_data:['Insufficient data','তথ্য অপর্যাপ্ত'],
 low:['Low','কম'], moderate:['Moderate','মাঝারি'], high:['High','বেশি'], severe:['Severe','তীব্র'], balanced:['Balanced','ভারসাম্যপূর্ণ'],
 vata:['Vata','বাত'], pitta:['Pitta','পিত্ত'], kapha:['Kapha','কফ'], vata_pitta:['Vata-Pitta','বাত-পিত্ত'], pitta_vata:['Pitta-Vata','পিত্ত-বাত'], vata_kapha:['Vata-Kapha','বাত-কফ'], kapha_vata:['Kapha-Vata','কফ-বাত'], pitta_kapha:['Pitta-Kapha','পিত্ত-কফ'], kapha_pitta:['Kapha-Pitta','কফ-পিত্ত'], tridoshic:['Tridoshic','ত্রিদোষ'],
 mandagni:['Mandagni','মন্দাগ্নি'], tikshnagni:['Tikshnagni','তীক্ষ্ণাগ্নি'], vishamagni:['Vishamagni','বিষমাগ্নি'], samagni:['Samagni','সমাগ্নি'],
 safety_insulin_active:['Insulin use','ইনসুলিন ব্যবহার'], safety_sulfonylurea_active:['Sulfonylurea use','সালফোনাইলইউরিয়া ব্যবহার'], safety_prescribed_fluid_limit:['Prescribed fluid limit','নির্ধারিত তরল সীমা'], safety_hospital_feeding_route:['Feeding route','খাদ্য গ্রহণের পথ'], safety_dysphagia_choking_risk:['Swallowing difficulty','গিলতে অসুবিধা']
};
export function hospitalValueLabel(value: unknown, language: 'bn'|'en'): string {
 if (typeof value !== 'string' || !value.trim()) return language==='bn'?'জানা নেই':'Unknown';
 const known=Object.prototype.hasOwnProperty.call(HOSPITAL_VALUE_LABELS,value) ? HOSPITAL_VALUE_LABELS[value] : undefined;
 if (known) return known[language==='bn'?1:0];
 // Preserve an unfamiliar source value instead of fabricating a clinical translation.
 return value.replace(/_/g,' ');
}

export default {
  evaluateDeclarativeCondition,
  filterVisibleQuestions,
  getVisibleCoreQuestions,
};
