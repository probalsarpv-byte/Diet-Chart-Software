/**
 * SHUDDHO Phase R16 — U32: Living Clinical Evidence Intelligence & C04 Provenance
 * E07 Hardened:
 * - Append-only evidence lifecycle with full version/superseded reconstruction across reload
 * - Enforces governance rules (unverified evidence cannot become approved/authoritative merely via status transition)
 * - Never auto-activates clinical rule changes
 * - Separates shared knowledge governance from patient-specific applied evidence versions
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

export const SHARED_EVIDENCE_STORAGE_KEY = 'shuddho_r16_shared_evidence_governance_v1';

const ALLOWED_TRANSITIONS: Record<EvidenceLifecycleStatus, EvidenceLifecycleStatus[]> = {
  draft: ['pending_review', 'reviewed', 'disputed', 'retired'],
  pending_review: ['reviewed', 'approved', 'superseded', 'disputed', 'retired'],
  reviewed: ['approved', 'superseded', 'disputed', 'retired', 'pending_review'],
  approved: ['superseded', 'disputed', 'retired', 'reviewed'],
  superseded: ['retired', 'disputed'],
  disputed: ['pending_review', 'reviewed', 'retired'],
  retired: [],
};

export function loadLivingEvidenceRegistry(
  overrides: Record<string, EvidenceRevisionEntry[]> = {}
): LivingEvidenceRecord[] {
  return BASE_REGISTRY.map(entry => {
    const revOverrides = overrides[entry.evidence_id] || [];
    if (revOverrides.length === 0) {
      return {
        ...entry,
        incomplete_metadata_review_required:
          entry.incomplete_metadata_review_required ||
          !entry.source_verified ||
          entry.review_status === 'pending_review' ||
          entry.review_status === 'disputed' ||
          entry.review_status === 'draft',
        revision_history: [...(entry.revision_history || [])],
      };
    }

    let currentVersion = entry.guideline_version;
    let supersededVersion = entry.superseded_version;
    let status = entry.review_status;
    let reviewer = entry.reviewer_identity;
    let reviewDate = entry.review_date;

    for (const rev of revOverrides) {
      if (rev.status === 'superseded') {
        supersededVersion = currentVersion;
        if (rev.version && rev.version !== currentVersion) {
          currentVersion = rev.version;
        }
      } else if (rev.version && rev.version !== currentVersion) {
        supersededVersion = currentVersion;
        currentVersion = rev.version;
      }
      status = rev.status;
      reviewer = rev.changed_by;
      reviewDate = rev.changed_at.slice(0, 10);
    }

    return {
      ...entry,
      guideline_version: currentVersion,
      superseded_version: supersededVersion,
      review_status: status,
      reviewer_identity: reviewer,
      review_date: reviewDate,
      incomplete_metadata_review_required:
        status === 'pending_review' ||
        status === 'disputed' ||
        status === 'draft' ||
        !entry.source_verified,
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
    return { ok: false, record, error: 'Authorized clinician identity is required for evidence lifecycle changes.' };
  }
  if (!rationale?.trim()) {
    return { ok: false, record, error: 'Explicit rationale is required for evidence lifecycle transitions.' };
  }

  // E07: Enforce governance transition rules
  const allowedNext = ALLOWED_TRANSITIONS[record.review_status] || [];
  if (newStatus !== record.review_status && !allowedNext.includes(newStatus)) {
    return {
      ok: false,
      record,
      error: `Invalid evidence lifecycle transition from "${record.review_status}" to "${newStatus}".`,
    };
  }

  // E07: Unverified evidence must NOT become approved/authoritative merely by toggling status
  if (newStatus === 'approved' && !record.source_verified) {
    return {
      ok: false,
      record,
      error: 'Unverified evidence (source_verified=false) cannot be promoted to "approved" until primary source verification metadata is established.',
    };
  }

  const now = new Date().toISOString();
  const trimmedVersion = newVersion?.trim();
  const nextVersion = trimmedVersion || record.guideline_version;
  const versionChanged = Boolean(trimmedVersion && trimmedVersion !== record.guideline_version);

  const entry: EvidenceRevisionEntry = {
    revision_id: `evrev_${record.evidence_id}_${Date.now()}_${record.revision_history.length + 1}`,
    version: nextVersion,
    status: newStatus,
    changed_by: clinicianId.trim(),
    changed_at: now,
    rationale: rationale.trim(),
  };

  const nextSuperseded =
    newStatus === 'superseded' || versionChanged
      ? record.guideline_version
      : record.superseded_version;

  return {
    ok: true,
    revisionEntry: entry,
    record: {
      ...record,
      review_status: newStatus,
      superseded_version: nextSuperseded,
      guideline_version: nextVersion,
      reviewer_identity: clinicianId.trim(),
      review_date: now.slice(0, 10),
      incomplete_metadata_review_required:
        newStatus === 'pending_review' ||
        newStatus === 'disputed' ||
        newStatus === 'draft' ||
        !record.source_verified,
      revision_history: [...record.revision_history, entry],
    },
  };
}

export function buildPatientAppliedEvidenceVersions(
  overrides: Record<string, EvidenceRevisionEntry[]> = {}
): Record<string, { guideline_version: string; review_status: EvidenceLifecycleStatus; applied_at: string }> {
  const reg = loadLivingEvidenceRegistry(overrides);
  const now = new Date().toISOString();
  const out: Record<string, { guideline_version: string; review_status: EvidenceLifecycleStatus; applied_at: string }> = {};
  for (const r of reg) {
    out[r.evidence_id] = {
      guideline_version: r.guideline_version,
      review_status: r.review_status,
      applied_at: now,
    };
  }
  return out;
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
          m.review_status === 'draft' ||
          !m.source_verified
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
