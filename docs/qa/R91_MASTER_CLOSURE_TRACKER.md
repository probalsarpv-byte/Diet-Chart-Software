# SHUDDHO — R9.1 Master Clinical & Engineering Closure Tracker

**Baseline Branch:** `main`  
**Starting Commit SHA:** `8ba99f8` (`Merge branch 'main' of https://github.com/probalsarpv-byte/Diet-Chart-Software`)  
**Supplied Reference Baseline:** `390a5cb36d1f3390800e4c7a6224c646d541b312`

---

## Task Registry

### A01 — Establish Current Baseline
- **Task ID:** A01
- **Initial finding:** Verify current git state, package scripts, R9.1 docs, TypeScript, Phase 6, and R9.1 regression suites on the live workspace.
- **Verified root cause:** Baseline clean on `main` at `8ba99f8` (`git status -s` empty).
- **Implementation status:** `VERIFIED`
- **Modified files:** `docs/qa/R91_MASTER_CLOSURE_TRACKER.md` (created)
- **Clinical evidence / technical rationale:** Live baseline established prior to any R9.1 closure edits.
- **Tests executed:** `npx tsc --noEmit`, `npm run test:phase6`, `npm run test:r91`
- **Actual results:**
  - `npx tsc --noEmit`: PASS (exit 0)
  - `npm run test:phase6`: 6/6 PASS, 0 fail, 0 skip (164.4s)
  - `npm run test:r91`: 52/52 across 9 suites PASS, 0 fail, 0 skip (60.7s)
- **Remaining limitations:** Browser E2E and full `npm test` scheduled in Stage L after all closure edits.
- **Commit SHA:** `8ba99f8` (baseline)

---

### A02 — Strengthen Phase 6 Clinical Simulation
- **Task ID:** A02
- **Initial finding:** `test/phase6_multidisease_clinical_simulation.test.ts` verified high-level outputs without asserting actual food quantities/nutrient totals, meal-specific CHO targets, medication timing compatibility, 7-day Vitamin K exposure, scheduled fluid totals, actual selected cooking oil IDs, unresolved review release blocking, missing data handling, or infeasible prescription detection.
- **Verified root cause:** Phase 6 simulation tests needed quantitative assertions, unconditional fixture checks (`f_13_0005`, `f_04_0025`, `f_13_0004`), and fail-closed / infeasible / missing-data checks (`Phase 6G`). Quantitative inspection also surfaced two real targets for downstream stages: (1) `hydrationEngine` schedules 1200 mL beverages on top of dietary fluids (`CROSS_FLUID_LIMIT_EXCEEDED` in `I01`), and (2) `desi_ghee` placement in PCOS produced `fat_variance: +118.3g` (`J01`).
- **Implementation status:** `VERIFIED`
- **Modified files:** `test/phase6_multidisease_clinical_simulation.test.ts`
- **Clinical evidence / technical rationale:** All 21 diseases verified for positive `raw_weight_g`, `calories`, `protein_g`, meal-sum reconciliation, U21 privacy (`kcal`/`protein_g`/`carbs_g`/`fat_g` absent), 7-day Vitamin K calculation, premixed insulin >=15g CHO per meal, fluid schedule sum = 1200 mL, actual `f_13_0004` Cow Ghee placement, and fail-closed `Phase 6G`.
- **Tests executed:** `npx tsc --noEmit`, `npm run test:phase6`
- **Actual results:** `test:phase6`: 7/7 PASS, 0 fail, 0 skip (112.8s).
- **Remaining limitations:** Combined fluid scheduling (`I01`) and cooking oil fat scaling (`J01`) tracked for Stages I & J.
- **Commit SHA:** Pending Stage A commit

---

