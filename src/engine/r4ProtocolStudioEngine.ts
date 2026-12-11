/**
 * SHUDDHO Clinical Functional Nutrition Platform
 * Phase R4: Master Protocol Studio Orchestration Engine
 * 
 * Orchestrates:
 * 1. Automatic Clinical Protocol Generation
 * 2. Manual Protocol Template Instantiation
 * 3. Real-Time Re-evaluation of Chronotherapy & Multi-Axis Safety
 * 4. Immutable Versioning & Approval Gating
 */

import {
  R4ProtocolStudioData,
  LifestyleProtocol,
  ExerciseProtocol,
  SleepCircadianProtocol,
  HydrationProtocol,
  SupplementProtocolItem,
  R4SafetyEvaluation
} from '../types/r4Protocol';
import { PatientProfile } from '../types';
import { ClinicianAuthProfile } from '@/lib/supabaseClient';
import { generateLifestyleRecommendations } from './lifestyleEngine';
import { generateExerciseProtocol } from './exerciseEngine';
import { generateSleepCircadianProtocol } from './sleepEngine';
import { generateHydrationProtocol } from './hydrationEngine';
import { generateCandidateSupplements, fn06PlannedNutrientReview } from './supplementEngine';
import type { WeeklyDietPlan } from '../types';
import { buildChronotherapyTimeline } from './chronotherapyEngine';
import { evaluateR4ProtocolSafety } from './r4SafetyEngine';
import {currentICIResponse,type ICIResponseReview} from './p2/iciAdaptiveResponse';
import {currentDraftReview,channelNotes,supplementDraftNeedsReview,protocolExerciseReview,fn06ReportedSignals,type ICIDraftReview} from './p2/iciPrescriptionReview';

/**
 * Generate a complete, evidence-based automatic protocol draft for a patient.
 */
