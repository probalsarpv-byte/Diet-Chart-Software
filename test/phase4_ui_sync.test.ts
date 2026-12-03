import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import foodsData from '../src/data/foods.json';
import { foodBelongsToCategory, getPreferredCookingFatKeywords } from '../src/engine/r8/foodFoundation';
import {
  getCanonicalMarkerId,
  R7_CANONICAL_TO_LEGACY_LAB_KEY,
  reconcilePatientLaboratories
} from '../src/engine/r7/labFoundation';
import type { FoodItem, PatientProfile } from '../src/types';

const foods = foodsData as unknown as FoodItem[];

test('Phase 4A: Cow Ghee cross-lists into both fat_oil and dairy categories', () => {
  const ghee = foods.find(f => f.id === 'f_13_0004');
  assert.ok(ghee, 'Cow Ghee f_13_0004 must exist');
  assert.equal(ghee.category, 'fat_oil');
  assert.ok(foodBelongsToCategory(ghee, 'fat_oil'));
  assert.ok(foodBelongsToCategory(ghee, 'dairy'));
  assert.equal(foodBelongsToCategory(ghee, 'vegetable'), false);
  assert.deepEqual(getPreferredCookingFatKeywords({ dietary_preferences: { preferred_oil: 'desi_ghee' } }).slice(0, 2), ['ghee, cow', 'ghee']);
});

test('Phase 4B: R7 canonical reconciliation supports phosphorus and reported_egfr projection', () => {
  assert.equal(getCanonicalMarkerId('serum_phosphorus'), 'phosphorus');
  assert.equal(getCanonicalMarkerId('reported_egfr'), 'reported_egfr');
  assert.equal(R7_CANONICAL_TO_LEGACY_LAB_KEY.reported_egfr, 'egfr');
  assert.equal(R7_CANONICAL_TO_LEGACY_LAB_KEY.phosphorus, 'phosphorus');

  const basePatient = {
    id: 'p_phase4_lab',
    name: 'Lab Sync Test',
    age: 54,
    sex: 'male',
    weight_kg: 72,
    height_cm: 168,
    selected_conditions: ['ckd_stage_1_3b'],
    current_visit_id: 'vis_phase4_1'
  } as unknown as PatientProfile;

  const recon = reconcilePatientLaboratories({
    patient: basePatient,
    visitId: 'vis_phase4_1',
    structuredEntries: {
      reported_egfr: {
        marker_id: 'reported_egfr',
        canonical_marker_id: 'reported_egfr',
        category: 'renal',
        name_en: 'Reported eGFR',
        name_bn: 'রিপোর্টেড ইজিএফআর',
        unit: 'mL/min/1.73m2',
        status: 'previously_tested',
        numeric_value: 28,
        original_value: 28,
        original_unit: 'mL/min/1.73m2',
        verification_status: 'clinician_verified',
        source_type: 'manual_clinician_entry',
        visit_id: 'vis_phase4_1'
      },
      phosphorus: {
        marker_id: 'phosphorus',
        canonical_marker_id: 'phosphorus',
        category: 'renal',
        name_en: 'Serum Phosphorus',
        name_bn: 'সিরাম ফসফরাস',
        unit: 'mg/dL',
        status: 'previously_tested',
        numeric_value: 5.4,
        original_value: 5.4,
        original_unit: 'mg/dL',
        verification_status: 'clinician_verified',
        source_type: 'manual_clinician_entry',
        visit_id: 'vis_phase4_1'
      }
    }
  });

  assert.equal(recon.latestByCanonical.reported_egfr?.normalized_value, 28);
  assert.equal(recon.latestByCanonical.phosphorus?.normalized_value, 5.4);
});

test('Phase 4C: UI files expose diagnosis toggle, phosphorus/eGFR sync, and hydration-safe Dashboard date', () => {
  const stepPathways = fs.readFileSync(path.resolve('src/components/assessment/StepCategoryPathways.tsx'), 'utf8');
  assert.match(stepPathways, /confirmed-clinical-diagnoses-selector/);
  assert.match(stepPathways, /toggleCondition\(rule\.id\)/);

  const stepLabs = fs.readFileSync(path.resolve('src/components/assessment/StepLaboratoryIntake.tsx'), 'utf8');
  assert.match(stepLabs, /serum_phosphorus:\s*'phosphorus'/);
  assert.match(stepLabs, /reported_egfr:\s*'reported_egfr'/);

  const dashboard = fs.readFileSync(path.resolve('src/components/tabs/DashboardTab.tsx'), 'utf8');
  assert.match(dashboard, /useEffect\(/);
  assert.doesNotMatch(dashboard, /const today\s*=\s*getDhakaTodayDateString\(\)/);
});