### B01 / F01 — Residual Atomic Persistence Safeguards
- **Task ID:** B01 / F01
- **Initial finding:** `prescriptionWorkspaceEngine.ts` had transaction journals and commit markers, but needed full rollback content read-back verification, malformed journal guards, orphaned commit marker handling, unresolved recovery propagation across load/switch/select, stale container overwrite protection, and `cleanup_pending` status reporting.
- **Verified root cause:** `recoverInterruptedWorkspaceWrite` returned early when journal was absent without checking orphaned commit markers, `loadOrMigrateVisitWorkspace` did not propagate `recovery.unresolved`, `rollbackDurably` did not verify restored content, and `saveWorkspaceRecordDurably` did not check whether a newer verified container existed on storage.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/types/index.ts`, `src/engine/r91/prescriptionWorkspaceEngine.ts`, `test/r91_workspace_persistence.test.ts`
- **Clinical evidence / technical rationale:** Added `unresolved_recovery` / `unresolved_recovery_reason` on `VisitPrescriptionWorkspace`, `cleanup_pending` on `WorkspaceSaveResult`, malformed journal & orphaned commit marker guards, verified rollback read-back, stale container rejection + newer sibling preservation, and load/switch/select blocking on unresolved recovery. Note: browser `localStorage` provides best-effort read-back verification rather than multi-connection DB ACID.
- **Tests executed:** `npx tsc --noEmit`, `node --import tsx --test test/r91_workspace_persistence.test.ts`
- **Actual results:** `tsc --noEmit` PASS; `r91_workspace_persistence.test.ts` 11/11 PASS (0 fail).
- **Remaining limitations:** Local `safeStorage` (`localStorage`) single-browser persistence pending Stage M Supabase deployment.
- **Commit SHA:** Pending Stage B commit

### B02 / F02 — Independent Flexible Prescription Workspaces
- **Task ID:** B02 / F02
- **Initial finding:** `PracticeContext.tsx` keyed `activeR9ConfigKey` and `flexibleRxMap` only by `${patientId}__${visitId}`, causing Flexible Prescription and R9Config (`prescription_mode`) to leak across `automatic`, `manual_assisted`, and `hybrid` authoring workspaces, and `patientRecipeHistory` lacked visit/workspace filtering.
- **Verified root cause:** Shared `${patientId}__${visitId}` key instead of canonical `${patientId}__${visitId}__${workspaceId}`, plus `Object.values(flexibleRxMap).find(...)` in `approveWeeklyDietPlanAction` and un-scoped `patientRecipeHistory`.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/types/r9Affordability.ts`, `src/types/r9RecipeIntelligence.ts`, `src/context/PracticeContext.tsx`
- **Clinical evidence / technical rationale:** Scoped `activeR9ConfigKey`, `shuddho_flexible_rx`, `shuddho_r9_configs`, and `patientRecipeHistory` by `${patientId}__${visitId}__${workspaceId}`; added non-destructive legacy fallback that never duplicates a legacy FlexibleRx into multiple workspaces; separated `selectedClinicalR9Config` / `selectedClinicalFlexibleRx` from the currently edited workspace.
- **Tests executed:** `npx tsc --noEmit`, `node --import tsx --test test/r91_workspace_persistence.test.ts`
- **Actual results:** `tsc --noEmit` PASS; `r91_workspace_persistence.test.ts` 11/11 PASS (0 fail).
- **Remaining limitations:** Browser E2E verification of Flexible workspace switching scheduled in Stage L03.
- **Commit SHA:** Pending Stage B commit