export function generateAutomaticProtocolDraft(
  patient: PatientProfile,
  clinician?: ClinicianAuthProfile,
  organizationId: string = 'org-shuddho-default',
  iciContext?: ICIDraftReview,
  iciResponseContext?: ICIResponseReview,
  currentDietPlan?: WeeklyDietPlan|null
): R4ProtocolStudioData {
  const lifestyle = generateLifestyleRecommendations(patient);
  const exercise = generateExerciseProtocol(patient);
  const sleep = generateSleepCircadianProtocol(patient);
  const hydration = generateHydrationProtocol(patient);
  const review=currentDraftReview(iciContext,patient.id,patient.current_visit_id);
  const response=currentICIResponse(iciResponseContext,patient.id,patient.current_visit_id);
  const supplements = generateCandidateSupplements(patient,review);
  if(response?.status==='available'){
    lifestyle.adherence_support_notes=[lifestyle.adherence_support_notes,...response.reviewReasons].filter(Boolean).join('\n');
    if(response.exposure?.actualExercise)exercise.risk_factors_evaluated.push('Previous exercise response recorded; review actual capacity and tolerability before progression.');
    if(response.exposure?.adverse.length)exercise.risk_factors_evaluated.push('Previous adverse response reported; reconcile its relation to exercise, diet, medication and supplements.');
  }
  if(review){
    const join=(...s:(string|undefined)[])=>s.filter(Boolean).join('\n');
    const lifestyleNotes=channelNotes(review,'lifestyle');
    lifestyle.adherence_support_notes=join(lifestyle.adherence_support_notes,...lifestyleNotes,...channelNotes(review,'diet'));
    sleep.sleep_regularity_goal_en=join(sleep.sleep_regularity_goal_en,...channelNotes(review,'sleep'));
    sleep.sleep_regularity_goal_bn=join(sleep.sleep_regularity_goal_bn,...channelNotes(review,'sleep','bn'));
    exercise.risk_factors_evaluated=[...new Set([...exercise.risk_factors_evaluated,...channelNotes(review,'exercise')])];
    if(protocolExerciseReview(review)){
      // Do not escalate exercise when safety evidence needs reconciliation. Existing exercise engine still runs first.
      exercise.overall_safety_status=review.blocked||exercise.overall_safety_status==='HARD_STOP'?'HARD_STOP':'REQUIRES_CLINICAL_REVIEW';
      exercise.cardiorespiratory_clearance_status=review.blocked?'strictly_contraindicated':exercise.cardiorespiratory_clearance_status==='strictly_contraindicated'?'strictly_contraindicated':'requires_medical_clearance';
      exercise.items=[];exercise.weekly_aerobic_minutes_target=0;exercise.weekly_resistance_sessions_target=0;
      exercise.clinical_contraindications=[...exercise.clinical_contraindications,'ICI: hold automatic exercise draft until clinical review; zero is not a prescribed target.'];
    }
    if(review.blocked||channelNotes(review,'hydration').length){
      hydration.requires_individualized_fluid_review=true;
      hydration.review_reason_en=join(hydration.review_reason_en,...channelNotes(review,'hydration'),...(review.blocked?review.blockingReasons:[]));
      hydration.review_reason_bn=join(hydration.review_reason_bn,...channelNotes(review,'hydration','bn'));
      hydration.hydration_events=[];hydration.total_scheduled_ml=0;
    }
    if(supplementDraftNeedsReview(review))for(const item of supplements){
      // Catalog doses are proposals, never current intake or authorized doses. Preserve identity, indication, safety and monitoring.
      if(item.approval_status!=='draft_candidate'||item.is_current_baseline_intake)continue;
      item.total_compound_dose='UNKNOWN';item.elemental_dose_numeric=undefined;item.elemental_dose_unit=undefined;item.prescribed_units_per_dose=undefined;item.product_strength_text=undefined;
      item.frequency='unknown';item.administration_time='UNKNOWN';item.relationship_to_food='unknown';item.is_dose_unknown=true;item.is_frequency_unknown=true;item.is_timing_unknown=true;
      item.ingredients=item.ingredients?.map(i=>({...i,elemental_amount_per_unit:undefined,prescribed_units_per_dose:undefined}));
      item.clinician_rationale=join(item.clinician_rationale,...channelNotes(review,'supplement'),'ICI: verify indication, form, dose, overlap and current labs before authorization.');
    }
  }

  if(response?.status==='invalid'||response?.exposure?.adverse.length||response?.historicalAdverse?.length){
    if(exercise.overall_safety_status!=='HARD_STOP')exercise.overall_safety_status='REQUIRES_CLINICAL_REVIEW';
    exercise.risk_factors_evaluated.push('ICI-E: reconcile prior adverse response or unreliable longitudinal record before exercise progression.');
    if(response.status==='invalid'){
      exercise.items=[];exercise.weekly_aerobic_minutes_target=0;exercise.weekly_resistance_sessions_target=0;
      if(exercise.cardiorespiratory_clearance_status!=='strictly_contraindicated')exercise.cardiorespiratory_clearance_status='requires_medical_clearance';
      hydration.requires_individualized_fluid_review=true;hydration.hydration_events=[];hydration.total_scheduled_ml=0;
      hydration.review_reason_en=[hydration.review_reason_en,'ICI-E: longitudinal record requires reconciliation before automated hydration scheduling.'].filter(Boolean).join('\n');
    }
    for(const item of supplements){if(item.approval_status!=='draft_candidate'||item.is_current_baseline_intake)continue;
      item.total_compound_dose='UNKNOWN';item.elemental_dose_numeric=undefined;item.elemental_dose_unit=undefined;item.prescribed_units_per_dose=undefined;item.product_strength_text=undefined;item.frequency='unknown';item.administration_time='UNKNOWN';item.relationship_to_food='unknown';item.is_dose_unknown=true;item.is_frequency_unknown=true;item.is_timing_unknown=true;
      item.ingredients=item.ingredients?.map(i=>({...i,elemental_amount_per_unit:undefined,prescribed_units_per_dose:undefined}));
      item.clinician_rationale=[item.clinician_rationale,'ICI-E: previous adverse response or unreliable history; reconcile actual exposure before repeating a candidate.'].filter(Boolean).join('\n');
    }
  }
  // FN06: functional capacity and history change the draft itself, not just explanatory text.
  const signals=new Set(fn06ReportedSignals(review));
  const capacityReview=signals.has('exercise_intolerance')||signals.has('edema_reported')||signals.has('muscle_loss_reported')||signals.has('unintentional_weight_loss')||signals.has('restricted_energy_intake');
  const adverseReview=response?.status==='invalid'||Boolean(response?.exposure?.adverse.length||response?.historicalAdverse?.length)||signals.has('historical_adverse_review');
  // A supplied foreign/stale context must not silently fall back to automatic activity progression.
  if(capacityReview||adverseReview||(iciContext&&!review)){
    if(exercise.overall_safety_status!=='HARD_STOP')exercise.overall_safety_status='REQUIRES_CLINICAL_REVIEW';
    if(exercise.cardiorespiratory_clearance_status!=='strictly_contraindicated')exercise.cardiorespiratory_clearance_status='requires_medical_clearance';
    exercise.items=[];exercise.weekly_aerobic_minutes_target=0;exercise.weekly_resistance_sessions_target=0;
    exercise.risk_factors_evaluated.push('FN06: review actual movement capacity, nutrition adequacy and previous response before selecting intensity or progression. No automatic escalation.');
  }
  // Adverse reports do not identify a safe product for re-challenge. Retain assessment notes, not a repeated automatic product.
  if(adverseReview||(iciContext&&!review)){
    const omitted=supplements.filter(s=>s.approval_status==='draft_candidate'&&!s.is_current_baseline_intake);
    if(omitted.length){lifestyle.adherence_support_notes=[lifestyle.adherence_support_notes,'FN06: automatic supplement review candidates withheld pending adverse/stale context reconciliation.'].filter(Boolean).join('\n');}
    for(let i=supplements.length-1;i>=0;i--)if(supplements[i].approval_status==='draft_candidate'&&!supplements[i].is_current_baseline_intake)supplements.splice(i,1);
  }
  fn06PlannedNutrientReview(patient,currentDietPlan,supplements);
  // Generated items must remain draft, even if the legacy baseline engine marked them approved.
  exercise.items=exercise.items.map(i=>i.approval_status==='approved'?{...i,approval_status:'draft' as const}:i);
  if(signals.has('shift_schedule_reported')||signals.has('shift_worker')||signals.has('irregular_meal_timing')){
    lifestyle.adherence_support_notes=[lifestyle.adherence_support_notes,'FN06: reconcile actual work, meal, sleep and medication schedule before fixed time recommendations.'].filter(Boolean).join('\n');
    lifestyle.recommendations=lifestyle.recommendations.map(r=>['daily_routine','light_exposure','sleep_hygiene','shift_work','work_rest'].includes(r.category)?{...r,is_active:false,suggested_time:'Requires individualized schedule review'}:r);
    sleep.sleep_regularity_goal_en=[sleep.sleep_regularity_goal_en,'FN06: verify work/sleep times; default clock times are not individualized orders.'].join(' ');
    sleep.sleep_regularity_goal_bn=[sleep.sleep_regularity_goal_bn,'কাজ ও ঘুমের প্রকৃত সময় যাচাই করুন।'].join(' ');
  }
  if(signals.has('food_access_barrier')||signals.has('cooking_barrier')||signals.has('reported_incomplete_meals')){
    lifestyle.adherence_support_notes=[lifestyle.adherence_support_notes,'FN06: prioritize feasible food access, cooking support and meal completion before adding burdensome routines.'].filter(Boolean).join('\n');
  }

  const medications = (patient.medication_records && patient.medication_records.length > 0)
    ? patient.medication_records
    : (patient.active_medications || []);

  const { timeline, conflicts } = buildChronotherapyTimeline(
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    medications
  );

  const safetyEvaluation = evaluateR4ProtocolSafety(
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    conflicts,
    patient
  );

  const now = new Date().toISOString();
  const protocolId = `proto-r4-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  return {
    id: protocolId,
    patient_id: patient.id,
    visit_id: patient.current_visit_id || undefined,
    organization_id: organizationId,
    version: 1,
    status: 'draft',
    is_approved: false,
    mode: 'automatic_generated',
    authoring_mode: 'automatic',
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    chronotherapy_timeline: timeline,
    safety_evaluation: safetyEvaluation,
    created_at: now,
    updated_at: now
  };
}

/**
 * Create a clean manual protocol template for a patient with genuinely empty custom lists.
 */
export function createManualProtocolTemplate(
  patient: PatientProfile,
  clinician?: ClinicianAuthProfile,
  organizationId: string = 'org-shuddho-default'
): R4ProtocolStudioData {
  const sleep = generateSleepCircadianProtocol(patient);
  const hydSafety = generateHydrationProtocol(patient);
  const hydration: HydrationProtocol = {
    ...hydSafety,
    hydration_events: [],
    total_scheduled_ml: 0
  };

  const lifestyle: LifestyleProtocol = {
    recommendations: [],
    overall_focus_en: 'Custom Clinician-Guided Lifestyle Plan',
    overall_focus_bn: 'চিকিৎসক পরিচালিত কাস্টম জীবনযাত্রা পরিকল্পনা'
  };

  const exercise: ExerciseProtocol = {
    items: [],
    overall_safety_status: 'SAFE',
    clinical_contraindications: [],
    risk_factors_evaluated: [],
    cardiorespiratory_clearance_status: 'cleared_standard',
    weekly_aerobic_minutes_target: 150,
    weekly_resistance_sessions_target: 2
  };

  const supplements: SupplementProtocolItem[] = [];

  const medications = (patient.medication_records && patient.medication_records.length > 0)
    ? patient.medication_records
    : (patient.active_medications || []);

  const { timeline, conflicts } = buildChronotherapyTimeline(
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    medications
  );

  const safetyEvaluation = evaluateR4ProtocolSafety(
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    conflicts,
    patient
  );

  const now = new Date().toISOString();
  const protocolId = `proto-r4-man-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  return {
    id: protocolId,
    patient_id: patient.id,
    visit_id: patient.current_visit_id || undefined,
    organization_id: organizationId,
    version: 1,
    status: 'draft',
    is_approved: false,
    mode: 'manual_created',
    authoring_mode: 'manual_assisted',
    lifestyle,
    exercise,
    sleep,
    hydration,
    supplements,
    chronotherapy_timeline: timeline,
    safety_evaluation: safetyEvaluation,
    created_at: now,
    updated_at: now
  };
}

