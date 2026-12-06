/**
 * SHUDDHO Phase R9.1 — Unified Canonical Medication Reconciliation Engine
 *
 * Single authoritative adapter ensuring every downstream clinical engine
 * (Insulin, Diabetes Med Risk, Fasting Safety, DNI/Supplements, Chronotherapy,
 * Exercise, Conflict Resolver, R5 Nutrition Contract, Reports) reads canonical
 * `R5MedicationRecord[]` as source of truth, decomposes fixed-dose combinations
 * cleanly, isolates inactive/discontinued entries, and falls back to legacy
 * `patient.active_medications` ONLY as explicitly flagged unverified records.
 */

import medicinesData from '../data/medicines.json';
import { MedicineItem, PatientProfile } from '../types';
import { R5MedicationRecord } from '../types/r5Systems';
import {
  identifyCombinationDrug,
  normalizeMedicationRecord
} from './r5MedicationSearchEngine';

const ALL_MEDICINE_CATALOG = medicinesData as MedicineItem[];

export const KNOWN_FIXED_DOSE_COMBO_TOKENS: Array<{
  pattern: RegExp;
  ingredients: string[];
}> = [
  { pattern: /\b(empagliflozin\s*\+\s*linagliptin|glyxambi|jardi\+lina)\b/i, ingredients: ['empagliflozin', 'linagliptin'] },
  { pattern: /\b(empagliflozin\s*\+\s*metformin|synjardy)\b/i, ingredients: ['empagliflozin', 'metformin'] },
  { pattern: /\b(dapagliflozin\s*\+\s*metformin|xigduo)\b/i, ingredients: ['dapagliflozin', 'metformin'] },
  { pattern: /\b(sitagliptin\s*\+\s*metformin|janumet)\b/i, ingredients: ['sitagliptin', 'metformin'] },
  { pattern: /\b(vildagliptin\s*\+\s*metformin|galvus met|vildamet)\b/i, ingredients: ['vildagliptin', 'metformin'] },
  { pattern: /\b(linagliptin\s*\+\s*metformin|jentadueto|linamet)\b/i, ingredients: ['linagliptin', 'metformin'] },
  { pattern: /\b(glimepiride\s*\+\s*metformin|amaryl m|glimemet)\b/i, ingredients: ['glimepiride', 'metformin'] },
  { pattern: /\b(gliclazide\s*\+\s*metformin|diamicron.*met)\b/i, ingredients: ['gliclazide', 'metformin'] },
  { pattern: /\b(pioglitazone\s*\+\s*metformin|actoplus)\b/i, ingredients: ['pioglitazone', 'metformin'] },
  { pattern: /\b(losartan\s*\+\s*hydrochlorothiazide|losartan.*hctz)\b/i, ingredients: ['losartan', 'hydrochlorothiazide'] },
  { pattern: /\b(telmisartan\s*\+\s*amlodipine)\b/i, ingredients: ['telmisartan', 'amlodipine'] },
  { pattern: /\b(telmisartan\s*\+\s*hydrochlorothiazide)\b/i, ingredients: ['telmisartan', 'hydrochlorothiazide'] }
];

export function extractDecomposedIngredients(genericName?: string, brandName?: string): string[] {
  const combined = `${genericName || ''} ${brandName || ''}`.trim();
  const combo = identifyCombinationDrug(genericName || '');
  if (combo.is_combination) {
    return Array.from(new Set(combo.individual_actives.map(s => s.toLowerCase())));
  }
  for (const known of KNOWN_FIXED_DOSE_COMBO_TOKENS) {
    if (known.pattern.test(combined)) {
      return [...known.ingredients];
    }
  }
  const single = (genericName || '').trim().toLowerCase();
  return single ? [single] : [];
}

function isRecordActiveStatus(status?: string, isHistorical?: boolean): boolean {
  if (isHistorical) return false;
  const s = (status || 'active').toLowerCase();
  return s === 'active' || s === '';
}

function legacyStringToUnverifiedR5Record(rawEntry: string, idx: number): R5MedicationRecord {
  const trimmed = (rawEntry || '').trim();
  const lower = trimmed.toLowerCase();

  // Do NOT allow a single-ingredient catalog entry (e.g. "Metformin") to swallow a combo string (e.g. "Glimepiride + Metformin")
  const matched = lower.includes('+')
    ? ALL_MEDICINE_CATALOG.find(m => lower === m.id.toLowerCase() || lower === m.generic_name.toLowerCase())
    : ALL_MEDICINE_CATALOG.find(m => {
        const genLower = m.generic_name.toLowerCase();
        const parts = genLower.split('/').map(p => p.trim());
        return (
          lower === m.id.toLowerCase() ||
          lower === genLower ||
          lower.includes(genLower) ||
          parts.some(p => p.length > 2 && lower.includes(p)) ||
          m.brand_names_bd.some(b => {
            const bL = b.toLowerCase();
            return lower === bL || (bL.length > 3 && lower.includes(bL));
          })
        );
      });

  const generic = matched ? matched.generic_name : trimmed;
  const ingredients = extractDecomposedIngredients(generic, matched ? undefined : trimmed);
  const norm = normalizeMedicationRecord({
    id: matched?.id || `legacy_med_${idx}`,
    generic_name: generic,
    brand_name: matched ? undefined : undefined,
    prescribed_dose: '',
    dose: 'UNKNOWN',
    frequency: 'UNKNOWN',
    route: generic.toLowerCase().includes('insulin') ? 'Subcutaneous' : 'Oral',
    administration_times: [],
    is_timing_unknown: true,
    relationship_to_meals: 'unknown',
    verification_status: 'unverified',
    status: 'active',
    source: 'legacy_record',
    notes: `Legacy unverified string (${trimmed}) — clinical dose, frequency, and timing reconciliation required.`
  });

  return {
    ...norm,
    active_ingredients: ingredients,
    is_combination_product: ingredients.length > 1,
    requires_reconciliation: true,
    reconciliation_notes: [
      `Legacy string entry "${trimmed}" converted to unverified draft record; confirm exact formulation, prescribed dose, frequency, and timing.`
    ]
  };
}

