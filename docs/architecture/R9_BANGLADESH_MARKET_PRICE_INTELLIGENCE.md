# SHUDDHO Phase R9 — Hybrid Bangladesh Market Price Intelligence Architecture

**Registered Feature Scope:** `U09`, `U10`, `U12`, `U13` + Flexible/Hybrid Nutrition Prescription Addendum (`Sections 51–62`)  
**Deployment Model:** Zero-cost static/local repository architecture (NO production Supabase DDL or paid APIs)

---

## 1. Dual-Layer Affordability Methodology & Market Profile Isolation

- **Layer A — Structural Baseline Affordability (`economy | moderate | premium | luxury | unclassified`):**
  - Stored in [foodAffordabilityTiers.json](file:///d:/My%20book/Review/New%20folder/src/data/r9/foodAffordabilityTiers.json) across **all 381 FCTB V6 foods**:
    - `economy`: **86** foods
    - `moderate`: **223** foods
    - `premium`: **49** foods
    - `luxury`: **19** foods
    - `unclassified`: **4** non-market physiological/non-therapeutic items
  - Core manually verified entries carry `admin_review_status: 'approved'`, while expanded category-benchmarked entries are transparently tagged `provisional_seed` — zero fabricated BDT prices are invented.
- **Layer B — Dynamic Market Affordability (`current_economy | current_moderate | current_premium | current_luxury | temporarily_expensive | temporarily_inexpensive | insufficient_price_data`):**
  - Computed in [affordabilityClassification.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/affordabilityClassification.ts) via `Relative Price Index = Comparable food price / Median price of relevant comparison group`.
  - Uniform general inflation preserves group-relative ordering; single-day spikes flag `temporarily_expensive` without automatically mutating structural baseline tiers.
- **Market Profile Isolation (`R9MarketProfile`):**
  - Every price observation carries an explicit profile (`local_wet_market`, `govt_retail_reference`, `supermarket_retail`, `online_grocery`, `mixed_market`, `relative_affordability_only`).
  - Dhaka supermarket prices never impersonate rural/district wet-market pricing (`resolveFoodMarketPrice` honors `preferred_market_profile` and marks non-local fallbacks explicitly).

---

## 2. Multi-Source Bangladesh Public Feeds & Honest Feasibility Audit

Live audit executed `2026-11-29` via `npx tsx scripts/market-prices/sync-bangladesh-market-prices.ts --write`:

| Source ID | URL | Profile | Live Audit Result | Operational Handling |
| --- | --- | --- | --- | --- |
| `DAM_PORTAL` | `https://market.dam.gov.bd/` | `govt_retail_reference` | `HTTP 200` JS/form shell (`portal_js_only`, 0 static tables) | Manual CSV/report import fallback active; snapshot preserved. |
| `DAM_DIVISION_REPORT` | `https://dam.gov.bd/pages/static-pages/6922e0d1933eb65569e28b21` | `local_wet_market` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | TLS never bypassed; manual CSV import supported. |
| `TCB_DAILY` | `https://tcb.gov.bd/pages/daily-rmps` | `govt_retail_reference` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Dhaka metro scope enforced on manual import. |
| `TCB_30DAY` | `https://tcb.gov.bd/pages/last30-rmps` | `govt_retail_reference` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Fixture + manual import supported. |
| `BAZARDOR_AGGREGATOR` | `https://bazardor.sourov.tech/` | `supermarket_retail` | `HTTP 200`, **28 verified prices synced** (`added=27, updated=1, staged=10`) across 6 Dhaka chains | Regular retail median normalized; ambiguous cultivars (`Deshi Chicken`, `Chinigura Rice`) staged for admin review. |
| `AGORA_ONLINE` | `https://agorasuperstores.com/products/fish` | `supermarket_retail` | `HTTP 200`, **80 SKUs staged** for pack-weight verification | Non-1kg packs require explicit unit confirmation before central publication. |
| `SHWAPNO_ONLINE` | `https://www.shwapno.com/` | `online_grocery` | `HTTP 200` SPA shell (`portal_js_only`) | Retail prices covered cleanly via BazarDor feed. |
| `DAAM_KEMON_AGGREGATOR` | `https://daam-kemon.vercel.app/` | `online_grocery` | `HTTP 200` client SPA shell (`portal_js_only`) | Status monitored without brittle scraping hacks. |

---

## 3. Price Normalization, Resolution, & Clinical Precedence

- **Single Edible-Fraction Application:** `Purchase Weight = Prescribed Edible Weight / Verified Edible Fraction` in [priceNormalization.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/priceNormalization.ts). Liquid `L`/`mL` requires `liquid_density_g_per_ml`; `piece`/`packet` requires `known_unit_weight_g`.
- **Context-Aware Resolution ([priceResolution.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/priceResolution.ts)):** Active Admin Override → Clinician Local Price → Verified Local Retail → District/Division Retail → National Reference → Stale Verified Reference → Patient-Reported Local Estimate → Baseline Tier Only → Unpriced.
- **Role Governance & Export:** Central snapshot edits restricted to `CLINICAL_DIRECTOR`; [FoodPriceAdminWorkspace.tsx](file:///d:/My%20book/Review/New%20folder/src/components/tabs/FoodPriceAdminWorkspace.tsx) provides full CSV import + CSV export (`exportPriceSnapshotCsv`).
- **Clinical Safety Precedence:** R5/R7/R8 clinical constraints, allergy barriers, and `validateAndApplyProposalToWeeklyPlan` atomic draft boundaries always override price optimization.

---

## 4. Current Honest Dataset Coverage (`priceSnapshot.json`)

- **Canonical FCTB Foods:** `381`
- **Foods with Structural Baseline Tier:** `377` (`86 economy`, `223 moderate`, `49 premium`, `19 luxury`) + `4 unclassified` = `381` total
- **Total Active Observations:** `37` (`30` historical series entries) across DAM/TCB reference seed (`verification_status: 'provisional_seed'`, `10` rows) and live BazarDor Dhaka retail sync (`verification_status: 'aggregator_sourced'`, `27` rows)
- **Honest Verification & Date Provenance:** Source adapters classify `TCB`/`DAM` official imports as `govt_official_verified`, `Agora` direct product cards as `direct_retailer_verified`, `BazarDor` multi-shop medians as `aggregator_sourced`, CSV manual entries as `admin_reviewed`, and seed rows as `provisional_seed`. Missing or `'unknown'` `source_observation_date` fields are never substituted with `retrieved_at` dates and evaluate as `freshness_status: 'unpriced'`.
- **Commodity Mappings:** `39` total (confirmed single-food mappings + explicitly staged `ambiguous` cultivar entries)