/**
 * Generates on-demand candidate protocol items (lifestyle, exercise, hydration, supplements)
 * for Manual Assisted / Hybrid review without modifying the current protocol until clinician applies.
 */
export function getProtocolCandidateSuggestions(patient: PatientProfile): {
  lifestyle: LifestyleProtocol['recommendations'];
  exercise: ExerciseProtocol['items'];
  hydration: HydrationProtocol['hydration_events'];
  supplements: SupplementProtocolItem[];
  sleep: ReturnType<typeof generateSleepCircadianProtocol>;
  stress_management: LifestyleProtocol['recommendations'];
} {
  const allLifestyle = generateLifestyleRecommendations(patient).recommendations;
  return {
    lifestyle: allLifestyle,
    exercise: generateExerciseProtocol(patient).items,
    hydration: generateHydrationProtocol(patient).hydration_events,
    supplements: generateCandidateSupplements(patient),
    sleep: generateSleepCircadianProtocol(patient),
    stress_management: allLifestyle.filter(r => r.category === 'stress_management' || r.category === 'work_rest')
  };
}

/**
 * Marks an optional Protocol Studio section or module as reviewed & not clinically indicated
 * without silently erasing active interventions in other indicated sections (E04 Section 27).
 */
export function markProtocolReviewedNotIndicated(
  protocol: R4ProtocolStudioData,
  clinicianName?: string,
  sections: string[] = ['supplements', 'exercise', 'lifestyle']
): R4ProtocolStudioData {
  const now = new Date().toISOString();
  const existingSections = Array.isArray(protocol.reviewed_not_indicated_sections)
    ? protocol.reviewed_not_indicated_sections
    : [];
  const mergedSections = Array.from(new Set([...existingSections, ...sections]));
  return {
    ...protocol,
    reviewed_not_indicated: true,
    reviewed_not_indicated_sections: mergedSections,
    reviewed_by: clinicianName || 'Clinician Review',
    reviewed_at: now,
    updated_at: now
  };
}

