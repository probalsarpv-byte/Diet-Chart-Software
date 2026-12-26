// P2 Clinical Intelligence Engine - Main Entry Point
// Shuddho Functional Nutrition Software

import {
  P2AnalysisResult,
  ClinicalObservation,
  ClinicalHypothesis,
  ClinicalRedFlag,
  ClinicalPriority,
  DomainFinding,
  ClinicalTimelineEvent,
  InterventionGoal,
  ClinicianApprovalRecord,
  DietPlanningContext,
  EvidenceSupportLevel,
  FunctionalDomain,
  PopulationApplicability,
} from './types';
import { PatientProfile } from '../../types';
import { functionalIntakeReview, pregnancySafetyFlag } from './functionalReview';
import { aggregateEvidence } from './evidenceAggregator';
import { inventoryClinicalSources } from './iciDataCoverage';
import { captureICIContext } from './iciAdditionalContext';
import { buildICIClinicalLinks } from './iciClinicalLinkAdapter';
import {ATM_KEY,readATM,temporalReview,validDay} from './iciTimeline';
import {hypothesisEvidenceSnapshot,boundAcceptedIds} from './iciPrescriptionReview';
import {buildICIResponseReview,responseCutoff} from './iciAdaptiveResponse';
import {evidenceUsable,matchesEvidenceTag,unique,linkReviewSources} from './iciEvidenceReview';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import { computeFunctionalMatrix } from './functionalMatrixEngine';
import { generateHypotheses as generateRuleHypotheses } from './hypothesisEngine';
import { CLINICAL_RULES } from './clinicalRuleRegistry';
import { generateLabRecommendations } from './labRecommendationEngine';
import { interpretAyurvedicAssessment } from './ayurvedicInterpretationEngine';
import { analyzeMasanumasikaPregnancy } from './masanumasikaPregnancyAnalysis';
import { analyzeDietaryPattern } from './dietaryPatternAnalysis';
import { analyzeMetabolicHealth, analyzeGutHealth } from './metabolicAndGutEngines';
import { buildClinicalHealthAssessmentReport } from './clinicalReportBuilder';
import { constructP3PlanningContext } from './p3PlanningHandoff';
import { ClinicalAssessment } from '../../types/assessment';
import { buildP2ClinicalObservations, buildFlattenedAnswersForP2 } from '../assessment/p2HandoffAdapter';

// ─── P2 Engine Input ──────────────────────────────────────────────
export interface P2EngineInput {
  /** Existing R10 longitudinal record; historical context only, not current diagnosis. */
  longitudinalRecord?: unknown;
  /** Explicit current consultation review date, not a fabricated historical event date. */
  longitudinalAsOf?: string;
  /** Existing current-scope R4 context; not proof of current supplement intake. */
  protocol?: import('../../types/r4Protocol').R4ProtocolStudioData | null;
  patient: PatientProfile;
  assessment?: ClinicalAssessment;
  observations?: ClinicalObservation[];
  assessmentAnswers?: Record<string, any>;
  previousApprovals?: ClinicianApprovalRecord[];
  isOverallApproved?: boolean;
  approvedByClinicianId?: string;
  approvalTimestamp?: string;
  clinicianNotes?: string;
  analysisInvalidatedAt?: string;
  invalidationReason?: string;
  visitId?: string;
  assessmentId?: string;
}

// ─── Helper: Determine population applicability ───────────────────
function getPatientPopulations(patient: PatientProfile): PopulationApplicability[] {
  const pops: PopulationApplicability[] = ['all'];
  if (patient.age < 12) pops.push('pediatric');
  else if (patient.age < 18) pops.push('adolescent');
  else if (patient.age >= 65) pops.push('geriatric');
  else pops.push('adult');

  if (patient.population_group === 'pregnancy') pops.push('pregnancy');
  if (patient.population_group === 'lactation') pops.push('lactation');
  return pops;
}

function isPediatric(patient: PatientProfile): boolean {
  return patient.age < 12;
}

function isPregnant(patient: PatientProfile): boolean {
  return patient.population_group === 'pregnancy';
}

function observationMatchesTags(obs: ClinicalObservation, tags: string[]): boolean {
  if (!obs.tags) return false;
  return tags.some(tag => obs.tags!.includes(tag));
}

// ─── Domain Finder ────────────────────────────────────────────────
function buildDomainFindings(observations: ClinicalObservation[], _patient: PatientProfile): DomainFinding[] {
  const domainMeta: Record<FunctionalDomain, { name_en: string; name_bn: string }> = {
    assimilation: { name_en: 'Assimilation', name_bn: 'আত্মীকরণ' },
    defense_repair: { name_en: 'Defense & Repair', name_bn: 'প্রতিরক্ষা ও মেরামত' },
    energy: { name_en: 'Energy', name_bn: 'শক্তি' },
    biotransformation: { name_en: 'Biotransformation & Elimination', name_bn: 'জৈব রূপান্তর ও নির্গমন' },
    transport: { name_en: 'Transport', name_bn: 'পরিবহন' },
    communication: { name_en: 'Communication', name_bn: 'যোগাযোগ' },
    structural_integrity: { name_en: 'Structural Integrity', name_bn: 'কাঠামোগত অখণ্ডতা' },
  };

  const domains: FunctionalDomain[] = [
    'assimilation', 'defense_repair', 'energy',
    'biotransformation', 'transport', 'communication', 'structural_integrity',
  ];

  return domains.map(domain => {
    const relevant = observations.filter(o => o.associatedDomains.includes(domain));
    const burden = relevant.length === 0 ? 'none'
      : relevant.length <= 2 ? 'mild'
      : relevant.length <= 4 ? 'moderate'
      : 'significant';

    return {
      domain,
      domainName_en: domainMeta[domain].name_en,
      domainName_bn: domainMeta[domain].name_bn,
      relevantObservations: relevant.map(o => o.id),
      supportingEvidence: relevant.filter(o => o.severity === 'moderate' || o.severity === 'severe').map(o => o.id),
      pertinentNegatives: [],
      missingInformation: [],
      potentialConfounders: [],
      clinicalReviewFlags: [],
      furtherAssessmentSuggestions: [],
      overallBurden: burden as 'none' | 'mild' | 'moderate' | 'significant',
    };
  });
}

