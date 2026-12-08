"""
SHUDDHO R18.1 — Database Validation Gate
Validates runtime foods.json integrity, identity preservation, duplicate freedom,
provenance, and independent source transcription checks before permitting --apply.
"""

from __future__ import annotations
from typing import Any, Dict, List


def validate_runtime_database(
    runtime_foods: List[Dict[str, Any]],
    legacy_foods: List[Dict[str, Any]],
    central_foods: List[Dict[str, Any]],
) -> List[str]:
    errors: List[str] = []

    ids = [str(f.get("id", "")) for f in runtime_foods]
    if len(ids) != len(set(ids)):
        errors.append("Duplicate runtime food IDs detected.")

    id_set = set(ids)
    missing_previous = {str(f.get("id")) for f in legacy_foods} - id_set
    if missing_previous: errors.append(f"Existing runtime IDs lost: {sorted(missing_previous)[:10]}")
    mapped_codes = [str(f.get("central_source_code")) for f in runtime_foods if f.get("central_source_code")]
    if len(mapped_codes) != len(set(mapped_codes)): errors.append("Duplicate central codes in runtime bundle")
    import math
    for f in runtime_foods:
        for section in ("per_100g", "micronutrients"):
            for name, value in (f.get(section) or {}).items():
                if value is not None and (isinstance(value, bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or value<0): errors.append(f"Invalid nutrient {f.get('id')}.{name}")
        ep=f.get("edible_portion_factor")
        if ep is not None and (isinstance(ep,bool) or not isinstance(ep,(int,float)) or not math.isfinite(ep) or not 0<ep<=1): errors.append(f"Invalid edible portion: {f.get('id')}")
    legacy_bd_ids = [
        str(f["id"])
        for f in legacy_foods
        if not str(f["id"]).startswith("f_intl_") and not str(f["id"]).startswith("f_usda_")
    ]
    missing_bd = [fid for fid in legacy_bd_ids if fid not in id_set]
    if missing_bd:
        errors.append(f"Missing original Bangladesh food IDs: {missing_bd[:5]}")

    for i in range(1, 17):
        intl_id = f"f_intl_{i:04d}"
        if intl_id not in id_set:
            errors.append(f"Missing legacy international food ID: {intl_id}")

    central_codes_in_runtime = {
        str(f.get("central_source_code"))
        for f in runtime_foods
        if f.get("central_source_code")
    }
    central_codes = {str(c.get("code", "")).strip() for c in central_foods}
    missing_central = central_codes - central_codes_in_runtime
    if missing_central:
        errors.append(f"Central source codes missing from runtime mapping: {sorted(list(missing_central))[:5]}")

    # Validate non-negative macros / micros where non-null & no negative edible portion
    by_code = {str(f.get("central_source_code")): f for f in runtime_foods if f.get("central_source_code")}

    def check_sample(code: str, field: str, expected: float, tol: float = 0.05):
        rec = by_code.get(code)
        if not rec:
            errors.append(f"Sample check food missing: {code}")
            return
        if field in ("kcal", "protein_g", "carbs_g", "fat_g", "fiber_g"):
            val = (rec.get("per_100g") or {}).get(field)
        else:
            val = (rec.get("micronutrients") or {}).get(field)
        if val is None or abs(float(val) - expected) > tol:
            errors.append(f"Sample check failed for {code}.{field}: expected {expected}, got {val}")

    # Mandatory Section 14 source transcription checks
    check_sample("01_0028", "vitamin_c_mg", 5.9)
    check_sample("03_0016", "vitamin_c_mg", 90.6)
    check_sample("03_0001", "calcium_mg", 114.0)
    check_sample("01_0037", "kcal", 109.0)
    check_sample("01_USDA_173904", "carbs_g", 57.6)
    check_sample("01_USDA_173904", "fiber_g", 10.1)

    oats = by_code.get("01_USDA_173904")
    if oats:
        total_carb = (oats.get("per_100g") or {}).get("total_carb_g")
        if total_carb is None or abs(float(total_carb) - 67.7) > 0.05:
            errors.append(f"USDA oats total_carb_g expected 67.7, got {total_carb}")
        if oats.get("edible_portion_factor") is not None:
            # Verify unknown edible_portion from USDA is NOT silently converted to 1.0 unless known
            prov = oats.get("edible_portion_provenance")
            if prov == "assumed_default_1":
                errors.append("USDA oats edible portion was silently assumed as 1.0.")

    return errors
