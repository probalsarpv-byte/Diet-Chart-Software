/**
 * SHUDDHO Phase R9.1-B — Live Clinical Workflow Orchestrator & Navigation Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';

import { evaluateClinicalWorkflowOrchestrator } from '../src/engine/r91/workflowOrchestrator';
import { PatientProfile } from '../src/types';

function makePatient(overrides: Partial<PatientProfile> = {}): PatientProfile {
  return {
    schema_version: 2,
    id: 'pt_wf_1',
    name: 'Workflow Test Patient',
    age: 42,
    gender: 'female',
    phone: '01711111111',
    visit_date: '2026-11-30',
    current_phase: 1,
    height_cm: 160,
    weight_kg: 68,
    waist_cm: 88,
    activity_level: 'sedentary',
    sleep_hours: 7,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: [],
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: [],
    active_medications: [],
    gut_profile: {
      bloating: 'none',
      acid_reflux_hypoacidity: false,
      bristol_stool_score: 4,
      energy_score: 7,
      sleep_quality_score: 7,
      digestive_fire_agni: 'samagni'
    },
    labs: { lab_flags: [] },
    calculated: {
      bmi: 26.6,
      bmi_category_en: 'Overweight',
      bmi_category_bn: 'অতিরিক্ত ওজন',
      ibw_kg: 56,
      adjusted_bw_kg: 60,
      whtr: 0.55,
      whtr_risk_en: 'Moderate',
      whtr_risk_bn: 'মাঝারি',
      bmr: 1380,
      tdee: 1656,
      bmr_safe_calorie_floor: 1380,
      target_calories: 1550,
      target_protein_g: 75,
      target_carbs_g: 165,
      target_fat_g: 55,
      protein_ratio_used: '1.1 g/kg',
      population_group: 'adult_standard',
      bmr_floor_strategy: 'clamped_to_bmr',
      is_estimated: true,
      energy_calculation_method: 'Mifflin-St Jeor'
    },
    ...overrides
  };
}

describe('R9.1-B — Clinical Workflow Orchestrator & Pre-Intervention Stage', () => {
  it('1. Derives live awaiting_verification status when allergy/medication reconciliation is incomplete', () => {
    const wf = evaluateClinicalWorkflowOrchestrator({
      patient: makePatient({
        allergy_reconciliation_status: 'not_assessed',
        medication_reconciliation_status: 'not_assessed'
      })
    });

    assert.strictEqual(wf.stage_map.patient_intake_assessment.status, 'awaiting_verification');
    assert.strictEqual(wf.current_recommended_stage.stage_id, 'patient_intake_assessment');
    assert.ok(wf.stage_map.patient_intake_assessment.missing_inputs_en.some(m => m.includes('allergies')));
    assert.strictEqual(wf.stage_map.pre_intervention_report.status, 'not_started');
  });

  it('2. Blocks consultation and points directly to Systems Safety when critical acute escalation exists', () => {
    const wf = evaluateClinicalWorkflowOrchestrator({
      patient: makePatient({
        allergy_reconciliation_status: 'none_confirmed',
        medication_reconciliation_status: 'no_medications'
      }),
      r5Pathways: { selected_pathways: ['renal_electrolyte'] },
      r5NutritionContract: {
        patient_id: 'pt_wf_1',
        clinical_pathway_ids: ['renal_electrolyte'],
        nutrient_constraints: { carbohydrate_consistency_required: false },
        absolute_contraindications: [],
        conditional_cautions: [],
        meal_schedule_rules: { timing_buffers: [], fasting_eligible: true, fasting_contraindication_reasons: [] },
        acute_escalation: {
          required: true,
          message_en: 'Severe hyperkalemia K+ >= 6.0 mEq/L requires urgent medical review',
          message_bn: 'জরুরি পটাশিয়াম সতর্কতা',
          priority: 'CRITICAL_URGENT',
          block_release: true
        },
        provenance: { generated_at: new Date().toISOString(), engine_version: 'R9.1' }
      }
    });

    assert.strictEqual(wf.stage_map.systems_medication_safety.status, 'blocked');
    assert.strictEqual(wf.has_blocking_safety_issue, true);
    assert.strictEqual(wf.current_recommended_stage.stage_id, 'systems_medication_safety');
  });

  it('3. Transitions Pre-Intervention Report to awaiting_verification before Diet Prescription, and marks downstream dirty on edits', () => {
    const wfPendingSignOff = evaluateClinicalWorkflowOrchestrator({
      patient: makePatient({
        allergy_reconciliation_status: 'none_confirmed',
        medication_reconciliation_status: 'no_medications'
      }),
      r5Pathways: { is_explicitly_no_pathways: true },
      p2AnalysisResult: {
        report: { isApproved: false }
      } as any,
      isDietPlanDirty: true
    });

    assert.strictEqual(wfPendingSignOff.stage_map.patient_intake_assessment.status, 'approved');
    assert.strictEqual(wfPendingSignOff.stage_map.systems_medication_safety.status, 'approved');
    assert.strictEqual(wfPendingSignOff.stage_map.pre_intervention_report.status, 'awaiting_verification');
    assert.strictEqual(wfPendingSignOff.stage_map.nutrition_prescription.status, 'needs_review');
    assert.ok(wfPendingSignOff.downstream_stale_warnings_en.some(w => w.includes('Diet Plan requires regeneration')));

    const wfApproved = evaluateClinicalWorkflowOrchestrator({
      patient: makePatient({
        allergy_reconciliation_status: 'none_confirmed',
        medication_reconciliation_status: 'no_medications'
      }),
      r5Pathways: { is_explicitly_no_pathways: true },
      p2AnalysisResult: { report: { isApproved: true } } as any,
      weeklyDietPlan: { status: 'approved', is_approved: true, days: [{}] } as any,
      r4Protocol: { status: 'active', is_approved: true } as any,
      reportReleaseGate: { isEligible: true, blockingReasons: [], blockingReasons_bn: [] },
      isFinalPrescriptionReleased: true
    });

    assert.strictEqual(wfApproved.stage_map.pre_intervention_report.status, 'approved');
    assert.strictEqual(wfApproved.stage_map.nutrition_prescription.status, 'approved');
    assert.strictEqual(wfApproved.stage_map.lifestyle_supplements.status, 'approved');
    assert.strictEqual(wfApproved.stage_map.final_patient_prescription.status, 'released');
    assert.strictEqual(wfApproved.overall_progress_pct, 100);
  });
});