// ─── Red Flag Detector ────────────────────────────────────────────
function detectRedFlags(observations: ClinicalObservation[], patient: PatientProfile): ClinicalRedFlag[] {
  const flags: ClinicalRedFlag[] = [];

  const weightLossObs = observations.filter(o =>
    o.tags?.includes('weight_loss') && o.tags?.includes('unintentional')
  );
  if (weightLossObs.length > 0) {
    flags.push({
      id: 'rf_weight_loss_significant',
      title_en: 'Significant Unintentional Weight Loss',
      title_bn: 'উল্লেখযোগ্য অনিচ্ছাকৃত ওজন হ্রাস',
      triggeringObservationIds: weightLossObs.map(o => o.id),
      urgency: 'immediate',
      recommendedAction_en: 'Refer for urgent medical evaluation to rule out malignancy or systemic disease.',
      recommendedAction_bn: 'ম্যালিগন্যান্সি বা পদ্ধতিগত রোগ বাদ দিতে জরুরি চিকিৎসা মূল্যায়নের জন্য রেফার করুন।',
      blocksAutoIntervention: true,
      requiresClinicianReview: true,
    });
  }

  const bleedingObs = observations.filter(o =>
    o.tags?.includes('gi_bleeding') || o.tags?.includes('rectal_bleeding')
  );
  if (bleedingObs.length > 0) {
    flags.push({
      id: 'rf_gi_bleeding',
      title_en: 'Gastrointestinal Bleeding',
      title_bn: 'গ্যাস্ট্রোইন্টেস্টাইনাল রক্তপাত',
      triggeringObservationIds: bleedingObs.map(o => o.id),
      urgency: 'immediate',
      recommendedAction_en: 'Immediate referral to gastroenterology for endoscopic evaluation.',
      recommendedAction_bn: 'এন্ডোস্কোপিক মূল্যায়নের জন্য গ্যাস্ট্রোএন্টেরোলজিতে তাৎক্ষণিক রেফারেল।',
      blocksAutoIntervention: true,
      requiresClinicianReview: true,
    });
  }

  if (patient.population_group === 'oncology' || patient.population_group === 'malnutrition_risk') {
    flags.push({
      id: 'rf_oncology_malnutrition',
      title_en: 'Severe Nutritional Vulnerability / Malnutrition Risk',
      title_bn: 'গুরুতর পুষ্টিগত ঝুঁকি ও ম্যালনিউট্রিশন সতর্কতা',
      triggeringObservationIds: [],
      urgency: 'immediate',
      recommendedAction_en: 'Immediate clinical review for malnutrition and oncological cachexia prevention.',
      recommendedAction_bn: 'ম্যালনিউট্রিশন ও ক্যাশেক্সিয়া প্রতিরোধে তাত্ক্ষণিক ক্লিনিক্যাল পর্যালোচনা।',
      blocksAutoIntervention: true,
      requiresClinicianReview: true,
    });
  }

  // FN07: absolute weight alone is not malnutrition. Review measured growth, weight trend, intake, disease and muscle status.
  const adultBmiReview=!patient.is_age_unentered&&!patient.is_population_unentered&&Number.isFinite(patient.age)&&patient.age>=18&&!isPregnant(patient)&&['adult_standard','geriatric'].includes(patient.population_group)&&Number.isFinite(patient.weight_kg)&&patient.weight_kg>0&&Number.isFinite(patient.height_cm)&&patient.height_cm>0&&patient.weight_kg/Math.pow(patient.height_cm/100,2)<18.5;
  if(adultBmiReview&&!flags.some(f=>f.id==='rf_oncology_malnutrition'))flags.push({id:'rf_low_bmi_review',title_en:'Adult low BMI — nutritional assessment required',title_bn:'প্রাপ্তবয়স্কের কম BMI — পুষ্টি মূল্যায়ন প্রয়োজন',triggeringObservationIds:[],urgency:'urgent',recommendedAction_en:'Review weight trajectory, actual intake, muscle mass, illness and measurement reliability before restrictive nutrition; low BMI alone is not a diagnosis.',recommendedAction_bn:'খাদ্য গ্রহণ, ওজনের পরিবর্তন, পেশি ও রোগের ইতিহাস যাচাই করুন; শুধু BMI দিয়ে রোগ নির্ণয় নয়।',blocksAutoIntervention:true,requiresClinicianReview:true});
  if (isPregnant(patient)) {
    const weightLossInterventionObs = observations.filter(o =>
      o.tags?.includes('weight_loss_intervention')
    );
    if (weightLossInterventionObs.length > 0) {
      flags.push({
        id: 'rf_pregnancy_weight_restriction',
        title_en: 'Weight Loss Intervention Contraindicated in Pregnancy',
        title_bn: 'গর্ভাবস্থায় ওজন কমানোর হস্তক্ষেপ প্রতিবন্ধী',
        triggeringObservationIds: weightLossInterventionObs.map(o => o.id),
        urgency: 'immediate',
        recommendedAction_en: 'Weight loss interventions are contraindicated during pregnancy.',
        recommendedAction_bn: 'গর্ভাবস্থায় ওজন কমানোর হস্তক্ষেপ প্রতিবন্ধী।',
        blocksAutoIntervention: true,
        requiresClinicianReview: true,
      });
    }
  }

  return flags;
}

