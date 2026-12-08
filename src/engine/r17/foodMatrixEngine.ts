/**
 * SHUDDHO Phase R17 — U39: Food Matrix Intelligence Engine
 * Evaluates qualitative food form, processing, fiber matrix, cooking/preparation,
 * edible portion, antinutrient qualifiers, and GI tolerance using existing canonical
 * foods.json and recipe intelligence. Never fabricates quantitative phytate/oxalate/RS
 * values and never alters measured FCTB nutrient composition.
 */

import foodsData from '../../data/foods.json';
import matrixRegistryData from '../../data/r17/foodMatrixRegistry.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type {
  R17FoodFormClassification,
  R17FoodMatrixProfile,
  R17MealMatrixEvaluation,
} from '../../types/r17NutrientIntelligence';

const MATRIX_REGISTRY = new Map(
  (matrixRegistryData as any[]).map(entry => [entry.food_id as string, entry])
);

export function getCanonicalFoodDatabaseStats(foods: FoodItem[] = foodsData as unknown as FoodItem[]) {
  const internationalCount = foods.filter(
    f => String(f.id).startsWith('f_intl_') || String(f.id).startsWith('f_usda_')
  ).length;
  const baselineCount = foods.length - internationalCount;
  return {
    total_foods: foods.length,
    baseline_bangladesh_foods: baselineCount,
    international_foods: internationalCount,
  };
}