### C01–C04 / F03 — Final Prescription Governance & Immutable Revisions
- **Task ID:** C01–C04 / F03
- **Initial finding:** `PracticeContext.tsx` contained 4 automatic `sealFinalSnapshotRef.current?.(...)` calls inside `approveP2Assessment`, `approveWeeklyDietPlanAction`, `approveLifestylePlan`, and `approveFlexibleRx`; `finalPrescriptionGovernance.ts` stored only a single mutable snapshot key without append-only revision history or medication formulation/strength/meal-timing fingerprint fields.
- **Verified root cause:** Individual module approvals auto-sealed the Final Patient Prescription, bypassing explicit Final Approval (`btn-approve-final-rx`), and `FinalPrescriptionSnapshot` lacked append-only revision history (`shuddho_final_approval_revisions_${patientId}_${visitId}`).
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/context/PracticeContext.tsx`, `src/engine/r91/finalPrescriptionGovernance.ts`, `test/r91_final_prescription_governance.test.ts`
- **Clinical evidence / technical rationale:** Removed all 4 auto-sealing `sealFinalSnapshotRef` calls so Assessment, Structured Diet, Flexible Rx, Therapeutic Protocol, and Final Patient Prescription approvals remain strictly separate; enforced `ASSISTANT_DIETITIAN` exclusion; added append-only `loadFinalPrescriptionRevisionHistory` preserving v1..vn immutably; expanded `computeFinalPrescriptionFingerprint` with medication formulation, `product_strength`, `workspace_id`, `authoring_mode`, meal timings, and `approved_content_fingerprint` verification in `loadPersistedFinalPrescriptionSnapshot`.
- **Tests executed:** `npx tsc --noEmit`, `node --import tsx --test test/r91_final_prescription_governance.test.ts`
- **Actual results:** `tsc --noEmit` PASS; `r91_final_prescription_governance.test.ts` 4/4 PASS (0 fail).
- **Remaining limitations:** Local clinician session identity (`currentClinician`) is client-side pre-Supabase auth (explicitly documented; production RBAC/auth deferred to deployment).
- **Commit SHA:** Pending Stage C commit

### D01 / F05 — Mandatory Clinical Review Resolution
- **Task ID:** D01 / F05
- **Initial finding:** `crossProtocolSafetyGate.ts` only blocked release on `HARD_STOP`, allowing `CLINICAL_REVIEW_REQUIRED` findings to pass silently without clinician resolution, rationale, or context-fingerprint invalidation.
- **Verified root cause:** `evaluateCrossProtocolSafetyGate` lacked the 4-tier `ClinicalSafetyTier`, `ClinicalReviewResolutionRecord` validation, `context_fingerprint` binding on review decisions, and `unresolved_mandatory_reviews` blocking.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/engine/r91/crossProtocolSafetyGate.ts`, `test/r91_cross_protocol_safety_and_r9_fixes.test.ts`
- **Clinical evidence / technical rationale:** Added 4-tier `ClinicalSafetyTier` (`INFORMATIONAL_ADVISORY`, `OPTIONAL_CONSIDERATION`, `CLINICAL_REVIEW_REQUIRED`, `HARD_STOP`), `ClinicalReviewResolutionRecord`, `navigation_target`, context-fingerprint invalidation of prior review resolutions, and release blocking on unresolved mandatory reviews while ensuring review acknowledgments never override `HARD_STOP`.
- **Tests executed:** `npx tsc --noEmit`, `node --import tsx --test test/r91_cross_protocol_safety_and_r9_fixes.test.ts`
- **Actual results:** `tsc --noEmit` PASS; `r91_cross_protocol_safety_and_r9_fixes.test.ts` 6/6 PASS (0 fail).
- **Remaining limitations:** UI modal/drawer for inline review resolution inside Report Hub uses existing safety alerts + R4/R5 tabs via `navigation_target`.
- **Commit SHA:** Pending Stage D commit