/**
 * Recalculate chronotherapy timeline and multi-axis safety evaluation
 * following any manual edit to any protocol section.
 */
export function recalculateProtocolSafety(
  protocol: R4ProtocolStudioData,
  patient: PatientProfile
): R4ProtocolStudioData {
  // 1. Recalculate total hydration volume
  const totalHydrationScheduled = protocol.hydration.hydration_events.reduce(
    (sum, evt) => sum + (evt.volume_ml || 0),
    0
  );
  const updatedHydration: HydrationProtocol = {
    ...protocol.hydration,
    total_scheduled_ml: totalHydrationScheduled
  };

  // 2. Rebuild Chronotherapy timeline
  const medications = (patient.medication_records && patient.medication_records.length > 0)
    ? patient.medication_records
    : (patient.active_medications || []);

  const { timeline, conflicts } = buildChronotherapyTimeline(
    protocol.lifestyle,
    protocol.exercise,
    protocol.sleep,
    updatedHydration,
    protocol.supplements,
    medications
  );

  // 3. Re-evaluate safety gates
  const safetyEvaluation = evaluateR4ProtocolSafety(
    protocol.lifestyle,
    protocol.exercise,
    protocol.sleep,
    updatedHydration,
    protocol.supplements,
    conflicts,
    patient
  );

  return {
    ...protocol,
    hydration: updatedHydration,
    chronotherapy_timeline: timeline,
    safety_evaluation: safetyEvaluation,
    mode: protocol.mode === 'automatic_generated' ? 'hybrid_edited' : protocol.mode,
    updated_at: new Date().toISOString()
  };
}