export function evaluateFoodMatrixProfile(food: FoodItem): R17FoodMatrixProfile {
  const curated = MATRIX_REGISTRY.get(food.id);
  const nameLower = `${food.name_en} ${food.name_bn}`.toLowerCase();
  const tags = (food.tags || []).map(t => t.toLowerCase());
  const cat = (food.category || '').toLowerCase();

  if (curated) {
    return {
      food_id: food.id,
      food_name_en: food.name_en,
      food_name_bn: food.name_bn,
      whole_food_structure: curated.whole_food_structure,
      raw_vs_cooked_identity: curated.raw_vs_cooked_identity,
      processing_level: curated.processing_level,
      particle_size: curated.particle_size,
      physical_state: curated.physical_state,
      fiber_characteristics: curated.fiber_characteristics,
      preparation_notes_en: food.prep_note_en ? [food.prep_note_en] : [],
      preparation_notes_bn: food.prep_note_bn ? [food.prep_note_bn] : [],
      edible_portion_ratio: typeof food.edible_portion_factor === 'number' && Number.isFinite(food.edible_portion_factor) ? food.edible_portion_factor : null,
      relevant_antinutrient_qualifiers: curated.antinutrient_qualifiers || [],
      bioavailability_context_en: curated.bioavailability_context_en,
      bioavailability_context_bn: curated.bioavailability_context_bn,
      gi_tolerance_flags: curated.gi_tolerance_flags || [],
      cultural_suitability: curated.cultural_suitability,
      matrix_data_status: 'qualitative_verified',
      source_provenance: 'r17_curated_food_matrix_registry',
    };
  }

  // Deterministic qualitative derivation from canonical FoodItem metadata without inventing numeric values
  const isJuiceOrBeverage = cat === 'beverage' || /juice|sherbet|sharbat|milk|tea|coffee|water/i.test(nameLower);
  const isOilOrFat = cat === 'fat_oil' || /oil|ghee|butter/i.test(nameLower);
  const isRefinedGrain = /white rice|polished|maida|suji|semolina|biscuit|bread|noodle|sugar/i.test(nameLower);
  const isWholePlant = ['vegetable', 'fruit', 'pulse', 'nut_seed', 'spice'].includes(cat);
  const isFermented = /curd|yogurt|doi|fermented/i.test(nameLower) || tags.some(t => t.includes('ferment'));

  let structure: R17FoodFormClassification = 'unknown_form';
  let processing: R17FoodMatrixProfile['processing_level'] = 'unknown';
  let particle: R17FoodMatrixProfile['particle_size'] = 'unknown';
  let physicalState: R17FoodMatrixProfile['physical_state'] = 'solid';
  let fiberChar: R17FoodMatrixProfile['fiber_characteristics'] = 'unknown';

  if (isJuiceOrBeverage) {
    structure = 'liquid_or_juice_extracted';
    processing = /milk|water/i.test(nameLower) ? 'unprocessed_whole' : 'ultra_processed_or_extracted';
    particle = 'fine_milled_liquid';
    physicalState = 'liquid';
    fiberChar = 'depleted_or_removed';
  } else if (isOilOrFat) {
    structure = 'concentrated_fat_or_oil';
    processing = 'ultra_processed_or_extracted';
    particle = 'fine_milled_liquid';
    physicalState = 'liquid';
    fiberChar = 'none_applicable';
  } else if (isFermented) {
    structure = 'fermented_or_cultured';
    processing = 'culinary_prepared';
    particle = 'fine_milled_liquid';
    physicalState = 'semi_solid';
    fiberChar = 'none_applicable';
  } else if (isRefinedGrain) {
    structure = 'finely_milled_or_refined';
    processing = 'refined_milled';
    particle = 'fine_milled_liquid';
    fiberChar = 'depleted_or_removed';
  } else if (isWholePlant) {
    structure = 'whole_intact_food';
    processing = cat === 'fruit' || cat === 'nut_seed' ? 'unprocessed_whole' : 'culinary_prepared';
    particle = 'intact_coarse';
    fiberChar = 'intact_soluble_insoluble';
  } else if (['fish', 'meat', 'egg', 'dairy'].includes(cat)) {
    structure = 'minimally_processed_cooked';
    processing = 'culinary_prepared';
    particle = 'intact_coarse';
    fiberChar = 'none_applicable';
  }

  const antinutrients: string[] = [];
  if (tags.includes('high_oxalate')) antinutrients.push('high_oxalate_qualitative');
  if (tags.includes('phytate_soak_needed')) antinutrients.push('phytate_soak_recommended_qualitative');
  if (tags.includes('goitrogen_raw')) antinutrients.push('goitrogen_raw_cook_recommended');

  const giFlags: string[] = [];
  if (tags.includes('high_fodmap')) giFlags.push('high_fodmap');
  if (tags.includes('low_fodmap')) giFlags.push('low_fodmap');
  if (tags.includes('gut_healing')) giFlags.push('gut_supportive');

  const hasSufficientMetadata = structure !== 'unknown_form';

  return {
    food_id: food.id,
    food_name_en: food.name_en,
    food_name_bn: food.name_bn,
    whole_food_structure: structure,
    raw_vs_cooked_identity:
      cat === 'fruit' ? 'raw_edible' : ['fish', 'meat', 'pulse', 'grain'].includes(cat) ? 'cooked_required' : 'either',
    processing_level: processing,
    particle_size: particle,
    physical_state: physicalState,
    fiber_characteristics: fiberChar,
    preparation_notes_en: food.prep_note_en ? [food.prep_note_en] : [],
    preparation_notes_bn: food.prep_note_bn ? [food.prep_note_bn] : [],
    edible_portion_ratio: typeof food.edible_portion_factor === 'number' && Number.isFinite(food.edible_portion_factor) ? food.edible_portion_factor : null,
    relevant_antinutrient_qualifiers: antinutrients,
    bioavailability_context_en: isJuiceOrBeverage
      ? 'Liquid/extracted form bypasses intact mastication and plant fiber matrix.'
      : isRefinedGrain
        ? 'Refined grain matrix digests more rapidly than intact whole-grain counterparts.'
        : hasSufficientMetadata
          ? 'Qualitative matrix derived from canonical FCTB food group & preparation metadata.'
          : 'Matrix metadata unavailable; preserved explicitly as missing without fabricating analytical values.',
    bioavailability_context_bn: isJuiceOrBeverage
      ? 'তরল বা রস আকারে ফাইবার ম্যাট্রিক্স না থাকায় দ্রুত শোষিত হয়।'
      : isRefinedGrain
        ? 'রিফাইন্ড শস্যের ফাইবার ম্যাট্রিক্স কম থাকে।'
        : hasSufficientMetadata
          ? 'ক্যানোনিক্যাল খাদ্য তথ্য ও প্রস্তুতি নির্দেশনা অনুযায়ী গুণগত ম্যাট্রিক্স।'
          : 'ম্যাট্রিক্সের বিস্তারিত তথ্য অজানা; অনুমানভিত্তিক মান যোগ করা হয়নি।',
    gi_tolerance_flags: giFlags,
    cultural_suitability: (/^(f_intl_|f_usda_)/.test(String(food.id))) ? 'imported_available' : 'bangladesh_staple',
    matrix_data_status: hasSufficientMetadata ? 'partial_metadata' : 'missing_matrix_metadata',
    source_provenance: hasSufficientMetadata ? 'canonical_fctb_metadata_derived' : 'missing_matrix_metadata',
  };
}

