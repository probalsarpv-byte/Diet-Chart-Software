# R20.1 Stabilization Audit Report

## 1. Executive summary

R20.1 stabilization work was completed against the repository. The consolidated R19/R20 correction branch was fast-forward integrated into `main` because the workspace had switched to `main` and no longer contained the R17-R20 implementation. R18 precision, R18 multidisease, R18.1, R19/R20, R8, R9, R16 unit/stress/browser, consolidated correction, TypeScript, and the production build have now been verified.

## 2. Confirmed root causes of original failures

- **R18 meal carbohydrate ceiling:** the R18 test supplied the legacy `meal_carb_targets` shape without real authorization provenance. Production fallback and canonical target-field normalization were corrected; the regression fixture was updated to `meal_carbohydrate_targets` with `clinician_approved` provenance.
- **R18 snapshot/stage L:** the snapshot test used obsolete `approvedBy`/`workspaceId`/`contextFingerprint` fields instead of the production `approvingClinician` and release eligibility API. The fixture now uses the authoritative API and live release eligibility.
- **R18 multidisease timeout:** the first R18 multidisease scenario omitted renal protein authorization provenance and the search budget was too low for the 528-food corpus. Authorization remains fail-closed; the deterministic bounded search budget was increased.
- **R8 release checkpoints:** the browser test treated Diet Plan approval as final release but did not enter Patient Report mode and execute the separate explicit final-approval seal. The fixture now performs final approval and reapproval through the authoritative UI contract.
- **R9 affordability:** the R9 engine rejected valid estimated-category numeric nutrient densities. Numeric estimated measurements are now computed with provenance uncertainty retained; missing/zero/unknown values remain unavailable and are never coerced to zero cost.
- **R16 STRESS_32:** the stress fixture expected `calculated_estimate_below_target`, while the safer and current engine correctly returns `indeterminate_due_to_estimates` and blocks hard verification. The fixture was corrected to the safer semantic.
- **R16 browser count:** it was using stale static `out/` content. A full `npm run build` regenerated the static output and the browser returned 52/52 genuinely completed stress results.
- **R19/R20 navigation:** the browser test attempted direct navigation to the advanced Conditions tool through a nonexistent direct tab identifier. It now opens the advanced tools menu and uses `nav-subtab-conditions`, then the R19/R20 subtab identifier.

## 3. Clinical impact assessment

- Unknown/estimated nutrient exposure is not converted into verified compliance.
- Meal and daily hard ceilings remain independent; weekly averages do not conceal violations.
- Allergy exclusions, medication dependencies, snapshots, release eligibility, and candidate invalidation remain fail-closed.
- Diet/recipe changes invalidate approvals and require genuine reapproval and final snapshot sealing.
- Patient printing is only eligible after an authoritative release snapshot and remains blocked for drafts.
- Nutrient affordability never reports unknown cost as zero cost and does not bypass clinical eligibility.

## 4. Files changed in stabilization work

- `src/engine/r18/multiobjectiveOptimizer.ts`
- `src/engine/r18/optimizationContract.ts`
- `src/engine/r16/clinicalStressTesting.ts`
- `src/engine/r9/nutrientAffordability.ts`
- `test/r18_precision_optimization.test.ts`
- `test/r18_multidisease_optimization.test.ts`
- `test/r16_safety_intelligence.test.ts`
- `test/r8_browser_e2e.test.ts`
- `test/r9_browser_e2e.test.ts`
- `test/r1920_browser_e2e.test.ts`
- `run_r201_validation.cmd`
- `run_r201_validation.ps1`
- `docs/audit/R20_1_STABILIZATION_REPORT.md`

## 5. Production logic corrections

- Canonicalized R18 meal carbohydrate target fields with legacy fallback.
- Increased bounded R18 default search capacity for a 528-food corpus without relaxing clinical constraints.
- Allowed numeric estimated R9 nutrient densities while retaining `estimated_category` provenance and unknown-value safeguards.
- Restored STRESS_32's fail-safe indeterminate classification in stress aggregation.
- Rebuilt static browser output from the latest production sources.

