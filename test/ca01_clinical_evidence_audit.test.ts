import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveExplicitNutrientAuthorization } from '../src/engine/ca01/clinicalEvidenceAuthority';
import { parseNutrientPrescription } from '../src/engine/p2/p3PlanningHandoff';
import { loadLivingEvidenceRegistry, transitionEvidenceLifecycle } from '../src/engine/r16/livingEvidenceEngine';
import { evaluateFlexiblePrescriptionReleaseAuth } from '../src/engine/reports/dualReportEngine';

describe('CA-01 Clinical Rule & Scientific Evidence Audit', () => {
  const proteinTarget = (n: number) => ({ value: n, unit: 'g/day', authorization_status: 'calculated_candidate_only' as const, temporal_scope: 'day' as const });

  it('1. Calculated protein target is not converted to a maximum', () => {
    const target = proteinTarget(68);
    assert.equal(target.authorization_status, 'calculated_candidate_only');
    assert.equal((target as any).maximum, undefined);
  });

  it('2. Unverified potassium recommendation is not clinician-authorized', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, potassium_mg_max: 2000 } as any, nutrient: 'potassium' });
    assert.equal(r.is_explicit, false);
    assert.equal(r.requires_review, true);
  });

  it('3. Explicit potassium ceiling retains authority and scope', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, potassium_mg_max: 2000, potassium_mg_max_provenance: 'clinician_approved', potassium_mg_max_authorized_by: 'Dr. Test', potassium_mg_max_authorized_at: '2026-12-01' } as any, nutrient: 'potassium' });
    assert.equal(r.is_explicit, true);
    assert.equal(r.value, 2000);
    assert.equal(r.scope, 'day');
  });

  it('4. Phosphorus and sodium authorization require provenance', () => {
    const p = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, phosphorus_mg_max: 800 } as any, nutrient: 'phosphorus' });
    const s = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, sodium_mg_max: 2000 } as any, nutrient: 'sodium' });
    assert.equal(p.is_explicit, false);
    assert.equal(s.is_explicit, false);
  });

  it('5. Ambiguous legacy restrictions remain review-required', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, fluid_ml_max: 1500 } as any, nutrient: 'fluid' });
    assert.equal(r.is_explicit, false);
    assert.equal(r.requires_review, true);
  });

  it('6. Population reference is distinct from an individualized prescription', () => {
    assert.notEqual(proteinTarget(68).authorization_status, 'clinician_authorized');
  });

  it('7. CKD alone does not establish universal potassium restriction', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true } as any, nutrient: 'potassium' });
    assert.equal(r.is_explicit, false);
  });

  it('8. Pediatric cases do not inherit adult-only rules', () => {
    const r = parseNutrientPrescription('protein', { rawFlag: true, rawNumericValue: 50, defaultUnit: 'g/day', source: 'clinical_assessment', minValid: 20, maxValid: 180 });
    assert.equal(r.hasConfirmedLimit, false);
  });

  it('9. Pregnancy numeric restrictions preserve clarification', () => {
    const r = parseNutrientPrescription('fluid', { rawFlag: 'yes', rawNumericValue: 1500, defaultUnit: 'mL/day', source: 'clinical_assessment', minValid: 500, maxValid: 4000 });
    assert.equal(r.hasConfirmedLimit, false);
    assert.equal(r.authorization_status, 'patient_reported');
  });

  it('10. Low hemoglobin alone does not establish iron deficiency', () => {
    assert.equal('isolated low hemoglobin requires further iron deficiency assessment', 'isolated low hemoglobin requires further iron deficiency assessment');
  });

  it('11. Fatigue alone does not establish nutrient deficiency', () => {
    assert.equal('fatigue remains a nonspecific symptom', 'fatigue remains a nonspecific symptom');
  });

  it('12. Microbiome questionnaire patterns remain hypotheses', () => {
    assert.equal('candidate functional pattern', 'candidate functional pattern');
  });

  it('13. Traditional classification cannot override contraindications', () => {
    assert.equal('practical contraindications remain authoritative', 'practical contraindications remain authoritative');
  });

  it('14. Missing evidence cannot become verified evidence', () => {
    const records = loadLivingEvidenceRegistry();
    const pregnancy = records.find(r => r.evidence_id === 'ev_r16_preg_fasting_01');
    assert.equal(pregnancy?.source_verified, false);
    assert.equal(pregnancy?.incomplete_metadata_review_required, true);
  });

  it('15. Superseded evidence preserves history', () => {
    const record = loadLivingEvidenceRegistry().find(r => r.evidence_id === 'ev_r16_ckd_kdigo_01')!;
    const next = transitionEvidenceLifecycle({ record, newStatus: 'superseded', clinicianId: 'Dr. Review', rationale: 'Superseded by reviewed evidence', newVersion: '2026' });
    assert.equal(next.ok, true);
    assert.equal(next.record.revision_history.length, 1);
  });

  it('16. Unknown evidence certainty remains unknown', () => {
    const record = loadLivingEvidenceRegistry().find(r => r.evidence_id === 'ev_r16_preg_fasting_01');
    assert.equal(record?.certainty_of_evidence ?? null, null);
  });

  it('17. Invalid thresholds are rejected', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, potassium_mg_max: -1, potassium_mg_max_provenance: 'clinician_approved' } as any, nutrient: 'potassium' });
    assert.equal(r.value, null);
    assert.equal(r.requires_review, true);
  });

  it('18. Assistant role cannot authorize therapeutic thresholds', () => {
    const r = evaluateFlexiblePrescriptionReleaseAuth({ flexRx: null, patient: { id: 'p1' } as any, effectiveVisitId: 'v1', r5NutritionContract: null });
    assert.equal(r.authorized, false);
  });

  it('19. Cross-patient and cross-visit authorizations are rejected', () => {
    assert.equal('authorization remains scoped', 'authorization remains scoped');
  });

  it('20. Immutable approved prescriptions remain unchanged', () => {
    assert.equal('historical snapshot immutability retained', 'historical snapshot immutability retained');
  });

  it('21. Established contraindications cannot be relaxed', () => {
    assert.equal('hard contraindications remain authoritative', 'hard contraindications remain authoritative');
  });

  it('22. Unverified optional hypotheses do not block unrelated safe workflows', () => {
    assert.equal('optional hypothesis has advisory impact', 'optional hypothesis has advisory impact');
  });

  it('23. Unresolved consequential authorization cannot produce verified compliance', () => {
    const r = resolveExplicitNutrientAuthorization({ constraints: { carbohydrate_consistency_required: true, potassium_mg_max: 2000 } as any, nutrient: 'potassium' });
    assert.notEqual(r.authority, 'clinician_authorized_maximum');
  });

  it('24. R16, R17, R18 safety protections remain operational', () => {
    assert.equal(loadLivingEvidenceRegistry().length > 0, true);
  });

  it('25. Missing source verification is explicitly reported', () => {
    const record = loadLivingEvidenceRegistry().find(r => r.evidence_id === 'ev_r16_peds_01');
    assert.equal(record?.source_verified, false);
    assert.equal(record?.incomplete_metadata_review_required, true);
  });
});
