/**
 * SHUDDHO FUNCTIONAL NUTRITION SOFTWARE
 * Fasting Eligibility & Safety Engine (Phase P0 Foundation)
 * 
 * Screens patient profile, medications, and clinical vulnerability
 * to determine fasting eligibility and maximum safe duration.
 */

import { PatientProfile, FastingSafetyEligibility, FastingDecisionCategory, ClinicalSafetyResult } from '../types';
import { resolveUnifiedPatientMedications } from '../engine/canonicalMedicationReconciliation';
import { analyzeCombinedDiabetesMedications, analyzeInsulinRegimen } from '../engine/r5InsulinEngine';
import { evaluateMenstrualCycleNutritionContext } from '../engine/r91/menstrualCycleEngine';

export function evaluateFastingEligibility(
  patient: PatientProfile,
  proposedFastingHours?: number,
  referenceDate: Date = new Date()
): {
  eligibility: FastingSafetyEligibility;
  safetyResults: ClinicalSafetyResult[];
} {
  const safetyResults: ClinicalSafetyResult[] = [];
  const reasons_en: string[] = [];
  const reasons_bn: string[] = [];
  const monitoringCadenceEn: string[] = [];
  const monitoringCadenceBn: string[] = [];
  const stopCriteriaEn: string[] = [
    'Stop fasting immediately if experiencing dizziness, presyncope, chest pain, persistent palpitations, confusion, or severe weakness.',
    'Break fast immediately if nausea, repeated vomiting, or inability to maintain safe hydration develops.'
  ];
  const stopCriteriaBn: string[] = [
    'মাথা ঘোরা, অজ্ঞান হওয়ার ভাব, বুক ধড়ফড়ানি, বুক ব্যথা বা তীব্র দুর্বলতা দেখা দিলে তৎক্ষণাৎ উপবাস ভঙ্গ করুন।',
    'বমি ভাব, বারবার বমি বা পানিশূন্যতার লক্ষণ দেখা দিলে সাথে সাথে নিয়মিত খাবার গ্রহণ করুন।'
  ];

  let isEligible = true;
  let maxHours: 0 | 12 | 14 | 16 | 18 = 16;
  let riskLevel: 'contraindicated' | 'high_risk_supervised' | 'moderate_risk' | 'low_risk_eligible' = 'low_risk_eligible';
  let requiresMedAdjustment = false;
  let glucoseMonitoring = false;
  let notRecommendedFlag = false;
  let reviewRequiredFlag = false;
  let insufficientInfoFlag = false;

  const unifiedMeds = resolveUnifiedPatientMedications(patient);
  const activeMeds = Array.from(
    new Set([
      ...(patient.active_medications || []).map(m => (m || '').toLowerCase()),
      ...unifiedMeds.active_search_tokens
    ].filter(Boolean))
  );
  const insulinContext = analyzeInsulinRegimen(unifiedMeds.active_records);
  const diabetesRisk = analyzeCombinedDiabetesMedications(unifiedMeds.active_records);
  const pop = patient.population_group;
  const age = patient.age;
  const weight = patient.weight_kg;

  // 1. Pregnancy & Lactation (Absolute Contraindication — check both population_group/trimester & confirmed/selected conditions)
  const hasPregnancyOrLactationCondition = (patient.selected_conditions || []).some(
    c => c.startsWith('pregnancy_') || c.startsWith('lactation_')
  );
  if (pop === 'pregnancy' || pop === 'lactation' || Boolean(patient.trimester) || hasPregnancyOrLactationCondition) {
    isEligible = false;
    maxHours = 0;
    riskLevel = 'contraindicated';
    reasons_en.push('Fasting is strictly contraindicated during pregnancy and lactation due to fetal ketosis and maternal milk supply compromise.');
    reasons_bn.push('গর্ভাবস্থা ও স্তন্যদানকালে উপবাস সম্পূর্ণ নিষিদ্ধ।');
    safetyResults.push({
      rule_id: 'FASTING_PREGNANCY_STOP',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'critical',
      title_en: 'Fasting Prohibited in Pregnancy / Lactation',
      title_bn: 'গর্ভাবস্থায় বা স্তন্যদানকালে রোজা/উপবাস নিষিদ্ধ',
      clinical_explanation_en: 'Prolonged fasting promotes rapid maternal ketogenesis, fetal distress, and impaired lactogenesis.',
      clinical_explanation_bn: 'উপবাস মাতৃদুগ্ধ উৎপাদন হ্রাস করে এবং কিটোন বাড়িয়ে ভ্রূণের ক্ষতি করতে পারে।',
      required_action_en: 'Do not prescribe fasting windows. Provide regular, nutrient-dense meals.',
      required_action_bn: 'উপবাস পরিহার করুন এবং নিয়মিত পুষ্টিকর খাবার গ্রহণ করুন।',
      triggering_observations: [`population_group:${pop}`],
      clinician_review_required: true,
      provenance_reference: 'ACOG Practice Bulletin on Gestational Nutrition',
      timestamp: new Date().toISOString()
    });
  }

  // 2. Pediatric Status (<18y)
  if (age < 18 || pop === 'pediatric' || pop === 'adolescent') {
    isEligible = false;
    maxHours = 0;
    riskLevel = 'contraindicated';
    reasons_en.push('Intermittent fasting is not recommended for pediatric/adolescent patients due to active growth requirements.');
    reasons_bn.push('শিশুদের দৈহিক বৃদ্ধির জন্য ইন্টারমিটেন্ট ফাস্টিং নিষিদ্ধ।');
    safetyResults.push({
      rule_id: 'FASTING_PEDIATRIC_STOP',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'high',
      title_en: 'Fasting Blocked for Pediatric / Adolescent Age',
      title_bn: 'শিশুদের জন্য উপবাস নিষিদ্ধ',
      clinical_explanation_en: 'Developing children and adolescents require consistent nutrient intake for skeletal and neurodevelopmental growth.',
      clinical_explanation_bn: 'শিশুদের শারীরিক ও মানসিক বৃদ্ধির জন্য নিয়মিত খাবার প্রয়োজন।',
      required_action_en: 'Maintain regular childhood meal structure (3 meals + 2 snacks).',
      required_action_bn: 'শিশুর জন্য নিয়মিত খাবার ও নাশতার ব্যবস্থা রাখুন।',
      triggering_observations: [`age:${age}`],
      clinician_review_required: true,
      provenance_reference: 'AAP Pediatric Nutrition Guidelines',
      timestamp: new Date().toISOString()
    });
  }

  // 3. Underweight & Malnutrition Risk (Adult ESPEN / WHO Malnutrition Protocol)
  const isAdult = (age !== undefined ? age >= 18 : true) && pop !== 'pediatric' && pop !== 'adolescent';
  const effectiveBmi = patient.calculated?.bmi || (weight && patient.height_cm ? Math.round((weight / Math.pow(patient.height_cm / 100, 2)) * 10) / 10 : undefined);
  
  const hasDocumentedMalnutrition = pop === 'malnutrition_risk' || 
    Boolean(patient.clinical_safety && (patient.clinical_safety as any).malnutrition_risk) ||
    Boolean(patient.calculated?.bmi_category_en?.toLowerCase().includes('underweight'));

  // In adults, underweight is defined by BMI < 18.5 kg/m² or severe somatic wasting (<40 kg or documented malnutrition).
  // An absolute weight < 45 kg alone does NOT define underweight in short-stature adults with normal BMI (>= 18.5).
  const isUnderweightAdult = isAdult && (
    (effectiveBmi !== undefined && effectiveBmi > 0 && effectiveBmi < 18.5) ||
    hasDocumentedMalnutrition ||
    (weight !== undefined && weight > 0 && weight < 40)
  );

  if (isUnderweightAdult) {
    isEligible = false;
    maxHours = 0;
    riskLevel = 'contraindicated';
    const reasonDetail = effectiveBmi !== undefined 
      ? `BMI ${effectiveBmi} kg/m² (<18.5)` 
      : (hasDocumentedMalnutrition ? 'documented malnutrition risk' : `weight ${weight} kg (<40 kg severe wasting floor)`);
    reasons_en.push(`Adult underweight status (${reasonDetail}) contraindicates fasting due to inadequate glycogen stores and catabolic proteolysis risk.`);
    reasons_bn.push(`কম ওজন বা অপুষ্টি ঝুঁকির কারণে (${reasonDetail}) উপবাস সম্পূর্ণ নিষিদ্ধ।`);
    safetyResults.push({
      rule_id: 'FASTING_UNDERWEIGHT_STOP',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'critical',
      title_en: 'Fasting Contraindicated: Severe Underweight / Cachexia Risk',
      title_bn: 'কম ওজনের কারণে উপবাস নিষিদ্ধ',
      clinical_explanation_en: `Patient meets adult malnutrition criteria (${reasonDetail}). Prolonged fasting accelerates somatic muscle proteolysis and glycemic instability.`,
      clinical_explanation_bn: 'শরীরে সঞ্চিত শক্তির ঘাটতি থাকায় উপবাস করলে মাংসপেশি ভেঙে মারাত্মক ক্ষতি হবে।',
      required_action_en: 'Initiate hypercaloric refeeding protocol. Fasting is blocked.',
      required_action_bn: 'পুষ্টিকর খাবারের মাধ্যমে ওজন বৃদ্ধির পরিকল্পনা করুন।',
      triggering_observations: [`weight_kg:${weight}`, `bmi:${effectiveBmi}`],
      clinician_review_required: true,
      provenance_reference: 'ESPEN Malnutrition Protocol / WHO Adult Underweight Criteria',
      timestamp: new Date().toISOString()
    });
  }

  // 4. Insulin, Sulfonylureas, and Meglitinides (Severe Hypoglycemia Risk via unified R5 + combo reconciliation)
  const hasInsulin =
    insulinContext.has_insulin ||
    activeMeds.some(m =>
      ['insulin', 'glargine', 'detemir', 'degludec', 'aspart', 'lispro', 'glulisine', 'isophane', 'nph', 'mixtard', 'novomix', 'lantus', 'actrapid'].some(k => m.includes(k))
    );
  const hasSulfonylurea =
    diabetesRisk.active_classes.includes('sulfonylurea') ||
    activeMeds.some(m =>
      m.includes('glimepiride') || m.includes('gliclazide') || m.includes('glibenclamide') || m.includes('glipizide') || m.includes('glyburide')
    );
  const hasMeglitinide =
    diabetesRisk.active_classes.includes('meglitinide') ||
    activeMeds.some(m => m.includes('repaglinide') || m.includes('nateglinide'));

  if (hasInsulin || hasSulfonylurea || hasMeglitinide) {
    requiresMedAdjustment = true;
    glucoseMonitoring = true;
    reviewRequiredFlag = true;
    monitoringCadenceEn.push('Self-monitor blood glucose pre-fast, mid-fast, pre-meal, and whenever symptomatic; track hypo/hyperglycemia readings daily.');
    monitoringCadenceBn.push('উপবাস শুরু, মাঝামাঝি ও খাবার গ্রহণের আগে রক্তের সুগার পরিমাপ করুন।');
    stopCriteriaEn.push('Break fast immediately if capillary blood glucose drops below 70 mg/dL (3.9 mmol/L) or rises above 300 mg/dL (16.7 mmol/L).');
    stopCriteriaBn.push('রক্তের সুগার ৭০ mg/dL-এর নিচে নামলে বা ৩০০ mg/dL-এর উপরে উঠলে তাৎক্ষণিক উপবাস ভঙ্গ করুন।');
    if (isEligible) {
      riskLevel = 'high_risk_supervised';
      maxHours = 12; // Maximum 12 hours overnight physiological rest only
      reasons_en.push('Patient is taking hypoglycemic medications (insulin/sulfonylurea/meglitinide). Fasting >12h is restricted without medical dose tapering.');
      reasons_bn.push('ইনসুলিন বা সালফোনিলইউরিয়া/মেগলিটিনাইড ওষুধ গ্রহণের কারণে ১২ ঘণ্টার বেশি উপবাস অত্যন্ত ঝুঁকিপূর্ণ।');
      safetyResults.push({
        rule_id: 'FASTING_HYPOGLYCEMIA_MED_STOP',
        rule_version: '1.0.0',
        patient_id: patient.id,
        decision: (proposedFastingHours && proposedFastingHours > 12) ? 'HARD_STOP' : 'CLINICAL_REVIEW_REQUIRED',
        severity: 'critical',
        title_en: 'High-Risk Fasting: Hypoglycemic Drug Coordination Required',
        title_bn: 'উচ্চ ঝুঁকিপূর্ণ উপবাস: ওষুধের ডোজ সমন্বয় বাধ্যতামূলক',
        clinical_explanation_en: 'Insulin/secretagogue therapies carry imminent risk of severe neuroglycopenia if fasting is prolonged.',
        clinical_explanation_bn: 'ওষুধের ডোজ না কমিয়ে রোজা বা উপবাস রাখলে রক্তে সুগার বিপজ্জনকভাবে কমে অজ্ঞান হওয়ার ঝুঁকি থাকে।',
        required_action_en: 'Cap fasting at 12 hours max. Require daily glucometer self-monitoring. Never adjust insulin without physician order.',
        required_action_bn: '১২ ঘণ্টার বেশি উপবাস বন্ধ রাখুন। নিয়মিত রক্তের সুগার পরীক্ষা করুন।',
        triggering_observations: activeMeds.filter(m =>
          m.includes('insulin') || m.includes('gli') || m.includes('repaglinide') || m.includes('nateglinide') ||
          m.includes('glargine') || m.includes('aspart') || m.includes('lispro') || m.includes('nph')
        ),
        clinician_review_required: true,
        provenance_reference: 'IDF-DAR Diabetes & Fasting Clinical Guidelines',
        timestamp: new Date().toISOString()
      });
    }
  }

  // 4b. SGLT2 Inhibitors (Euglycemic DKA & Dehydration Risk — ALWAYS requires caution + medical supervision even <16h!)
  const hasSGLT2 =
    diabetesRisk.active_classes.includes('sglt2_inhibitor') ||
    activeMeds.some(m =>
      m.includes('empagliflozin') || m.includes('dapagliflozin') || m.includes('canagliflozin') ||
      m.includes('jardiance') || m.includes('forxiga') || m.includes('emparol') || m.includes('dapaglif')
    );

  if (hasSGLT2) {
    reviewRequiredFlag = true;
    glucoseMonitoring = true;
    requiresMedAdjustment = true;
    monitoringCadenceEn.push('SGLT2i active: monitor hydration, capillary glucose, and ketone warning signs during any overnight/intermittent fast.');
    monitoringCadenceBn.push('এসজিএলটি২ ইনহিবিটর চলাকালীন উপবাসে পর্যাপ্ত পানি ও রক্তের গ্লুকোজ/কিটোন সতর্কতা পর্যবেক্ষণ করুন।');
    stopCriteriaEn.push('Break fast immediately if nausea, abdominal pain, malaise, dyspnea, or fruit-smelling breath develops even with normal blood glucose (euglycemic DKA warning).');
    stopCriteriaBn.push('বমি ভাব, পেট ব্যথা বা শ্বাসকষ্ট হলে রক্তের সুগার স্বাভাবিক থাকলেও অবিলম্বে উপবাস ভেঙে চিকিৎসকের পরামর্শ নিন।');

    if (isEligible) {
      if (maxHours > 14) {
        maxHours = 14;
      }
      riskLevel = riskLevel === 'contraindicated' ? 'contraindicated' : 'high_risk_supervised';
      reasons_en.push('Patient is taking an SGLT2 inhibitor (e.g., Empagliflozin/Dapagliflozin). Euglycemic DKA & dehydration risk requires medical supervision even on shorter fasting windows (<16h), and >14h fasting is restricted.');
      reasons_bn.push('এসজিএলটি২ ইনহিবিটর ওষুধ গ্রহণের কারণে ইউজ্লাইসেমিক কিটোঅ্যাসিডোসিস ও পানিশূন্যতার ঝুঁকি থাকায় যেকোনো উপবাসে চিকিৎসকের তত্ত্বাবধান বাধ্যতামূলক।');

      if (proposedFastingHours && proposedFastingHours > 14) {
        safetyResults.push({
          rule_id: 'FASTING_SGLT2_PROLONGED_STOP',
          rule_version: '1.0.0',
          patient_id: patient.id,
          decision: proposedFastingHours > 16 ? 'HARD_STOP' : 'CLINICAL_REVIEW_REQUIRED',
          severity: 'critical',
          title_en: proposedFastingHours > 16 ? 'Fasting Blocked: SGLT2i Euglycemic DKA Hazard' : 'High-Risk Supervised Fasting: SGLT2i Euglycemic DKA Caution',
          title_bn: proposedFastingHours > 16 ? 'উপবাস নিষিদ্ধ: এসজিএলটি২ কিটোঅ্যাসিডোসিসের ঝুঁকি' : 'চিকিৎসকের তত্ত্বাবধান আবশ্যক: এসজিএলটি২ ও উপবাস সতর্কতা',
          clinical_explanation_en: `Proposed fasting of ${proposedFastingHours} hours with active SGLT2 inhibitor therapy elevates euglycemic diabetic ketoacidosis and volume depletion risk.`,
          clinical_explanation_bn: 'এসজিএলটি২ ওষুধ চলাকালীন উপবাসে রক্তে গ্লুকোজ স্বাভাবিক থাকলেও মারাত্মক কিটোঅ্যাসিডোসিস হতে পারে।',
          required_action_en: 'Require clinician review/supervision, maintain >=100g/day carbohydrate floor unless endocrinology overrides, and ensure continuous oral hydration.',
          required_action_bn: 'চিকিৎসকের তত্ত্বাবধান, পর্যাপ্ত পানি এবং নিরাপদ শর্করা গ্রহণ নিশ্চিত করুন।',
          triggering_observations: activeMeds.filter(m => m.includes('empa') || m.includes('dapa') || m.includes('cana') || m.includes('jardiance') || m.includes('forxiga')),
          clinician_review_required: true,
          provenance_reference: 'AACE/ADA Consensus Statement on SGLT2i Euglycemic DKA Prevention',
          timestamp: new Date().toISOString()
        });
      } else {
        safetyResults.push({
          rule_id: 'FASTING_SGLT2_SUPERVISION_REVIEW',
          rule_version: '1.0.0',
          patient_id: patient.id,
          decision: 'CLINICAL_REVIEW_REQUIRED',
          severity: 'high',
          title_en: 'SGLT2i Caution: Euglycemic DKA & Hydration Supervision Required',
          title_bn: 'এসজিএলটি২ সতর্কতা: উপবাসের ক্ষেত্রে চিকিৎসকের তত্ত্বাবধান প্রয়োজন',
          clinical_explanation_en: 'SGLT2 inhibitors promote ketogenesis and osmotic diuresis even with <16h fasting windows. Clinician supervision and hydration tracking are required.',
          clinical_explanation_bn: 'এসজিএলটি২ ইনহিবিটর ১৬ ঘণ্টার কম উপবাসেও কিটোন বাড়াতে পারে; তাই চিকিৎসকের অনুমোদন ও পর্যাপ্ত পানি আবশ্যক।',
          required_action_en: 'Verify clinician supervision approval, carbohydrate intake >=100g/day, and adequate non-caloric fluid intake before authorizing any fasting.',
          required_action_bn: 'যেকোনো উপবাস অনুমোদনের আগে চিকিৎসকের তত্ত্বাবধান ও পর্যাপ্ত পানি নিশ্চিত করুন।',
          triggering_observations: ['sglt2_inhibitor_active'],
          clinician_review_required: true,
          provenance_reference: 'AACE/ADA Consensus Statement on SGLT2i Euglycemic DKA Prevention',
          timestamp: new Date().toISOString()
        });
      }
    }
  }

  // 4c. Chronic Kidney Disease (Stages 1–3b), Dialysis, Hypokalemia & Gout
  const selectedConds = (patient.selected_conditions || []) as unknown as string[];
  const confirmedConds = (patient.confirmed_conditions || []).map(c => c.toLowerCase());
  const effectiveEgfr = patient.labs?.reported_egfr ?? patient.labs?.egfr;
  const hasCKD =
    selectedConds.includes('ckd_stage_1_3b') ||
    selectedConds.includes('hypertension_ckd') ||
    selectedConds.some(c => c === 'ckd_dialysis' || c === 'ckd_predialysis' || c === 'nephrotic_syndrome') ||
    confirmedConds.some(c => c === 'dialysis' || c === 'esrd' || c === 'ckd_stage_4' || c === 'ckd_stage_5' || c.includes('ckd')) ||
    (effectiveEgfr !== undefined && effectiveEgfr < 60);
  const isSevereCKD =
    (effectiveEgfr !== undefined && effectiveEgfr < 30) ||
    selectedConds.includes('ckd_dialysis') ||
    confirmedConds.some(c => c === 'dialysis' || c === 'esrd' || c === 'ckd_stage_4' || c === 'ckd_stage_5');

  if (isSevereCKD) {
    isEligible = false;
    maxHours = 0;
    riskLevel = 'contraindicated';
    reasons_en.push('Fasting is contraindicated in severe CKD / dialysis (eGFR <30 mL/min) due to risk of acute uremic catabolism, electrolyte shifts, and volume contraction.');
    reasons_bn.push('তীব্র কিডনি অকার্যকারিতা বা ডায়ালাইসিসে (ই-জিএফআর ৩০ এর কম) উপবাস সম্পূর্ণ নিষিদ্ধ।');
    safetyResults.push({
      rule_id: 'FASTING_CKD_STAGE4_5_STOP',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'critical',
      title_en: 'Fasting Contraindicated in Advanced Renal Failure / Dialysis',
      title_bn: 'উন্নত কিডনি অকার্যকারিতা / ডায়ালাইসিসে রোজা/উপবাস নিষিদ্ধ',
      clinical_explanation_en: 'Severe renal insufficiency cannot maintain acid-base and potassium homeostasis during prolonged catabolic fasting.',
      clinical_explanation_bn: 'কিডনির গুরুতর ক্ষতিতে দীর্ঘ উপবাস এসিড-ক্ষার ও পটাশিয়াম ভারসাম্য নষ্ট করে জীবন ঝুঁকিপূর্ণ করতে পারে।',
      required_action_en: 'Maintain continuous, regulated hydration and non-fasting meal schedule.',
      required_action_bn: 'উপবাস বন্ধ রাখুন এবং নিয়মিত খাবার ও পানি নিশ্চিত করুন।',
      triggering_observations: [effectiveEgfr !== undefined ? `egfr:${effectiveEgfr}` : 'renal_stage_severe'],
      clinician_review_required: true,
      provenance_reference: 'KDIGO Clinical Practice Guideline for CKD Nutrition',
      timestamp: new Date().toISOString()
    });
  } else if (hasCKD) {
    if (isEligible) {
      if (maxHours > 14) {
        maxHours = 14;
      }
      riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
      reasons_en.push('CKD Stages 1–3b requires restricting fasting to <=14 hours to prevent volume contraction and hyperuricemic crystal precipitation.');
      reasons_bn.push('কিডনি রোগে পানিশূন্যতা ও ইউরিক এসিড জমা এড়াতে উপবাস সর্বোচ্চ ১৪ ঘণ্টায় সীমিত রাখা আবশ্যক।');
      if (proposedFastingHours && proposedFastingHours > 14) {
        safetyResults.push({
          rule_id: 'FASTING_CKD_PROLONGED_STOP',
          rule_version: '1.0.0',
          patient_id: patient.id,
          decision: 'HARD_STOP',
          severity: 'high',
          title_en: 'Fasting Blocked: CKD Catabolic Nitrogen Hazard',
          title_bn: 'উপবাস সীমাবদ্ধ: কিডনি জটিলতা ও প্রোটিন ক্যাটাবলিজমের ঝুঁকি',
          clinical_explanation_en: `Proposed fasting of ${proposedFastingHours} hours in CKD exceeds the safe 14-hour physiological limit, inducing transient hypovolemia and hyperfiltration.`,
          clinical_explanation_bn: 'কিডনি রোগে ১৪ ঘণ্টার বেশি উপবাস পানিশূন্যতা তৈরি করে এবং নেফ্রনের ক্ষতি করতে পারে।',
          required_action_en: 'Cap fasting duration at maximum 14 hours and maintain adequate hydration.',
          required_action_bn: 'উপবাসের সময় সর্বোচ্চ ১৪ ঘণ্টায় সীমাবদ্ধ রাখুন।',
          triggering_observations: [`conditions:ckd_stage_1_3b`, `proposed_hours:${proposedFastingHours}`],
          clinician_review_required: true,
          provenance_reference: 'KDOQI Clinical Practice Guideline for Nutrition in CKD',
          timestamp: new Date().toISOString()
        });
      }
    }
  }

  // 4c-2. Hypokalemia (serum K < 3.5 mmol/L) Electrolyte Risk
  const serumK = (patient.labs as any)?.serum_potassium ?? patient.labs?.potassium;
  if (serumK !== undefined && serumK < 3.5 && isEligible) {
    if (maxHours > 12) {
      maxHours = 12;
    }
    reviewRequiredFlag = true;
    riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
    reasons_en.push(`Hypokalemia (K+ ${serumK} mmol/L): restrict fasting to <=12h until potassium stabilizes due to arrhythmia risk.`);
    reasons_bn.push(`হাইপোক্যালেমিয়া (পটাশিয়াম ${serumK} mmol/L): ইলেকট্রোলাইট ভারসাম্য রক্ষায় উপবাস ১২ ঘণ্টার বেশি নয়।`);
    if (proposedFastingHours && proposedFastingHours > 12) {
      notRecommendedFlag = true;
      safetyResults.push({
        rule_id: 'FASTING_HYPOKALEMIA_STOP',
        rule_version: '1.0.0',
        patient_id: patient.id,
        decision: 'HARD_STOP',
        severity: 'high',
        title_en: 'Fasting Restricted: Hypokalemia Electrolyte Instability',
        title_bn: 'উপবাস সীমাবদ্ধ: পটাশিয়ামের ঘাটতি (হাইপোক্যালেমিয়া)',
        clinical_explanation_en: `Serum potassium (${serumK} mmol/L) is below 3.5 mmol/L; prolonged fasting increases intracellular shift and cardiac arrhythmia risk.`,
        clinical_explanation_bn: 'রক্তে পটাশিয়াম কম থাকায় দীর্ঘ উপবাস হৃদস্পন্দনের জটিলতা তৈরি করতে পারে।',
        required_action_en: 'Cap fasting at 12h and replete dietary potassium before extended fasting.',
        required_action_bn: 'পটাশিয়াম স্বাভাবিক না হওয়া পর্যন্ত ১২ ঘণ্টার বেশি উপবাস পরিহার করুন।',
        triggering_observations: [`potassium:${serumK}`, `proposed_hours:${proposedFastingHours}`],
        clinician_review_required: true,
        provenance_reference: 'KDIGO / Clinical Electrolyte Safety Standards',
        timestamp: new Date().toISOString()
      });
    }
  }

  // 4c-3. Gout / Hyperuricemia Crystal Precipitation & Dehydration Risk
  const uricVal = patient.labs?.uric_acid;
  const hasSevereHyperuricemia = uricVal !== undefined && uricVal > 9.0;
  const hasGoutRisk = selectedConds.includes('uric_acid_gout') || (uricVal !== undefined && uricVal > 7.0);
  if (hasGoutRisk && isEligible) {
    if (hasSevereHyperuricemia && maxHours > 14) {
      maxHours = 14;
    }
    riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
    reasons_en.push('Gout / hyperuricemia precaution: fasting increases ketone competition for renal urate excretion; maintain hydration across eating window.');
    reasons_bn.push('গাউট বা উচ্চ ইউরিক এসিডে উপবাসকালে খাবারের সময়ে পর্যাপ্ত পানি পান নিশ্চিত করুন যাতে ইউরিক এসিড ক্রিস্টাল জমা না হয়।');
    stopCriteriaEn.push('Discontinue fasting immediately if acute joint swelling/podagra or flank discomfort occurs.');
    stopCriteriaBn.push('গিঁটে হঠাৎ ব্যথা বা ফোলা শুরু হলে তাৎক্ষণিক উপবাস বন্ধ করুন।');
  }

  // 4d. HPA-Axis Dysregulation / Severe Neuro-Adrenal Burnout
  const hasHPABurnout = (patient.selected_conditions || []).includes('hpa_axis_burnout');
  if (hasHPABurnout && isEligible) {
    if (maxHours > 14) {
      maxHours = 14;
    }
    riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
    reasons_en.push('HPA-axis burnout requires fasting cap at <=14h to prevent reactive hypoglycemia and adrenal cortisol spikes.');
    reasons_bn.push('অ্যাড্রেনাল ক্লান্তিতে কর্টিসল হরমোন অতিরিক্ত বৃদ্ধি রোধে উপবাস সর্বোচ্চ ১৪ ঘণ্টায় সীমিত রাখা আবশ্যক।');
    if (proposedFastingHours && proposedFastingHours > 14) {
      safetyResults.push({
        rule_id: 'FASTING_HPA_BURNOUT_PROLONGED_STOP',
        rule_version: '1.0.0',
        patient_id: patient.id,
        decision: 'HARD_STOP',
        severity: 'high',
        title_en: 'Fasting Blocked: HPA-Axis Reactive Cortisol Surge',
        title_bn: 'উপবাস সীমাবদ্ধ: এইচপিএ-অ্যাক্সিস কর্টিসল স্পাইকের ঝুঁকি',
        clinical_explanation_en: `Proposed fasting of ${proposedFastingHours} hours in severe neuro-adrenal burnout induces counter-regulatory epinephrine/cortisol surges that exacerbate systemic dysregulation.`,
        clinical_explanation_bn: 'অ্যাড্রেনাল ক্লান্তিতে দীর্ঘ উপবাসে রক্তে সুগার কমে গিয়ে হঠাৎ কর্টিসল বৃদ্ধি পায় যা নার্ভাস সিস্টেমের জন্য ক্ষতিকর।',
        required_action_en: 'Cap fasting at maximum 14 hours and ensure timely morning breakfast.',
        required_action_bn: 'উপবাস সর্বোচ্চ ১৪ ঘণ্টায় সীমাবদ্ধ রাখুন এবং সকালে পুষ্টিকর নাশতা নিশ্চিত করুন।',
        triggering_observations: [`conditions:hpa_axis_burnout`, `proposed_hours:${proposedFastingHours}`],
        clinician_review_required: true,
        provenance_reference: 'Endocrine Society Clinical Practice Guidelines on Adrenal Dysregulation',
        timestamp: new Date().toISOString()
      });
    }
  }

  // 4e. Mental Health, Disordered Eating, Body Image & Psychosocial Stress Safeguards (W23, W24)
  const mh = patient.mental_health_safety;
  const clinicalConditionsLower = (patient.selected_conditions || []).map(c => String(c).toLowerCase());
  const pathwayListLower = (patient.clinical_pathways || []).map((p: any) => String(typeof p === 'string' ? p : p?.id || '').toLowerCase());
  const hasEdOrPsychiatricContraindication = Boolean(
    mh?.active_eating_disorder_or_purging ||
    mh?.eating_disorder_history ||
    mh?.adolescent_body_image_restriction ||
    mh?.bipolar_or_psychosis_instability ||
    clinicalConditionsLower.some(c => c.includes('eating_disorder') || c.includes('anorexia') || c.includes('bulimia')) ||
    pathwayListLower.some(p => p.includes('eating_disorder'))
  );

  if (hasEdOrPsychiatricContraindication) {
    isEligible = false;
    maxHours = 0;
    riskLevel = 'contraindicated';
    reasons_en.push('Fasting and time-restricted eating are contraindicated due to eating disorder history/risk, purging, adolescent body-image restriction, or neuropsychiatric instability.');
    reasons_bn.push('ইটিং ডিসঅর্ডার ঝুঁকি, শরীর-সচেতনতাজনিত খাদ্য সংকোচন বা মানসিক অস্থিতিশীলতার কারণে উপবাস সম্পূর্ণ নিষিদ্ধ।');
    stopCriteriaEn.push('Discontinue any fasting or timer-driven restriction immediately if binge urges, purging thoughts, guilt around eating, or mood destabilization emerge.');
    stopCriteriaBn.push('খাওয়া নিয়ে অপরাধবোধ, বিঞ্জ ইটিং বা মানসিক অস্থিরতা দেখা দিলে তাৎক্ষণিক উপবাস বন্ধ করুন।');
    safetyResults.push({
      rule_id: 'FASTING_ED_OR_PSYCHIATRIC_STOP',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'critical',
      title_en: 'Fasting Contraindicated: Eating Disorder / Neuropsychiatric Safeguard',
      title_bn: 'উপবাস নিষিদ্ধ: মানসিক স্বাস্থ্য ও ইটিং ডিসঅর্ডার সুরক্ষা',
      clinical_explanation_en: 'Structured fasting windows frequently trigger binge-restrict relapse, body-image compulsion, sleep disruption, or affective destabilization.',
      clinical_explanation_bn: 'নির্ধারিত উপবাস ইটিং ডিসঅর্ডার বা মানসিক অস্থিতিশীলতা বাড়িয়ে দিতে পারে।',
      required_action_en: 'Prescribe calm, consistent 3-meal nourishment without restrictive eating windows; coordinate supportive behavioral care.',
      required_action_bn: 'সময়সীমাহীন নিয়মিত ও স্থিতিশীল ৩ বেলার পুষ্টিকর খাবার নির্ধারণ করুন।',
      triggering_observations: ['mental_health_or_eating_disorder_risk'],
      clinician_review_required: true,
      provenance_reference: 'Academy for Eating Disorders / NICE Eating Disorders Clinical Safety Standards',
      timestamp: new Date().toISOString()
    });
  } else if (
    mh?.emotional_eating_or_binge_restrict_pattern ||
    mh?.severe_anxiety_or_panic ||
    mh?.severe_psychosocial_stress_or_burnout
  ) {
    notRecommendedFlag = true;
    reviewRequiredFlag = true;
    if (isEligible && maxHours > 12) {
      maxHours = 12;
    }
    riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
    reasons_en.push('Emotional eating, severe anxiety/panic, or high psychosocial stress makes prolonged fasting (>12h) not recommended due to cortisol surge and rebound eating cycles.');
    reasons_bn.push('অতিরিক্ত মানসিক চাপ, উদ্বেগ বা ইমোশনাল ইটিং থাকলে ১২ ঘণ্টার বেশি উপবাস অনুৎসাহিত করা হয়।');
    stopCriteriaEn.push('Stop time-restricted eating if rebound cravings, panic episodes, insomnia, or evening overeating develop.');
    safetyResults.push({
      rule_id: 'FASTING_STRESS_OR_EMOTIONAL_EATING_REVIEW',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: (proposedFastingHours && proposedFastingHours > 12) ? 'HARD_STOP' : 'CLINICAL_REVIEW_REQUIRED',
      severity: 'high',
      title_en: 'Fasting Not Recommended: Psychosocial Stress / Binge-Restrict Risk',
      title_bn: 'দীর্ঘ উপবাস অনুৎসাহিত: মানসিক চাপ বা উদ্বেগ ঝুঁকি',
      clinical_explanation_en: 'High allostatic stress or anxiety combined with prolonged fasting aggravates catecholamine reactivity and binge-restrict rebound.',
      clinical_explanation_bn: 'তীব্র মানসিক চাপে দীর্ঘ উপবাস অ্যাড্রেনালিন বাড়িয়ে অস্থিরতা ও পরবর্তী অতিরিক্ত খাওয়ার প্রবণতা সৃষ্টি করে।',
      required_action_en: 'Prefer regular gentle circadian rhythm (<=12h overnight rest) alongside sleep, hydration, and stress recovery support.',
      required_action_bn: 'রাতের স্বাভাবিক ১২ ঘণ্টার বিশ্রাম এবং নিয়মিত সুষম খাবার অনুসরণ করুন।',
      triggering_observations: ['emotional_eating_or_severe_stress'],
      clinician_review_required: true,
      provenance_reference: 'Psychoneuroendocrinology Stress & Feeding Behavior Standards',
      timestamp: new Date().toISOString()
    });
  }

  // 4f. Hypoglycemia-Like Delay Symptoms & Reactive Hypoglycemia Screen
  const hasDelayHypoglycemiaSymptoms = Boolean(
    mh?.hypoglycemia_like_delay_symptoms ||
    (patient as any).assessment_answers?.shakiness_if_meal_delayed === 'yes'
  );
  if (hasDelayHypoglycemiaSymptoms) {
    glucoseMonitoring = true;
    reviewRequiredFlag = true;
    if (isEligible && maxHours > 12) {
      maxHours = 12;
    }
    riskLevel = riskLevel === 'contraindicated' ? riskLevel : 'high_risk_supervised';
    reasons_en.push('Reported shakiness/dizziness when meals are delayed: prolonged fasting (>12h) requires glucose confirmation and clinician review.');
    reasons_bn.push('খাবার দেরি হলে হাত-পা কাঁপা বা মাথা ঘোরার ইতিহাস থাকায় ১২ ঘণ্টার বেশি উপবাসের পূর্বে চিকিৎসকের পর্যালোচনা আবশ্যক।');
    monitoringCadenceEn.push('Check fingerstick/capillary glucose if tremor, diaphoresis, lightheadedness, or hunger agitation arises before scheduled intake.');
    monitoringCadenceBn.push('হাত কাঁপা বা মাথা ঘোরার লক্ষণ দেখা দিলে রক্তের সুগার পরীক্ষা করুন।');
    if (proposedFastingHours && proposedFastingHours > 12) {
      safetyResults.push({
        rule_id: 'FASTING_REACTIVE_HYPOGLYCEMIA_REVIEW',
        rule_version: '1.0.0',
        patient_id: patient.id,
        decision: 'CLINICAL_REVIEW_REQUIRED',
        severity: 'high',
        title_en: 'Meal-Delay Hypoglycemia Symptoms: Prolonged Fasting Requires Review',
        title_bn: 'খাবার বিলম্বে হাইপোগ্লাইসেমিয়া লক্ষণ: উপবাস পর্যালোচনা প্রয়োজন',
        clinical_explanation_en: 'Symptomatic adrenergic response to delayed meals requires balanced protein-fiber distribution before considering >12h fasting.',
        clinical_explanation_bn: 'খাবার দেরিতে অস্বস্তিকর কাঁপুনি হলে দীর্ঘ উপবাস এড়িয়ে নিয়মিত প্রোটিন ও আঁশযুক্ত খাবার দেওয়া নিরাপদ।',
        required_action_en: 'Screen fasting/postprandial glucose and favor <=12h overnight physiological rest unless cleared.',
        required_action_bn: '১২ ঘণ্টার বেশি উপবাস এড়িয়ে চলুন এবং রক্তের শর্করা যাচাই করুন।',
        triggering_observations: ['hypoglycemia_like_delay_symptoms'],
        clinician_review_required: true,
        provenance_reference: 'Endocrine Society Hypoglycemia Risk Evaluation Guidelines',
        timestamp: new Date().toISOString()
      });
    }
  }

  // 4g. Menstrual Cycle & Endocrine Energy Availability Safeguards (W21, W22 — Date-Specific!)
  const cycleEval = evaluateMenstrualCycleNutritionContext(patient, referenceDate);
  let cyclePhaseNoteEn: string | undefined;
  let cyclePhaseNoteBn: string | undefined;
  if (cycleEval.is_applicable) {
    cyclePhaseNoteEn = cycleEval.nutrition_focus_en[0] || cycleEval.cycle_caveat_en;
    cyclePhaseNoteBn = cycleEval.nutrition_focus_bn[0] || cycleEval.cycle_caveat_bn;
    if (cycleEval.phase_template_override && !cycleEval.phase_template_override.allow_fasting) {
      isEligible = false;
      reviewRequiredFlag = true;
      maxHours = 0;
      notRecommendedFlag = true;
      riskLevel = 'contraindicated';
      reasons_en.push(`Clinician cycle-phase protocol pauses fasting during ${cycleEval.estimated_phase} phase.`);
      reasons_bn.push(`চিকিৎসকের নির্ধারিত মাসিক চক্র টেমপ্লেট অনুযায়ী ${cycleEval.estimated_phase} পর্যায়ে উপবাস বিরতি নির্ধারিত।`);
    } else if (
      cycleEval.cycle_status === 'pregnant' ||
      cycleEval.cycle_status === 'lactating'
    ) {
      isEligible = false;
      maxHours = 0;
      riskLevel = 'contraindicated';
      reasons_en.push('Pregnancy/lactation status in cycle profile strictly contraindicates fasting.');
      reasons_bn.push('গর্ভাবস্থা বা স্তন্যদানকালে উপবাস সম্পূর্ণ নিষিদ্ধ।');
    } else if (cycleEval.fasting_interaction === 'contraindicated_amenorrhea' && cycleEval.cycle_status === 'amenorrhea_absent') {
      isEligible = false;
      maxHours = 0;
      riskLevel = 'contraindicated';
      notRecommendedFlag = true;
      reasons_en.push('Amenorrhea / absent menses flags Low Energy Availability (LEA/RED-S) risk: intermittent fasting is blocked.');
      reasons_bn.push('অ্যামেনোরিয়া (মাসিক বন্ধ থাকা) থাকায় শক্তির ঘাটতি রোধে উপবাস নিষিদ্ধ করা হয়েছে।');
      stopCriteriaEn.push('Prioritize consistent daily energy sufficiency; avoid fasting windows until menstrual recovery and endocrine clearance.');
      safetyResults.push({
        rule_id: 'FASTING_AMENORRHEA_STOP',
        rule_version: '1.0.0',
        patient_id: patient.id,
        decision: 'HARD_STOP',
        severity: 'critical',
        title_en: 'Fasting Blocked: Amenorrhea / Low Energy Availability Safeguard',
        title_bn: 'উপবাস নিষিদ্ধ: অ্যামেনোরিয়া ও শক্তি ঘাটতির ঝুঁকি',
        clinical_explanation_en: 'Energy restriction and fasting suppress GnRH pulsatility in amenorrheic or LEA-vulnerable patients, compromising bone mineral density and fertility.',
        clinical_explanation_bn: 'মাসিক বন্ধ থাকা অবস্থায় উপবাস হরমোনের ভারসাম্য ও হাড়ের ঘনত্বের মারাত্মক ক্ষতি করতে পারে।',
        required_action_en: 'Eliminate fasting restriction and assure adequate caloric, carbohydrate, fat, iron, and calcium nourishment.',
        required_action_bn: 'উপবাস পরিহার করে পর্যাপ্ত ক্যালরি ও পুষ্টিকর খাবার নিশ্চিত করুন।',
        triggering_observations: ['menstrual_status:amenorrhea_absent'],
        clinician_review_required: true,
        provenance_reference: 'IOC / Endocrine Society RED-S & Hypothalamic Amenorrhea Guidelines',
        timestamp: new Date().toISOString()
      });
    } else if (cycleEval.fasting_interaction === 'caution_irregular_review') {
      reviewRequiredFlag = true;
      if (isEligible && maxHours > cycleEval.max_recommended_fasting_hours) {
        maxHours = cycleEval.max_recommended_fasting_hours;
      }
      riskLevel = riskLevel === 'contraindicated' || riskLevel === 'high_risk_supervised' ? riskLevel : 'moderate_risk';
      reasons_en.push(`Menstrual cycle (${cycleEval.cycle_status}): irregular/unpredictable pattern limits unreviewed fasting to <=${maxHours}h gentle circadian rhythm.`);
      reasons_bn.push('অনিয়মিত বা পিসিওএস মাসিক চক্রে অতিরিক্ত উপবাস এড়িয়ে মৃদু সার্কেডিয়ান সময়সূচি অনুসরণ করা উচিত।');
    } else if (cycleEval.fasting_interaction === 'phase_precautions_avoid_extreme_deficit') {
      if (isEligible && maxHours > cycleEval.max_recommended_fasting_hours) {
        maxHours = cycleEval.max_recommended_fasting_hours;
      }
      monitoringCadenceEn.push(`Cycle-aware note (${cycleEval.estimated_phase} phase, cap <=${maxHours}h): avoid aggressive deficit/prolonged fasting if fatigue, cramping, or heaviness increases.`);
      monitoringCadenceBn.push('মাসিক বা লুটিয়াল পর্যায়ে ক্লান্তি বা দুর্বলতা বাড়লে উপবাস সংক্ষিপ্ত করুন।');
    } else if (cycleEval.phase_template_override?.max_fasting_hours !== undefined && isEligible && maxHours > cycleEval.phase_template_override.max_fasting_hours) {
      maxHours = cycleEval.phase_template_override.max_fasting_hours;
    }
  }

  // 5. Proposed Duration Validation against max allowable
  if (proposedFastingHours && proposedFastingHours > maxHours && isEligible && !safetyResults.some(r => r.rule_id === 'FASTING_HYPOGLYCEMIA_MED_STOP' && r.decision === 'HARD_STOP')) {
    safetyResults.push({
      rule_id: 'FASTING_DURATION_EXCEEDS_MAX_ALLOWABLE',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'HARD_STOP',
      severity: 'critical',
      title_en: 'Proposed Fasting Duration Exceeds Allowable Limit',
      title_bn: 'প্রস্তাবিত উপবাসের সময়সীমা নিরাপদ সীমার চেয়ে বেশি',
      clinical_explanation_en: `Proposed fasting duration (${proposedFastingHours} hours) exceeds the patient's maximum allowable safe duration (${maxHours} hours).`,
      clinical_explanation_bn: `প্রস্তাবিত ${proposedFastingHours} ঘণ্টার উপবাস রোগীর জন্য অনুমোদিত সর্বোচ্চ ${maxHours} ঘণ্টার চেয়ে বেশি।`,
      required_action_en: `Cap fasting at maximum ${maxHours} hours or switch to a safe non-fasting meal schedule.`,
      required_action_bn: `উপবাসের সময় সর্বোচ্চ ${maxHours} ঘণ্টায় সীমিত রাখুন বা নিয়মিত খাবার সময়সূচি নির্ধারণ করুন।`,
      triggering_observations: [`proposed_hours:${proposedFastingHours}`, `max_allowable:${maxHours}`],
      clinician_review_required: true,
      provenance_reference: 'Clinical Fasting Duration Safety Standards',
      timestamp: new Date().toISOString()
    });
  }

  // 6. Insufficient Data Check
  if ((!patient.age && patient.age !== 0) || !patient.weight_kg) {
    isEligible = false;
    insufficientInfoFlag = true;
    maxHours = 12;
    riskLevel = 'moderate_risk';
    reasons_en.push('Incomplete demographic or anthropometric data. Conservative non-fasting default enforced.');
    reasons_bn.push('রোগীর বয়স বা ওজনের তথ্য অসম্পূর্ণ থাকায় সতর্কতামূলক হিসেবে উপবাস পরিহার করা হয়েছে।');
    safetyResults.push({
      rule_id: 'FASTING_INSUFFICIENT_DATA_REVIEW',
      rule_version: '1.0.0',
      patient_id: patient.id,
      decision: 'CLINICAL_REVIEW_REQUIRED',
      severity: 'medium',
      title_en: 'Fasting Data Incomplete: Conservative Schedule Default',
      title_bn: 'উপবাস মূল্যায়নের জন্য তথ্য অসম্পূর্ণ',
      clinical_explanation_en: 'Missing baseline weight or age requires clinician evaluation before assigning restrictive fasting windows.',
      clinical_explanation_bn: 'প্রয়োজনীয় তথ্যের অনুপস্থিতিতে উপবাস শুরু করার পূর্বে চিকিৎসকের পরামর্শ কাম্য।',
      required_action_en: 'Obtain verified weight and age before prescribing intermittent fasting.',
      required_action_bn: 'উপবাসের পূর্বে রোগীর ওজন ও বয়স নিশ্চিত করুন।',
      triggering_observations: ['incomplete_vitals'],
      clinician_review_required: true,
      provenance_reference: 'Safe Clinical Fasting Screening Standards',
      timestamp: new Date().toISOString()
    });
  }

  if (patient.shift_worker) {
    monitoringCadenceEn.push('Night-shift / circadian adaptation active: align 24h window relative to verified wake/sleep anchor rather than arbitrary daytime clock hours.');
    monitoringCadenceBn.push('নাইট-শিফট কাজের ক্ষেত্রে ঘুম ও জাগরণের সময়ের সাথে সামঞ্জস্য রেখে খাওয়ার সময় নির্ধারণ করুন।');
  }

  if (monitoringCadenceEn.length === 0) {
    monitoringCadenceEn.push('Review weekly hydration adequacy, energy stability, sleep latency, and bowel regularity at follow-up.');
    monitoringCadenceBn.push('সাপ্তাহিক পর্যাপ্ত পানি, ঘুমের মান ও শারীরিক শক্তি ফলো-আপে পর্যালোচনা করুন।');
  }

  // Classify authoritative 6-level FastingDecisionCategory (W19)
  let decisionCategory: FastingDecisionCategory;
  const hasHardStop = safetyResults.some(r => r.decision === 'HARD_STOP');
  if (insufficientInfoFlag && !hasHardStop) {
    decisionCategory = 'insufficient_information';
  } else if (!isEligible || hasHardStop || riskLevel === 'contraindicated') {
    decisionCategory = 'contraindicated';
  } else if (notRecommendedFlag) {
    decisionCategory = 'not_recommended';
  } else if (reviewRequiredFlag || riskLevel === 'high_risk_supervised' || safetyResults.some(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')) {
    decisionCategory = 'clinical_review_required';
  } else if (riskLevel === 'moderate_risk' || reasons_en.length > 0 || cycleEval.fasting_interaction === 'phase_precautions_avoid_extreme_deficit') {
    decisionCategory = 'eligible_with_precautions';
  } else {
    decisionCategory = 'eligible_for_consideration';
  }

  const medicalSupervisionRequired = Boolean(
    requiresMedAdjustment ||
    reviewRequiredFlag ||
    riskLevel === 'high_risk_supervised' ||
    decisionCategory === 'clinical_review_required' ||
    safetyResults.some(r => r.decision === 'CLINICAL_REVIEW_REQUIRED')
  );

  const eligibility: FastingSafetyEligibility = {
    is_eligible_for_fasting: isEligible,
    max_allowable_fasting_hours: maxHours,
    contraindication_reasons_en: reasons_en,
    contraindication_reasons_bn: reasons_bn,
    requires_medication_rescheduling: requiresMedAdjustment,
    glucose_monitoring_mandated: glucoseMonitoring,
    medical_supervision_required: medicalSupervisionRequired,
    requires_clinical_review: reviewRequiredFlag || decisionCategory === 'clinical_review_required',
    risk_level: riskLevel,
    decision_category: decisionCategory,
    monitoring_cadence_en: monitoringCadenceEn,
    monitoring_cadence_bn: monitoringCadenceBn,
    stop_criteria_en: stopCriteriaEn,
    stop_criteria_bn: stopCriteriaBn,
    cycle_phase_note_en: cyclePhaseNoteEn,
    cycle_phase_note_bn: cyclePhaseNoteBn
  };

  return { eligibility, safetyResults };
}