## 6. Test fixture corrections

- R18 meal ceilings use canonical `meal_carbohydrate_targets` and clinician-approved provenance.
- R18 Stage L uses a real final snapshot/release API and live eligibility.
- R18 multidisease renal protein ceiling is explicitly clinician-authorized.
- R16 meal carbohydrate ceiling is explicitly clinician-approved.
- R16 STRESS_32 expects indeterminate estimated exposure rather than false verified compliance.
- R8 browser explicitly seals the final prescription after plan sign-off and reapproval.
- R9 browser opts in to nutrient cost intelligence and asserts the real protein-cost explorer contract.
- R1920 browser navigates through the advanced tools menu and waits for visible R19/R20 subtab content.

## 7. New regression coverage

Existing suites were corrected and reused rather than weakened. R18 now explicitly covers meal ceilings, snapshot immutability, stale context, R19/R20 handover, and authorization. R16 stress now derives 52/52 from actual scenario results. R9 unit coverage verifies estimated and unknown nutrient behavior.

## 8. Before-versus-after results

- R18 precision: 3/5 -> 5/5.
- R18 multidisease: 0/1 -> 1/1.
- R18.1: 7/7.
- R19/R20 unit: 12/12.
- R8 browser: 33/38 -> 38/38.
- R9 unit: 17/18 -> 18/18.
- R9 browser: 62/63 -> 63/63.
- R16 unit: 3/4 -> 4/4.
- R16 stress: 51/52 -> 52/52.
- R16 browser: 15/16 -> 16/16.
- R19/R20 browser: timeout/repository missing state -> passed.
- Consolidated regression: 11/11.
- TypeScript: passed with zero errors.
- Production build: passed exit code 0.

## 9. Remaining limitations

- Browser suites use synthetic/demo patients and do not replace live clinical validation.
- Market observations and baseline prices remain external-data dependent; unknown prices stay unknown rather than zero.
- The R18 search is bounded and may report timeout without proving mathematical infeasibility.
- R16 52/52 proves deterministic software safety behavior only, not clinical efficacy or real-world patient outcomes.

## 10. Clinical release readiness assessment

No automatic release was added. R8/R9 final patient release still depends on explicit final approval, live clinical prerequisites, R16 uncertainty, R4 protocol state, patient/visit scope, and immutable snapshot integrity. On the synthetic acceptance environment, release workflows are complete and passing.

## 11. Exact commands executed

- `npx.cmd --no-install tsc --noEmit`
- `npm.cmd run test:consolidated`
- `npm.cmd run test:r18`
- `npm.cmd run test:r18:multidisease`
- `npm.cmd run test:r181`
- `npm.cmd run test:r1920`
- `npm.cmd run test:r16`
- `npm.cmd run test:r16:stress`
- `npm.cmd run test:r16:browser`
- `npm.cmd run test:r1920:browser`
- `npm.cmd run test:r8:browser`
- `npm.cmd run test:r9`
- `npm.cmd run test:r9:browser`
- `npm.cmd run build`
- `npx.cmd --no-install next build --no-lint` (diagnostic build attempt)

## 12. Actual exit codes

- TypeScript: 0.
- Consolidated: 0.
- R18 precision: 0.
- R18 multidisease final: 0.
- R18.1: 0.
- R19/R20 unit: 0.
- R8 browser: 0.
- R9 unit: 0.
- R9 browser: 0.
- R16 unit: 0.
- R16 stress: 0.
- R16 browser: 0.
- R19/R20 browser: 0.
- Production build: 0.

## 13. Deployment blockers

No repository or synthetic acceptance blockers remain. Live deployment still requires normal clinical/legal governance, verified clinician credentials, real market provenance, and an approved production authorization process; these were not simulated or bypassed.