export type MedicationInteractionCoverageStatus =
  | 'verified_no_interaction'
  | 'interaction_identified'
  | 'incomplete_rule_coverage'
  | 'unknown_medication_identity'
  | 'missing_administration_info';

export interface MedicationInteractionAuditEntry {
  medication_id: string;
  generic_name: string;
  status: MedicationInteractionCoverageStatus;
  reason: string;
}

export interface UnifiedPatientMedicationResolution {
  /** Active canonical records (after deduplication and status filtering) */
  active_records: R5MedicationRecord[];
  /** Inactive / historical / held / discontinued records */
  inactive_records: R5MedicationRecord[];
  /** All deduplicated normalized records */
  all_records: R5MedicationRecord[];
  /** Every active decomposed generic ingredient token (lowercase) */
  active_ingredient_tokens: string[];
  /** Search tokens covering generic, brand, id, and decomposed ingredients for active records */
  active_search_tokens: string[];
  /** Whether legacy active_medications fallback had to be used */
  legacy_fallback_used: boolean;
  /** Unverified or incomplete active items needing reconciliation */
  missing_reconciliation_items: string[];
  unverified_count: number;
  source_authority: 'structured_r5' | 'verified_none' | 'legacy_unverified_fallback' | 'not_assessed';
  interaction_audit: MedicationInteractionAuditEntry[];
}

/**
 * Resolves the unified authoritative medication context for any patient state.
 * Priority:
 *   1. Verified "no current medications" flag when structured records are empty
 *   2. Explicit R5MedicationRecord[] parameter (if provided & non-empty)
 *   3. `patient.medication_records` (if present & non-empty)
 *   4. `patient.active_medications` legacy string array ONLY as unverified fallback
 */
