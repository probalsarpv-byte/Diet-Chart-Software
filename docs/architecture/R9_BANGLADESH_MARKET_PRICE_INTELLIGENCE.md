# SHUDDHO Phase R9 — Hybrid Bangladesh Market Price Intelligence Architecture

**Registered Feature Scope:** `U09`, `U10`, `U12`, `U13` + Flexible/Hybrid Nutrition Prescription Addendum (`Sections 51–62`)  
**Deployment Model:** Zero-cost static/local repository architecture (NO production Supabase DDL or paid APIs)

---

## 1. Dual-Layer Affordability Methodology

- **Layer A — Structural Baseline Affordability (`economy | moderate | premium | luxury | unclassified`):**
  - Stored in [foodAffordabilityTiers.json](file:///d:/My%20book/Review/New%20folder/src/data/r9/foodAffordabilityTiers.json).
  - Benchmarks comparable foods within their canonical comparison group (`grain`, `legume`, `egg_protein`, `fish`, `poultry_meat`, `vegetable`).
  - Foods without adequate documented reference remain `unclassified` (no fabricated pricing coverage).
- **Layer B — Dynamic Market Affordability (`current_economy | current_moderate | current_premium | current_luxury | temporarily_expensive | temporarily_inexpensive | insufficient_price_data`):**
  - Computed in [affordabilityClassification.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/affordabilityClassification.ts) via `Relative Price Index = Comparable food price / Median price of relevant comparison group`.
  - Uniform general inflation preserves group-relative ordering; single-day price spikes flag `temporarily_expensive` without automatically mutating the structural baseline tier. Persistent shifts across >=3 historical observations generate an administrative review suggestion.

## 2. Official Bangladesh Sources & Honest Feasibility Audit

Audited live on `2026-11-28` via `npx tsx scripts/market-prices/sync-bangladesh-market-prices.ts`:

| Source ID | URL | Observed Format / Status | Operational Handling |
| --- | --- | --- | --- |
| `DAM_PORTAL` | `https://market.dam.gov.bd/` | `HTTP 200` HTML shell (`portal_js_only`, form/JS-driven, 0 static `<table>` rows) | Manual CSV/XLSX/report import fallback active; existing verified snapshot preserved. |
| `DAM_DIVISION_REPORT` | `https://dam.gov.bd/pages/static-pages/6922e0d1933eb65569e28b21` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` (missing intermediate CA in origin TLS chain) | TLS verification NEVER bypassed; manual import fallback active. |
| `TCB_DAILY` | `https://tcb.gov.bd/pages/daily-rmps` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Dhaka metro scope enforced when imported via CSV/HTML fixture; never mislabeled to other districts. |
| `TCB_30DAY` | `https://tcb.gov.bd/pages/last30-rmps` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Deterministic fixture regression + manual import active. |

## 3. Price Normalization, Resolution, & Clinical Precedence

- **Single Edible-Fraction Application:** `Purchase Weight = Prescribed Edible Weight / Verified Edible Fraction` in [priceNormalization.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/priceNormalization.ts). Liquid `L`/`mL` conversion requires explicit `liquid_density_g_per_ml` (never assumes `1 mL = 1 g`); `piece`/`packet` requires explicit `known_unit_weight_g`.
- **Context-Aware Resolution ([priceResolution.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/priceResolution.ts)):** Active Admin Override (`isOverrideActive`) → Clinician Local Planning Price → Verified Local Retail → District/Division Retail → National Reference → Stale Verified Reference → Patient-Reported Local Estimate → Baseline Tier Only → Unpriced.
- **Role Governance ([priceRegistry.ts](file:///d:/My book/Review/New%20folder/src/engine/r9/priceRegistry.ts)):** Central publishing restricted to `CLINICAL_DIRECTOR`; wholesale observations never leak into retail household calculations; midpoint prices explicitly tagged `is_midpoint_estimate: true`.
- **Clinical Safety Precedence:** R5/R7/R8 clinical safeguards and confirmed allergies always override financial optimization (`U09`–`U13`). R9 is opt-in per patient/visit (`enable_r9_intelligence: false` by default).

## 4. Current Honest Dataset Coverage

- **Canonical FCTB Foods:** `381`
- **Foods with Approved/Seeded Baseline Tier:** `9` (remaining `372` honestly retained as `unclassified`)
- **Foods with Current Verified Retail Price:** `9` (`10` regional observations across Dhaka, Chattogram, Rajshahi + `2` historical 30d/90d series entries)
- **Foods with Missing Numerical Price:** `372` (explicitly handled as `unpriced` / qualitative-only where appropriate)
- **Commodity Mappings:** `9` total (`8` confirmed, `1` staged as `ambiguous` for admin review)
