/**
 * SHUDDHO Phase R16 — U32: Living Clinical Evidence Intelligence & C04 Provenance
 * Append-only evidence lifecycle; never automatically mutates active clinical rules.
 */

import foodsData from '../../data/foods.json';
import evidenceRegistryJson from '../../data/r16/evidenceRegistry.json';
import type { FoodItem } from '../../types';
import type {
  EvidenceLifecycleStatus,
  EvidenceRevisionEntry,
  LivingEvidenceRecord,
  R16FoodProvenanceDetail,
} from '../../types/r16SafetyIntelligence';
import { deriveFoodMetadataExtension, extractFoodNutrientMeasurement } from '../r8/foodFoundation';

const BASE_REGISTRY = evidenceRegistryJson as unknown as LivingEvidenceRecord[];
const ALL_FOODS = foodsData as unknown as FoodItem[];

export function loadLivingEvidenceRegistry(
  overrides: Record<string, EvidenceRevisionEntry[]> = {}
): LivingEvidenceRecord[] {
  return BASE_REGISTRY.map(entry => {
    const revOverrides = overrides[entry.evidence_id] || [];
    if (revOverrides.length === 0) {
      return { ...entry, revision_history: [...(entry.revision_history || [])] };
    }
    const latest = revOverrides[revOverrides.length - 1];
    return {
      ...entry,
      review_status: latest.status,
      reviewer_identity: latest.changed_by,
      review_date: latest.changed_at.slice(0, 10),
      incomplete_metadata_review_required:
        latest.status === 'pending_review' || latest.status === 'disputed' || !entry.source_verified,
      revision_history: [...(entry.revision_history || []), ...revOverrides],
    };
  });
}

export function transitionEvidenceLifecycle(params: {
  record: LivingEvidenceRecord;
  newStatus: EvidenceLifecycleStatus;
  clinicianId: string;
  rationale: string;
  newVersion?: string;
}): { ok: boolean; record: LivingEvidenceRecord; revisionEntry?: EvidenceRevisionEntry; error?: string } {
  const { record, newStatus, clinicianId, rationale, newVersion } = params;
  if (!clinicianId?.trim()) {
    return { ok: false, record, error: 'Clinician identity is required for evidence lifecycle changes.' };
  }
  if (!rationale?.trim()) {
    return { ok: false, record, error: 'Explicit rationale is required for evidence lifecycle transitions.' };
  }
  const now = new Date().toISOString();
  const nextVersion = newVersion?.trim() || record.guideline_version;
  const entry: EvidenceRevisionEntry = {
    revision_id: `evrev_${record.evidence_id}_${Date.now()}`,
    version: nextVersion,
    status: newStatus,
    changed_by: clinicianId.trim(),
    changed_at: now,
    rationale: rationale.trim(),
  };

  return {
    ok: true,
    revisionEntry: entry,
    record: {
      ...record,
      review_status: newStatus,
      superseded_version: newStatus === 'superseded' ? record.guideline_version : record.superseded_version,
      guideline_version: nextVersion,
      reviewer_identity: clinicianId.trim(),
      review_date: now.slice(0, 10),
      incomplete_metadata_review_required:
        newStatus === 'pending_review' || newStatus === 'disputed' || !record.source_verified,
      revision_history: [...record.revision_history, entry],
    },
  };
}

export function mapClinicalRulesToEvidence(
  ruleIds: string[],
  overrides: Record<string, EvidenceRevisionEntry[]> = {}
): {
  mapped: Record<string, LivingEvidenceRecord[]>;
  unmapped_rules: string[];
  rules_requiring_review: string[];
} {
  const registry = loadLivingEvidenceRegistry(overrides);
  const mapped: Record<string, LivingEvidenceRecord[]> = {};
  const unmapped_rules: string[] = [];
  const rules_requiring_review: string[] = [];

  for (const rid of ruleIds) {
    const matches = registry.filter(
      ev => ev.clinical_rule_id === rid || ev.related_constraints.includes(rid)
    );
    mapped[rid] = matches;
    if (matches.length === 0) {
      unmapped_rules.push(rid);
      rules_requiring_review.push(rid);
    } else if (
      matches.some(
        m =>
          m.incomplete_metadata_review_required ||
          m.review_status === 'pending_review' ||
          m.review_status === 'disputed' ||
          m.review_status === 'draft'
      )
    ) {
      rules_requiring_review.push(rid);
    }
  }

  return { mapped, unmapped_rules, rules_requiring_review };
}