export function resolveUnifiedPatientMedications(
  patient?: Partial<PatientProfile> | null,
  explicitR5Medications?: R5MedicationRecord[]
): UnifiedPatientMedicationResolution {
  const verifiedNoMeds = Boolean(patient?.medication_reconciliation?.verified_no_medications);
  const hasExplicit = Array.isArray(explicitR5Medications) && explicitR5Medications.length > 0;
  const patientStructured = Array.isArray(patient?.medication_records) ? patient!.medication_records! : [];
  const hasStructuredOnPatient = patientStructured.length > 0;

  let rawNormalized: R5MedicationRecord[] = [];
  let legacyFallbackUsed = false;
  let sourceAuthority: UnifiedPatientMedicationResolution['source_authority'] = 'not_assessed';

  if (hasExplicit) {
    rawNormalized = explicitR5Medications!.map(r => enrichNormalizedRecord(r));
    sourceAuthority = 'structured_r5';
  } else if (hasStructuredOnPatient) {
    rawNormalized = patientStructured.map(r => enrichNormalizedRecord(r));
    sourceAuthority = 'structured_r5';
  } else if (verifiedNoMeds) {
    rawNormalized = [];
    sourceAuthority = 'verified_none';
  } else if (Array.isArray(patient?.active_medications) && patient!.active_medications!.length > 0) {
    rawNormalized = patient!.active_medications!
      .map(s => (s || '').trim())
      .filter(Boolean)
      .map((s, idx) => legacyStringToUnverifiedR5Record(s, idx));
    legacyFallbackUsed = rawNormalized.length > 0;
    sourceAuthority = legacyFallbackUsed ? 'legacy_unverified_fallback' : 'not_assessed';
  }

  // Deduplicate cleanly preserving highest verification / richest record
  const dedupedMap = new Map<string, R5MedicationRecord>();
  for (const rec of rawNormalized) {
    const key = [
      (rec.generic_name || '').trim().toLowerCase(),
      (rec.brand_name || '').trim().toLowerCase(),
      (rec.prescribed_dose || '').trim().toLowerCase(),
      (rec.status || 'active').toLowerCase()
    ].join('|');
    const existing = dedupedMap.get(key);
    if (!existing) {
      dedupedMap.set(key, rec);
    } else {
      const rank = (v?: string) =>
        v === 'clinician_verified' ? 4 : v === 'prescription_documented' ? 3 : v === 'patient_reported' ? 2 : 1;
      if (rank(rec.verification_status) > rank(existing.verification_status)) {
        dedupedMap.set(key, rec);
      }
    }
  }

  const allRecords = Array.from(dedupedMap.values());
  const activeRecords = allRecords.filter(r => isRecordActiveStatus(r.status, r.is_historical));
  const inactiveRecords = allRecords.filter(r => !isRecordActiveStatus(r.status, r.is_historical));

  const ingredientSet = new Set<string>();
  const searchTokenSet = new Set<string>();
  const missingItems: string[] = [];
  const interactionAudit: MedicationInteractionAuditEntry[] = [];
  let unverifiedCount = 0;

  for (const r of activeRecords) {
    const ingredients = r.active_ingredients && r.active_ingredients.length > 0
      ? r.active_ingredients
      : extractDecomposedIngredients(r.generic_name, r.brand_name);
    for (const ing of ingredients) {
      ingredientSet.add(ing.toLowerCase());
      searchTokenSet.add(ing.toLowerCase());
    }
    if (r.generic_name) searchTokenSet.add(r.generic_name.toLowerCase());
    if (r.brand_name) searchTokenSet.add(r.brand_name.toLowerCase());
    if (r.id) searchTokenSet.add(r.id.toLowerCase());

    const label = r.brand_name ? `${r.brand_name} (${r.generic_name})` : r.generic_name;
    const isVerified = r.verification_status === 'clinician_verified' || r.verification_status === 'prescription_documented';
    if (!isVerified) {
      unverifiedCount++;
      missingItems.push(`${label}: verification pending (${r.verification_status || 'unverified'})`);
    }
    const missingDose = !r.prescribed_dose || r.prescribed_dose === 'UNKNOWN';
    const missingTiming = Boolean(r.is_timing_unknown || !r.administration_times || r.administration_times.length === 0);
    if (missingDose) {
      missingItems.push(`${label}: prescribed dose missing`);
    }
    if (missingTiming) {
      missingItems.push(`${label}: administration timing unrecorded`);
    }

    const interactionsList = (r as any).food_interactions;
    let covStatus: MedicationInteractionCoverageStatus = 'verified_no_interaction';
    let covReason = 'Verified medication rule coverage with no unaddressed food interaction.';
    if (!r.generic_name || r.generic_name.trim().toLowerCase() === 'unknown') {
      covStatus = 'unknown_medication_identity';
      covReason = 'Generic medication identity is unknown; interactions cannot be verified.';
      missingItems.push(`${label}: unknown medication identity`);
    } else if (missingDose || missingTiming || r.relationship_to_meals === 'unknown') {
      covStatus = 'missing_administration_info';
      covReason = 'Dose, timing, or meal relationship missing; drug-meal compatibility requires reconciliation.';
    } else if (r.rule_coverage === 'identity_only' || r.rule_coverage === 'partially_covered') {
      covStatus = 'incomplete_rule_coverage';
      covReason = `Medication rule coverage is ${r.rule_coverage}; missing interaction list must not be assumed interaction-free.`;
      missingItems.push(`${label}: incomplete food-interaction rule coverage (${r.rule_coverage})`);
    } else if (Array.isArray(interactionsList) && interactionsList.length > 0) {
      covStatus = 'interaction_identified';
      covReason = `${interactionsList.length} documented food/nutrient interaction(s) active.`;
    } else if (!Array.isArray(interactionsList) && r.rule_coverage !== 'fully_covered') {
      covStatus = 'incomplete_rule_coverage';
      covReason = 'Interaction list omitted and rule coverage is not verified fully_covered; requires clinical review.';
      missingItems.push(`${label}: interaction list missing without fully_covered verification`);
    }

    interactionAudit.push({
      medication_id: r.id,
      generic_name: r.generic_name,
      status: covStatus,
      reason: covReason
    });
  }

  return {
    active_records: activeRecords,
    inactive_records: inactiveRecords,
    all_records: allRecords,
    active_ingredient_tokens: Array.from(ingredientSet),
    active_search_tokens: Array.from(searchTokenSet),
    legacy_fallback_used: legacyFallbackUsed,
    missing_reconciliation_items: missingItems,
    unverified_count: unverifiedCount,
    source_authority: sourceAuthority,
    interaction_audit: interactionAudit
  };
}

function enrichNormalizedRecord(rec: any): R5MedicationRecord {
  const norm = normalizeMedicationRecord(rec);
  const ingredients = Array.isArray(rec.active_ingredients) && rec.active_ingredients.length > 0
    ? rec.active_ingredients.map((s: string) => s.toLowerCase())
    : extractDecomposedIngredients(norm.generic_name, norm.brand_name);

  return {
    ...norm,
    active_ingredients: ingredients,
    is_combination_product: ingredients.length > 1,
    insulin_class: rec.insulin_class,
    meal_timing_instruction: rec.meal_timing_instruction,
    total_daily_units: rec.total_daily_units,
    requires_reconciliation: rec.requires_reconciliation,
    reconciliation_notes: rec.reconciliation_notes
  };
}