// ─── Hypothesis Generator ─────────────────────────────────────────
let _hypothesisCounter = 0;
function nextHypId(): string {
  return `hyp_${String(++_hypothesisCounter).padStart(3, '0')}`;
}

function generateHypotheses(
  observations: ClinicalObservation[],
  patient: PatientProfile,
  _redFlags: ClinicalRedFlag[],
): ClinicalHypothesis[] {
  _hypothesisCounter = 0;
  const hypotheses: ClinicalHypothesis[] = [];
  const isPed = isPediatric(patient);
  const isPreg = isPregnant(patient);

  const hasTag = (tag: string) => observations.some(o => o.tags?.includes(tag));
  const obsWithTag = (tag: string) => observations.filter(o => o.tags?.includes(tag));

  // ── GI / Assimilation cluster ──────────────────────────────────
  if (hasTag('bloating') || hasTag('gi_discomfort') || hasTag('constipation') || hasTag('diarrhea')) {
    const supportingObs = observations.filter(o =>
      observationMatchesTags(o, ['bloating', 'gi_discomfort', 'constipation', 'diarrhea', 'gas', 'abdominal_pain'])
    );
    const contradictoryObs = observations.filter(o =>
      observationMatchesTags(o, ['normal_colonoscopy', 'normal_endoscopy'])
    );
    const level: EvidenceSupportLevel = supportingObs.length >= 3 ? 'sufficient'
      : supportingObs.length >= 1 ? 'some' : 'limited';

    hypotheses.push({
      id: nextHypId(),
      cluster: 'gastrointestinal',
      title_en: 'Altered GI Microbiome / Dysbiosis Pattern',
      title_bn: 'পরিবর্তিত গ্যাস্ট্রোইন্টেস্টাইনাল মাইক্রোবায়োম / ডিসবায়োসিস প্যাটার্ন',
      description_en: 'Functional GI symptoms suggest possible disruption of gut microbiome balance.',
      description_bn: 'কার্যকরী গ্যাস্ট্রোইন্টেস্টাইনাল লক্ষণগুলি গাট মাইক্রোবায়োম ভারসাম্যের সম্ভাব্য ব্যাঘাত নির্দেশ করে।',
      biologicalSystems: ['assimilation', 'defense_repair'],
      supportingObservationIds: supportingObs.map(o => o.id),
      contradictoryObservationIds: contradictoryObs.map(o => o.id),
      missingEvidence: ['Stool microbiome analysis', 'H. pylori testing', 'Lactulose breath test'],
      alternativeExplanations: ['Food intolerance', 'Stress-induced motility change'],
      confounders: ['Antibiotic history', 'Recent dietary change'],
      potentialNutritionTargets: ['prebiotic_fiber', 'fermented_foods', 'low_fodmap_trial'],
      requiredInvestigations: ['stool_culture', 'h_pylori_test', 'breath_test_sibo'],
      evidenceSupportLevel: level,
      triggeringRuleIds: ['rule_gi_dysbiosis_01'],
      applicablePopulations: ['all'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  // ── Medication confounding cluster ─────────────────────────────
  const medicationObs = observations.filter(o => o.category === 'medication');
  const giObs = observations.filter(o =>
    observationMatchesTags(o, ['bloating', 'gi_discomfort', 'nausea', 'diarrhea'])
  );
  if (medicationObs.length > 0 && giObs.length > 0) {
    hypotheses.push({
      id: nextHypId(),
      cluster: 'medication_supplement',
      title_en: 'Medication-Associated GI Symptom Pattern',
      title_bn: 'ওষুধ-সম্পর্কিত গ্যাস্ট্রোইন্টেস্টাইনাল লক্ষণ প্যাটার্ন',
      description_en: 'GI symptoms may be temporally associated with current medication. This is an observation of association, not a causal claim.',
      description_bn: 'গ্যাস্ট্রোইন্টেস্টাইনাল লক্ষণগুলি বর্তমান ওষুধের সাথে সময়গতভাবে যুক্ত হতে পারে।',
      biologicalSystems: ['assimilation', 'biotransformation'],
      supportingObservationIds: [...medicationObs, ...giObs].map(o => o.id),
      contradictoryObservationIds: [],
      missingEvidence: ['Temporal relationship documentation', 'Medication dose history'],
      alternativeExplanations: ['Pre-existing GI condition', 'Dietary change'],
      confounders: ['Multiple concurrent medications'],
      potentialNutritionTargets: ['medication_timing_with_food', 'probiotic_support'],
      requiredInvestigations: ['medication_timeline_review'],
      evidenceSupportLevel: 'some',
      triggeringRuleIds: ['rule_medication_gi_01'],
      applicablePopulations: ['all'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  // ── Metabolic cluster ──────────────────────────────────────────
  const metabolicObs = observations.filter(o =>
    observationMatchesTags(o, ['elevated_glucose', 'insulin_resistance', 'central_adiposity', 'high_bmi', 'elevated_hba1c', 'elevated_triglycerides'])
  );
  if (!isPed && metabolicObs.length >= 1) {
    const hasLabEvidence = observations.some(o =>
      observationMatchesTags(o, ['elevated_glucose', 'elevated_hba1c', 'insulin_resistance'])
    );
    const level: EvidenceSupportLevel = metabolicObs.length >= 3 ? 'sufficient'
      : hasLabEvidence ? 'some' : 'limited';

    hypotheses.push({
      id: nextHypId(),
      cluster: 'metabolic',
      title_en: 'Insulin Resistance / Metabolic Dysregulation Pattern',
      title_bn: 'ইনসুলিন রেজিস্ট্যান্স / বিপাকীয় ডিসরেগুলেশন প্যাটার্ন',
      description_en: 'Clustering of metabolic risk markers suggests functional insulin resistance pattern. Not a confirmed diagnosis.',
      description_bn: 'বিপাকীয় ঝুঁকির চিহ্নগুলির ক্লাস্টারিং কার্যকরী ইনসুলিন রেজিস্ট্যান্স প্যাটার্ন নির্দেশ করে।',
      biologicalSystems: ['energy', 'communication', 'transport'],
      supportingObservationIds: metabolicObs.map(o => o.id),
      contradictoryObservationIds: [],
      missingEvidence: hasLabEvidence ? [] : ['Fasting glucose', 'HbA1c', 'Fasting insulin', 'HOMA-IR'],
      alternativeExplanations: ['Stress-induced hyperglycemia', 'Medication effect'],
      confounders: ['Corticosteroid use', 'Sleep deprivation'],
      potentialNutritionTargets: ['low_glycemic_load', 'protein_distribution', 'fiber_adequacy'],
      requiredInvestigations: hasLabEvidence ? ['oral_glucose_tolerance'] : ['fasting_glucose', 'hba1c', 'fasting_insulin'],
      evidenceSupportLevel: level,
      triggeringRuleIds: ['rule_metabolic_ir_01'],
      applicablePopulations: ['adult', 'geriatric'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  // ── Nutritional deficiency cluster ─────────────────────────────
  const fatigueObs = obsWithTag('fatigue');
  if (fatigueObs.length > 0) {
    const hasLabs = observations.some(o => o.category === 'lab');
    const level: EvidenceSupportLevel = hasLabs ? 'some' : 'insufficient';

    hypotheses.push({
      id: nextHypId(),
      cluster: 'nutritional',
      title_en: 'Nutritional Deficiency Pattern (Micronutrient)',
      title_bn: 'পুষ্টির ঘাটতি প্যাটার্ন (মাইক্রোনিউট্রিয়েন্ট)',
      description_en: 'Fatigue may be consistent with micronutrient deficiency. Cannot be confirmed without laboratory assessment.',
      description_bn: 'ক্লান্তি মাইক্রোনিউট্রিয়েন্ট ঘাটতির সাথে সামঞ্জস্যপূর্ণ হতে পারে। পরীক্ষাগার মূল্যায়ন ছাড়া নিশ্চিত করা যাবে না।',
      biologicalSystems: ['energy', 'transport', 'communication'],
      supportingObservationIds: fatigueObs.map(o => o.id),
      contradictoryObservationIds: [],
      missingEvidence: hasLabs ? [] : ['Serum ferritin', 'Vitamin B12', 'Vitamin D3', 'CBC'],
      alternativeExplanations: ['Sleep deprivation', 'Thyroid dysfunction', 'Depression'],
      confounders: ['Poor dietary diversity', 'Malabsorption'],
      potentialNutritionTargets: ['iron_rich_foods', 'vitamin_d_sources', 'b12_sources'],
      requiredInvestigations: ['ferritin', 'vitamin_b12', 'vitamin_d3', 'cbc'],
      evidenceSupportLevel: level,
      triggeringRuleIds: ['rule_nutritional_deficiency_01'],
      applicablePopulations: ['all'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  // ── Sleep/Stress/Circadian cluster ────────────────────────────
  const sleepObs = observations.filter(o =>
    observationMatchesTags(o, ['poor_sleep', 'insomnia', 'sleep_disruption', 'night_shift', 'stress'])
  );
  if (!isPed && sleepObs.length > 0) {
    hypotheses.push({
      id: nextHypId(),
      cluster: 'sleep_stress_circadian',
      title_en: 'Sleep-Circadian-Stress Dysregulation Pattern',
      title_bn: 'ঘুম-সার্কাডিয়ান-স্ট্রেস ডিসরেগুলেশন প্যাটার্ন',
      description_en: 'Disrupted sleep and stress patterns may contribute to cortisol dysregulation.',
      description_bn: 'বিঘ্নিত ঘুম এবং স্ট্রেস প্যাটার্ন কর্টিসল ডিসরেগুলেশনে অবদান রাখতে পারে।',
      biologicalSystems: ['communication', 'energy', 'defense_repair'],
      supportingObservationIds: sleepObs.map(o => o.id),
      contradictoryObservationIds: [],
      missingEvidence: ['Cortisol diurnal curve', 'Melatonin assessment'],
      alternativeExplanations: ['Primary sleep disorder', 'Medication side effect'],
      confounders: ['Caffeine intake', 'Screen exposure'],
      potentialNutritionTargets: ['magnesium_rich_foods', 'tryptophan_sources', 'meal_timing'],
      requiredInvestigations: ['cortisol_diurnal', 'sleep_study'],
      evidenceSupportLevel: sleepObs.length >= 2 ? 'some' : 'limited',
      triggeringRuleIds: ['rule_sleep_circadian_01'],
      applicablePopulations: ['adult', 'geriatric', 'adolescent'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  // ── Immune/Inflammatory cluster ───────────────────────────────
  const inflammatoryObs = observations.filter(o =>
    observationMatchesTags(o, ['elevated_crp', 'joint_pain', 'inflammatory_markers', 'chronic_infection'])
  );
  if (!isPed && inflammatoryObs.length > 0) {
    hypotheses.push({
      id: nextHypId(),
      cluster: 'immune_inflammatory',
      title_en: 'Chronic Low-Grade Inflammatory Pattern',
      title_bn: 'দীর্ঘস্থায়ী নিম্ন-গ্রেডের প্রদাহজনক প্যাটার্ন',
      description_en: 'Inflammatory markers suggest a pattern of chronic low-grade inflammation.',
      description_bn: 'প্রদাহজনক চিহ্নগুলি দীর্ঘস্থায়ী নিম্ন-গ্রেডের প্রদাহের প্যাটার্ন নির্দেশ করে।',
      biologicalSystems: ['defense_repair', 'energy', 'structural_integrity'],
      supportingObservationIds: inflammatoryObs.map(o => o.id),
      contradictoryObservationIds: [],
      missingEvidence: ['hs-CRP', 'ESR', 'ANA screening'],
      alternativeExplanations: ['Acute infection', 'Autoimmune condition'],
      confounders: ['Obesity', 'Smoking'],
      potentialNutritionTargets: ['anti_inflammatory_foods', 'omega3_sources'],
      requiredInvestigations: ['hs_crp', 'esr', 'full_blood_count'],
      evidenceSupportLevel: 'some',
      triggeringRuleIds: ['rule_immune_inflammatory_01'],
      applicablePopulations: ['adult', 'geriatric'],
      clinicianDecision: 'pending',
      isConfirmedDiagnosis: false,
    });
  }

  void isPreg; // used in red flags; suppress unused var warning
  void getPatientPopulations;

  return hypotheses;
}

// ─── Priority Builder ─────────────────────────────────────────────
function buildPriorities(hypotheses: ClinicalHypothesis[], redFlags: ClinicalRedFlag[]): ClinicalPriority[] {
  const priorities: ClinicalPriority[] = [];
  let rank = 1;

  redFlags.forEach(rf => {
    priorities.push({
      id: `pri_${rank}`,
      type: 'medical_urgency',
      title_en: rf.title_en,
      title_bn: rf.title_bn,
      linkedObservationIds: rf.triggeringObservationIds,
      urgency: rf.urgency,
      rationale_en: rf.recommendedAction_en,
      rationale_bn: rf.recommendedAction_bn,
      rank: rank++,
    });
  });

  hypotheses
    .filter(h => h.evidenceSupportLevel === 'sufficient' && !h.contradictoryObservationIds.length &&
      (h.clinicianDecision === 'pending' || h.clinicianDecision === 'accepted'))
    .forEach(h => {
      priorities.push({
        id: `pri_${rank}`,
        type: 'nutrition_intervention',
        title_en: `Address: ${h.title_en}`,
        title_bn: `সমাধান করুন: ${h.title_bn}`,
        linkedHypothesisId: h.id,
        linkedObservationIds: h.supportingObservationIds,
        urgency: 'routine',
        rationale_en: h.description_en,
        rationale_bn: h.description_bn,
        rank: rank++,
      });
    });

  const investigationsNeeded = [...new Set(hypotheses.filter(h => h.clinicianDecision !== 'rejected').flatMap(h => h.requiredInvestigations))];
  if (investigationsNeeded.length > 0) {
    priorities.push({
      id: `pri_${rank}`,
      type: 'further_assessment',
      title_en: 'Complete Missing Investigations',
      title_bn: 'অনুপস্থিত তদন্ত সম্পন্ন করুন',
      linkedObservationIds: [],
      urgency: 'routine',
      rationale_en: `Key investigations needed: ${investigationsNeeded.slice(0, 5).join(', ')}`,
      rationale_bn: `প্রয়োজনীয় মূল তদন্ত`,
      rank: rank++,
    });
  }

  return priorities;
}

// ─── Timeline Builder ─────────────────────────────────────────────
function buildTimeline(observations: ClinicalObservation[], patient: PatientProfile, hypotheses:ClinicalHypothesis[], answers:Record<string,unknown>): ClinicalTimelineEvent[] {
  const events:ClinicalTimelineEvent[]=[];
  const linked=(ids:string[])=>hypotheses.filter(h=>h.supportingObservationIds.some(id=>ids.includes(id))||h.contradictoryObservationIds.some(id=>ids.includes(id))).map(h=>h.id);
  const atm=readATM(answers[ATM_KEY],patient.visit_date);
  for(const e of atm){
    const ids=e.topic?observations.filter(o=>matchesEvidenceTag(o,e.topic)).map(o=>o.id):[];
    const t=temporalReview(e,atm);
    events.push({id:`atm:${e.id}`,date:e.date,eventType:e.kind,title_en:e.note,title_bn:e.note,description_en:'Reported event; ATM role is a review candidate, not a cause.',description_bn:'রোগীর জানানো ঘটনা; সম্ভাব্য সম্পর্ক, নিশ্চিত কারণ নয়।',relatedHypothesisIds:linked(ids),linkedObservationIds:unique(ids),atmRole:e.role,dateBasis:e.date?'reported_event_date':'unknown',temporalOrder:t.status,relatedOnsetEventIds:t.onsetIds.map(x=>`atm:${x}`),temporalAssociation:t.status==='unknown'?'Temporal relationship not established':`${t.status.replace(/_/g,' ')}; reported dates, not causality`,clinicianConfirmed:false});
  }
  for(const o of observations.filter(evidenceUsable)){
    if(!['medication','lab','anthropometric','symptom','lifestyle','history','dietary','supplement','exposure'].includes(o.category))continue;
    // The old observation date may be a visit or recording date, never invent a start/onset date.
    const isLab=o.category==='lab';const day=typeof o.date==='string'?o.date.slice(0,10):'';const date=validDay(day)?day:'';
    const kind:ClinicalTimelineEvent['eventType']=isLab?'lab_result':o.tags?.includes('weight_change')?'weight_change':'clinician_note';
    const display=o.title_en||`${o.category}: ${o.observedValue}${o.unit?' '+o.unit:''}`;
    events.push({id:`observed:${o.id}`,date,eventType:kind,title_en:display,title_bn:o.title_bn||display,description_en:'Recorded observation; onset or exposure start not inferred.',description_bn:'নথিভুক্ত পর্যবেক্ষণ; শুরু হওয়ার তারিখ অনুমান করা হয়নি।',relatedHypothesisIds:linked([o.id]),linkedObservationIds:[o.id],atmRole:'context',dateBasis:date?'observation_date':'unknown',temporalOrder:'unknown',clinicianConfirmed:false});
  }
  return events.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.id.localeCompare(b.id));
}

// ─── Intervention Goal Builder ────────────────────────────────────
function buildInterventionGoals(
  hypotheses: ClinicalHypothesis[],
  patient: PatientProfile,
  redFlags: ClinicalRedFlag[],
): InterventionGoal[] {
  if (redFlags.some(rf => rf.blocksAutoIntervention)) return [];

  if (isPregnant(patient)) {
    return [{
      id: 'ig_pregnancy_safe',
      category: 'dietary_adequacy',
      title_en: 'Gestational Nutritional Adequacy',
      title_bn: 'গর্ভকালীন পুষ্টিগত পর্যাপ্ততা',
      clinicalObjective_en: 'Ensure adequate folate, iron, calcium, and iodine for pregnancy.',
      clinicalObjective_bn: 'গর্ভাবস্থার জন্য পর্যাপ্ত ফোলেট, আয়রন, ক্যালসিয়াম এবং আয়োডিন নিশ্চিত করুন।',
      rationale_en: 'Gestational nutrition is critical for fetal development.',
      rationale_bn: 'গর্ভকালীন পুষ্টি ভ্রূণের বিকাশের জন্য গুরুত্বপূর্ণ।',
      safetyConsiderations: ['No weight loss targets during pregnancy'],
      nutritionalConstraints: ['gestational_weight_gain_guidelines'],
      monitoringIndicators: ['weight_gain_rate', 'fundal_height'],
      proposedFollowUpWeeks: 4,
      clinicianApprovalStatus: 'pending',
    }];
  }

  return hypotheses
    .filter(h => ['some','sufficient'].includes(h.evidenceSupportLevel) && !h.contradictoryObservationIds.length &&
      (h.clinicianDecision === 'pending' || h.clinicianDecision === 'accepted'))
    .slice(0, 5)
    .map(h => ({
      id: `ig_${h.id}`,
      category: 'dietary_adequacy' as const,
      title_en: `Nutritional Support for ${h.cluster} Pattern`,
      title_bn: `${h.cluster} প্যাটার্নের জন্য পুষ্টিগত সহায়তা`,
      clinicalObjective_en: `Address nutritional factors related to ${h.cluster} pattern.`,
      clinicalObjective_bn: `${h.cluster} প্যাটার্নের সাথে সম্পর্কিত পুষ্টিগত কারণগুলি সমাধান করুন।`,
      linkedHypothesisId: h.id,
      rationale_en: h.description_en,
      rationale_bn: h.description_bn,
      safetyConsiderations: [],
      nutritionalConstraints: [],
      monitoringIndicators: [],
      proposedFollowUpWeeks: 8,
      clinicianApprovalStatus: 'pending' as const,
    }));
}

// ─── Missing Data Identifier ──────────────────────────────────────
function identifyMissingData(observations: ClinicalObservation[], hypotheses: ClinicalHypothesis[]): string[] {
  const missing: string[] = [];
  const hasLabs = observations.some(o => o.category === 'lab' && evidenceUsable(o) && o.verificationStatus==='lab_confirmed');
  if (!hasLabs) {
    missing.push('No usable verified laboratory observation; decide relevant investigations from symptoms, history and clinician review.');
  }
  hypotheses.forEach(h => {
    h.missingEvidence.forEach(m => {
      if (!missing.includes(m)) missing.push(m);
    });
  });
  return missing;
}

// ─── Main Engine Function ─────────────────────────────────────────
export function runP2Analysis(
  inputOrPatient: P2EngineInput | PatientProfile,
  assessmentAnswersOrAssessment?: Record<string, any> | ClinicalAssessment,
  previousApprovals?: ClinicianApprovalRecord[]
): P2AnalysisResult {
  let patient: PatientProfile;
  let observations: ClinicalObservation[];
  let approvals: ClinicianApprovalRecord[] = previousApprovals || [];
  let assessment: ClinicalAssessment | undefined = undefined;
  let isOverallApproved: boolean = false;
  let approvedByClinicianId: string | undefined = undefined;
  let approvalTimestamp: string | undefined = undefined;
  let clinicianNotes: string | undefined = undefined;
  let analysisInvalidatedAt: string | undefined = undefined;
  let invalidationReason: string | undefined = undefined;

  let rawAnswers: Record<string, any> = {};

  if ('id' in inputOrPatient && 'gender' in inputOrPatient && 'age' in inputOrPatient) {
    // Called as runP2Analysis(patient, assessmentAnswersOrAssessment, previousApprovals)
    patient = inputOrPatient as PatientProfile;
    if (assessmentAnswersOrAssessment && 'questionnaire_version' in assessmentAnswersOrAssessment) {
      assessment = assessmentAnswersOrAssessment as ClinicalAssessment;
      rawAnswers = {
        ...assessment.functional_answers,
        ...buildFlattenedAnswersForP2(assessment),
      };
    } else {
      rawAnswers = (assessmentAnswersOrAssessment as Record<string, any>) || {};
    }
  } else {
    // Called as runP2Analysis(P2EngineInput)
    const input = inputOrPatient as P2EngineInput;
    patient = input.patient;
    assessment = input.assessment;
    if (assessment) {
      rawAnswers = {
        ...assessment.functional_answers,
        ...buildFlattenedAnswersForP2(assessment),
        ...(input.assessmentAnswers || {}),
      };
    } else {
      rawAnswers = input.assessmentAnswers || {};
    }
    if (input.previousApprovals) {
      approvals = input.previousApprovals;
    }
    isOverallApproved = Boolean(input.isOverallApproved);
    approvedByClinicianId = input.approvedByClinicianId;
    approvalTimestamp = input.approvalTimestamp;
    clinicianNotes = input.clinicianNotes;
    analysisInvalidatedAt = input.analysisInvalidatedAt;
    invalidationReason = input.invalidationReason;
  }

  const explicitVisitId = ('visitId' in inputOrPatient) ? (inputOrPatient as P2EngineInput).visitId : undefined;
  if (assessment && (assessment.patient_id !== patient.id || ((explicitVisitId||patient.current_visit_id) && assessment.visit_id !== (explicitVisitId||patient.current_visit_id)))) {
    throw new Error('ICI-A: assessment patient/visit scope mismatch; reconcile before analysis.');
  }
  // Build and merge observations (or preserve custom observations if provided in input)
  if ('observations' in (inputOrPatient as any) && (inputOrPatient as P2EngineInput).observations && (inputOrPatient as P2EngineInput).observations!.length > 0) {
    observations = (inputOrPatient as P2EngineInput).observations!;
  } else {
    const hasStructuredLabs = Boolean(assessment?.labs?.entries && Object.keys(assessment.labs.entries).length > 0);
    const hasStructuredAnthro = Boolean(assessment?.anthropometrics && (assessment.anthropometrics.height_cm || assessment.anthropometrics.weight_kg));
    let baseObs = aggregateEvidence({...patient,current_visit_id:explicitVisitId || assessment?.visit_id || patient.current_visit_id}, rawAnswers);
    if (hasStructuredLabs) {
      baseObs = baseObs.filter(o => o.category !== 'lab');
    }
    if (hasStructuredAnthro) {
      baseObs = baseObs.filter(o => o.category !== 'anthropometric');
    }
    const derivedObs = assessment ? buildP2ClinicalObservations(assessment, patient) : [];
    const obsMap = new Map<string, ClinicalObservation>();
    baseObs.forEach(o => obsMap.set(o.id, o));
    derivedObs.forEach(o => obsMap.set(o.id, o));
    observations = Array.from(obsMap.values());
  }

  const visitDateClean = (patient.visit_date || '').replace(/[^0-9]/g, '');
  const visitId =
    ('visitId' in (inputOrPatient as any) && (inputOrPatient as P2EngineInput).visitId) ||
    assessment?.visit_id ||
    patient.current_visit_id ||
    `visit_${patient.id}_${visitDateClean}`;
  const assessmentId =
    ('assessmentId' in (inputOrPatient as any) && (inputOrPatient as P2EngineInput).assessmentId) ||
    assessment?.assessment_id ||
    `asmt_${patient.id}_${visitId}`;

  const iciDataCoverage = inventoryClinicalSources(patient, assessment, rawAnswers);
  const iciLabSummary = evaluateR7LaboratoryIntelligence({patient, visitId, structuredEntries:assessment?.labs?.entries});
  const iciLabPatterns = iciLabSummary.patterns;
  // Do not let foreign custom observations enter the current analysis.
  observations=observations.filter(o=>o.patientId===patient.id&&o.visitId===visitId);
  // Do not add a second lab observation for each pattern: avoid counting the same measurement twice.
  // A possible HbA1c reliability issue is advisory; suppress HbA1c-only evidence tags, retain raw measurement.
  if (iciLabPatterns.some(p=>p.pattern_id==='glycemic_measurement_reliability') || ((rawAnswers.family_history_thalassemia==='yes'||rawAnswers.family_history_thalassemia===true)&&iciLabSummary.observations.hba1c)) {
    observations=observations.map(o=>o.category==='lab'&&/^(hba1c|a1c|hb_a1c)$/i.test(o.sourceLabMarker||'')
      ? {...o,tags:[...(o.tags||[]).filter(t=>!/hba1c|glycemic_dysregulation/i.test(t)),'hba1c_reliability_review'],severity:'none' as const}
      : o);
  }
  const domainFindings = computeFunctionalMatrix(observations);
  const redFlags = detectRedFlags(observations, patient);
  const urgentPregnancy = pregnancySafetyFlag(patient, rawAnswers);
  if (urgentPregnancy) redFlags.push(urgentPregnancy);
  const hypotheses = generateRuleHypotheses(observations, CLINICAL_RULES, {...patient,current_visit_id:visitId});
  const missingData = identifyMissingData(observations, hypotheses);

  // FN-01: match a single valid, evidence-bound decision. Ambiguous records
  // must not restore an accepted/rejected decision or unlock a draft.
  const finalHypotheses = hypotheses.map(h => {
    const matching = approvals.filter(a => a.targetId === h.id && a.targetType === 'hypothesis');
    const prior = matching.length === 1 ? matching[0] : undefined;
    if (prior && ['accepted','rejected','uncertain','more_info_needed','pending'].includes(prior.decision) &&
        prior.evidenceSnapshot === hypothesisEvidenceSnapshot(h, observations)) {
      return { ...h, clinicianDecision: prior.decision as 'accepted' | 'rejected' | 'uncertain' | 'more_info_needed' | 'pending' };
    }
    return h;
  });

  // Resolve decisions BEFORE producing downstream nutrition priorities/goals.
  // Keep hypotheses and missing evidence visible for review; no new authority.
  const priorities = buildPriorities(finalHypotheses, redFlags);
  const timelineEvents = buildTimeline(observations, patient, finalHypotheses, rawAnswers);
  const interventionGoals = buildInterventionGoals(finalHypotheses, patient, redFlags);

  // Execute Phase P2 Enhanced Analytics with full structured assessment support
  const labRecommendations = generateLabRecommendations(patient, observations, finalHypotheses);
  const ayurvedicInterpretation = interpretAyurvedicAssessment(patient, observations, rawAnswers, assessment?.ayurveda);
  const masanumasikaAnalysis = analyzeMasanumasikaPregnancy(patient, rawAnswers, assessment?.population_data?.pregnancy);
  const dietaryPatternAnalysis = analyzeDietaryPattern(patient, observations, rawAnswers, assessment?.dietary_frequency);
  const metabolicHealthAnalysis = analyzeMetabolicHealth(patient, observations, rawAnswers, iciLabSummary);
  const gutHealthAnalysis = analyzeGutHealth(patient, observations, rawAnswers);
  const iciResponseReview=buildICIResponseReview(('longitudinalRecord' in inputOrPatient?(inputOrPatient as P2EngineInput).longitudinalRecord:undefined),patient.id,visitId,responseCutoff(patient.visit_date,('longitudinalAsOf' in inputOrPatient?(inputOrPatient as P2EngineInput).longitudinalAsOf:undefined)));
  const iciClinicalLinks = buildICIClinicalLinks({patient,visitId,observations,answers:rawAnswers,labSummary:iciLabSummary,dietaryPattern:dietaryPatternAnalysis,response:iciResponseReview,protocol:('protocol' in inputOrPatient ? (inputOrPatient as P2EngineInput).protocol : undefined)});
  const iciLabSourceMap=new Map(Object.values(iciLabSummary.observations).map(o=>[o.observation_id,o.canonical_marker_id] as const));
  for(const link of iciClinicalLinks){
    const ids=linkReviewSources(observations,link.uniqueSourceIds,iciLabSourceMap);
    for(const h of finalHypotheses){if(!h.supportingObservationIds.some(id=>ids.includes(id)))continue;
      h.iciReviewRuleIds=unique([...(h.iciReviewRuleIds||[]),link.ruleId]);
      h.alternativeExplanations=unique([...h.alternativeExplanations,...link.alternativeExplanations]);
      h.confounders=unique([...h.confounders,`Related ${link.ruleId} review: ${link.review_en}`,...(link.contradictory.length?[`Related ${link.ruleId} has contradictory context; reconcile separately before intervention.`]:[])]);
    }
    for(const d of domainFindings){if(!d.relevantObservations.some(id=>ids.includes(id)))continue;
      d.iciReviewRuleIds=unique([...(d.iciReviewRuleIds||[]),link.ruleId]);
      d.clinicalReviewFlags=unique([...d.clinicalReviewFlags,`${link.ruleId}: ${link.review_en}`]);
    }
  }


  const report = buildClinicalHealthAssessmentReport({
    patient,
    assessment,
    domainFindings,
    hypotheses: finalHypotheses,
    redFlags,
    priorities,
    timelineEvents,
    interventionGoals,
    labRecommendations,
    ayurvedicInterpretation,
    masanumasikaAnalysis,
    dietaryPatternAnalysis,
    metabolicHealthAnalysis,
    gutHealthAnalysis,
    approvalHistory: approvals,
    reportMode: assessment?.mode === 'quick' ? 'quick' : 'comprehensive',
    isApproved: isOverallApproved,
    approvedBy: approvedByClinicianId,
    approvalDate: approvalTimestamp,
    clinicianNotes,
    analysisInvalidatedAt,
    invalidationReason,
    visitId,
  });

  // FN04: longitudinal review was constructed before clinical linkage.
  const p3PlanningContext = constructP3PlanningContext({
    iciResponseReview,
    patient,
    priorities,
    redFlags,
    interventionGoals,
    dietaryPatternAnalysis,
    ayurvedicInterpretation,
    masanumasikaAnalysis,
    metabolicHealthAnalysis,
    iciClinicalLinks,
    iciBoundAcceptedIds:boundAcceptedIds(finalHypotheses,observations,approvals),
    assessment,
    assessmentAnswers: rawAnswers,
    hypotheses: finalHypotheses,
    approvals,
    isOverallApproved,
    approvedByClinicianId,
    approvalTimestamp,
    analysisInvalidatedAt,
    invalidationReason,
    visitId,
    assessmentId,
  });

  p3PlanningContext.clinicalSafetyFindings.push(...functionalIntakeReview(patient, rawAnswers));

  // UNIFIED P2-to-P3 SAFETY CONTRACT:
  // Remove competing empty and populated nutrition-constraint structures.
  // Both point to the exact same authoritative, validated contract.
  const dietPlanningContext: DietPlanningContext = p3PlanningContext;

  return {
    patientId: patient.id,
    visitId,
    analysisVersion: '2.0.0',
    iciDataCoverage,
    iciAdditionalContext: captureICIContext(rawAnswers),
    iciLabPatterns,
    iciClinicalLinks,
    iciResponseReview,
    generatedAt: new Date().toISOString(),
    observations,
    domainFindings,
    hypotheses: finalHypotheses,
    redFlags,
    priorities,
    timelineEvents,
    interventionGoals,
    approvalHistory: approvals,
    dietPlanningContext,
    missingHighValueData: missingData,
    analysisInvalidatedAt,

    // Enhanced P2 Analytics
    labRecommendations,
    ayurvedicInterpretation,
    masanumasikaAnalysis,
    dietaryPatternAnalysis,
    metabolicHealthAnalysis,
    gutHealthAnalysis,
    report,
    p3PlanningContext,
  };
}
