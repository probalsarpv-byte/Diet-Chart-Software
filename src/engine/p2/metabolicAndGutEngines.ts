// P2 Metabolic Health & Gut Health Analysis Engines
// Deterministic clinical evaluations of glycemic dynamics, hypoglycemic medication safety,
// Bristol stool patterning, transit times, and gut functional mechanisms.

import { PatientProfile } from '../../types';
import type {R7LabIntelligenceSummary} from '../../types/r7Laboratory';
import {evaluateR7LaboratoryIntelligence} from '../r7/biomarkerIntelligence';
import {resolveUnifiedPatientMedications} from '../canonicalMedicationReconciliation';
import {usableLab,comparableLabs} from '../r7/iciLabContext';
import {classifyGlycemicReview,gutReviewState,medicalSignals,verifiedStatus} from './iciClinicalLinks';
import {
  ClinicalObservation,
  MetabolicHealthAnalysisResult,
  GutHealthAnalysisResult,
} from './types';

export function analyzeMetabolicHealth(
  patient: PatientProfile,
  observations: ClinicalObservation[],
  assessmentAnswers: Record<string, any> = {},
  currentLabSummary?: R7LabIntelligenceSummary
): MetabolicHealthAnalysisResult {
  // Check active medications for hypoglycemic agents
  const meds = resolveUnifiedPatientMedications(patient);
  const medTokens=meds.active_ingredient_tokens;
  const hypoglycemicMedicationActive = medTokens.some(m=>medicalSignals(m).includes('med:hypoglycemic')) || Boolean(patient.clinical_safety?.insulin_treatment||patient.clinical_safety?.sulfonylurea_treatment);
  const medicationMealSafetyPriority = hypoglycemicMedicationActive;

  // Central adiposity
  const adult = Number.isFinite(patient.age)&&patient.age>=18&&!patient.is_age_unentered&&!patient.is_population_unentered&&!['pregnancy','lactation','pediatric','adolescent'].includes(patient.population_group);
  const whtr = Number.isFinite(patient.waist_cm)&&patient.waist_cm>0&&Number.isFinite(patient.height_cm)&&patient.height_cm>0?patient.waist_cm/patient.height_cm:null;
  const centralAdiposityRisk=adult&&whtr!==null&&whtr>0.5;

  // HOMA-IR calculation — Checkpoint F: respect authoritative R7 derived HOMA-IR eligibility & verification provenance
  let homaIrAnalysis: MetabolicHealthAnalysisResult['homaIrAnalysis'] | undefined = undefined;
  const onExogenousInsulin = Boolean(patient.clinical_safety?.insulin_treatment)||medTokens.some(m=>/\b(?:insulin|glargine|detemir|degludec|aspart|lispro|glulisine|nph)\b/i.test(m));
  const labSummary=currentLabSummary||evaluateR7LaboratoryIntelligence({patient,visitId:patient.current_visit_id});
  const inScope=labSummary.patient_id===patient.id&&(!patient.current_visit_id||labSummary.visit_id===patient.current_visit_id);
  const eligibleHoma=inScope?labSummary.derived_indices.find(d=>d.derived_id==='homa_ir'&&d.status==='calculated'&&d.eligibility_met):undefined;
  const hG=labSummary.observations.fasting_glucose,hI=labSummary.observations.fasting_insulin;
  if(!onExogenousInsulin&&adult&&usableLab(hG)&&usableLab(hI)&&verifiedStatus(hG.verification_status)&&verifiedStatus(hI.verification_status)&&hG.fasting_status==='fasting'&&hI.fasting_status==='fasting'&&comparableLabs(hG,hI)&&typeof eligibleHoma?.value==='number'&&Number.isFinite(eligibleHoma.value)) {
    const val=eligibleHoma.value;homaIrAnalysis={value:val,status:val<1.4?'normal':val<=1.9?'borderline':'significant_insulin_resistance',isValidated:true};
  }

  // Glycemic stability pattern
  const hasPostprandialCrash =
    assessmentAnswers['q_metab_energy_crash'] === 'yes' ||
    observations.some(o => o.tags?.includes('postprandial_fatigue') || o.tags?.includes('sugar_cravings'));

  const reliabilityConcern=inScope&&(labSummary.patterns.some(p=>p.pattern_id==='glycemic_measurement_reliability')||Boolean(labSummary.observations.hba1c&&(assessmentAnswers.family_history_thalassemia==='yes'||assessmentAnswers.family_history_thalassemia===true)));
  const fbg=inScope?labSummary.observations.fasting_glucose:undefined;
  const a1c=inScope?labSummary.observations.hba1c:undefined;
  const verifiedFbg=adult&&usableLab(fbg)&&verifiedStatus(fbg.verification_status)&&fbg.canonical_unit==='mg/dL'&&fbg.fasting_status==='fasting';
  const verifiedA1c=adult&&!reliabilityConcern&&usableLab(a1c)&&verifiedStatus(a1c.verification_status)&&a1c.canonical_unit==='%';
  const confirmedDiabetes=(patient.confirmed_conditions||[]).some(c=>/^(t2d_ir|type 2 diabetes(?: mellitus)?|type 1 diabetes(?: mellitus)?)$/i.test(c));
  const glycemicStabilityPattern=classifyGlycemicReview({confirmedDiabetes,verifiedHigh:Boolean((verifiedFbg&&fbg!.normalized_value!>=100)||(verifiedA1c&&a1c!.normalized_value!>=5.7)),verifiedFastingNormal:Boolean(verifiedFbg&&fbg!.normalized_value!>=70&&fbg!.normalized_value!<100),verifiedA1cNormal:Boolean(verifiedA1c&&a1c!.normalized_value!<5.7),symptoms:hasPostprandialCrash,reliabilityConcern});

  // Metabolic priorities
  const metabolicPriorities: string[] = [];

  if (medicationMealSafetyPriority) {
    metabolicPriorities.push(
      'SAFETY REVIEW: Coordinate meals and carbohydrate intake with the actual prescribed regimen and glucose monitoring to reduce hypoglycemia risk.'
    );
  }

  if (glycemicStabilityPattern === 'dysglycemia_pattern' || centralAdiposityRisk) {
    metabolicPriorities.push(
      'Review individualized carbohydrate distribution and fiber tolerance with current glucose results, medication regimen, renal/GI constraints and nutritional adequacy.'
    );
    metabolicPriorities.push(
      'Review suitable carbohydrate sources and portions against individual tolerance, allergies, affordability and prescribed constraints.'
    );
  }

  if (homaIrAnalysis) metabolicPriorities.push('HOMA-IR is a paired fasting surrogate for review; the index is not a stand-alone diagnosis and no universal cutoff is used to authorize treatment.');
  if (hasPostprandialCrash) metabolicPriorities.push('Reported symptoms are not confirmed hypoglycemia; review glucose during symptoms, actual meals and medication timing.');
  if (reliabilityConcern) metabolicPriorities.push('HbA1c reliability needs review; do not use HbA1c alone to change nutrition or medication.');
  if (glycemicStabilityPattern==='uncertain') metabolicPriorities.push('Available verified glycemic evidence is insufficient for a stable/abnormal classification; review further observations.');

  if (metabolicPriorities.length === 0) {
    metabolicPriorities.push('Maintain balanced whole-food carbohydrate distribution and habitual physical activity.');
  }

  return {
    glycemicStabilityPattern,
    hypoglycemicMedicationActive,
    medicationMealSafetyPriority,
    centralAdiposityRisk,
    homaIrAnalysis,
    metabolicPriorities,
  };
}

