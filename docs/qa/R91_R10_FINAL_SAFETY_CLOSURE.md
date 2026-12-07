# SHUDDHO — R9.1 + R10 Targeted Final Safety Closure Report

**Project:** SHUDDHO — Clinical Functional & Precision Nutrition Intelligence Platform  
**Branch:** `r10-longitudinal`  
**Starting Commit SHA:** `a2d59e7504c2d8040a7372a511f9b036fee876ef`  
**Backup Reference Preserved:** `backup-r91-e761fc0` (`e761fc0`)  
**Remote `origin/main` Baseline:** `390a5cb36d1f3390800e4c7a6224c646d541b312` (already merged in `r10-longitudinal`, preserving Bangladesh market-price sync)  
**Engineering Decision:** **`GO_FOR_R16_ENGINEERING`**

> **Governance Notice:** Engineering acceptance verifies deterministic software behavior, safety gating, persistence integrity, and bilingual rendering across automated unit and browser suites. It does **not** constitute clinical validation, regulatory clearance, or production deployment readiness.

---

## 1. Confirmed Root Causes & Actual Corrections (`C01–C05`)

### C01 — Final Approval Drift Guard (`P0` — Closed)
- **Confirmed Root Cause:** In Chromium (`~2.56 MB` UTF-16 `localStorage` quota), regenerating an approved 7-day plan (`confirmResetActiveWorkspace` -> `generateWeeklyPlan(true)`) wrote a ~980 KB `WorkspaceTxJournal` (`txJournal.plan` + `txJournal.container` with full `previous_revision` + `alternatives` arrays), triggering `QuotaExceededError` in `safeStorage.setItem(journalKey, txJournal)`. Because the write aborted cleanly, the workspace stayed on the previously approved `v3` plan and `FinalPrescriptionSnapshot` remained valid. Additionally, `generateWeeklyPlan` did not pass `clinicianModified: forceRegenerate` and `test/r91_browser_e2e.test.ts` reloaded with `domcontentloaded` instead of `networkidle`.
- **Actual Corrections:**
  - `src/engine/r91/prescriptionWorkspaceEngine.ts`: Eliminated duplicate `cleanPlan` storage in `txJournal` via `plan_in_container: true` (recovered via `journal.plan || journal.container?.workspaces?.[journal.mode]?.plan`) and added `compactPreviousRevision()` to strip redundant `alternatives` arrays from archived `previous_revision` copies while preserving all foods, weights, calories, macros, timings, locks, and approvals.
  - `src/context/PracticeContext.tsx`: Passed `clinicianModified: forceRegenerate` in `generateWeeklyPlan` and compacted `alternatives` on the redundant `shuddho_saved_patients` mirror in `approveWeeklyPlan`.
  - `test/r91_browser_e2e.test.ts`: Updated post-reload wait to `networkidle` without weakening any assertion.

### C02 — Atomic Persistence Recovery Integrity (`P0` — Closed)
- **Confirmed Root Cause:** `recoverInterruptedWorkspaceWrite` in `src/engine/r91/prescriptionWorkspaceEngine.ts` returned `{ recovered: false, discardedIncomplete: false, unresolved: false }` when `journal.patient_id !== patientId || journal.visit_id !== effectiveVisitId`, treating a wrong-identity journal as clean. Committed recovery also returned `unresolved: false` without read-back verification of `journalKey`/`markerKey` deletion, orphan markers did not verify `plan_fingerprint` and scoped keys, and `PracticeContext` reset/final-approval paths did not explicitly block on `unresolved_recovery`.
- **Actual Corrections:**
  - `src/engine/r91/prescriptionWorkspaceEngine.ts`:
    - Wrong-identity journals now return `unresolved: true` and are never silently deleted.
    - Enforced strict validation of `phase` (`'preparing' | 'committed'`), `mode` (`'automatic' | 'manual_assisted' | 'hybrid'`), `patient_id`, `visit_id`, `workspace_id`, `plan_key`, `container_key`, and `marker_key`.
    - Before committed recovery writes, validated full `verifyPlanScope`, `verifyContainerScope`, and `verifyPrescriptionRecordScope`.
    - Verified committed cleanup via read-back (`storage.getItem(journalKey) === null && storage.getItem(markerKey) === null`), returning `unresolved: true` if cleanup is incomplete.
    - Hardened orphaned commit marker validation to verify both `container_fingerprint` and `plan_fingerprint` plus scope before clearing.
  - `src/context/PracticeContext.tsx`: Blocked `confirmResetActiveWorkspace` and `executeApproveFinalPatientPrescription` when `visitPrescriptionWorkspace?.unresolved_recovery` or `recoverInterruptedWorkspaceWrite(...).unresolved` is `true`.
  - `test/r91_workspace_persistence.test.ts`: Added adversarial C02 tests for wrong patient ID, wrong visit ID, invalid phase, tampered `plan_key`, and failed committed cleanup read-back.

