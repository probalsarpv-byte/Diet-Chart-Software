/**
 * SHUDDHO Phase R17 — U38: Nutrient Interaction Intelligence
 * Extends R5 Drug-Nutrient and R7 Supplement Intelligence without replacing them,
 * separating food-based intake from concentrated supplements and preventing
 * theoretical interactions from causing unwarranted food exclusions.
 */

import interactionRegistryData from '../../data/r17/nutrientInteractionRegistry.json';
import type { FoodItem, PatientProfile, WeeklyDietPlan } from '../../types';
import type { R5MedicationRecord } from '../../types/r5Systems';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type {
  R17DetectedInteraction,
  R17InteractionRegistryEntry,
} from '../../types/r17NutrientIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { calculateR7SupplementExposure, extractItemIngredients } from '../r7/supplementIntelligence';

const INTERACTION_REGISTRY = interactionRegistryData as R17InteractionRegistryEntry[];

export function getR17InteractionRegistry(): R17InteractionRegistryEntry[] {
  return INTERACTION_REGISTRY;
}

export function evaluateNutrientInteractions(params: {
  patient: PatientProfile;
  foods?: FoodItem[];
  medications?: R5MedicationRecord[];
  r4Protocol?: R4ProtocolStudioData | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  includeUnverifiedAdvisory?: boolean;
}): R17DetectedInteraction[] {
  const {
    patient,
    medications = [],
    r4Protocol,
    weeklyDietPlan,
    includeUnverifiedAdvisory = true,
  } = params;

  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications);
  const medNames = unifiedMeds.active_records.map(m => (m.generic_name || '').toLowerCase());
  const conds = patient.selected_conditions || [];
  const activeSupps = (r4Protocol?.supplements || []).filter(
    s => s.approval_status !== 'discontinued' && s.approval_status !== 'rejected'
  );
  const suppIngredients = activeSupps.flatMap(s => extractItemIngredients(s).map(ing => (ing.nutrient_name || ing.nutrient_id || '').toLowerCase()));
  const suppExposure = calculateR7SupplementExposure({ supplements: activeSupps, patient });
  const ulExceeded = Object.entries(suppExposure.exposures_by_nutrient).filter(([, b]) => b.exceeds_ul);

  const planFoodText = (weeklyDietPlan?.days || [])
    .flatMap(d => d.meals.flatMap(m => m.items.map(i => `${i.food_name_en} ${i.food_id}`.toLowerCase())))
    .join(' ');

  const detected: R17DetectedInteraction[] = [];
  const addMatch = (id: string, triggeredBy: string[], noteEn: string, noteBn: string, mealSlots?: string[]) => {
    const entry = INTERACTION_REGISTRY.find(r => r.interaction_id === id);
    if (!entry) return;
    if (!entry.evidence_verified && !includeUnverifiedAdvisory) return;
    if (detected.some(d => d.interaction_id === id)) return;
    detected.push({
      ...entry,
      causes_food_exclusion: false,
      // Enforce non-verified safety guard: unverified evidence can never become an actionable restriction
      action_classification: entry.evidence_verified ? entry.action_classification : 'informational',
      triggered_by_patient_entities: triggeredBy,
      meal_slot_context: mealSlots,
      exposure_context_note_en: noteEn,
      exposure_context_note_bn: noteBn,
    });
  };

  // 1. Warfarin + Vitamin K consistency
  if (medNames.some(m => m.includes('warfarin'))) {
    addMatch(
      'INT_R17_WARFARIN_VITK',
      ['medication:warfarin'],
      'Active Warfarin therapy detected; maintain steady daily Vitamin K consistency across diet and supplements.',
      'ওয়ারফারিন চলমান থাকায় প্রতিদিনের ভিটামিন কে মাত্রা স্থিতিশীল রাখুন।'
    );
  }

  // 2. Levothyroxine + food/mineral timing
  if (medNames.some(m => m.includes('levothyroxine'))) {
    addMatch(
      'INT_R17_LEVO_MINERALS',
      ['medication:levothyroxine'],
      'Active Levothyroxine requires spacing from breakfast/coffee (60 min) and Ca/Fe supplements (4h) per R5 timing buffers.',
      'লেভোথাইরক্সিন খালি পেটে নিন এবং খাবার ও মিনারেল সাপ্লিমেন্ট থেকে নির্দিষ্ট ব্যবধান রাখুন।'
    );
  }

  // 3. Metformin + B12 monitoring
  if (medNames.some(m => m.includes('metformin'))) {
    addMatch(
      'INT_R17_METFORMIN_B12',
      ['medication:metformin'],
      'Metformin therapy linked with gradual B12 depletion risk; monitor serum B12 before supplementing.',
      'মেটফরমিন দীর্ঘমেয়াদী ব্যবহারে বি১২ পরীক্ষা ও পর্যবেক্ষণ করুন।'
    );
  }

  // 4. Statin + CoQ10 (explicitly unverified advisory!)
  if (medNames.some(m => /atorvastatin|rosuvastatin|simvastatin|pravastatin|statin/i.test(m))) {
    addMatch(
      'INT_R17_STATIN_COQ10_EXPLORATORY',
      ['medication:statin'],
      'Unverified routine clinical evidence: informational note only, no mandatory supplement or food restriction.',
      'অনিশ্চিত প্রমাণ: শুধুমাত্র তথ্যগত নোট, বাধ্যতামূলক সাপ্লিমেন্ট নয়।'
    );
  }

  // 5. Non-heme iron + Vitamin C & Polyphenol timing (for anemia, pregnancy, or iron supplement/plan)
  const hasAnemiaOrPreg =
    conds.some(c => /anemia/i.test(c)) ||
    patient.population_group === 'pregnancy' ||
    suppIngredients.some(i => i.includes('iron'));
  if (hasAnemiaOrPreg) {
    addMatch(
      'INT_R17_FE_VITC',
      ['condition:iron_support'],
      'Pair plant-iron meals (lentils, greens) with vitamin C whole foods within the same meal without altering FCTB nutrient totals.',
      'উদ্ভিজ্জ আয়রনসমৃদ্ধ খাবারের সাথে একই বেলায় লেবু বা আমলকীর মতো ভিটামিন সি রাখুন।',
      ['lunch', 'dinner']
    );
    if (planFoodText.includes('tea') || planFoodText.includes('coffee') || activeSupps.length > 0) {
      addMatch(
        'INT_R17_FE_POLYPHENOL',
        ['meal:tea_coffee_polyphenol'],
        'Separate tea or coffee from iron-rich meals/supplements rather than banning beverages completely.',
        'চা বা কফি সম্পূর্ণ বাদ না দিয়ে আয়রনযুক্ত খাবার/সাপ্লিমেন্ট থেকে আলাদা সময়ে নিন।'
      );
    }
  }

  // 6. Calcium + Iron concentrated supplement spacing
  const hasCaSupp = suppIngredients.some(i => i.includes('calcium'));
  const hasFeSupp = suppIngredients.some(i => i.includes('iron'));
  if (hasCaSupp && hasFeSupp) {
    addMatch(
      'INT_R17_CA_FE_SUPP',
      ['supplement:calcium', 'supplement:iron'],
      'Both concentrated calcium and iron supplements are active; stagger dosing times rather than restricting dairy foods.',
      'ক্যালসিয়াম ও আয়রন সাপ্লিমেন্ট একই সাথে না নিয়ে আলাদা সময়ে নিন।'
    );
  }

  // 7. Cumulative mineral UL (concentrated supplement vs food matrix)
  if (ulExceeded.length > 0 || activeSupps.length >= 2) {
    addMatch(
      'INT_R17_CUMULATIVE_MINERAL_UL',
      ulExceeded.length > 0
        ? ulExceeded.map(([n]) => `ul_exceeded:${n}`)
        : ['supplement:multi_product_stack'],
      ulExceeded.length > 0
        ? `Supplemental UL exceeded (${ulExceeded.map(([n, b]) => `${n}: ${b.combined_daily}${b.unit}`).join(', ')}). Concentrated supplements tracked separately from intrinsic dietary food.`
        : 'Multiple active supplements present; monitor cumulative elemental dose separately from whole-food diet.',
      ulExceeded.length > 0
        ? 'একাধিক সাপ্লিমেন্টের মোট মাত্রা নিরাপদ সীমা (UL) অতিক্রম করেছে—চিকিৎসক পর্যালোচনা জরুরি।'
        : 'একাধিক সাপ্লিমেন্ট চলমান; খাদ্য ও সাপ্লিমেন্টের মাত্রা আলাদাভাবে পর্যবেক্ষণ করুন।'
    );
  }

  return detected;
}