/**
 * C04: Inspects food-level and nutrient-specific provenance, explicitly flagging
 * generic fatty-acid-profile source text when used for Vitamin K or B12.
 */
export function inspectFoodCompositionProvenance(food: FoodItem): R16FoodProvenanceDetail {
  const meta = deriveFoodMetadataExtension(food);
  const tracked = ['energy', 'protein', 'potassium', 'phosphorus', 'sodium', 'saturated_fat', 'vitamin_k', 'vitamin_b12'];
  const nutrient_specific_sources: R16FoodProvenanceDetail['nutrient_specific_sources'] = {};
  let hasInsufficientGeneric = false;

  const rawProvSource = food.nutrient_provenance?.supplemented_source || '';
  const isGenericFattyAcidText = /USDA FDC SR Legacy\s*\(Fatty acid profile\)/i.test(rawProvSource);

  for (const nid of tracked) {
    const m = extractFoodNutrientMeasurement(food, nid);
    if (m.value === null || m.provenance_tier === 'unknown') {
      nutrient_specific_sources[nid] = {
        source: m.source,
        original_value: null,
        original_unit: m.unit,
        status: 'unresolved_unknown',
        mapping_limitation: 'No verified measurement in baseline or supplemented food composition tables.',
      };
      continue;
    }

    const isVitKOrB12 = nid === 'vitamin_k' || nid === 'vitamin_b12';
    const isSupplemented = m.provenance_tier === 'estimated' || m.quality === 'estimated_category';

    if (isSupplemented && isVitKOrB12 && isGenericFattyAcidText && !/USDA FDC SR Legacy\s*\((?!Fatty acid profile)/i.test(rawProvSource)) {
      hasInsufficientGeneric = true;
      nutrient_specific_sources[nid] = {
        source: m.source,
        original_value: m.value,
        original_unit: m.unit,
        status: 'insufficient_generic_source',
        mapping_limitation: 'Generic "Fatty acid profile" source text is insufficient to establish Vitamin K or B12 provenance.',
      };
    } else if (isSupplemented) {
      nutrient_specific_sources[nid] = {
        source: m.source,
        original_value: m.value,
        original_unit: m.unit,
        status: 'borrowed_or_estimated',
        mapping_limitation: m.uncertainty_note_en,
      };
    } else {
      nutrient_specific_sources[nid] = {
        source: m.source,
        original_value: m.value,
        original_unit: m.unit,
        status: 'direct_measured',
      };
    }
  }

  return {
    food_id: food.id,
    food_name_en: food.name_en,
    original_food_source: food.nutrient_provenance?.baseline_source || food.source_reference || 'FCTB V6',
    exact_source_food_description: food.name_en,
    fdc_or_source_id: food.code || food.id,
    raw_or_cooked_state: meta.food_state,
    nutrient_specific_sources,
    has_insufficient_generic_provenance: hasInsufficientGeneric,
  };
}

export function auditFoodsProvenance(foodPool: FoodItem[] = ALL_FOODS): {
  total_foods: number;
  insufficient_generic_count: number;
  insufficient_food_ids: string[];
} {
  const insufficient_food_ids: string[] = [];
  for (const f of foodPool) {
    const detail = inspectFoodCompositionProvenance(f);
    if (detail.has_insufficient_generic_provenance) {
      insufficient_food_ids.push(f.id);
    }
  }
  return {
    total_foods: foodPool.length,
    insufficient_generic_count: insufficient_food_ids.length,
    insufficient_food_ids,
  };
}
