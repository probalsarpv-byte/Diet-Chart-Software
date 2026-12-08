"""
SHUDDHO R18.1 — Stage B: Food Identity Reconciliation
Matches Bangladesh FCTB foods by exact canonical code (01_0001 -> f_01_0001) and
reconciles legacy international records against central USDA SR Legacy foods using
exact source record IDs, raw/cooked state, fat content, and variety — never merging
nutritionally distinct foods by name similarity alone.
"""

from __future__ import annotations
from typing import Any, Dict, List, Tuple

# Explicit verified matches for legacy f_intl_0001..f_intl_0016 where food identity,
# raw/cooked state, and fat content align with V7.2 USDA SR Legacy records.
# Intentionally excluded:
# - f_intl_0010 (Raisins, dark, seedless): absent in V7.2
# - f_intl_0011 (Yogurt, Greek, plain, lowfat): distinct from 12_USDA_171304 (whole milk)
# - f_intl_0012 (Paneer): absent in V7.2
VERIFIED_INTL_TO_CENTRAL_CODE: Dict[str, str] = {
    "f_intl_0001": "06_USDA_170554",
    "f_intl_0002": "06_USDA_170567",
    "f_intl_0003": "01_USDA_173904",
    "f_intl_0004": "13_USDA_171413",
    "f_intl_0005": "08_USDA_171705",
    "f_intl_0006": "01_USDA_168874",
    "f_intl_0007": "03_USDA_170379",
    "f_intl_0008": "03_USDA_170427",
    "f_intl_0009": "03_USDA_169251",
    "f_intl_0013": "08_USDA_168153",
    "f_intl_0014": "08_USDA_167762",
    "f_intl_0015": "08_USDA_171711",
    "f_intl_0016": "15_USDA_170273",
}


def make_new_runtime_id(central_rec: Dict[str, Any]) -> str:
    code = str(central_rec.get("code", "")).strip()
    source_rec_id = str(central_rec.get("source_record_id", "")).strip()
    if "USDA" in code and source_rec_id:
        return f"f_usda_{source_rec_id}"
    safe = code.lower().replace("-", "_")
    return f"f_{safe}"


def reconcile_food_identities(
    legacy_foods: List[Dict[str, Any]],
    central_foods: List[Dict[str, Any]],
) -> Dict[str, Any]:
    legacy_by_id = {str(f["id"]): f for f in legacy_foods}
    central_by_code = {str(c.get("code", "")).strip(): c for c in central_foods}

    matched_bd: List[Tuple[str, str, str]] = []
    matched_intl: List[Tuple[str, str, str]] = []
    new_central: List[Tuple[str, str]] = []
    unmatched_legacy: List[Tuple[str, str]] = []
    ambiguous_candidates: List[Dict[str, Any]] = []
    duplicate_candidates: List[Dict[str, Any]] = []

    if len(legacy_by_id) != len(legacy_foods) or len(central_by_code) != len(central_foods) or '' in central_by_code:
        raise ValueError('Duplicate or empty identity in input bundle')
    used_central_codes = set()
    aliases: Dict[str, Dict[str, Any]] = {}

    # 1. Exact BD code reconciliation: f_01_0001 <-> 01_0001
    for lid, lfood in legacy_by_id.items():
        if lid.startswith("f_intl_"):
            continue
        # Prefer persisted source identity; never infer a new food from a similar name.
        code_candidate = str(lfood.get("central_source_code") or (lid[2:] if lid.startswith("f_") else lid))
        if code_candidate in central_by_code:
            used_central_codes.add(code_candidate)
            if lid.startswith("f_usda_") or "USDA" in code_candidate:
                matched_intl.append((lid, code_candidate, "preserved_central_identity"))
            else:
                matched_bd.append((lid, code_candidate, "exact_canonical_bd_code"))
            aliases[lid] = {
                "runtime_id": lid,
                "central_code": code_candidate,
                "previous_codes": [lid],
                "source_record_id": central_by_code[code_candidate].get("source_record_id") or code_candidate,
                "match_method": "exact_canonical_bd_code",
            }
        elif lid.startswith("f_usda_"):
            # Idempotent re-import of previously imported USDA food
            fdc = lid[len("f_usda_"):]
            found = next((c for c in central_foods if "USDA" in str(c.get("code", "")) and str(c.get("source_record_id", "")) == fdc), None)
            if found and lfood.get("central_source_code") and found["code"] != lfood["central_source_code"]:
                raise ValueError(f'Changed source identity for {lid}; manual reconciliation required')
            if found:
                ccode = str(found["code"])
                used_central_codes.add(ccode)
                matched_intl.append((lid, ccode, "exact_fdc_runtime_id"))
                aliases[lid] = {
                    "runtime_id": lid,
                    "central_code": ccode,
                    "previous_codes": [lid],
                    "source_record_id": fdc,
                    "match_method": "exact_fdc_runtime_id",
                }
            else:
                unmatched_legacy.append((lid, "unmatched_usda_legacy"))
        else:
            unmatched_legacy.append((lid, "unmatched_legacy_bd"))

    # 2. Legacy international f_intl_* reconciliation
    for lid in sorted(k for k in legacy_by_id if k.startswith("f_intl_")):
        target_code = legacy_by_id[lid].get("central_source_code") or VERIFIED_INTL_TO_CENTRAL_CODE.get(lid)
        if target_code and target_code in central_by_code:
            if target_code in used_central_codes: raise ValueError(f"Duplicate central mapping: {target_code}")
            used_central_codes.add(target_code)
            matched_intl.append((lid, target_code, "verified_intl_state_and_identity"))
            aliases[lid] = {
                "runtime_id": lid,
                "central_code": target_code,
                "previous_codes": [lid, str(legacy_by_id[lid].get("code", ""))],
                "source_record_id": str(central_by_code[target_code].get("source_record_id", "")),
                "match_method": "verified_intl_state_and_identity",
            }
        else:
            unmatched_legacy.append((lid, "no_nutritionally_equivalent_central_record"))
            if lid == "f_intl_0011" and "12_USDA_171304" in central_by_code:
                ambiguous_candidates.append({
                    "legacy_id": lid,
                    "legacy_name": legacy_by_id[lid].get("name_en"),
                    "candidate_central_code": "12_USDA_171304",
                    "candidate_name": central_by_code["12_USDA_171304"].get("name_en"),
                    "reason": "Fat content mismatch (lowfat legacy vs whole milk central); kept separate.",
                })

    # 3. Remaining new central foods
    seen_new_ids = set(legacy_by_id.keys())
    for cfood in central_foods:
        ccode = str(cfood.get("code", "")).strip()
        if ccode in used_central_codes:
            continue
        new_id = make_new_runtime_id(cfood)
        if new_id in seen_new_ids:
            duplicate_candidates.append({"central_code": ccode, "colliding_runtime_id": new_id})
            continue
        seen_new_ids.add(new_id)
        new_central.append((new_id, ccode))
        aliases[new_id] = {
            "runtime_id": new_id,
            "central_code": ccode,
            "previous_codes": [],
            "source_record_id": str(cfood.get("source_record_id") or ccode),
            "match_method": "new_central_record",
        }

    return {
        "matched_bd": matched_bd,
        "matched_intl": matched_intl,
        "new_central": new_central,
        "unmatched_legacy": unmatched_legacy,
        "ambiguous_candidates": ambiguous_candidates,
        "duplicate_candidates": duplicate_candidates,
        "aliases": aliases,
    }
