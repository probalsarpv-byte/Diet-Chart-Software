#!/usr/bin/env python3
"""
SHUDDHO R18.1 Reusable Central Food Database Importer

Supports:
  --ref <commit_sha>       Download and import from central repository ref
  --local-file <path>      Import from a local fct-unified-v72.json snapshot
  --dry-run                Validate, reconcile, and print diff summary without writing
  --apply                  Apply validated import to src/data/ and docs/qa/food-import/
  --rollback               Restore src/data/foods.json from latest rollback backup
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import shutil
import sys
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(SCRIPT_DIR))

from reconcile_food_identity import reconcile_food_identities
from validate_food_database import validate_runtime_database
from bundle_transaction import snapshot, seal, restore

DEFAULT_REF = "18b1c705445f2bb6cf0153c88829c4dbdda3e758"
CENTRAL_REPO = "probalsarpv-byte/bangladesh-food-composition-blogger"
CENTRAL_DB_VERSION = "V7.2"
SOURCE_EXPORT = "data/fct-unified-v72.json"
EXPECTED_SOURCE_HASH = "d00b1e986fb08a50bb4cc039c0015e916f5abd63761b4ef87501553cf814ace4"
RAW_BASE_URL = f"https://raw.githubusercontent.com/{CENTRAL_REPO}"

FOODS_PATH = REPO_ROOT / "src" / "data" / "foods.json"
COMP_DIR = REPO_ROOT / "src" / "data" / "food-composition"
QA_DIR = REPO_ROOT / "docs" / "qa" / "food-import"
ROLLBACK_DIR = SCRIPT_DIR / ".rollback"
SOURCES_DIR = SCRIPT_DIR / "sources"

PER_100G_FIELD_MAP: List[Tuple[str, str]] = [
    ("kcal", "energy_kcal"),
    ("protein_g", "protein_g"),
    ("carbs_g", "carb_g"),
    ("fat_g", "fat_g"),
    ("saturated_fat_g", "saturated_fat_g"),
    ("fiber_g", "fibre_g"),
    ("water_g", "water_g"),
    ("ash_g", "ash_g"),
    ("total_carb_g", "total_carb_g"),
    ("crude_fibre_g", "crude_fibre_g"),
]

MICRO_FIELD_MAP: List[Tuple[str, str]] = [
    ("calcium_mg", "calcium_mg"),
    ("iron_mg", "iron_mg"),
    ("magnesium_mg", "magnesium_mg"),
    ("phosphorus_mg", "phosphorus_mg"),
    ("potassium_mg", "potassium_mg"),
    ("sodium_mg", "sodium_mg"),
    ("zinc_mg", "zinc_mg"),
    ("copper_mg", "copper_mg"),
    ("selenium_mcg", "selenium_mcg"),
    ("vitamin_a_mcg", "vitamin_a_mcg"),
    ("retinol_mcg", "retinol_mcg"),
    ("beta_carotene_mcg", "beta_carotene_mcg"),
    ("vitamin_d_mcg", "vitamin_d_mcg"),
    ("vitamin_e_mg", "vitamin_e_mg"),
    ("vitamin_k_mcg", "vitamin_k_mcg"),
    ("thiamin_mg", "thiamin_mg"),
    ("riboflavin_mg", "riboflavin_mg"),
    ("niacin_mg", "niacin_mg"),
    ("vitamin_b6_mg", "vitamin_b6_mg"),
    ("folate_mcg", "folate_mcg"),
    ("vitamin_b12_mcg", "vitamin_b12_mcg"),
    ("vitamin_c_mg", "vitamin_c_mg"),
    ("choline_mg", "choline_mg"),
    ("manganese_mg", "manganese_mg"),
    ("pantothenic_acid_mg", "pantothenic_acid_mg"),
]

ADVANCED_TOP_FIELDS = [
    "monounsaturated_fat_g",
    "polyunsaturated_fat_g",
    "cholesterol_mg",
    "total_sugars_g",
    "beta_carotene_only_mcg",
    "alpha_tocopherol_mg",
    "niacin_only_mg",
    "energy_kj",
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def stable_json_bytes(obj: Any) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def download_if_needed(ref: str) -> Tuple[Path, Path, Path]:
    dest = SOURCES_DIR / ref
    dest.mkdir(parents=True, exist_ok=True)
    targets = {
        Path(SOURCE_EXPORT).name: f"{RAW_BASE_URL}/{ref}/{SOURCE_EXPORT}",
        "field-definitions.json": f"{RAW_BASE_URL}/{ref}/data/field-definitions.json",
        "validation.json": f"{RAW_BASE_URL}/{ref}/reports/validation.json",
    }
    for fname, url in targets.items():
        fpath = dest / fname
        if not fpath.exists() or fpath.stat().st_size == 0:
            req = urllib.request.Request(url, headers={"User-Agent": "SHUDDHO-Food-Importer/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                fpath.write_bytes(resp.read())
    return dest / Path(SOURCE_EXPORT).name, dest / "field-definitions.json", dest / "validation.json"


def load_central_bundle(ref: str, local_file: Optional[str]) -> Tuple[List[Dict[str, Any]], Dict[str, Any], Dict[str, Any], str]:
    if local_file:
        main_path = Path(local_file).resolve()
        if not main_path.exists():
            raise FileNotFoundError(f"Local central DB file not found: {main_path}")
        parent = main_path.parent
        fdef_path = parent / "field-definitions.json"
        val_path = parent / "validation.json"
    else:
        main_path, fdef_path, val_path = download_if_needed(ref)

    raw_bytes = main_path.read_bytes()
    source_sha256 = sha256_bytes(raw_bytes)
    if source_sha256 != EXPECTED_SOURCE_HASH: raise ValueError("Central source checksum differs from explicitly pinned hash")
    central_data = json.loads(raw_bytes.decode("utf-8"))
    if isinstance(central_data, dict) and "foods" in central_data:
        central_foods = central_data["foods"]
    elif isinstance(central_data, list):
        central_foods = central_data
    else:
        raise ValueError("Unsupported central DB structure")

    field_defs = json.loads(fdef_path.read_text(encoding="utf-8")) if fdef_path.exists() else {}
    validation_report = json.loads(val_path.read_text(encoding="utf-8")) if val_path.exists() else {}
    return central_foods, field_defs, validation_report, source_sha256


def is_finite_num(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val))


def round_clean(val: Optional[float]) -> Optional[float]:
    if val is None or not is_finite_num(val):
        return None
    f = float(val)
    if abs(f - round(f)) < 1e-9:
        return int(round(f)) if abs(f) >= 1 or f == 0 else round(f, 4)
    return round(f, 4)


def infer_raw_vs_cooked_state(name_en: str) -> str:
    n = (name_en or "").lower()
    if any(k in n for k in ["cooked", "boiled", "steamed", "roasted", "baked", "fried", "grilled", "toasted", "braised", "stewed"]):
        return "cooked"
    if any(k in n for k in ["dried", "dehydrated", "powder", "flour", "dry"]):
        return "dry"
    if any(k in n for k in ["canned", "juice", "oil", "paste", "butter", "cheese", "yogurt", "bread", "milk"]):
        return "processed"
    if "raw" in n:
        return "raw"
    return "unknown"


def map_central_category(central_cat: Optional[str], name_en: str, fat_g: Optional[float]) -> Tuple[str, str]:
    c = (central_cat or "").strip()
    n = (name_en or "").lower()
    if c == "Cereals and their products":
        return "grain", "grain"
    if c == "Pulses, legumes and their products":
        return "protein", "lean_protein"
    if c == "Fish, shellfish and their products":
        ex = "fatty_protein" if (fat_g is not None and fat_g >= 5.0) else "lean_protein"
        return "protein", ex
    if c in ("Meat, poultry and their products", "Eggs and their products"):
        ex = "fatty_protein" if (fat_g is not None and fat_g >= 7.0) else "lean_protein"
        return "protein", ex
    if c == "Milk and its products":
        return "dairy", "dairy"
    if c == "Fat and oils":
        return "fat_oil", "fat"
    if c == "Nuts, seeds and their products":
        return "seed_nut", "seed_nut"
    if c in ("Vegetables and their products", "Leafy vegetables", "Starchy roots, tubers and their products"):
        if c == "Starchy roots, tubers and their products" and any(k in n for k in ["potato", "yam", "cassava", "taro", "sweet potato"]):
            return "vegetable", "grain"
        return "vegetable", "vegetable"
    if c == "Fruits":
        return "fruit", "fruit"
    if c == "Spices, condiments and herbs":
        return "spice_herb", "spice_herb"
    if c == "Beverages":
        return "beverage", "beverage"
    # Miscellaneous fallback
    if any(k in n for k in ["sugar", "honey", "syrup", "jaggery"]):
        return "sweetener", "sweetener"
    if any(k in n for k in ["vinegar", "sauce", "mustard", "pickle"]):
        return "condiment", "condiment"
    return "condiment", "condiment"


def normalize_meta_entry(meta: Any, val: Any, fallback_status: str) -> Dict[str, Any]:
    if isinstance(meta, dict):
        return {
            "value": round_clean(val) if is_finite_num(val) else None,
            "status": meta.get("status") or fallback_status,
            "derivation_id": meta.get("derivation_id"),
            "source_nutrient_name": meta.get("source_nutrient_name"),
            "unit": meta.get("unit"),
            "pdf_page": meta.get("pdf_page"),
        }
    return {
        "value": round_clean(val) if is_finite_num(val) else None,
        "status": fallback_status,
    }


def extract_nutrient_pair(
    central_rec: Dict[str, Any],
    legacy_rec: Optional[Dict[str, Any]],
    shuddho_field: str,
    central_field: str,
    section: str,
    diffs: List[Dict[str, Any]],
) -> Tuple[Optional[float], Dict[str, Any]]:
    c_val = central_rec.get(central_field)
    # Check annex.FASAT fallback if saturated_fat_g is null at top-level
    if central_field == "saturated_fat_g" and c_val is None:
        annex = central_rec.get("annex") or {}
        if is_finite_num(annex.get("FASAT")):
            c_val = annex.get("FASAT")

    c_meta = (central_rec.get("nutrient_metadata") or {}).get(central_field)
    l_val = None
    if legacy_rec:
        container = legacy_rec.get(section) or {}
        l_val = container.get(shuddho_field)

    food_id = legacy_rec["id"] if legacy_rec else f"f_usda_{central_rec.get('source_record_id')}"
    code = central_rec.get("code", "")

    if is_finite_num(c_val):
        final_val = round_clean(float(c_val))
        status = (c_meta.get("status") if isinstance(c_meta, dict) else None) or "reported"
        if legacy_rec is not None and is_finite_num(l_val) and abs(float(l_val) - float(c_val)) > 1e-4:
            diffs.append({
                "food_id": food_id,
                "central_code": code,
                "nutrient": shuddho_field,
                "legacy_value": round_clean(float(l_val)),
                "central_value": final_val,
                "resolution": "central_updated",
            })
        elif legacy_rec is not None and l_val is None:
            diffs.append({
                "food_id": food_id,
                "central_code": code,
                "nutrient": shuddho_field,
                "legacy_value": "",
                "central_value": final_val,
                "resolution": "central_filled_null",
            })
        return final_val, normalize_meta_entry(c_meta, final_val, status)

    # Central is null/missing
    if central_field == "fibre_g" and is_finite_num(central_rec.get("crude_fibre_g")):
        return None, {"value": None, "status": "missing", "source_note": "Crude fibre cannot substitute for total dietary fibre"}
    if legacy_rec is not None and is_finite_num(l_val):
        final_val = round_clean(float(l_val))
        diffs.append({
            "food_id": food_id,
            "central_code": code,
            "nutrient": shuddho_field,
            "legacy_value": final_val,
            "central_value": "",
            "resolution": "preserved_legacy_supplemented",
        })
        return final_val, {
            "value": final_val,
            "status": "legacy_supplemented",
            "source_note": (legacy_rec.get("nutrient_provenance") or {}).get("supplemented_source") or legacy_rec.get("source_reference") or "Legacy SHUDDHO supplemented value",
        }

    # Both missing -> keep null (never coerce missing to zero)
    status = (c_meta.get("status") if isinstance(c_meta, dict) else None) or "missing"
    return None, normalize_meta_entry(c_meta, None, status)


def build_runtime_food_record(
    central_rec: Optional[Dict[str, Any]],
    legacy_rec: Optional[Dict[str, Any]],
    assigned_id: str,
    match_kind: str,
    diffs: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], Dict[str, Any], Optional[Dict[str, Any]]]:
    if central_rec is None and legacy_rec is not None:
        # Unmatched distinct legacy international food (f_intl_0010, f_intl_0011, f_intl_0012)
        rec = json.loads(json.dumps(legacy_rec))
        rec["raw_vs_cooked_state"] = rec.get("raw_vs_cooked_state") or infer_raw_vs_cooked_state(rec.get("name_en", ""))
        rec["review_status"] = rec.get("review_status") or "verified_legacy"
        prov_entry = {
            "source_id": "LEGACY_SHUDDHO_INTL",
            "central_source_code": None,
            "match_kind": match_kind,
            "fields": {},
        }
        for field, _ in PER_100G_FIELD_MAP:
            v = (rec.get("per_100g") or {}).get(field)
            prov_entry["fields"][field] = {
                "value": v,
                "status": "legacy_verified" if is_finite_num(v) else "missing",
            }
        for field, _ in MICRO_FIELD_MAP:
            v = (rec.get("micronutrients") or {}).get(field)
            prov_entry["fields"][field] = {
                "value": v,
                "status": "legacy_verified" if is_finite_num(v) else "missing",
            }
        return rec, prov_entry, None

    assert central_rec is not None
    c_code = central_rec["code"]
    name_bn = (legacy_rec.get("name_bn") if legacy_rec else None) or central_rec.get("name_bn") or central_rec.get("bangla_name") or central_rec.get("name_en") or c_code
    name_en = central_rec.get("name_en") or central_rec.get("english_name") or (legacy_rec.get("name_en") if legacy_rec else c_code)

    per_100g: Dict[str, Any] = {}
    micronutrients: Dict[str, Any] = {}
    prov_fields: Dict[str, Any] = {}

    for sh_field, c_field in PER_100G_FIELD_MAP:
        val, meta = extract_nutrient_pair(central_rec, legacy_rec, sh_field, c_field, "per_100g", diffs)
        if val is not None or sh_field in ("kcal", "protein_g", "carbs_g", "fat_g", "fiber_g"):
            per_100g[sh_field] = val
        prov_fields[sh_field] = meta

    for sh_field, c_field in MICRO_FIELD_MAP:
        val, meta = extract_nutrient_pair(central_rec, legacy_rec, sh_field, c_field, "micronutrients", diffs)
        if val is not None or (legacy_rec and sh_field in (legacy_rec.get("micronutrients") or {})):
            micronutrients[sh_field] = val
        elif sh_field in ("calcium_mg", "iron_mg", "magnesium_mg", "phosphorus_mg", "potassium_mg", "sodium_mg", "zinc_mg", "vitamin_a_mcg", "vitamin_d_mcg", "vitamin_e_mg", "vitamin_k_mcg", "vitamin_b12_mcg", "vitamin_c_mg", "folate_mcg"):
            micronutrients[sh_field] = None
        prov_fields[sh_field] = meta

    if legacy_rec is not None:
        cat = legacy_rec["category"]
        ex_group = legacy_rec["exchange_group"]
        sec_cats = legacy_rec.get("secondary_categories")
        raw_to_cooked = legacy_rec.get("raw_to_cooked_ratio", 1)
        gl = legacy_rec.get("glycemic_load", "low")
        est_gi = legacy_rec.get("estimated_gi")
        pral = legacy_rec.get("pral_score", 0)
        tags = list(legacy_rec.get("tags") or [])
        prep_bn = legacy_rec.get("prep_note_bn", "")
        prep_en = legacy_rec.get("prep_note_en", "")
        fodmap = legacy_rec.get("fodmap_level")
        purine = legacy_rec.get("purine_level")
        oxalate = legacy_rec.get("oxalate_level")
        histamine = legacy_rec.get("histamine_level")
        review_status = "flagged_for_review" if central_rec.get("source_review") else legacy_rec.get("review_status", "unreviewed_import")
    else:
        cat, ex_group = map_central_category(central_rec.get("category"), name_en, per_100g.get("fat_g"))
        sec_cats = None
        raw_to_cooked = None
        gl = None
        est_gi = None
        pral = None
        tags = []
        prep_bn = ""
        prep_en = ""
        fodmap = None
        purine = None
        oxalate = None
        histamine = None
        review_status = "flagged_for_review" if central_rec.get("source_review") else "unreviewed_import"

    # Edible portion: never coerce unknown USDA edible_portion=None to 1.0
    c_ep = central_rec.get("edible_portion")
    if is_finite_num(c_ep):
        edible_portion_factor = round_clean(float(c_ep))
        edible_portion_provenance = "central_published"
    elif legacy_rec is not None and is_finite_num(legacy_rec.get("edible_portion_factor")):
        edible_portion_factor = round_clean(float(legacy_rec["edible_portion_factor"]))
        edible_portion_provenance = "legacy_verified"
    else:
        edible_portion_factor = None
        edible_portion_provenance = "missing_unknown"

    sci_name = central_rec.get("scientific_name") or (legacy_rec.get("scientific_name") if legacy_rec else None)
    source_id = central_rec.get("source_id") or ("FCTB_2013" if not c_code.endswith("USDA_" + str(central_rec.get("source_record_id"))) else "USDA_SR_2018")
    source_record_id = str(central_rec.get("source_record_id")) if central_rec.get("source_record_id") is not None else c_code

    runtime_rec: Dict[str, Any] = {
        "id": assigned_id,
        "code": legacy_rec.get("code", c_code) if legacy_rec else c_code,
        "central_source_code": c_code,
        "source_id": source_id,
        "source_record_id": source_record_id,
        "name_bn": name_bn,
        "name_en": name_en,
        "category": cat,
        "exchange_group": ex_group,
        "per_100g": per_100g,
        "micronutrients": micronutrients,
        "raw_vs_cooked_state": infer_raw_vs_cooked_state(name_en),
        "raw_to_cooked_ratio": raw_to_cooked,
        "glycemic_load": gl,
        "pral_score": pral,
        "tags": tags,
        "prep_note_bn": prep_bn,
        "prep_note_en": prep_en,
        "edible_portion_factor": edible_portion_factor,
        "edible_portion_provenance": edible_portion_provenance,
        "review_status": review_status,
    }
    if sec_cats:
        runtime_rec["secondary_categories"] = sec_cats
    if est_gi is not None:
        runtime_rec["estimated_gi"] = est_gi
    if sci_name:
        runtime_rec["scientific_name"] = sci_name
    if legacy_rec and legacy_rec.get("source_reference"):
        previous_source = legacy_rec["source_reference"]
        prefix = f"Central DB {CENTRAL_DB_VERSION} ({source_id})"
        runtime_rec["source_reference"] = previous_source if previous_source.startswith(prefix) else f"{prefix}; {previous_source}"
    else:
        runtime_rec["source_reference"] = f"Central DB {CENTRAL_DB_VERSION} ({source_id}: {source_record_id})"
    if legacy_rec and legacy_rec.get("nutrient_provenance"):
        runtime_rec["nutrient_provenance"] = legacy_rec["nutrient_provenance"]
    if fodmap:
        runtime_rec["fodmap_level"] = fodmap
    if purine:
        runtime_rec["purine_level"] = purine
    if oxalate:
        runtime_rec["oxalate_level"] = oxalate
    if histamine:
        runtime_rec["histamine_level"] = histamine

    prov_entry = {
        "source_id": source_id,
        "source_record_id": source_record_id,
        "central_source_code": c_code,
        "match_kind": match_kind,
        "recipe_calculated": bool(central_rec.get("recipe_calculated")),
        "carb_estimated": bool(central_rec.get("carb_estimated")),
        "source_review": central_rec.get("source_review"),
        "fields": prov_fields,
    }

    adv_top = {k: round_clean(central_rec.get(k)) for k in ADVANCED_TOP_FIELDS if is_finite_num(central_rec.get(k))}
    annex = {k: round_clean(v) for k, v in (central_rec.get("annex") or {}).items() if is_finite_num(v)}
    adv_entry = None
    if adv_top or annex:
        adv_entry = {
            "central_source_code": c_code,
            "top_level": adv_top,
            "annex": annex,
        }

    return runtime_rec, prov_entry, adv_entry


def compute_coverage(foods: List[Dict[str, Any]]) -> Dict[str, int]:
    fields = [k for k, _ in PER_100G_FIELD_MAP] + [k for k, _ in MICRO_FIELD_MAP]
    counts: Dict[str, int] = {f: 0 for f in fields}
    for food in foods:
        p = food.get("per_100g") or {}
        m = food.get("micronutrients") or {}
        for k, _ in PER_100G_FIELD_MAP:
            if is_finite_num(p.get(k)):
                counts[k] += 1
        for k, _ in MICRO_FIELD_MAP:
            if is_finite_num(m.get(k)):
                counts[k] += 1
    return counts


def _run_import(ref: str, local_file: Optional[str], apply: bool) -> int:
    if not FOODS_PATH.exists():
        print(f"ERROR: Runtime foods.json missing at {FOODS_PATH}", file=sys.stderr)
        return 1

    # Load baseline legacy foods (or rollback backup if already applied once and re-running idempotently)
    current_foods = json.loads(FOODS_PATH.read_text(encoding="utf-8"))
    legacy_foods = current_foods
    previous_provenance = json.loads((COMP_DIR / "nutrientProvenance.json").read_text(encoding="utf-8")) if (COMP_DIR / "nutrientProvenance.json").exists() else {}
    previous_advanced = json.loads((COMP_DIR / "advancedNutrients.json").read_text(encoding="utf-8")) if (COMP_DIR / "advancedNutrients.json").exists() else {}
    previous_aliases = json.loads((COMP_DIR / "foodIdentityAliases.json").read_text(encoding="utf-8")) if (COMP_DIR / "foodIdentityAliases.json").exists() else {}

    central_foods, field_defs, validation_report, source_sha256 = load_central_bundle(ref, local_file)
    rec_result = reconcile_food_identities(legacy_foods, central_foods)

    unresolved_ambiguous = [
        c for c in rec_result["ambiguous_candidates"]
        if "kept separate" not in str(c.get("reason", ""))
    ]
    if unresolved_ambiguous or rec_result["duplicate_candidates"]:
        print("ERROR: Ambiguous or duplicate identity candidates found:", file=sys.stderr)
        print(json.dumps(unresolved_ambiguous + rec_result["duplicate_candidates"], indent=2), file=sys.stderr)
        return 1

    legacy_by_id = {f["id"]: f for f in legacy_foods}
    central_by_code = {f["code"]: f for f in central_foods}

    diffs: List[Dict[str, Any]] = []
    runtime_foods: List[Dict[str, Any]] = []
    provenance_map: Dict[str, Any] = {}
    advanced_map: Dict[str, Any] = {}
    identity_rows: List[Dict[str, Any]] = []

    # 1. Matched Bangladesh FCTB (381)
    for lid, ccode, _ in sorted(rec_result["matched_bd"], key=lambda x: x[0]):
        rec, prov, adv = build_runtime_food_record(central_by_code[ccode], legacy_by_id[lid], lid, "exact_bd_code", diffs)
        runtime_foods.append(rec)
        provenance_map[lid] = prov
        if adv:
            advanced_map[lid] = adv
        identity_rows.append({"shuddho_id": lid, "central_code": ccode, "match_kind": "exact_bd_code", "name_en": rec["name_en"]})

    # 2. Matched International -> USDA (13)
    for lid, ccode, _ in sorted(rec_result["matched_intl"], key=lambda x: x[0]):
        rec, prov, adv = build_runtime_food_record(central_by_code[ccode], legacy_by_id[lid], lid, "verified_intl_usda_match", diffs)
        runtime_foods.append(rec)
        provenance_map[lid] = prov
        if adv:
            advanced_map[lid] = adv
        identity_rows.append({"shuddho_id": lid, "central_code": ccode, "match_kind": "verified_intl_usda_match", "name_en": rec["name_en"]})

    # 3. Unmatched distinct legacy international foods (3: f_intl_0010..0012)
    for lid, _ in sorted(rec_result["unmatched_legacy"], key=lambda x: x[0]):
        rec, prov, _ = build_runtime_food_record(None, legacy_by_id[lid], lid, "preserved_distinct_legacy_intl", diffs)
        runtime_foods.append(rec)
        provenance_map[lid] = previous_provenance.get(lid, prov)
        if lid in previous_advanced: advanced_map[lid] = previous_advanced[lid]
        if lid in previous_aliases: rec_result["aliases"][lid] = previous_aliases[lid]
        identity_rows.append({"shuddho_id": lid, "central_code": rec.get("central_source_code") or "", "match_kind": "retained_previous_source_record", "name_en": rec["name_en"]})

    # 4. New central USDA records (131)
    for nid, ccode in sorted(rec_result["new_central"], key=lambda x: x[1]):
        rec, prov, adv = build_runtime_food_record(central_by_code[ccode], None, nid, "new_central_usda", diffs)
        runtime_foods.append(rec)
        provenance_map[nid] = prov
        if adv:
            advanced_map[nid] = adv
        identity_rows.append({"shuddho_id": nid, "central_code": ccode, "match_kind": "new_central_usda", "name_en": rec["name_en"]})

    for rec in runtime_foods:
        lid = rec["id"]
        if lid in legacy_by_id:
            old = legacy_by_id[lid]
            for k,v in old.items(): rec.setdefault(k,v)
            for section in ("per_100g", "micronutrients"):
                for k,v in (old.get(section) or {}).items():
                    if k not in rec[section]: rec[section][k] = v
        if lid in previous_provenance:
            old_fields=previous_provenance[lid].get("fields") or {}
            target_fields=provenance_map[lid].setdefault("fields", {})
            for k,v in old_fields.items(): target_fields.setdefault(k,v)
        if lid in previous_aliases and lid in rec_result["aliases"]:
            entry=rec_result["aliases"][lid];prior=previous_aliases[lid]
            entry["previous_codes"]=sorted(set((entry.get("previous_codes") or [])+(prior.get("previous_codes") or [])))
    # Validate before writing
    errors = validate_runtime_database(runtime_foods, legacy_foods, central_foods)
    if errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    before_cov = compute_coverage(legacy_foods)
    after_cov = compute_coverage(runtime_foods)
    foods_bytes = stable_json_bytes(runtime_foods)
    foods_digest = sha256_bytes(foods_bytes)

    review_flags = list(validation_report.get("source_review_flags") or [])
    for rf in runtime_foods:
        if rf.get("review_status") == "unreviewed_import":
            review_flags.append({
                "shuddho_id": rf["id"],
                "central_code": rf.get("central_source_code"),
                "flag": "unreviewed_import_requires_clinical_curation",
                "missing_edible_portion": rf.get("edible_portion_factor") is None,
            })

    summary = {
        "central_repo": CENTRAL_REPO,
        "central_database_version": CENTRAL_DB_VERSION,
        "source_commit_sha": ref,
        "central_source_sha256": source_sha256,
        "runtime_foods_sha256": foods_digest,
        "legacy_food_count": len(legacy_foods),
        "central_food_count": len(central_foods),
        "runtime_food_count": len(runtime_foods),
        "matched_bd_count": len(rec_result["matched_bd"]),
        "matched_intl_count": len(rec_result["matched_intl"]),
        "preserved_distinct_legacy_intl_count": len(rec_result["unmatched_legacy"]),
        "new_central_usda_count": len(rec_result["new_central"]),
        "nutrient_cell_diff_count": len(diffs),
        "review_flag_count": len(review_flags),
        "validation_passed": True,
    }

    print(json.dumps(summary, indent=2))
    if not apply:
        print("[DRY-RUN] Validation passed. No files modified.")
        return 0

    # Full-bundle rollback snapshot is created by run_import before application.

    FOODS_PATH.write_bytes(foods_bytes)
    COMP_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)

    manifest = {
        "schemaVersion": "1.0.0",
        "databaseVersion": CENTRAL_DB_VERSION,
        "sourceRepo": CENTRAL_REPO,
        "sourceCommitSha": ref,
        "centralSourceSha256": source_sha256,
        "runtimeFoodsSha256": foods_digest,
        "counts": {
            "totalRuntimeFoods": len(runtime_foods),
            "bangladeshFctbFoods": len(rec_result["matched_bd"]),
            "internationalLegacyPreserved": sum(f["id"].startswith("f_intl_") for f in runtime_foods),
            "newCentralUsdaFoods": sum(f["id"].startswith("f_usda_") for f in runtime_foods),
            "centralSourceTotalRecords": len(central_foods),
        },
        "coverageCounts": after_cov,
    }
    source_registry = {
        "schemaVersion": "1.0.0",
        "sources": [
            {
                "source_id": "FCTB_2013",
                "name": "Food Composition Table for Bangladesh (INFS/DU 2013 + Central V7.2)",
                "priority": 1,
                "recordCount": len(rec_result["matched_bd"]),
            },
            {
                "source_id": "USDA_SR_2018",
                "name": "USDA National Nutrient Database for Standard Reference Legacy Release",
                "priority": 2,
                "recordCount": len(rec_result["matched_intl"]) + len(rec_result["new_central"]),
            },
            {
                "source_id": "LEGACY_SHUDDHO_INTL",
                "name": "SHUDDHO Distinct Legacy International Foods (f_intl_0010..0012)",
                "priority": 3,
                "recordCount": len(rec_result["unmatched_legacy"]),
            },
        ],
    }

    (COMP_DIR / "databaseManifest.json").write_bytes(stable_json_bytes(manifest))
    (COMP_DIR / "nutrientRegistry.json").write_bytes(stable_json_bytes(field_defs))
    (COMP_DIR / "nutrientProvenance.json").write_bytes(stable_json_bytes(provenance_map))
    (COMP_DIR / "advancedNutrients.json").write_bytes(stable_json_bytes(advanced_map))
    (COMP_DIR / "foodIdentityAliases.json").write_bytes(stable_json_bytes(rec_result["aliases"]))
    (COMP_DIR / "sourceRegistry.json").write_bytes(stable_json_bytes(source_registry))

    (QA_DIR / "food-import-summary.json").write_bytes(stable_json_bytes(summary))
    (QA_DIR / "food-data-review-flags.json").write_bytes(stable_json_bytes(review_flags))

    with (QA_DIR / "food-identity-mapping.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["shuddho_id", "central_code", "match_kind", "name_en"])
        writer.writeheader()
        writer.writerows(identity_rows)

    with (QA_DIR / "nutrient-cell-diff.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["food_id", "central_code", "nutrient", "legacy_value", "central_value", "resolution"])
        writer.writeheader()
        writer.writerows(diffs)

    with (QA_DIR / "nutrient-coverage-before-after.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["nutrient", "before_count", "after_count", "delta"])
        writer.writeheader()
        for k in sorted(before_cov.keys()):
            writer.writerow({
                "nutrient": k,
                "before_count": before_cov[k],
                "after_count": after_cov[k],
                "delta": after_cov[k] - before_cov[k],
            })

    print(f"[APPLIED] Wrote {len(runtime_foods)} foods to {FOODS_PATH} and artifacts to {COMP_DIR} & {QA_DIR}.")
    return 0


def bundle_paths():
    return [FOODS_PATH]+[COMP_DIR / n for n in ("databaseManifest.json","nutrientRegistry.json","nutrientProvenance.json","advancedNutrients.json","foodIdentityAliases.json","sourceRegistry.json")]+[QA_DIR/n for n in ("food-import-summary.json","food-data-review-flags.json","food-identity-mapping.csv","nutrient-cell-diff.csv","nutrient-coverage-before-after.csv")]


def run_import(ref: str, local_file: Optional[str], apply: bool) -> int:
    if not apply: return _run_import(ref, local_file, False)
    backup=ROLLBACK_DIR / "bundle-v2"
    snapshot(REPO_ROOT,bundle_paths(),backup)
    try:
        rc=_run_import(ref,local_file,True)
        if rc: restore(REPO_ROOT,backup,False);return rc
        manifest=json.loads((COMP_DIR / "databaseManifest.json").read_text(encoding="utf-8"))
        if manifest["runtimeFoodsSha256"]!=sha256_file(FOODS_PATH): raise RuntimeError("Runtime manifest checksum mismatch")
        for p in bundle_paths():
            if not p.is_file():raise RuntimeError(f"Incomplete food bundle: {p}")
            if p.suffix==".json":json.loads(p.read_text(encoding="utf-8"))
        seal(REPO_ROOT,backup)
        print(f"Verified rollback bundle retained at {backup}; archive after review before another import.")
        return 0
    except BaseException:
        restore(REPO_ROOT,backup,False)
        raise


def run_rollback() -> int:
    backup=ROLLBACK_DIR / "bundle-v2"
    if not backup.exists():
        print("No full-bundle backup available; legacy foods-only rollback is unsafe.",file=sys.stderr);return 1
    restore(REPO_ROOT,backup)
    print("Full food database bundle restored and verified.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="SHUDDHO Central Food DB Importer")
    parser.add_argument("--ref", default=DEFAULT_REF, help="Central repo commit SHA")
    parser.add_argument("--local-file", default=None, help="Path to local fct-unified-v72.json")
    parser.add_argument("--dry-run", action="store_true", help="Validate without modifying files")
    parser.add_argument("--apply", action="store_true", help="Apply validated import")
    parser.add_argument("--rollback", action="store_true", help="Rollback foods.json")
    parser.add_argument("--source-path", default=SOURCE_EXPORT, help="Versioned export path relative to central repo")
    parser.add_argument("--source-version", default=CENTRAL_DB_VERSION)
    parser.add_argument("--source-sha256", default=EXPECTED_SOURCE_HASH)
    args = parser.parse_args()
    globals()["SOURCE_EXPORT"] = args.source_path
    globals()["CENTRAL_DB_VERSION"] = args.source_version
    globals()["EXPECTED_SOURCE_HASH"] = args.source_sha256.lower()
    if not args.rollback and (not re.fullmatch(r"[0-9a-fA-F]{40}", args.ref) or not re.fullmatch(r"[0-9a-f]{64}", EXPECTED_SOURCE_HASH) or not re.fullmatch(r"data/[A-Za-z0-9_.-]+\.json", SOURCE_EXPORT)):
        parser.error("Require immutable 40-character commit SHA, exact SHA256 and data/*.json source export")

    if args.rollback:
        return run_rollback()
    if args.dry_run and args.apply:
        print("ERROR: Use either --dry-run or --apply, not both.", file=sys.stderr)
        return 1
    return run_import(args.ref, args.local_file, apply=bool(args.apply))


if __name__ == "__main__":
    raise SystemExit(main())