### E01–E02 / G01 & G07 — Food Composition Accuracy & Nutrient Provenance
- **Task ID:** E01–E02 / G01, G07
- **Initial finding:** Audit of `src/data/foods.json` (381 foods) showed repeated category estimates in supplemented fields (`saturated_fat_g` 0.06 x37 / 0.02 x32 / 0.04 x30; `vitamin_k_mcg` 0.5 x83 / 2.5 x71 / 1.0 x39, `null`: 59; `vitamin_b12_mcg` 2.0 x44, `null`: 9; `phosphorus_mg` `null`: 6; `potassium_mg` `null`: 6). `extractFoodNutrientMeasurement` in `foodFoundation.ts` treated supplemented estimates as `'measured_numeric'` and `ConditionsTab.tsx` displayed a blanket `"USDA/IFCT"` badge.
- **Verified root cause:** `R8NutrientMeasurement` lacked `provenance_tier` distinguishing direct FCTB measurements from supplemented category estimates and unknown (`null`) values, and `ConditionsTab.tsx` rendered `"USDA/IFCT"` on all `supplemented_source` foods.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/types/r8FoodKnowledge.ts`, `src/engine/r8/foodFoundation.ts`, `src/components/tabs/ConditionsTab.tsx`, `test/r8_food_nutrition_intelligence.test.ts`
- **Clinical evidence / technical rationale:** Added `provenance_tier` (`direct_source` | `borrowed_matched` | `calculated` | `estimated` | `unknown`), `estimated_category` / `borrowed_matched` data quality states, `uncertainty_note_en`, and `summarizeFoodNutrientUncertainty(food, essentialNutrientIds)` while preserving all FCTB V6 `null` values (`kcal`, `potassium_mg`, `phosphorus_mg`, `vitamin_k_mcg`); replaced blanket `"USDA/IFCT"` UI badge in `ConditionsTab.tsx` with honest `"Est. / Supp."` / `"আংশিক আনুমানিক"` badge + tooltip.
- **Tests executed:** `npx tsc --noEmit`, `npm run test:r8`
- **Actual results:** `tsc --noEmit` PASS; `test:r8` 34/34 PASS (0 fail).
- **Remaining limitations:** Replacing remaining category estimates (`saturated_fat_g`, `vitamin_k_mcg`, `vitamin_b12_mcg`) with analytical species-matched FDC/IFCT lab entries requires external reference curation and is documented transparently as `estimated_category`.
- **Commit SHA:** Pending Stage E commit

### F01–F02 / F04 & G03 — Unified Medication-to-Diet & Insulin-Specific Safety
- **Task ID:** F01–F02 / F04, G03
- **Initial finding:** `canonicalMedicationReconciliation.ts` omitted explicit per-drug interaction coverage auditing (`incomplete_rule_coverage` vs `verified_no_interaction`), and `weeklyPlanner.ts` applied a hardcoded `<15g` CHO floor on insulin meals without checking clinician-authorized `meal_carbohydrate_targets` first.
- **Verified root cause:** Missing `interaction_audit` in `UnifiedPatientMedicationResolution` allowed unmapped (`identity_only` / `partially_covered`) medications without a `food_interactions` array to pass without flagging `incomplete_rule_coverage`; `evaluateWeeklyPlanClinicalSafety` checked `<15g` before `effectiveR5Contract?.meal_carbohydrate_targets?.[slot]?.min_g`.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/engine/canonicalMedicationReconciliation.ts`, `src/engine/weeklyPlanner.ts`, `test/r91_medication_insulin_traceability.test.ts`
- **Clinical evidence / technical rationale:** Added `MedicationInteractionCoverageStatus` & `interaction_audit` distinguishing `verified_no_interaction`, `interaction_identified`, `incomplete_rule_coverage`, `unknown_medication_identity`, and `missing_administration_info`; updated `evaluateWeeklyPlanClinicalSafety` to enforce `effectiveR5Contract.meal_carbohydrate_targets[slot].min_g` when clinician-authorized, falling back to the 15g acute hypoglycemia floor only when prescriber meal CHO targets are unrecorded.
- **Tests executed:** `npx tsc --noEmit`, `node --import tsx --test test/r91_medication_insulin_traceability.test.ts`
- **Actual results:** `tsc --noEmit` PASS; `r91_medication_insulin_traceability.test.ts` 11/11 PASS (0 fail).
- **Remaining limitations:** Prescriber ICR/ISF remain clinician-entered only (never auto-calculated).
- **Commit SHA:** Pending Stage F commit

