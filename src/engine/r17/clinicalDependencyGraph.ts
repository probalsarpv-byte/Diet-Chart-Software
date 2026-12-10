/**
 * SHUDDHO Phase R17 — U36: Clinical Dependency Graph & Targeted Reassessment
 * Represents clinically meaningful relationships across patient, functional,
 * clinical, medication, nutrient, food, and longitudinal domains while preventing
 * circular propagation and distinguishing verified rules from biological hypotheses.
 */

import type { PatientProfile, WeeklyDietPlan } from '../../types';
import type { R5MedicationRecord, R5NutritionAdjustmentContract } from '../../types/r5Systems';
import type { R4ProtocolStudioData } from '../../types/r4Protocol';
import type { LongitudinalPatientRecord } from '../../types/r10Longitudinal';
import type { R16UncertaintyAssessment } from '../../types/r16SafetyIntelligence';
import type {
  R17ClinicalSnapshotSignature,
  R17DependencyEdge,
  R17DependencyGraphResult,
  R17DependencyNode,
  R17ReassessmentTargetDomain,
  R17TargetedReassessmentTrigger,
} from '../../types/r17NutrientIntelligence';
import { resolveUnifiedPatientMedications } from '../canonicalMedicationReconciliation';
import { evaluateR7LaboratoryIntelligence } from '../r7/biomarkerIntelligence';
import {resolveCanonicalMarker,isEligibleCanonicalScalarObservation} from '../r7/labFoundation';
import { calculateR7SupplementExposure } from '../r7/supplementIntelligence';
import { computeR16CanonicalContextFingerprint } from '../r16/uncertaintyEngine';
import { evaluateSmartReassessmentTriggers } from '../r10/smartReassessmentEngine';

function deterministicHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `r17_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildR17ClinicalSnapshotSignature(params: {
  patient: PatientProfile;
  medications?: R5MedicationRecord[];
  r4Protocol?: R4ProtocolStudioData | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  contextFingerprint: string;
}): R17ClinicalSnapshotSignature {
  const { patient, medications, r4Protocol, longitudinalRecord, contextFingerprint } = params;
  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications || []);

  const medsDigest = deterministicHash(
    JSON.stringify(
      unifiedMeds.active_records
        .map(m => ({
          id: m.id,
          name: (m.generic_name || '').toLowerCase(),
          dose: (m as any).dose_description || m.prescribed_units || '',
          freq: m.frequency || '',
          rel: m.relationship_to_meals || '',
          times: [...(m.administration_times || [])].sort(),
        }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    )
  );

  const labSummary = evaluateR7LaboratoryIntelligence({
    patient,
    visitId: patient.current_visit_id,
  });

  const renalLabsDigest = deterministicHash(
    JSON.stringify({
      egfr: labSummary.observations?.reported_egfr?.normalized_value ?? patient.labs?.reported_egfr ?? null,
      creatinine: labSummary.observations?.serum_creatinine?.normalized_value ?? null,
      potassium: labSummary.observations?.potassium?.normalized_value ?? patient.labs?.potassium ?? null,
      phosphorus: labSummary.observations?.phosphorus?.normalized_value ?? patient.labs?.phosphorus ?? null,
      sodium: labSummary.observations?.sodium?.normalized_value ?? patient.labs?.sodium ?? null,
      fluid_limit: patient.fluid_prescription?.total_fluid_limit_ml ?? patient.clinical_safety?.fluid_restriction?.limit_ml ?? null,
    })
  );

  const suppExposure = calculateR7SupplementExposure({ supplements: r4Protocol?.supplements || [], patient });
  const supplementsDigest = deterministicHash(
    JSON.stringify({
      items: (r4Protocol?.supplements || []).map(s => ({
        id: s.id,
        name: s.generic_nutrient,
        dose: s.total_compound_dose,
        elem: s.elemental_dose_numeric ?? null,
        unit: s.elemental_dose_unit ?? '',
        freq: s.frequency,
        status: s.approval_status,
      })),
      totals: suppExposure.exposures_by_nutrient,
    })
  );

  const allergiesDigest = deterministicHash(
    JSON.stringify({
      allergies: [...(patient.confirmed_allergies || [])].sort(),
      disallowed: [...(patient.clinician_disallowed_foods || [])].sort(),
    })
  );

  const pregnancyDigest = deterministicHash(
    JSON.stringify({
      pop: patient.population_group,
      preg: (patient as any).pregnancy_details || null,
      conditions: [...(patient.selected_conditions || [])].sort(),
    })
  );

  const longitudinalDigest = deterministicHash(
    JSON.stringify(
      (longitudinalRecord?.observations || [])
        .map(o => ({
          id: o.observation_id,
          type: o.metric_key,
          val: o.value_numeric ?? o.value_text ?? null,
          unit: o.unit || '',
          date: o.observation_date,
          rec: o.recorded_at || '',
        }))
        .sort((a, b) => a.id.localeCompare(b.id))
    )
  );

  return {
    context_fingerprint: contextFingerprint,
    medications_digest: medsDigest,
    renal_labs_digest: renalLabsDigest,
    supplements_digest: supplementsDigest,
    allergies_digest: allergiesDigest,
    pregnancy_digest: pregnancyDigest,
    longitudinal_digest: longitudinalDigest,
  };
}

/**
 * Safely collects downstream affected nodes and reassessment actions with a visited set
 * to prevent circular propagation even if exploratory/custom edges introduce loops.
 */
export function collectDownstreamAffectedNodes(
  startNodeIds: string[],
  edges: R17DependencyEdge[]
): { affectedNodeIds: string[]; reassessmentActions: R17ReassessmentTargetDomain[]; cyclePreventedCount: number } {
  const visited = new Set<string>();
  const queue: string[] = [...startNodeIds];
  const actions = new Set<R17ReassessmentTargetDomain>();
  let cyclePreventedCount = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) {
      cyclePreventedCount += 1;
      continue;
    }
    visited.add(current);

    for (const edge of edges) {
      if (edge.source_id !== current) continue;
      for (const act of edge.required_reassessment_action) actions.add(act);
      if (visited.has(edge.destination_id)) {
        cyclePreventedCount += 1;
      } else {
        queue.push(edge.destination_id);
      }
    }
  }

  return {
    affectedNodeIds: Array.from(visited),
    reassessmentActions: Array.from(actions),
    cyclePreventedCount,
  };
}

export function buildClinicalDependencyGraph(params: {
  patient: PatientProfile;
  visitId: string;
  medications?: R5MedicationRecord[];
  r5Contract?: R5NutritionAdjustmentContract | null;
  r4Protocol?: R4ProtocolStudioData | null;
  weeklyDietPlan?: WeeklyDietPlan | null;
  longitudinalRecord?: LongitudinalPatientRecord | null;
  uncertaintyAssessment?: R16UncertaintyAssessment | null;
  previousSignature?: R17ClinicalSnapshotSignature | null;
  extraEdgesForCycleCheck?: R17DependencyEdge[];
}): R17DependencyGraphResult {
  const {
    patient,
    visitId,
    medications = [],
    r5Contract,
    r4Protocol,
    weeklyDietPlan,
    longitudinalRecord,
    uncertaintyAssessment,
    previousSignature,
    extraEdgesForCycleCheck = [],
  } = params;

  const nodes: R17DependencyNode[] = [];
  const edges: R17DependencyEdge[] = [];
  const nodeIds = new Set<string>();

  const addNode = (node: R17DependencyNode) => {
    if (nodeIds.has(node.node_id)) return;
    nodeIds.add(node.node_id);
    nodes.push(node);
  };

  const addEdge = (edge: R17DependencyEdge) => {
    if (!edges.some(e => e.edge_id === edge.edge_id)) {
      edges.push(edge);
    }
  };

  // Core anchor nodes
  addNode({
    node_id: `pop:${patient.population_group || 'adult_standard'}`,
    category: 'population_group',
    label_en: `Population: ${patient.population_group || 'adult_standard'}`,
    label_bn: `জনগোষ্ঠী: ${patient.population_group || 'adult_standard'}`,
    status: 'active',
  });

  addNode({
    node_id: 'target:nutrient_requirements',
    category: 'nutrient_requirement',
    label_en: 'Patient Nutrient Requirements',
    label_bn: 'রোগীর পুষ্টি চাহিদা',
    status: 'active',
  });
  addNode({
    node_id: 'target:authorized_constraints',
    category: 'authorized_constraint',
    label_en: 'Authorized Clinical Constraints',
    label_bn: 'অনুমোদিত ক্লিনিক্যাল সীমা',
    status: 'active',
  });
  addNode({
    node_id: 'target:meal_timing',
    category: 'meal_timing',
    label_en: 'Meal Timing & CHO Distribution',
    label_bn: 'খাবারের সময় ও কার্বোহাইড্রেট বণ্টন',
    status: 'active',
  });
  addNode({
    node_id: 'target:food_eligibility',
    category: 'food_characteristic',
    label_en: 'Food Eligibility & Matrix Profile',
    label_bn: 'খাদ্য উপযোগিতা ও ম্যাট্রিক্স',
    status: 'active',
  });
  addNode({
    node_id: 'target:hydration',
    category: 'hydration',
    label_en: 'Hydration & Fluid Balance',
    label_bn: 'তরল ও হাইড্রেশন ভারসাম্য',
    status: patient.fluid_prescription?.total_fluid_limit_ml || patient.clinical_safety?.fluid_restriction?.is_restricted ? 'active' : 'missing_unknown',
  });
  addNode({
    node_id: 'target:fasting',
    category: 'fasting',
    label_en: 'Fasting Eligibility & Windows',
    label_bn: 'উপবাস উপযোগিতা ও সময়সীমা',
    status: 'active',
  });
  addNode({
    node_id: 'target:intervention',
    category: 'clinical_intervention',
    label_en: 'Integrated Diet & Protocol Intervention',
    label_bn: 'সমন্বিত ডায়েট ও প্রোটোকল',
    status: 'active',
  });

  // Population -> Nutrient / Fasting
  if (patient.population_group === 'pregnancy' || patient.population_group === 'lactation' || patient.population_group === 'pediatric') {
    const popId = `pop:${patient.population_group}`;
    addEdge({
      edge_id: `edge:${popId}->fasting`,
      source_id: popId,
      destination_id: 'target:fasting',
      relationship_type: 'established_clinical_dependency',
      applicability_condition_en: 'Active vulnerable life-stage modifier',
      applicability_condition_bn: 'সংবেদনশীল জীবনধাপ সক্রিয়',
      evidence_reference: 'R5 Population Safety & Fasting Contraindication Gate',
      verification_status: 'verified_clinical_rule',
      clinical_impact: 'high_safety',
      required_reassessment_action: ['fasting_and_pregnancy', 'nutrient_priorities'],
    });
    addEdge({
      edge_id: `edge:${popId}->req`,
      source_id: popId,
      destination_id: 'target:nutrient_requirements',
      relationship_type: 'established_clinical_dependency',
      applicability_condition_en: 'Life-stage protein/micronutrient/energy floor adjustments',
      applicability_condition_bn: 'বয়স/গর্ভাবস্থা অনুযায়ী প্রোটিন ও শক্তির চাহিদা',
      evidence_reference: 'IOM / WHO Life-Stage DRI',
      verification_status: 'verified_clinical_rule',
      clinical_impact: 'high_safety',
      required_reassessment_action: ['nutrient_priorities', 'fasting_and_pregnancy'],
    });
  }

  // Confirmed conditions vs suspected
  for (const cond of new Set([...(patient.selected_conditions || []),...(patient.confirmed_conditions || [])])) {
    const confirmed=(patient.confirmed_conditions||[]).includes(cond);
    const cNode = `cond:${cond}`;
    addNode({
      node_id: cNode,
      category: 'confirmed_condition',
      label_en: `${confirmed?'Documented condition':'Selected for review'}: ${cond}`,
      label_bn: `${confirmed?'নথিভুক্ত অবস্থা':'পর্যালোচনার জন্য নির্বাচিত'}: ${cond}`,
      status: confirmed?'active':'suspected',
      canonical_ref: cond,
    });
    addEdge({
      edge_id: `edge:${cNode}->constraints`,
      source_id: cNode,
      destination_id: 'target:authorized_constraints',
      relationship_type: confirmed&&/ckd|renal|t2d|heart_failure|celiac/i.test(cond)
        ? 'established_clinical_dependency'
        : 'conditional_relationship',
      applicability_condition_en: confirmed?'Documented clinical condition; verify individual orders':'Selected clinical concern; not confirmed diagnosis or authorized constraint',
      applicability_condition_bn: confirmed?'নথিভুক্ত অবস্থা; ব্যক্তিগত নির্দেশ যাচাই করুন':'নির্বাচিত অবস্থা; নিশ্চিত রোগনির্ণয় বা অনুমোদিত সীমা নয়',
      evidence_reference: `DISEASE_RULES:${cond}`,
      verification_status: confirmed?'conditional_guideline':'unverified_pending',
      clinical_impact: confirmed&&/ckd|renal|heart_failure/i.test(cond) ? 'high_safety' : 'advisory_contextual',
      required_reassessment_action: ['clinical_conflicts', 'nutrient_priorities', 'renal_and_fluid_rx'],
    });
  }

  // Functional domains & gut symptoms -> exploratory / conditional vs established
  if (patient.gut_profile?.bloating && patient.gut_profile.bloating !== 'none') {
    addNode({
      node_id: 'sym:bloating',
      category: 'symptom',
      label_en: `Symptom: bloating (${patient.gut_profile.bloating})`,
      label_bn: `লক্ষণ: পেট ফাঁপা (${patient.gut_profile.bloating})`,
      status: 'active',
    });
    addNode({
      node_id: 'dom:assimilation',
      category: 'functional_domain',
      label_en: 'Functional Domain: Assimilation & GI Barrier',
      label_bn: 'ফাংশনাল ডোমেইন: পরিপাক ও শোষণ',
      status: 'active',
    });
    addEdge({
      edge_id: 'edge:sym:bloating->dom:assimilation',
      source_id: 'sym:bloating',
      destination_id: 'dom:assimilation',
      relationship_type: 'statistical_association',
      applicability_condition_en: 'Symptom-reported GI bloating; does not diagnose mucosal or enzyme pathology',
      applicability_condition_bn: 'লক্ষণভিত্তিক পেট ফাঁপা; এটি নিজেই কোনো ল্যাব রোগ নির্ণয় নয়',
      evidence_reference: 'R5 Functional Matrix (Symptom Observation)',
      verification_status: 'conditional_guideline',
      clinical_impact: 'advisory_contextual',
      relevant_uncertainty: 'Symptom score cannot be treated as biochemical malabsorption or deficiency proof.',
      required_reassessment_action: ['food_eligibility_and_recipes'],
    });
    addEdge({
      edge_id: 'edge:dom:assimilation->food_eligibility',
      source_id: 'dom:assimilation',
      destination_id: 'target:food_eligibility',
      relationship_type: 'biological_hypothesis',
      applicability_condition_en: 'Fermentable matrix & preparation tolerance hypothesis',
      applicability_condition_bn: 'খাদ্য প্রস্তুতি ও সহনশীলতা সংক্রান্ত হাইপোথিসিস',
      evidence_reference: 'Systems-Biology Assimilation Model (Hypothetical)',
      verification_status: 'exploratory_hypothesis',
      clinical_impact: 'advisory_contextual',
      relevant_uncertainty: 'Preclinical/functional hypothesis; never triggers hard food exclusion alone.',
      required_reassessment_action: ['food_eligibility_and_recipes'],
    });
  }

  // Medications -> Meal timing, Nutrient requirements, Interventions
  const unifiedMeds = resolveUnifiedPatientMedications(patient, medications);
  for (const med of unifiedMeds.active_records) {
    const mNode = `med:${med.id || med.generic_name}`;
    addNode({
      node_id: mNode,
      category: 'medication',
      label_en: `Medication: ${med.generic_name}${(med as any).dose_description ? ` (${(med as any).dose_description})` : ''}`,
      label_bn: `ওষুধ: ${med.generic_name}${(med as any).dose_description ? ` (${(med as any).dose_description})` : ''}`,
      status: 'active',
      canonical_ref: med.generic_name,
    });
    addEdge({
      edge_id: `edge:${mNode}->meal_timing`,
      source_id: mNode,
      destination_id: 'target:meal_timing',
      relationship_type: /insulin|sulfonylurea|levothyroxine|warfarin/i.test(med.generic_name)
        ? 'established_clinical_dependency'
        : 'conditional_relationship',
      applicability_condition_en: `Timing: ${med.relationship_to_meals || 'unspecified'} (${(med.administration_times || []).join(', ') || 'unscheduled'})`,
      applicability_condition_bn: `সময়: ${med.relationship_to_meals || 'অনির্দিষ্ট'}`,
      evidence_reference: 'R5 Medication & Insulin Intelligence',
      verification_status: 'verified_clinical_rule',
      clinical_impact: /insulin|sulfonylurea|levothyroxine|warfarin/i.test(med.generic_name) ? 'high_safety' : 'moderate_therapeutic',
      required_reassessment_action: ['meal_timing_and_cho', 'supplement_and_interactions', 'final_approval_gate'],
    });
  }

  // Labs -> Renal/Fluid & Priorities
  const labSummary = evaluateR7LaboratoryIntelligence({
    patient,
    visitId,
  });
  for (const [marker, obs] of Object.entries(labSummary.observations || {})) {
    if (!obs) continue;
    const usable=isEligibleCanonicalScalarObservation(obs);
    const verified=usable&&['clinician_verified','lab_document_reviewed'].includes(obs.verification_status);
    const lNode = `lab:${marker}`;
    addNode({
      node_id: lNode,
      category: 'lab_observation',
      label_en: `Lab ${marker}: ${usable?obs.normalized_value:'review required'} ${usable?(obs.canonical_unit||''):''}`.trim(),
      label_bn: `ল্যাব ${marker}: ${usable?obs.normalized_value:'পর্যালোচনা প্রয়োজন'} ${usable?(obs.canonical_unit||''):''}`.trim(),
      status: verified?'active':usable?'suspected':'missing_unknown',
      canonical_ref: marker,
    });
    // Map all catalogued usable labs to their existing seven functional systems.
    // These edges are advisory, not direct treatment constraints or causation.
    if(usable){
      const def=resolveCanonicalMarker(marker);
      for(const domain of def?.related_systems||[]){
        const dNode=`dom:${domain}`;
        addNode({node_id:dNode,category:'functional_domain',label_en:domain.replace(/_/g,' '),label_bn:domain.replace(/_/g,' '),status:'active'});
        addEdge({edge_id:`edge:${lNode}->${dNode}`,source_id:lNode,destination_id:dNode,relationship_type:'conditional_relationship',applicability_condition_en:'Relevant laboratory context; interpret alongside symptoms, intake, medication and physiological stage',applicability_condition_bn:'ল্যাব, উপসর্গ, খাদ্য, ওষুধ ও জীবনধাপ একসঙ্গে যাচাই করুন',evidence_reference:`R7:${marker}`,verification_status:verified?'conditional_guideline':'unverified_pending',clinical_impact:'advisory_contextual',required_reassessment_action:['nutrient_priorities','clinical_conflicts']});
      }
    }
    if (/egfr|potassium|phosphorus|creatinine|sodium/i.test(marker)) {
      addEdge({
        edge_id: `edge:${lNode}->renal`,
        source_id: lNode,
        destination_id: 'target:hydration',
        relationship_type: 'conditional_relationship',
        applicability_condition_en: 'Renal/electrolyte data or missing result prompts review of individual fluid/mineral orders; no automatic restriction',
        applicability_condition_bn: 'তরল ও খনিজের ব্যক্তিগত নির্দেশ যাচাই করুন; স্বয়ংক্রিয় সীমা নয়',
        evidence_reference: 'KDIGO / R7 Biomarker Intelligence',
        verification_status: verified?'conditional_guideline':'unverified_pending',
        clinical_impact: 'high_safety',
        required_reassessment_action: ['renal_and_fluid_rx', 'nutrient_priorities', 'clinical_conflicts'],
      });
    }
  }

  // Supplements -> Cumulative Exposure & Interactions
  for (const supp of r4Protocol?.supplements || []) {
    if (supp.approval_status === 'discontinued' || supp.approval_status === 'rejected') continue;
    const sNode = `supp:${supp.id}`;
    addNode({
      node_id: sNode,
      category: 'supplement_exposure',
      label_en: `Supplement: ${supp.generic_nutrient} (${supp.total_compound_dose})`,
      label_bn: `সাপ্লিমেন্ট: ${supp.generic_nutrient}`,
      status: 'active',
      canonical_ref: supp.id,
    });
    addEdge({
      edge_id: `edge:${sNode}->req`,
      source_id: sNode,
      destination_id: 'target:nutrient_requirements',
      relationship_type: 'established_clinical_dependency',
      applicability_condition_en: 'Active supplement dose adds to elemental UL and interaction load',
      applicability_condition_bn: 'সক্রিয় সাপ্লিমেন্ট মোট এলিমেন্টাল মাত্রা ও ইন্টারঅ্যাকশনে যুক্ত হয়',
      evidence_reference: 'R7 Supplement Intelligence',
      verification_status: 'verified_clinical_rule',
      clinical_impact: 'moderate_therapeutic',
      required_reassessment_action: ['supplement_and_interactions', 'nutrient_priorities'],
    });
  }

  // Allergies -> Food eligibility
  for (const allergy of patient.confirmed_allergies || []) {
    const aNode = `allergy:${allergy}`;
    addNode({
      node_id: aNode,
      category: 'food_characteristic',
      label_en: `Confirmed Allergy: ${allergy}`,
      label_bn: `নিশ্চিত অ্যালার্জি: ${allergy}`,
      status: 'active',
    });
    addEdge({
      edge_id: `edge:${aNode}->food_eligibility`,
      source_id: aNode,
      destination_id: 'target:food_eligibility',
      relationship_type: 'established_clinical_dependency',
      applicability_condition_en: 'Non-overridable food allergen exclusion',
      applicability_condition_bn: 'অ-পরিবর্তনযোগ্য অ্যালার্জি খাদ্য বর্জন নিয়ম',
      evidence_reference: 'P0 Allergen Exclusion Gate',
      verification_status: 'verified_clinical_rule',
      clinical_impact: 'high_safety',
      required_reassessment_action: ['food_eligibility_and_recipes', 'final_approval_gate'],
    });
  }

  // Longitudinal observations -> Intervention
  if (longitudinalRecord && longitudinalRecord.observations.length > 0) {
    addNode({
      node_id: 'long:observations',
      category: 'longitudinal_response',
      label_en: `Longitudinal Observations (${longitudinalRecord.observations.length})`,
      label_bn: `লংগিটিউডিনাল পর্যবেক্ষণ (${longitudinalRecord.observations.length})`,
      status: 'active',
    });
    addEdge({
      edge_id: 'edge:long->intervention',
      source_id: 'long:observations',
      destination_id: 'target:intervention',
      relationship_type: 'conditional_relationship',
      applicability_condition_en: 'Observed longitudinal trend prompts clinician reassessment; never infers causality automatically',
      applicability_condition_bn: 'ধারাবাহিক পরিবর্তন পুনর্মূল্যায়ন নির্দেশ করে; স্বয়ংক্রিয় কার্যকারণ দাবি করে না',
      evidence_reference: 'R10 Longitudinal Intelligence',
      verification_status: 'conditional_guideline',
      clinical_impact: 'advisory_contextual',
      required_reassessment_action: ['nutrient_priorities', 'clinical_conflicts'],
    });
  }

  // Link intermediate domain targets downstream to final intervention (forming clean DAG)
  addEdge({
    edge_id: 'edge:constraints->req',
    source_id: 'target:authorized_constraints',
    destination_id: 'target:nutrient_requirements',
    relationship_type: 'established_clinical_dependency',
    applicability_condition_en: 'Authorized limits bound feasible nutrient targets',
    applicability_condition_bn: 'অনুমোদিত সীমা পুষ্টি লক্ষ্যমাত্রা নির্ধারণ করে',
    evidence_reference: 'R5/R8 Canonical Constraint Model',
    verification_status: 'verified_clinical_rule',
    clinical_impact: 'high_safety',
    required_reassessment_action: ['nutrient_priorities', 'final_approval_gate'],
  });
  addEdge({
    edge_id: 'edge:meal_timing->intervention',
    source_id: 'target:meal_timing',
    destination_id: 'target:intervention',
    relationship_type: 'established_clinical_dependency',
    applicability_condition_en: 'Meal slots & medication gaps govern final diet schedule',
    applicability_condition_bn: 'খাবারের সময় ও ওষুধের ব্যবধান চূড়ান্ত ডায়েট সূচি নির্ধারণ করে',
    evidence_reference: 'R5 Insulin/DNI Timing Rules',
    verification_status: 'verified_clinical_rule',
    clinical_impact: 'high_safety',
    required_reassessment_action: ['meal_timing_and_cho', 'final_approval_gate'],
  });
  addEdge({
    edge_id: 'edge:food_eligibility->intervention',
    source_id: 'target:food_eligibility',
    destination_id: 'target:intervention',
    relationship_type: 'established_clinical_dependency',
    applicability_condition_en: 'Eligible foods and recipes feed diet generation',
    applicability_condition_bn: 'উপযোগী খাবার ও রেসিপি ডায়েট চার্টে ব্যবহৃত হয়',
    evidence_reference: 'R8/R9 Food Eligibility Engine',
    verification_status: 'verified_clinical_rule',
    clinical_impact: 'moderate_therapeutic',
    required_reassessment_action: ['food_eligibility_and_recipes'],
  });

  const allEdges = [...edges, ...extraEdgesForCycleCheck];
  const canonicalFp =
    uncertaintyAssessment?.context_fingerprint ||
    computeR16CanonicalContextFingerprint({
      patient,
      visitId,
      r5Contract: r5Contract || undefined,
      r4Protocol: r4Protocol || undefined,
      weeklyDietPlan: weeklyDietPlan || undefined,
      longitudinalRecord: longitudinalRecord || undefined,
    });

  const snapshotSignature = buildR17ClinicalSnapshotSignature({
    patient,
    medications,
    r4Protocol,
    longitudinalRecord,
    contextFingerprint: canonicalFp,
  });

  // Detect targeted reassessment triggers by comparing actual content digests (catches same-count changes!)
  const triggers: R17TargetedReassessmentTrigger[] = [];
  let cyclePreventedCount = 0;

  if (previousSignature) {
    const checkDomainChange = (
      changedDomain: R17TargetedReassessmentTrigger['changed_domain'],
      changed: boolean,
      startNodes: string[],
      summaryEn: string,
      summaryBn: string,
      highSafety: boolean
    ) => {
      if (!changed) return;
      const bfs = collectDownstreamAffectedNodes(startNodes, allEdges);
      cyclePreventedCount += bfs.cyclePreventedCount;
      triggers.push({
        trigger_id: `reassess_${changedDomain}_${snapshotSignature.context_fingerprint}`,
        changed_domain: changedDomain,
        change_summary_en: summaryEn,
        change_summary_bn: summaryBn,
        affected_node_ids: bfs.affectedNodeIds,
        affected_reassessment_domains: bfs.reassessmentActions.length > 0 ? bfs.reassessmentActions : ['nutrient_priorities'],
        auto_mutates_prescription: false,
        requires_clinician_review: highSafety || bfs.reassessmentActions.includes('final_approval_gate'),
        detected_from_fingerprint: snapshotSignature.context_fingerprint,
      });
    };

    const medStarts = nodes.filter(n => n.category === 'medication').map(n => n.node_id);
    checkDomainChange(
      'medication_content',
      previousSignature.medications_digest !== snapshotSignature.medications_digest,
      medStarts.length > 0 ? medStarts : ['target:meal_timing'],
      'Medication regimen, dose, or administration timing changed; meal timing and carbohydrate distribution review required.',
      'ওষুধের তালিকা, মাত্রা বা গ্রহণের সময় পরিবর্তিত হয়েছে; খাবারের সময় ও কার্বোহাইড্রেট পর্যালোচনা প্রয়োজন।',
      true
    );

    const renalStarts = nodes.filter(n => n.node_id.startsWith('lab:') && /egfr|potassium|phosphorus|creatinine|sodium/i.test(n.node_id)).map(n => n.node_id);
    checkDomainChange(
      'renal_lab',
      previousSignature.renal_labs_digest !== snapshotSignature.renal_labs_digest,
      renalStarts.length > 0 ? renalStarts : ['target:hydration', 'target:authorized_constraints'],
      'Renal or electrolyte lab observation changed; renal nutrition and fluid prescription review required.',
      'কিডনি বা ইলেক্ট্রোলাইট ল্যাব মান পরিবর্তিত হয়েছে; রেনাল পুষ্টি ও তরল সীমা পর্যালোচনা প্রয়োজন।',
      true
    );

    const suppStarts = nodes.filter(n => n.category === 'supplement_exposure').map(n => n.node_id);
    checkDomainChange(
      'supplement_dose',
      previousSignature.supplements_digest !== snapshotSignature.supplements_digest,
      suppStarts.length > 0 ? suppStarts : ['target:nutrient_requirements'],
      'Supplement dose or active product changed; cumulative elemental exposure and interaction review required.',
      'সাপ্লিমেন্টের মাত্রা বা পণ্য পরিবর্তিত হয়েছে; মোট এলিমেন্টাল মাত্রা ও ইন্টারঅ্যাকশন পর্যালোচনা প্রয়োজন।',
      true
    );

    const allergyStarts = nodes.filter(n => n.node_id.startsWith('allergy:')).map(n => n.node_id);
    checkDomainChange(
      'food_allergy',
      previousSignature.allergies_digest !== snapshotSignature.allergies_digest,
      allergyStarts.length > 0 ? allergyStarts : ['target:food_eligibility'],
      'Confirmed food allergy or clinician exclusion list updated; food eligibility and recipes require review.',
      'নিশ্চিত খাদ্য অ্যালার্জি বা নিষেধাজ্ঞা তালিকা হালনাগাদ হয়েছে; খাদ্য উপযোগিতা ও রেসিপি পর্যালোচনা প্রয়োজন।',
      true
    );

    checkDomainChange(
      'pregnancy_status',
      previousSignature.pregnancy_digest !== snapshotSignature.pregnancy_digest,
      [`pop:${patient.population_group}`],
      'Population/pregnancy or condition status changed; nutrition targets, fasting, and supplements require reassessment.',
      'রোগীর অবস্থা বা গর্ভাবস্থার তথ্য পরিবর্তিত হয়েছে; পুষ্টি, উপবাস ও সাপ্লিমেন্ট পুনর্মূল্যায়ন প্রয়োজন।',
      true
    );

    checkDomainChange(
      'longitudinal_observation',
      previousSignature.longitudinal_digest !== snapshotSignature.longitudinal_digest,
      ['long:observations'],
      'Longitudinal observation or follow-up correction detected; clinician review of nutrition priorities requested.',
      'লংগিটিউডিনাল পর্যবেক্ষণ বা সংশোধন শনাক্ত হয়েছে; পুষ্টি অগ্রাধিকার পর্যালোচনা প্রয়োজন।',
      false
    );
  } else if (extraEdgesForCycleCheck.length > 0) {
    // Explicit cycle guard telemetry when graph traversal is tested directly
    const bfs = collectDownstreamAffectedNodes(
      nodes.slice(0, 3).map(n => n.node_id),
      allEdges
    );
    cyclePreventedCount += bfs.cyclePreventedCount;
  }

  // Merge R10 Smart Reassessment findings without duplicating triggers
  if (longitudinalRecord) {
    const r10Res = evaluateSmartReassessmentTriggers({
      patient,
      visitId,
      longitudinalRecord,
      medications,
    });
    for (const r10 of r10Res.findings || []) {
      if ((r10.severity === 'urgent_escalation' || r10.severity === 'mandatory_review') && !triggers.some(t => t.trigger_id.includes(r10.trigger_id))) {
        triggers.push({
          trigger_id: `r10_${r10.trigger_id}`,
          changed_domain: 'longitudinal_observation',
          change_summary_en: (r10 as any).reason_en || (r10 as any).summary_en || `Smart reassessment triggered (${r10.trigger_id})`,
          change_summary_bn: (r10 as any).reason_bn || (r10 as any).summary_bn || `স্মার্ট পুনর্মূল্যায়ন প্রয়োজন (${r10.trigger_id})`,
          affected_node_ids: ['long:observations', 'target:intervention'],
          affected_reassessment_domains: ['nutrient_priorities', 'clinical_conflicts'],
          auto_mutates_prescription: false,
          requires_clinician_review: true,
          detected_from_fingerprint: snapshotSignature.context_fingerprint,
        });
      }
    }
  }

  return {
    patient_id: patient.id,
    visit_id: visitId,
    nodes,
    edges: allEdges,
    snapshot_signature: snapshotSignature,
    reassessment_triggers: triggers,
    cycle_prevented_count: cyclePreventedCount,
  };
}