export function evaluateWeeklyPlanFoodMatrix(params: {
  patient: PatientProfile;
  weeklyDietPlan?: WeeklyDietPlan | null;
  foods?: FoodItem[];
}): R17MealMatrixEvaluation[] {
  const { patient, weeklyDietPlan, foods = foodsData as unknown as FoodItem[] } = params;
  if (!weeklyDietPlan) return [];

  const foodMap = new Map(foods.map(f => [f.id, f]));
  const hasIBS = (patient.selected_conditions || []).some(c => /ibs|gut_dysbiosis/i.test(c));
  const evaluations: R17MealMatrixEvaluation[] = [];

  for (const day of weeklyDietPlan.days || []) {
    for (const meal of day.meals || []) {
      const itemProfiles: R17MealMatrixEvaluation['item_profiles'] = [];
      const comboEn: string[] = [];
      const comboBn: string[] = [];
      const giEn: string[] = [];
      const giBn: string[] = [];

      let hasVitaminCRich = false;
      let hasPlantIron = false;
      let hasRefinedOrLiquid = false;

      for (const item of meal.items || []) {
        const food = foodMap.get(item.food_id);
        const profile: R17FoodMatrixProfile = food
          ? evaluateFoodMatrixProfile(food)
          : {
              food_id: item.food_id,
              food_name_en: item.food_name_en,
              food_name_bn: item.food_name_bn,
              whole_food_structure: 'unknown_form',
              raw_vs_cooked_identity: 'unknown',
              processing_level: 'unknown',
              particle_size: 'unknown',
              physical_state: 'solid',
              fiber_characteristics: 'unknown',
              preparation_notes_en: [],
              preparation_notes_bn: [],
              edible_portion_ratio: null,
              relevant_antinutrient_qualifiers: [],
              bioavailability_context_en: 'Food ID missing from canonical database; matrix metadata unknown.',
              bioavailability_context_bn: 'মূল ডাটাবেসে খাদ্য আইডি না থাকায় ম্যাট্রিক্স তথ্য অজানা।',
              gi_tolerance_flags: [],
              cultural_suitability: 'clinical_specialty',
              matrix_data_status: 'missing_matrix_metadata',
              source_provenance: 'missing_food_record',
            };

        itemProfiles.push({
          item_id: item.id,
          food_id: item.food_id,
          raw_weight_g: item.raw_weight_g,
          profile,
        });

        if (food && (food.micronutrients?.vitamin_c_mg ?? 0) >= 15) hasVitaminCRich = true;
        if (food && ['pulse', 'vegetable'].includes(food.category) && (food.micronutrients?.iron_mg ?? 0) >= 1.5) hasPlantIron = true;
        if (profile.whole_food_structure === 'liquid_or_juice_extracted' || profile.whole_food_structure === 'finely_milled_or_refined') {
          hasRefinedOrLiquid = true;
        }
        if (hasIBS && profile.gi_tolerance_flags.includes('high_fodmap')) {
          giEn.push(`${profile.food_name_en}: high-FODMAP tolerance caution; monitor symptom response.`);
          giBn.push(`${profile.food_name_bn}: উচ্চ ফডম্যাপ সতর্কতা; হজম সহনশীলতা পর্যবেক্ষণ করুন।`);
        }
      }

      if (hasPlantIron && hasVitaminCRich) {
        comboEn.push('Supportive combination: vitamin C source co-present with plant non-heme iron meal.');
        comboBn.push('সহায়ক সমন্বয়: উদ্ভিজ্জ আয়রনের সাথে ভিটামিন সি যুক্ত খাবার রয়েছে।');
      }
      if (hasRefinedOrLiquid && (patient.selected_conditions || []).some(c => /t2d|diabetes|pcos/i.test(c))) {
        comboEn.push('Matrix note: refined or liquid item present; intact fiber/protein co-pairing moderates glycemic rate.');
        comboBn.push('ম্যাট্রিক্স নোট: রিফাইন্ড বা তরল উপাদান রয়েছে; ফাইবার/প্রোটিন যুক্ত খাবার গ্লুকোজ নিয়ন্ত্রণকে সহায়তা করে।');
      }

      evaluations.push({
        day_number: day.day_number,
        meal_id: meal.id,
        meal_slot: meal.title_en,
        item_profiles: itemProfiles,
        combination_observations_en: comboEn,
        combination_observations_bn: comboBn,
        gi_tolerance_alerts_en: giEn,
        gi_tolerance_alerts_bn: giBn,
      });
    }
  }

  return evaluations;
}