### C03 — Selected Clinical Workspace Isolation (`P0` — Closed)
- **Confirmed Root Cause:** `selectedClinicalR9Config` in `src/context/PracticeContext.tsx` fell back to `activeR9Config` when `r9ConfigsMap[selectedR9ConfigKey]` was absent; `selectedR9WorkspaceId` read `visitWorkspaceRef.current` without depending on `visitPrescriptionWorkspace`; `executeApproveFinalPatientPrescription` passed `activeR9Config` instead of `effectiveR9Cfg` (`selectedClinicalR9Config`) to `buildPatientReportProjection` and `recordFinalPrescriptionApprovalSnapshot`; and `ReportTab.tsx` passed `activeR9Config` / `activeFlexibleRx` instead of `selectedClinicalR9Config` / `selectedClinicalFlexibleRx`.
- **Actual Corrections:**
  - `src/context/PracticeContext.tsx`: Derived `selectedClinicalWorkspaceMeta` from `visitPrescriptionWorkspace`, reconstructed `selectedClinicalR9Config` and `selectedClinicalFlexibleRx` strictly from the selected workspace's scoped record or unambiguous legacy owner (never falling back to an unrelated active workspace), exported both on `PracticeContext`, and passed `effectiveR9Cfg` consistently inside `executeApproveFinalPatientPrescription`.
  - `src/components/tabs/ReportTab.tsx`: Switched `buildPatientReportProjection` and `assembleFinalPatientPrescriptionPackage` to consume `selectedClinicalR9Config` and `selectedClinicalFlexibleRx`.

### C04 — R10 Integration Safety Verification (`VERIFIED`)
- Verified all R10 safety invariants remain enforced alongside `C01–C03`: temporal historical prescription linking without future fallback, immutable finalized questionnaires, unknown observations preserved as `null`/unknown, clinician-authorized phase transitions, blocking unresolved/deferred mandatory reassessment findings, patient/visit isolation, non-destructive historical draft revisions, explicit patient progress report authorization (`DRAFT_BLOCKED` -> `RELEASED`), and preserved `R10FuturePhaseHandoverContract`.

### C05 — Nutrient Provenance Integrity (`VERIFIED`)
- **Confirmed Root Cause:** In `src/engine/r8/foodFoundation.ts`, `extractFoodNutrientMeasurement` tagged a supplemented field with `rawVal === 0` as `'measured_zero'` instead of `'estimated_category'`, and `summarizeFoodNutrientUncertainty` checked only `provenance_tier === 'estimated'` without checking `quality === 'estimated_category' | 'calculated_estimate' | 'borrowed_matched'`.
- **Actual Corrections:**
  - `src/engine/r8/foodFoundation.ts`: Prioritized `isSupplementedField` -> `'estimated_category'` before `'measured_zero'`, and expanded `summarizeFoodNutrientUncertainty` to classify all `estimated_category` / `calculated_estimate` / `borrowed_matched` measurements as estimated.

---