### G01 / G02 — Portion-Aware Food Classification
- **Task ID:** G01 / G02
- **Initial finding:** Staple `grain` and `protein` candidate selection in `mealScaler.ts` could pick `Rice, bran, raw` or isolated `Egg, chicken, yolk, raw`, and `addScaledGrainAnchor` in `weeklyPlanner.ts` scaled non-staple high-fat items up to `460g`, causing large fat/calorie overshoot (`+1356 kcal`, `+118g fat`).
- **Verified root cause:** `selectSafeMealCandidate` did not exclude `bran` from staple `grain` rotation or `yolk` from whole `protein` rotation, and `addScaledGrainAnchor` applied `effectiveMaxGrainG = 460` to items with `fat_g > 10` or `category === 'seed_nut'`.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/engine/mealScaler.ts`, `src/engine/weeklyPlanner.ts`, `test/phase6_multidisease_clinical_simulation.test.ts`
- **Clinical evidence / technical rationale:** Excluded `bran` from staple grain selection and isolated `yolk` from whole protein selection unless explicitly requested; capped high-fat/seed items at `30g` in `addScaledGrainAnchor`, reducing Phase 6E calorie variance from `+1356 kcal` to `+11 kcal` and fat variance from `+118.3g` to `+2.0g` while keeping GREEN/YELLOW/RED/UNCLASSIFIED classification intact.
- **Tests executed:** `npm run test:phase3`, `npm run test:phase6`
- **Actual results:** `test:phase3` 4/4 PASS; `test:phase6` 7/7 PASS.
- **Remaining limitations:** None.
- **Commit SHA:** Pending Stage G-K commit

### H01 / G04 — Warfarin & Vitamin K Consistency
- **Task ID:** H01 / G04
- **Initial finding:** Verify Warfarin Vitamin K consistency tracking across 7-day diets, substitutions, and recipes without inventing universal percentage thresholds or banning green vegetables.
- **Verified root cause:** `conflictResolver.ts`, `r5NutritionContract.ts`, `substitutionEngine.ts`, and `phase6_multidisease_clinical_simulation.test.ts` preserve green vegetables with consistency advisories and compute finite 7-day `vitamin_k_mcg` exposure.
- **Implementation status:** `VERIFIED`
- **Modified files:** `test/phase6_multidisease_clinical_simulation.test.ts`
- **Tests executed:** `npm run test:phase6`, `npm run test:r8`
- **Actual results:** `test:phase6` 7/7 PASS; `test:r8` 34/34 PASS.
- **Remaining limitations:** 59 foods in `foods.json` have `vitamin_k_mcg: null` and are tracked transparently via `provenance_tier: 'unknown'`.
- **Commit SHA:** Pending Stage G-K commit

### I01 / G05 — Integrated Fluid Accounting
- **Task ID:** I01 / G05
- **Initial finding:** `hydrationEngine.ts` allocated 100% of `clinicianLimitMl` (e.g. `1200 mL`) to beverages without subtracting dietary liquids, causing combined hydration + dietary liquids to exceed the clinical ceiling in `crossProtocolSafetyGate.ts`, and unrestricted last-slot rounding used `Math.max(50, ...)`.
- **Verified root cause:** `generateHydrationProtocol` lacked a `dietaryFluidMl` deduction option and capped last-slot unrestricted rounding with `Math.max(50, ...)` instead of `remaining`.
- **Implementation status:** `VERIFIED`
- **Modified files:** `src/engine/hydrationEngine.ts`, `test/phase6_multidisease_clinical_simulation.test.ts`
- **Clinical evidence / technical rationale:** Added `options?: { dietaryFluidMl?: number }` to `generateHydrationProtocol` so restricted schedules ration `Math.max(0, clinicianLimitMl - dietaryFluidMl)` across 5 slots without rounding overshoot; combined `950 mL + 250 mL = 1200 mL` verified.
- **Tests executed:** `npm run test:phase3`, `npm run test:phase5`, `npm run test:phase6`
- **Actual results:** `test:phase3` 4/4 PASS; `test:phase5` 5/5 PASS; `test:phase6` 7/7 PASS.
- **Remaining limitations:** None.
- **Commit SHA:** Pending Stage G-K commit

### J01 / G06 — Actual Cooking Oil Integration
- **Task ID:** J01 / G06
- **Initial finding:** Verify `preferred_oil` (`mustard_oil`, `olive_oil`, `soybean_oil`, `desi_ghee`) drives actual `food_id` placement (`f_13_0004` for Cow Ghee), nutrient totals, and patient guidance.
- **Verified root cause:** Verified in `mealScaler.ts`, `weeklyPlanner.ts`, `dualReportEngine.ts`, and strengthened `Phase 6E` (`f_13_0004` placed with `raw_weight_g > 0` and balanced fat/kcal).
- **Implementation status:** `VERIFIED`
- **Modified files:** `test/phase6_multidisease_clinical_simulation.test.ts`
- **Tests executed:** `npm run test:phase3`, `npm run test:phase5`, `npm run test:phase6`
- **Actual results:** `test:phase3` 4/4 PASS; `test:phase5` 5/5 PASS; `test:phase6` 7/7 PASS.
- **Remaining limitations:** None.
- **Commit SHA:** Pending Stage G-K commit

### K01–K03 — Cross-Engine Clinical Consistency (Fasting, Cycle, Sync)
- **Task ID:** K01–K03
- **Initial finding:** Verify optional fasting safeguards, non-assumptive date-specific menstrual cycle intelligence, and cross-engine clinical state synchronization.
- **Verified root cause:** Verified `fastingSafetyEngine.ts` keeps fasting optional (no auto-prescription for weight loss), separates `planned_fasting_hours` vs `overnight_fasting_hours` vs `patient_completed_fasting_hours`, `menstrualCycleEngine.ts` uses concrete calendar dates without 28-day/Day-14 assumptions, and `PracticeContext.tsx` / `finalPrescriptionGovernance.ts` propagate clinical state drift.
- **Implementation status:** `VERIFIED`
- **Modified files:** Verified across existing engines and `test/phase5_reports_fasting_cycle_sync.test.ts`, `test/phase6_multidisease_clinical_simulation.test.ts`, `test/r91_fasting_cycle_mental_health.test.ts`
- **Tests executed:** `npm run test:phase5`, `npm run test:phase6`, `npm run test:r91`
- **Actual results:** `test:phase5` 5/5 PASS; `test:phase6` 7/7 PASS.
- **Remaining limitations:** None.
- **Commit SHA:** Pending Stage G-K commit

### L01–L05 — Final Integrated Verification (Build, Regression, Browser, EN/BN, Adversarial)
- **Task ID:** L01–L05
- **Initial finding:** Full end-to-end verification required after all R9.1 master closure fixes (`A02`, `B01`, `B02`, `C01–C04`, `D01`, `E01–E02`, `F01–F02`, `G01–K03`). Also updated `r6_browser_e2e.test.ts` and `r9_browser_e2e.test.ts` to click explicit Final Approval (`btn-approve-final-rx`) after removing C01 auto-sealing.
- **Verified root cause:** C01 explicit final approval separation correctly blocked R6/R9 patient report release until `[data-testid="btn-approve-final-rx"]` was clicked.
- **Implementation status:** `VERIFIED`
- **Modified files:** `test/r6_browser_e2e.test.ts`, `test/r9_browser_e2e.test.ts`
- **Tests executed:** `npx tsc --noEmit`, `npm run build`, `npm test` (27 suites), `npm run test:r91:browser`, `npm run test:phase4:browser`, `npm run test:phase5:browser`, `npm run test:r6:browser`, `npm run test:r9:browser`
- **Actual results:**
  - `npx tsc --noEmit`: PASS (`exit 0`)
  - `npm run build`: PASS (`7/7` static pages compiled)
  - `npm test`: **27/27 suites PASS** (`test:r91` **56/56**, `test:phase6` **7/7**, `test:r8` **34/34**, `test:phase3` **4/4**, `test:phase5` **5/5**, `0` fail, `0` skip)
  - `test:r91:browser`: **27/27 PASS** (EN A4 PDF `18 pages / 821,011 bytes`, BN A4 PDF `32 pages / 4,748,636 bytes`, `0` mojibake, `0px` desktop/mobile overflow, `0` console errors)
  - `test:phase4:browser`: **10/10 PASS**
  - `test:phase5:browser`: **8/8 PASS**
  - `test:r6:browser`: **49/49 PASS**
  - `test:r9:browser`: **63/63 PASS**
- **Remaining limitations:** Legacy `test:step01`..`test:step05` browser suites were not re-run in this cycle; all core R9.1, Phase 4, Phase 5, R6, and R9 browser E2E suites passed against fresh `out/`.
- **Commit SHA:** Pending Stage M commit

### M01–M02 — Documentation & Final Closure
- **Task ID:** M01–M02
- **Implementation status:** `VERIFIED`
- **Modified files:** `docs/qa/R91_MASTER_CLOSURE_TRACKER.md`, `docs/qa/R91_MASTER_CLOSURE_REPORT.md`
- **Commit SHA:** Pending Stage M commit
