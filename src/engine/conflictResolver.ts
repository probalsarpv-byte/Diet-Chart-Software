import { 
  FoodItem, 
  ClinicalConditionId, 
  TrafficLightResult, 
  EvaluatedFoodItem, 
  EvaluatedReason, 
  MedicineItem,
  RestrictionCategory
} from '../types';
import { DISEASE_RULES } from './diseaseRules';
import { R5NutritionAdjustmentContract } from '../types/r5Systems';
import { foodBelongsToCategory } from './r8/foodFoundation';

function norm(str: string): string {
  return (str || '').toLowerCase().trim();
}

/**
 * Matches an ASCII keyword at word boundaries so substrings like 'egg' do not
 * falsely match 'eggplant', 'rice' inside 'licorice', or 'tea' inside 'steamed'.
 * Bengali/non-ASCII phrases still match via clean substring check.
 */
function matchesFoodKeyword(foodText: string, rawKeyword: string): boolean {
  const kw = norm(rawKeyword);
  if (!kw) return false;
  if (/[^\x00-\x7f]/.test(kw)) {
    return foodText.includes(kw);
  }
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^a-z0-9])${escaped}s?($|[^a-z0-9])`, 'i');
  return pattern.test(foodText);
}

function isMicroSeasoningOrOil(food: FoodItem): boolean {
  return food.category === 'spice_herb' || food.category === 'fat_oil' || food.id === 'f_14_0003' || food.id === 'f_14_0009';
}

/**
 * Deterministic Multi-Disease Conflict Resolver
 * Strict Hierarchy: RED > YELLOW > GREEN
 * 
 * Safety priorities:
 * 1. Confirmed Allergies (category: 'confirmed_allergy', RED, non-overridable)
 * 2. Clinician Direct Exclusions (category: 'clinician_restriction', RED, non-overridable)
 * 3. Drug-Food Hard Interactions (category: 'hard_contraindication', RED, non-overridable)
 * 4. Clinical Condition Contraindications (category: 'hard_contraindication', RED)
 * 5. Conditional Evidence / Precautions (category: 'evidence_conditional', YELLOW)
 * 6. Phase-Specific Restrictions (category: 'phase_specific', YELLOW or RED)
 * 7. Safe Baseline Whole Nutrition (category: 'preference', GREEN)
 */
export function resolveConflicts(
  foods: FoodItem[],
  conditions: ClinicalConditionId[],
  activeMedicines: MedicineItem[] = [],
  patientAllergies: string[] = [],
  clinicianDisallowedFoods: string[] = [],
  clinicianDisallowedTags: string[] = [],
  currentPhase: 1 | 2 | 3 | 4 = 1,
  r5NutritionContract?: R5NutritionAdjustmentContract,
  patientLabs?: Record<string, any>
): TrafficLightResult {
  const result: TrafficLightResult = {
    green: [],
    yellow: [],
    red: []
  };

  const selectedRules = conditions
    .map(c => DISEASE_RULES[c])
    .filter(Boolean);

  const normalizedAllergies = patientAllergies.map(norm).filter(Boolean);
  const normalizedClinicianFoods = clinicianDisallowedFoods.map(norm).filter(Boolean);
  const normalizedClinicianTags = clinicianDisallowedTags.map(norm).filter(Boolean);

  // Check objective lab thresholds for renal and electrolyte safety (Checkpoint D: support both canonical potassium/reported_egfr and legacy aliases, reject negative/NaN, and honor R5 contract lab_safety_context)
  const rawSerumK =
    r5NutritionContract?.lab_safety_context?.serum_potassium_mmol_l ??
    patientLabs?.potassium ??
    patientLabs?.serum_potassium;
  const parsedSerumK =
    typeof rawSerumK === 'number'
      ? rawSerumK
      : rawSerumK !== undefined && rawSerumK !== null && rawSerumK !== ''
      ? parseFloat(rawSerumK)
      : undefined;
  const serumK =
    parsedSerumK !== undefined && Number.isFinite(parsedSerumK) && parsedSerumK >= 0
      ? parsedSerumK
      : undefined;

  const rawEgfr =
    r5NutritionContract?.lab_safety_context?.reported_egfr_ml_min ??
    r5NutritionContract?.lab_safety_context?.calculated_egfr_ml_min ??
    patientLabs?.reported_egfr ??
    patientLabs?.egfr;
  const parsedEgfr =
    typeof rawEgfr === 'number'
      ? rawEgfr
      : rawEgfr !== undefined && rawEgfr !== null && rawEgfr !== ''
      ? parseFloat(rawEgfr)
      : undefined;
  const egfr =
    parsedEgfr !== undefined && Number.isFinite(parsedEgfr) && parsedEgfr > 0
      ? parsedEgfr
      : undefined;

  // Clinician confirmed strict limit:
  const confirmedPotassiumLimit = r5NutritionContract?.nutrient_constraints?.potassium_mg_max;
  const confirmedPhosphorusLimit = r5NutritionContract?.nutrient_constraints?.phosphorus_mg_max;
  const confirmedSodiumLimit = r5NutritionContract?.nutrient_constraints?.sodium_mg_max;
  const hasStrictClinicianLimit = Boolean(confirmedPotassiumLimit && confirmedPotassiumLimit < 2000);
  const isHypokalemic = serumK !== undefined && serumK < 3.5 && !hasStrictClinicianLimit;

  const rawSerumP = patientLabs?.phosphorus ?? patientLabs?.serum_phosphorus;
  const parsedSerumP =
    typeof rawSerumP === 'number'
      ? rawSerumP
      : rawSerumP !== undefined && rawSerumP !== null && rawSerumP !== ''
      ? parseFloat(rawSerumP)
      : undefined;
  const serumP =
    parsedSerumP !== undefined && Number.isFinite(parsedSerumP) && parsedSerumP > 0
      ? parsedSerumP
      : undefined;

  const hasCkdCondition = conditions.includes('ckd_stage_1_3b') || (egfr !== undefined && egfr < 45);
  const isPhosphorusMonitorActive =
    hasCkdCondition ||
    Boolean(confirmedPhosphorusLimit && confirmedPhosphorusLimit <= 1000) ||
    Boolean(serumP !== undefined && serumP > 4.5);

  const reconciledIngs = (r5NutritionContract?.reconciled_medications?.decomposed_ingredients || []).map(norm);
  const hasWarfarinTherapy =
    reconciledIngs.some(g => g.includes('warfarin')) ||
    activeMedicines.some(m => norm(m.generic_name).includes('warfarin') || m.id === 'med_warfarin');
  const hasIrreversibleMAOI =
    reconciledIngs.some(g => ['tranylcypromine', 'phenelzine', 'isocarboxazid', 'selegiline'].some(k => g.includes(k))) ||
    activeMedicines.some(m => ['tranylcypromine', 'phenelzine', 'isocarboxazid', 'selegiline'].some(k => norm(m.generic_name).includes(k)));
  const hasLithiumTherapy =
    reconciledIngs.some(g => g.includes('lithium')) ||
    activeMedicines.some(m => norm(m.generic_name).includes('lithium'));

  const isSodiumMonitorActive =
    !hasLithiumTherapy &&
    (conditions.includes('hypertension_ckd') ||
      conditions.includes('ckd_stage_1_3b') ||
      Boolean(confirmedSodiumLimit && confirmedSodiumLimit <= 2300));

  // Severe emergency hyperkalemia (K >= 6.0 mEq/L) or explicit confirmed clinician restriction:
  const isSevereHyperkalemiaContraindicated = (serumK !== undefined && serumK >= 6.0) || hasStrictClinicianLimit;

  // Mild to moderate elevation (5.0 <= K < 6.0) or advanced CKD (eGFR < 30 with borderline/unmonitored K):
  // Triggers PORTION_REVIEW_REQUIRED / CLINICAL_REVIEW_REQUIRED (YELLOW), NOT blanket un-overridable RED!
  const isPotassiumPortionReviewRequired = !isHypokalemic && !isSevereHyperkalemiaContraindicated && (
    (serumK !== undefined && serumK >= 5.0 && serumK < 6.0) ||
    (egfr !== undefined && egfr > 0 && egfr < 30 && (serumK === undefined || serumK >= 4.8)) ||
    (Boolean(confirmedPotassiumLimit) && (confirmedPotassiumLimit || 9999) < 2500)
  );

  for (const food of foods) {
    const reasons: EvaluatedReason[] = [];
    const foodText = `${norm(food.name_en)} ${norm(food.name_bn)} ${norm(food.category)}`;

    // 0. R5 Absolute Contraindications Check (Hard Clinical Intelligence Stops)
    if (r5NutritionContract?.absolute_contraindications) {
      for (const contra of r5NutritionContract.absolute_contraindications) {
        const matchesId = contra.food_id && (food.id === contra.food_id || food.code === contra.food_id);
        const matchesName = contra.food_name_bn && (foodText.includes(norm(contra.food_name_bn)) || (contra.food_name_en && foodText.includes(norm(contra.food_name_en))));
        if (matchesId || matchesName) {
          reasons.push({
            conditionId: 'R5_CONTRAINDICATION',
            conditionNameBn: 'ক্লিনিক্যাল ইন্টেলিজেন্স নিষেধাজ্ঞা',
            conditionNameEn: 'Clinical Intelligence Contraindication',
            status: 'RED',
            category: 'hard_contraindication',
            provenance: 'R5 Systems & Multimorbidity Intelligence',
            isOverridable: false,
            note_bn: contra.reason_bn,
            note_en: contra.reason_en || contra.reason_bn
          });
        }
      }
    }

    // 0b. Objective Lab-Gated Hyperkalemia, Phosphorus, Sodium & Lipid Quantitative Safety Checks
    const potassiumMg = food.micronutrients?.potassium_mg;
    const phosphorusMg = food.micronutrients?.phosphorus_mg;
    const sodiumMg = food.micronutrients?.sodium_mg;
    const vitaminKMcg = food.micronutrients?.vitamin_k_mcg;
    const satFatG = food.per_100g?.saturated_fat_g;

    const isHighPotassiumFood =
      food.tags.includes('high_potassium') ||
      (typeof potassiumMg === 'number' && potassiumMg >= 350 && !isMicroSeasoningOrOil(food));

    if (isHighPotassiumFood && !isHypokalemic) {
      if (serumK !== undefined && serumK >= 6.0) {
        reasons.push({
          conditionId: 'URGENT_CLINICAL_ASSESSMENT_REQUIRED',
          conditionNameBn: 'জরুরি ক্লিনিক্যাল মূল্যায়ন প্রয়োজন (মারাত্মক হাইপারক্যালেমিয়া)',
          conditionNameEn: 'Urgent Clinical Assessment Required (Severe Hyperkalemia)',
          status: 'RED',
          category: 'hard_contraindication',
          provenance: 'Clinical Laboratory Biomarker Integration (Serum K+ >= 6.0 mEq/L)',
          isOverridable: false,
          note_bn: 'মারাত্মক উচ্চ পটাশিয়াম (>= ৬.০ mEq/L); জীবনঘাতী কার্ডিয়াক অ্যারিথমিয়ার জরুরি ঝুঁকি বিদ্যমান। শুধু ডায়েট নয়, অবিলম্বে চিকিৎসকের প্রত্যক্ষ মূল্যায়ন ও পর্যবেক্ষণ প্রয়োজন।',
          note_en: 'Severe documented hyperkalemia (K+ >= 6.0 mEq/L); acute electrophysiological arrhythmia emergency. Urgent medical evaluation required before release of nutrition prescription.'
        });
      } else if (hasStrictClinicianLimit) {
        reasons.push({
          conditionId: 'HYPERKALEMIA_SAFETY',
          conditionNameBn: 'চিকিৎসক-অনুমোদিত পটাশিয়াম সিলিং',
          conditionNameEn: 'Clinician-Confirmed Potassium Limit',
          status: 'RED',
          category: 'hard_contraindication',
          provenance: 'Prescribed Clinical Potassium Ceiling (< 2000 mg/day)',
          isOverridable: false,
          note_bn: 'চিকিৎসক কর্তৃক অনুমোদিত কঠোর পটাশিয়াম সীমাবদ্ধতা; উচ্চ পটাশিয়ামযুক্ত এই খাবারটি বর্জনীয়।',
          note_en: 'Clinician-confirmed strict potassium ceiling (< 2000 mg/day); high potassium food restricted per medical order.'
        });
      } else if (isPotassiumPortionReviewRequired) {
        reasons.push({
          conditionId: 'POTASSIUM_REVIEW',
          conditionNameBn: 'পটাশিয়াম সতর্কতা (পরিমাপ ও রন্ধন পর্যালোচনা প্রয়োজন)',
          conditionNameEn: 'Potassium Precaution (Portion & Preparation Review Required)',
          status: 'YELLOW',
          category: 'evidence_conditional',
          provenance: 'Renal / Potassium Laboratory Assessment (Borderline K+ or eGFR < 30)',
          isOverridable: true,
          note_bn: 'রক্তে পটাশিয়াম কিছুটা বৃদ্ধি বা কিডনির ফিল্ট্রেশন কম। শাকসবজি কুচিয়ে গরম পানিতে ভিজিয়ে সিদ্ধ করে পানি ফেলে পরিমিত গ্রহণ করা যাবে; চিকিৎসকের নির্দেশ ব্যতিরেকে সম্পূর্ণ বর্জন নয়।',
          note_en: 'Borderline elevated serum K+ or reduced eGFR. Portion moderation and culinary leaching/boiling methods advised; requires individualized clinician portion guidance rather than blanket prohibition.'
        });
      }
    }

    if (isPhosphorusMonitorActive && typeof phosphorusMg === 'number' && !isMicroSeasoningOrOil(food)) {
      if (food.tags.includes('inorganic_phosphate_additive')) {
        reasons.push({
          conditionId: 'PHOSPHORUS_SAFETY',
          conditionNameBn: 'অজৈব ফসফেট অ্যাডিটিভ নিষিদ্ধ (কিডনি সুরক্ষা)',
          conditionNameEn: 'Inorganic Phosphate Additive Contraindicated',
          status: 'RED',
          category: 'hard_contraindication',
          provenance: 'KDIGO CKD Bone-Mineral Safety',
          isOverridable: false,
          note_bn: `অতিরিক্ত শোষণযোগ্য অজৈব ফসফেট (${phosphorusMg} মিগ্রা/১০০ গ্রাম); কিডনি রোগে বর্জনীয়।`,
          note_en: `High bioavailable inorganic phosphate additive (${phosphorusMg} mg/100g); contraindicated in CKD.`
        });
      } else if (phosphorusMg >= 280) {
        reasons.push({
          conditionId: 'PHOSPHORUS_REVIEW',
          conditionNameBn: 'উচ্চ ফসফরাস সতর্কতা (কিডনি ও হাড় সুরক্ষা)',
          conditionNameEn: 'High Phosphorus Precaution (CKD Portion Review)',
          status: 'YELLOW',
          category: 'evidence_conditional',
          provenance: 'Quantitative FCTB/USDA Phosphorus Profile (>= 280 mg/100g)',
          isOverridable: true,
          note_bn: `প্রতি ১০০ গ্রামে ${phosphorusMg} মিগ্রা ফসফরাস রয়েছে; কিডনি রোগ বা উচ্চ সিরাম ফসফরাসে পরিমাণ সীমিত রাখুন।`,
          note_en: `Contains ${phosphorusMg} mg phosphorus/100g; limit serving portion in CKD or elevated serum phosphorus.`
        });
      }
    }

    if (isSodiumMonitorActive && typeof sodiumMg === 'number' && !food.tags.includes('high_sodium_processed')) {
      if (sodiumMg >= 1500) {
        reasons.push({
          conditionId: 'HIGH_SODIUM_SAFETY',
          conditionNameBn: 'অত্যধিক সোডিয়াম সতর্কতা',
          conditionNameEn: 'Excessive Sodium Contraindication',
          status: 'RED',
          category: 'hard_contraindication',
          provenance: 'Quantitative Sodium Ceiling (Cardiorenal)',
          isOverridable: false,
          note_bn: `অত্যন্ত উচ্চ সোডিয়াম (${sodiumMg} মিগ্রা/১০০ গ্রাম); উচ্চ রক্তচাপ ও কিডনি রোগে বর্জনীয়।`,
          note_en: `Very high sodium density (${sodiumMg} mg/100g); restricted in hypertension/CKD.`
        });
      } else if (sodiumMg >= 400 && !isMicroSeasoningOrOil(food)) {
        reasons.push({
          conditionId: 'SODIUM_REVIEW',
          conditionNameBn: 'মধ্যম-উচ্চ সোডিয়াম সতর্কতা',
          conditionNameEn: 'Moderate-High Sodium Precaution',
          status: 'YELLOW',
          category: 'evidence_conditional',
          provenance: 'Quantitative Sodium Profile (>= 400 mg/100g)',
          isOverridable: true,
          note_bn: `প্রতি ১০০ গ্রামে ${sodiumMg} মিগ্রা সোডিয়াম রয়েছে; পরিমিত পরিমাণে গ্রহণ করুন।`,
          note_en: `Contains ${sodiumMg} mg sodium/100g; use measured minimal portions.`
        });
      }
    }

    if (
      (conditions.includes('dyslipidemia_atherosclerosis') || conditions.includes('fatty_liver')) &&
      typeof satFatG === 'number' &&
      satFatG >= 20
    ) {
      reasons.push({
        conditionId: 'CARDIOMETABOLIC_SAT_FAT',
        conditionNameBn: 'উচ্চ সম্পৃক্ত চর্বি (Saturated Fat) সতর্কতা',
        conditionNameEn: 'High Saturated Fat Moderation Advisory',
        status: 'YELLOW',
        category: 'evidence_conditional',
        provenance: 'AHA Cardiometabolic Lipid Profile (>= 20g sat fat/100g)',
        isOverridable: true,
        note_bn: `সম্পৃক্ত চর্বির মাত্রা বেশি (${satFatG} গ্রাম/১০০ গ্রাম); অতি স্বল্প পরিমাণে সীমিত রাখুন বা সরিষা/অলিভ অয়েল বেছে নিন।`,
        note_en: `High saturated fat (${satFatG}g/100g); cap strictly to minimal culinary portion or swap with cold-pressed mustard/olive oil.`
      });
    }

    // 0c. R5 Conditional Cautions Check
    if (r5NutritionContract?.conditional_cautions) {
      for (const caution of r5NutritionContract.conditional_cautions) {
        const matchesId = caution.food_id && (food.id === caution.food_id || food.code === caution.food_id);
        const matchesName = caution.food_name_bn && (foodText.includes(norm(caution.food_name_bn)) || (caution.food_name_en && foodText.includes(norm(caution.food_name_en))));
        if (matchesId || matchesName) {
          reasons.push({
            conditionId: 'R5_CAUTION',
            conditionNameBn: 'সতর্কতামূলক পুষ্টি নির্দেশনা',
            conditionNameEn: 'Clinical Nutrition Precaution',
            status: 'YELLOW',
            category: 'evidence_conditional',
            provenance: 'R5 Functional Systems Intelligence',
            isOverridable: true,
            note_bn: caution.guideline_bn,
            note_en: caution.guideline_en || caution.guideline_bn
          });
        }
      }
    }

    // 1. Confirmed Allergies Check (Highest Safety Priority)
    for (const allergy of normalizedAllergies) {
      const allergyMatches = 
        foodText.includes(allergy) || 
        food.tags.some(t => norm(t).includes(allergy)) ||
        (allergy === 'dairy' && (foodBelongsToCategory(food, 'dairy') || foodText.includes('milk') || foodText.includes('দুধ') || foodText.includes('ছানা') || foodText.includes('পনির') || foodText.includes('দই'))) ||
        (allergy === 'gluten' && (food.tags.includes('high_gluten') || foodText.includes('wheat') || foodText.includes('গম') || foodText.includes('ময়দা') || foodText.includes('আটা') || foodText.includes('সুজি'))) ||
        (allergy === 'egg' && (foodText.includes('egg') || foodText.includes('ডিম'))) ||
        (allergy === 'peanut' && (foodText.includes('peanut') || foodText.includes('চীনাবাদাম'))) ||
        (allergy === 'shrimp' && (foodText.includes('shrimp') || foodText.includes('prawn') || foodText.includes('চিংড়ি'))) ||
        (allergy === 'soy' && (foodText.includes('soy') || foodText.includes('সয়াবিন')));

      if (allergyMatches) {
        reasons.push({
          conditionId: 'ALLERGY',
          conditionNameBn: `নিশ্চিত অ্যালার্জি (${allergy})`,
          conditionNameEn: `Confirmed Allergen (${allergy})`,
          status: 'RED',
          category: 'confirmed_allergy',
          provenance: 'Patient Clinical Intake Profile',
          isOverridable: false,
          note_bn: `রোগীর নিশ্চিত অ্যালার্জি রয়েছে। এই খাদ্য সম্পূর্ণ নিষিদ্ধ।`,
          note_en: `Patient has a documented allergy to this substance. Absolute contraindication.`
        });
      }
    }

    // 2. Clinician Direct Restriction Check
    const isClinicianFoodBlocked = normalizedClinicianFoods.some(dis => 
      food.id === dis || foodText.includes(dis) || (food.code && food.code.toLowerCase() === dis)
    );
    const matchedClinicianTag = normalizedClinicianTags.find(tag => food.tags.includes(tag));

    if (isClinicianFoodBlocked || matchedClinicianTag) {
      reasons.push({
        conditionId: 'CLINICIAN_RULE',
        conditionNameBn: 'চিকিৎসকের সরাসরি নিষেধাজ্ঞা',
        conditionNameEn: 'Clinician Direct Exclusion',
        status: 'RED',
        category: 'clinician_restriction',
        provenance: 'Clinician Individualized Practice Rule',
        isOverridable: false,
        note_bn: `চিকিৎসক ব্যক্তিগত ক্লিনিক্যাল মূল্যায়নের ভিত্তিতে এই খাদ্যটি নিষিদ্ধ করেছেন${matchedClinicianTag ? ` (ট্যাগ: ${matchedClinicianTag})` : ''}।`,
        note_en: `Clinician has specifically restricted this item based on individual clinical evaluation${matchedClinicianTag ? ` (tag: ${matchedClinicianTag})` : ''}.`
      });
    }

    // 3. Drug-Food Interaction Check (Unified CYP3A4, Warfarin Vit-K, MAOI Tyramine & Reconciled Meds)
    const hasExplicitNonCypStatinOnly =
      reconciledIngs.some(g => ['rosuvastatin', 'pravastatin', 'fluvastatin', 'pitavastatin'].some(k => g.includes(k))) &&
      !reconciledIngs.some(g => ['atorvastatin', 'simvastatin', 'lovastatin'].some(k => g.includes(k)));

    if (hasWarfarinTherapy && typeof vitaminKMcg === 'number' && vitaminKMcg >= 80) {
      reasons.push({
        conditionId: 'WARFARIN_VITAMIN_K_CONSISTENCY',
        conditionNameBn: 'ওয়ারফারিন: দৈনিক ভিটামিন কে সমতা রক্ষা প্রয়োজন',
        conditionNameEn: 'Warfarin: Daily Vitamin K Consistency Required',
        status: 'YELLOW',
        category: 'evidence_conditional',
        provenance: 'Anticoagulant Phylloquinone Consistency Rule (Vit K >= 80 mcg/100g)',
        isOverridable: true,
        note_bn: `উচ্চ ভিটামিন কে যুক্ত খাবার (${vitaminKMcg} mcg/১০০ গ্রাম); শাকসবজি হঠাৎ খুব বেশি খাবেন না বা হঠাৎ একেবারে বন্ধ করবেন না — প্রতিদিন স্থির পরিমাপ বজায় রাখুন।`,
        note_en: `High Vitamin K food (${vitaminKMcg} mcg/100g); keep daily intake strictly consistent rather than abrupt surges or total elimination to stabilize INR.`
      });
    }

    if (
      hasIrreversibleMAOI &&
      (food.tags.includes('tyramine_rich') ||
        food.tags.includes('fermented_high') ||
        food.tags.includes('high_histamine') ||
        matchesFoodKeyword(foodText, 'shutki') ||
        matchesFoodKeyword(foodText, 'cheese'))
    ) {
      reasons.push({
        conditionId: 'MAOI_TYRAMINE_CRISIS',
        conditionNameBn: 'এমএওআই ওষুধ: টাইরামিন ও গাঁজানো খাবার নিষিদ্ধ',
        conditionNameEn: 'MAOI Antidepressant: Tyramine / Fermented Food Contraindicated',
        status: 'RED',
        category: 'hard_contraindication',
        provenance: 'Pharmacological Profile: Irreversible MAOI Hypertensive Crisis Prevention',
        isOverridable: false,
        note_bn: 'গাঁজানো, পুরোনো পনির বা শুঁটকি জাতীয় টাইরামিন সমৃদ্ধ খাবার এমএওআই ওষুধের সাথে মারাত্মক রক্তচাপ সংকট ঘটায়।',
        note_en: 'Aged, fermented, or tyramine-rich foods risk acute malignant hypertensive crisis with irreversible MAOIs.'
      });
    }

    for (const med of activeMedicines) {
      const medGenericNorm = norm(med.generic_name);
      const isNonCypStatinRecord =
        (medGenericNorm.includes('rosuvastatin') || medGenericNorm.includes('pravastatin')) &&
        !medGenericNorm.includes('atorvastatin') &&
        !medGenericNorm.includes('simvastatin') &&
        !medGenericNorm.includes('lovastatin');

      for (const inter of (med.food_interactions || [])) {
        const target = norm(inter.food_or_group);
        let matches = false;
        if (target.includes('grapefruit') && (foodText.includes('grapefruit') || foodText.includes('বাতাবি') || foodText.includes('জাম্বুরা'))) {
          if (med.id === 'med_statin' && (hasExplicitNonCypStatinOnly || isNonCypStatinRecord)) {
            matches = false;
          } else if (isNonCypStatinRecord) {
            matches = false;
          } else {
            matches = true;
          }
        } else if (target.includes('alcohol') && matchesFoodKeyword(foodText, 'alcohol')) {
          matches = true;
        } else if (target.includes('potassium') && isHighPotassiumFood && inter.action === 'caution_hyperkalemia' && !isHypokalemic) {
          matches = true;
        } else if (inter.action === 'caution_potassium_depletion' && !hasLithiumTherapy && (food.tags.includes('high_sodium_processed') || matchesFoodKeyword(foodText, 'salt') || matchesFoodKeyword(foodText, 'licorice'))) {
          matches = true;
        } else if (target.includes('sugar') && (food.tags.includes('high_fructose') || food.glycemic_load === 'high')) {
          matches = true;
        }

        if (matches) {
          const isStrict = inter.action.startsWith('strictly');
          reasons.push({
            conditionId: 'DNI_INTERACTION',
            conditionNameBn: `ওষুধের মিথস্ক্রিয়া (${med.generic_name})`,
            conditionNameEn: `Drug-Food Interaction (${med.generic_name})`,
            status: isStrict ? 'RED' : 'YELLOW',
            category: isStrict ? 'hard_contraindication' : 'evidence_conditional',
            provenance: `Pharmacological Profile: ${med.drug_class}`,
            isOverridable: !isStrict,
            note_bn: inter.effect_bn,
            note_en: inter.effect_en
          });
        }
      }
    }

    // 4. Clinical Condition Disease Rules Check
    for (const rule of selectedRules) {
      const effectiveRedTags = hasLithiumTherapy && rule.id === 'hypertension_ckd'
        ? rule.redTags.filter(t => t !== 'high_sodium_processed')
        : rule.redTags;
      const effectiveYellowTags = isHypokalemic && (rule.id === 'hypertension_ckd' || rule.id === 'ckd_stage_1_3b')
        ? rule.yellowTags.filter(t => t !== 'high_potassium')
        : rule.yellowTags;

      const hasRedTag = food.tags.some(t => effectiveRedTags.includes(t));
      const hasRedFood = rule.redFoods?.some(rf => {
        if (norm(rf) === 'soybean' && food.category === 'fat_oil') return false;
        return matchesFoodKeyword(foodText, rf) || food.code === rf;
      });

      if (hasRedTag || hasRedFood) {
        reasons.push({
          conditionId: rule.id,
          conditionNameBn: rule.name_bn,
          conditionNameEn: rule.name_en,
          status: 'RED',
          category: 'hard_contraindication',
          provenance: `Evidence-based Disease Protocol: ${rule.name_en}`,
          isOverridable: false,
          note_bn: `${rule.name_bn}: এই খাদ্যটিতে রোগের জন্য ক্ষতিকর উপাদান (${hasRedTag ? food.tags.filter(t => effectiveRedTags.includes(t)).join(', ') : 'নিষিদ্ধ তালিকা'}) বিদ্যমান।`,
          note_en: `${rule.name_en}: Contraindicated due to clinical risk factors (${hasRedTag ? food.tags.filter(t => effectiveRedTags.includes(t)).join(', ') : 'restricted item'}).`
        });
      } else {
        const hasYellowTag = food.tags.some(t => effectiveYellowTags.includes(t));
        const hasYellowFood = rule.yellowFoods?.some(yf => matchesFoodKeyword(foodText, yf) || food.code === yf);

        if (hasYellowTag || hasYellowFood) {
          let note_bn = `${rule.name_bn}: পরিমিত ও শর্তসাপেক্ষে গ্রহণীয়; অতিরিক্ত খেলে জটিলতা বাড়তে পারে।`;
          let note_en = `${rule.name_en}: Conditional/moderate intake. Monitor glycemic/metabolic tolerance.`;

          if (food.tags.includes('goitrogen_raw') && rule.id === 'hypothyroid') {
            note_bn = `${rule.name_bn}: কাঁচা গ্রহণ নিষিদ্ধ। তবে ভালোভাবে সেদ্ধ বা রান্না করে গ্রহণ করলে নিরাপদ।`;
            note_en = `${rule.name_en}: Avoid consuming raw. Thermally cooked or steamed is safe.`;
          } else if (food.tags.includes('phytate_soak_needed')) {
            note_bn = `${rule.name_bn}: পরিমিত গ্রহণীয়; রান্নার পূর্বে ৮-১২ ঘণ্টা পানিতে ভিজিয়ে রাখা আবশ্যক।`;
            note_en = `${rule.name_en}: Moderate portion; soaking for 8-12 hours is mandatory.`;
          }

          reasons.push({
            conditionId: rule.id,
            conditionNameBn: rule.name_bn,
            conditionNameEn: rule.name_en,
            status: 'YELLOW',
            category: 'evidence_conditional',
            provenance: `Functional Clinical Guidelines: ${rule.name_en}`,
            isOverridable: true,
            note_bn,
            note_en
          });
        } else {
          const hasGreenTag = food.tags.some(t => rule.greenTags.includes(t));
          const hasGreenFood = rule.greenFoods?.some(gf => matchesFoodKeyword(foodText, gf) || food.code === gf);

          if (hasGreenTag || hasGreenFood) {
            reasons.push({
              conditionId: rule.id,
              conditionNameBn: rule.name_bn,
              conditionNameEn: rule.name_en,
              status: 'GREEN',
              category: 'preference',
              provenance: `Therapeutic Food Guideline: ${rule.name_en}`,
              isOverridable: true,
              note_bn: `${rule.name_bn}: থেরাপিউটিকভাবে উপকারী এবং নিরাময় সহায়ক উপাদান সমৃদ্ধ।`,
              note_en: `${rule.name_en}: Therapeutically beneficial and actively encouraged.`
            });
          }
        }
      }
    }

    // 5. Phase-Specific Considerations (Phase 1 Elimination vs Later Phases)
    if (currentPhase === 1) {
      if (food.tags.includes('high_fodmap') && conditions.includes('gut_dysbiosis')) {
        const alreadyFlaggedRed = reasons.some(r => r.category === 'hard_contraindication' && r.status === 'RED');
        if (!alreadyFlaggedRed) {
          reasons.push({
            conditionId: 'PHASE_RULE',
            conditionNameBn: 'ফেজ ১: পরিপাক তন্ত্র পুনরুদ্ধার (Elimination)',
            conditionNameEn: 'Phase 1: Gut Reset / Elimination Protocol',
            status: 'YELLOW',
            category: 'phase_specific',
            provenance: '4-Phase Functional Protocol: Phase 1',
            isOverridable: true,
            note_bn: 'ফেজ ১ এ সাময়িক বাদ রাখা বা ক্ষুদ্রাংশে সীমাবদ্ধ রাখা উত্তম।',
            note_en: 'Recommended to temporarily restrict or strictly limit during initial Phase 1 elimination.'
          });
        }
      }
    }

    // 5b. R18.1 Governance: Newly imported / unreviewed central foods must NOT auto-pass as GREEN without clinician review
    const isVerifiedBaselineRecord =
      food.nutrient_provenance?.baseline_source?.includes('FCTB') ||
      Boolean(food.nutrient_provenance?.baseline_source && !food.nutrient_provenance?.supplemented_source);
    if (
      !isVerifiedBaselineRecord &&
      (food.review_status === 'unreviewed_import' || food.review_status === 'flagged_for_review')
    ) {
      reasons.push({
        conditionId: selectedRules[0]?.id || 't2d_ir',
        conditionNameBn: "ক্লিনিক্যাল রিভিউ প্রয়োজন",
        conditionNameEn: "Requires Clinical Curation Review",
        status: 'YELLOW',
        category: 'evidence_conditional',
        provenance: 'R18.1 Central Food Import Governance',
        isOverridable: true,
        note_bn: "নতুন কেন্দ্রীয় ডাটাবেস থেকে যুক্ত খাবার; রোগী-নির্দিষ্ট ব্যবহারের আগে পুষ্টিবিদের যাচাই প্রয়োজন।",
        note_en: "Newly imported central food record; requires clinician/allergy/renal verification before automatic green clearance."
      });
    }

    // 6. Strictest-Wins Determination: RED > YELLOW > GREEN
    let finalStatus: 'GREEN' | 'YELLOW' | 'RED' = 'GREEN';
    const hasRed = reasons.some(r => r.status === 'RED');
    const hasYellow = reasons.some(r => r.status === 'YELLOW');
    const hasGreen = reasons.some(r => r.status === 'GREEN');

    const isHardBlocked = reasons.some(r => 
      r.status === 'RED' && (r.category === 'confirmed_allergy' || r.category === 'clinician_restriction' || r.category === 'hard_contraindication')
    );

    if (hasRed) {
      finalStatus = 'RED';
    } else if (hasYellow) {
      finalStatus = 'YELLOW';
    } else if (hasGreen) {
      finalStatus = 'GREEN';
    } else {
      // Default baseline: Safe whole food with no active flags
      finalStatus = 'GREEN';
      if (reasons.length === 0) {
        reasons.push({
          conditionId: selectedRules[0]?.id || 't2d_ir',
          conditionNameBn: "সাধারণ পরিমিত পুষ্টি",
          conditionNameEn: "General Whole Nutrition",
          status: 'GREEN',
          category: 'preference',
          provenance: 'Standard Whole Food Baseline',
          isOverridable: true,
          note_bn: "নির্বাচিত স্বাস্থ্য অবস্থার সাথে কোনো সংঘাত নেই; স্বাস্থ্যকর ও নিরাপদ।",
          note_en: "No active clinical contraindication identified; safe whole food."
        });
      }
    }

    const evaluatedFood: EvaluatedFoodItem = {
      ...food,
      traffic_status: finalStatus,
      reasons,
      hard_blocked: isHardBlocked
    };

    if (finalStatus === 'RED') {
      result.red.push(evaluatedFood);
    } else if (finalStatus === 'YELLOW') {
      result.yellow.push(evaluatedFood);
    } else {
      result.green.push(evaluatedFood);
    }
  }

  // Sort logically: most relevant / safe first
  result.green.sort((a, b) => (b.tags?.length || 0) - (a.tags?.length || 0));
  result.yellow.sort((a, b) => b.reasons.length - a.reasons.length);
  result.red.sort((a, b) => b.reasons.length - a.reasons.length);

  return result;
}
