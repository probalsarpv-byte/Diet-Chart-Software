# SHUDDHO R18.1 Central Food Database Integration — Acceptance Report

## 1. Executive Decision
**Decision:** `GO_FOR_R19_R20_ENGINEERING_WITH_INHERITED_BACKLOG`

Central food composition database **V7.2** (`probalsarpv-byte/bangladesh-food-composition-blogger`, commit `18b1c705445f2bb6cf0153c88829c4dbdda3e758`) has been integrated into SHUDDHO on branch `r18-1-food-database-integration` (branched from R18 baseline `eaf419bb3241d9b88e5821cc5a9109897c32eff5`) via a deterministic, idempotent, rollback-capable Python import pipeline.

---

## 2. Central Source & Runtime Integrity Summary
- **Central Repository:** `probalsarpv-byte/bangladesh-food-composition-blogger`
- **Central Commit SHA:** `18b1c705445f2bb6cf0153c88829c4dbdda3e758` (`V7.2`)
- **Central `fct-unified-v72.json` SHA-256:** `d00b1e986fb08a50bb4cc039c0015e916f5abd63761b4ef87501553cf814ace4`
- **Runtime `src/data/foods.json` SHA-256:** `ec97522e46ef93c8935395bf9c56b4aee5c5b4a5b91b1d3c7dea4d468daa7f80`
- **Idempotency Check:** Re-running `import_central_database.py --apply` produced the exact same `runtime_foods_sha256` (`ec97522e46ef93c8935395bf9c56b4aee5c5b4a5b91b1d3c7dea4d468daa7f80`).

### Identity Reconciliation Counts
- **Legacy Runtime Baseline:** `397` (`381` Bangladesh FCTB + `16` `f_intl_0001..f_intl_0016`)
- **Central V7.2 Total Records:** `525` (`381` FCTB + `144` USDA SR Legacy)
- **Runtime Integrated Total (`src/data/foods.json`):** `528` (`0` duplicate IDs, `0` duplicate central codes)
  - `381` matched Bangladesh FCTB records (`f_01_0001..f_15_0008`)
  - `13` matched legacy international records (`f_intl_*` mapped to exact USDA SR Legacy matches)
  - `3` distinct legacy international records preserved (`f_intl_0010` Raisins, `f_intl_0011` lowfat Greek yogurt kept distinct from central whole-milk `12_USDA_171304`, `f_intl_0012` Paneer)
  - `131` new central USDA SR Legacy records (`f_usda_<source_record_id>`)
- **Logged Cell Diffs:** `3,758` (`docs/qa/food-import/nutrient-cell-diff.csv`)
- **Review Flags:** `141` (`docs/qa/food-import/food-data-review-flags.json`)

---

## 3. Clinical & Engineering Safeguards Verified
- **Available Carbohydrate vs Total Carbohydrate:** Central `carb_g` mapped directly to `per_100g.carbs_g` without double fiber subtraction (`01_USDA_173904` = `57.6` g available carbs, `10.1` g fiber, `67.7` g total carbs, `calculated_estimate` provenance).
- **Missing vs Zero Fidelity:** Unmeasured nutrients and unknown `edible_portion` values remain `null` (never coerced to `0` or `1.0`).
- **Unreviewed New Food Governance:** `src/engine/conflictResolver.ts` prevents `review_status === 'unreviewed_import'` foods from receiving automatic `GREEN` clearance while preserving `RED` allergy/CKD/drug-food enforcement.
- **Null-Safe Ratio & PRAL Guards:** Guarded nullable `raw_to_cooked_ratio` and `pral_score` across `ConditionsTab.tsx`, `PracticeContext.tsx`, `mealScaler.ts`, and `weeklyPlanner.ts`.
- **R8/R16/R17/R18 Pipeline Integration:**
  - `src/engine/r8/foodFoundation.ts`: Consumes `src/data/food-composition/nutrientProvenance.json` (`calculated_estimate`, `trace_amount`, `estimated_category`, `measured_numeric`, `measured_zero`, `missing_unknown`).
  - `src/engine/r16/uncertaintyEngine.ts`: `computeFoodCompositionVersionDigest` incorporates `databaseManifest.json` (`databaseVersion`, `sourceCommitSha`, `runtimeFoodsSha256`) and preserves `null` vs `1` distinctions.
  - `src/engine/r17/foodMatrixEngine.ts`: Fixed `getCanonicalFoodDatabaseStats` to report `528 foods (381 BD + 147 Intl)` accurately.
  - `src/components/tabs/FoodKnowledgeWorkspace.tsx`: Added source filter (`All Foods`, `Bangladesh FCTB`, `International / USDA`), central code search, provenance badges, DB manifest summary panel, and advanced nutrient/annex profile display.

---

## 4. Verification Results
- `npx.cmd tsc --noEmit`: **PASSED** (exit 0)
- `npm.cmd run build` (`next build`): **PASSED** (7/7 static routes compiled & generated cleanly)
- **Unit & Integration Suites:**
  - `test:p0` (`66/66` checks passed), `test:p1`, `test:p2` (`39/39`), `test:phase2` (`7/7`), `test:phase3`–`test:phase6`, `test:p2:advanced`, `test:p2:gate`, `test:master`, `test:step01`–`test:step05`, `test:expansion`, `test:r1`–`test:r7` (`23/23`): **PASSED**
  - `test:r8`: **34/34 PASSED**
  - `test:r9`: **18/18 PASSED**
  - `test:r91`: **56/56 PASSED**
  - `test:r10`: **4/4 PASSED**
  - `test:r16`: **4/4 PASSED**
  - `test:r16:stress`: **52/52 scenarios PASSED**
  - `test:r17`: **6/6 PASSED**
  - `test:r17:multidisease`: **2/2 PASSED**
  - `test:r18`: **5/5 PASSED**
  - `test:r18:multidisease`: **PASSED**
  - `test:r181`: **7/7 PASSED** (including 1,056-food synthetic corpus scaling)
- **Browser E2E Suites:**
  - `test:r9:browser`: **63/63 PASSED**
  - `test:r16:browser`: **16/16 PASSED**
  - `test:r17:browser`: **16/16 PASSED** (`528 foods (381 BD + 147 Intl)`)
  - `test:r18:browser`: **15/15 PASSED**
  - `test:r8:browser`: **33/38 PASSED** (`E1: Spinach composition & provenance rendered` passed; 5 pre-existing `RELEASED` assertions fail solely because `test/r8_browser_e2e.test.ts` predates the R9.1 Final Prescription Approval step in Report Hub, which is covered and passing in `test:r9:browser` `63/63`).

---

## 5. Inherited Technical Backlog (Preserved Unchanged)
- **Inherited R16:** `D01`, `D02`, `D03`, `D04` (deferred to Consolidated Correction & Clinical Validation Phase).
- **Inherited R17:** `E03`, `E06`, `E07` (deferred to Consolidated Correction & Clinical Validation Phase).