## 2. Changed Files
- [src/engine/r91/prescriptionWorkspaceEngine.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r91/prescriptionWorkspaceEngine.ts)
- [src/context/PracticeContext.tsx](file:///d:/My%20book/Review/New%20folder/src/context/PracticeContext.tsx)
- [src/components/tabs/ReportTab.tsx](file:///d:/My%20book/Review/New%20folder/src/components/tabs/ReportTab.tsx)
- [src/engine/r8/foodFoundation.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r8/foodFoundation.ts)
- [test/r91_workspace_persistence.test.ts](file:///d:/My%20book/Review/New%20folder/test/r91_workspace_persistence.test.ts)
- [test/r91_browser_e2e.test.ts](file:///d:/My%20book/Review/New%20folder/test/r91_browser_e2e.test.ts)
- [docs/qa/R91_R10_FINAL_SAFETY_CLOSURE.md](file:///d:/My%20book/Review/New%20folder/docs/qa/R91_R10_FINAL_SAFETY_CLOSURE.md)

---

## 3. Mandatory Validation Results (Observed After Final Code Edit)

| Command | Result | Pass / Fail / Skip | Notes |
| --- | --- | --- | --- |
| `npx.cmd tsc --noEmit` | `PASS` | Exit `0` | Zero TypeScript errors |
| `npm.cmd run build` | `PASS` | `7/7` static pages | Fresh Next.js 14.2.15 production export in `out/` |
| `npm.cmd run test:r8` | `PASS` | `34/34` pass, `0` fail | Verified C05 provenance & R8 hard-constraint gating |
| `node --import tsx --test test/r91_workspace_persistence.test.ts` | `PASS` | `11/11` pass, `0` fail | Includes C02 adversarial journal/cleanup/identity tests |
| `npm.cmd test` (all 28 suites `p0`–`r10`) | `PASS` | `28/28` suites pass, `0` fail, `0` skip | Includes `test:r91` (`56/56`), `test:r10` (`4/4`), `test:phase6` (`7/7`), `test:r8` (`34/34`) |
| `npm.cmd run test:r91:browser` | `PASS` | `27/27` pass, `0` fail | Includes `E02 Drift Guard`, EN/BN A4 PDF audits, 0px mobile overflow, 0 console errors |
| `npm.cmd run test:r10:browser` | `PASS` | `15/15` pass, `0` fail | Longitudinal studio, blank adherence, finalized lock, phase justification, `DRAFT_BLOCKED` -> `RELEASED` |
| `npm.cmd run test:r6:browser` | `PASS` | Exit `0`, `0` fail | Master prescription composer & fail-closed draft gate |
| `npm.cmd run test:r9:browser` | `PASS` | `63/63` pass, `0` fail | Hybrid, standalone Flexible, recipes, reload persistence, 0px overflow |

---

## 4. Remaining Clinical & Data Limitations
1. **Food Composition Coverage:** 59 foods in `src/data/foods.json` retain `vitamin_k_mcg: null`, 9 `vitamin_b12_mcg: null`, 7 `saturated_fat_g: null`, and 6 `phosphorus_mg`/`potassium_mg: null`. Full authoritative local analytical food composition validation remains a separate data-validation task.
2. **Client-Side Persistence & Auth Boundary:** Active state, revision history, and longitudinal records persist in browser `localStorage` (`safeStorage`); Supabase Auth/RLS/Postgres deployment remains deferred per `docs/database/DEFERRED_DEPLOYMENT_MANIFEST.md`.
3. **Engineering Acceptance Boundary:** Automated suites verify software determinism, safety gates, and UI/PDF rendering; clinical judgment and sign-off remain the responsibility of the treating licensed clinician.

---

## 5. Branch Synchronization Status & Remaining P0/P1 Defects
- **Remaining P0 Defects:** None (`0` open).
- **Remaining P1 Defects:** None (`0` open).
- **Branch Synchronization:** All corrections are committed locally on `r10-longitudinal`. Remote synchronization to `origin/r10-longitudinal` is attempted without force-push or TLS bypass; any environment TLS trust block (`SEC_E_UNTRUSTED_ROOT`) is reported accurately in the final summary.