export function analyzeGutHealth(
  patient: PatientProfile,
  observations: ClinicalObservation[],
  assessmentAnswers: Record<string, any> = {}
): GutHealthAnalysisResult {
  // Bristol stool form
  const stoolFormAns = assessmentAnswers['q_gi_stool_form'] || assessmentAnswers['q_gi_bristol_type'];
  let bristolPattern = 'Stool form not established';
  let transitTimeEstimate: GutHealthAnalysisResult['transitTimeEstimate'] = 'uncertain';

  const hasConstipation =
    stoolFormAns === 'type_1_2' ||
    assessmentAnswers['q_gi_constipation'] === 'frequent' ||
    observations.some(o => o.tags?.includes('constipation'));

  const hasDiarrhea =
    stoolFormAns === 'type_5_6_7' ||
    assessmentAnswers['q_gi_diarrhea'] === 'frequent' ||
    observations.some(o => o.tags?.includes('diarrhea') || o.tags?.includes('loose_stool'));

  if (hasConstipation && hasDiarrhea) {
    bristolPattern='Mixed or conflicting stool symptoms; reconcile timing';
  } else if (hasConstipation) {
    bristolPattern = 'Type 1–2 (Separate hard lumps, like nuts, or sausage-shaped but lumpy)';
    transitTimeEstimate = 'delayed_constipation';
  } else if (hasDiarrhea) {
    bristolPattern = 'Type 5–7 (Soft blobs with clear edges, mushy consistency, or watery diarrhea)';
    transitTimeEstimate = 'rapid_diarrhea';
  } else if (gutReviewState(stoolFormAns,[])==='normal') {
    bristolPattern='Reported Bristol type 3–4';transitTimeEstimate='normal';
  }

  // Dysbiosis symptom burden
  // Count distinct symptom families, not repeated observations, dietary exposure or antibiotic use.
  const symptomFamilies=[['bloating','gas','flatulence'],['abdominal_pain'],['diarrhea','loose_stool','loose_stool_post_dairy'],['constipation']];
  const count=symptomFamilies.filter(group=>observations.some(o=>!o.isMissing&&o.observedValue!==false&&o.tags?.some(t=>group.includes(t)))).length;
  const symptomAssessmentStatus=typeof stoolFormAns==='string'&&['type_1_2','type_3_4','type_5_6_7'].includes(stoolFormAns)||count>0?'reported':'not_assessed';

  let dysbiosisSymptomBurden: GutHealthAnalysisResult['dysbiosisSymptomBurden'] = 'none';
  if (count >= 4) dysbiosisSymptomBurden = 'significant';
  else if (count >= 2) dysbiosisSymptomBurden = 'moderate';
  else if (count >= 1) dysbiosisSymptomBurden = 'mild';

  // Upper GI status
  const upperGiSymptoms: string[] = [];
  if (observations.some(o => o.tags?.includes('acid_reflux') || o.tags?.includes('heartburn'))) {
    upperGiSymptoms.push('Acid reflux / heartburn');
  }
  if (observations.some(o => o.tags?.includes('nausea'))) {
    upperGiSymptoms.push('Nausea / early satiety');
  }
  if (observations.some(o => o.tags?.includes('epigastric_pain'))) {
    upperGiSymptoms.push('Postprandial epigastric fullness / discomfort');
  }

  const upperGiStatus = upperGiSymptoms.length > 0
    ? `Upper GI involvement present: ${upperGiSymptoms.join(', ')}`
    : 'No significant upper gastrointestinal distress reported';

  // Functional mechanisms
  const functionalMechanisms: string[] = [];
  if (hasConstipation) {
    functionalMechanisms.push('Reported constipation warrants review of stool pattern, diet, fluid orders, activity, medication and other causes; transit time is not measured.');
  }
  if (hasDiarrhea) {
    functionalMechanisms.push('Persistent diarrhea can accompany reduced intake or absorption; review duration, weight, laboratory results and medical causes.');
  }
  if (dysbiosisSymptomBurden !== 'none') {
    functionalMechanisms.push('Reported GI symptoms may have several causes including food tolerance, altered motility or fermentation; no SIBO or microbiome diagnosis is established.');
  }
  if (observations.some(o => o.tags?.includes('antibiotic_exposure'))) {
    functionalMechanisms.push('Antibiotic history is relevant context, but microbial composition and barrier integrity cannot be inferred from exposure alone.');
  }

  // Dietary contributors
  const dietaryContributors: string[] = [];
  if (observations.some(o => o.tags?.includes('low_fiber_diet'))) {
    dietaryContributors.push('Reported low-fiber intake: quantify intake and review GI tolerance and clinical constraints.');
  }
  if (observations.some(o => o.tags?.includes('dairy_intake') && o.tags?.includes('bloating'))) {
    dietaryContributors.push('Reported dairy-related symptoms: verify portion, timing, repeatability and alternative explanations; lactose malabsorption is not confirmed.');
  }
  if (observations.some(o => o.tags?.includes('low_fluid_intake'))) {
    dietaryContributors.push('Reported low fluid intake: review actual intake and prescribed fluid restrictions before recommending changes.');
  }

  const microbiomeTestingCaveat =
    'CLINICAL CAVEAT: Symptom-based functional gut patterns suggest altered microbial fermentation dynamics; they do not constitute an autonomous microbiological diagnosis. Comprehensive stool microbiome sequencing or lactulose breath testing requires clinical correlation.';

  const furtherInvestigationsSuggested: string[] = [];
  if (dysbiosisSymptomBurden === 'significant' || hasDiarrhea) {
    furtherInvestigationsSuggested.push('Stool Routine & Microscopic Examination (R/E) for parasites/protozoa');
    furtherInvestigationsSuggested.push('Fecal Calprotectin to evaluate for mucosal inflammation');
  }
  if (upperGiSymptoms.length > 0) {
    furtherInvestigationsSuggested.push('H. pylori stool antigen test or gastroenterology referral if refractory');
  }

  return {
    bristolPattern,
    symptomAssessmentStatus,
    transitTimeEstimate,
    dysbiosisSymptomBurden,
    upperGiStatus,
    functionalMechanisms,
    dietaryContributors,
    microbiomeTestingCaveat,
    furtherInvestigationsSuggested,
  };
}
