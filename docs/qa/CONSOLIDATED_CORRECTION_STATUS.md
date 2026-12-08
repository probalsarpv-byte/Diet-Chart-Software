# Consolidated correction candidate — R16–R20 + R18.1

Baseline `900dcebeea30e8449f5845d4cca08cd63820a60b`. Includes the earlier uninstalled R19/R20 draft. Review state: **NO_GO_FOR_CLINICAL_RELEASE; LOCAL_INTEGRATION_AND_REGRESSION_REQUIRED**.

## Targeted correction matrix

| Finding | Code change / status | Remaining verification or limitation |
|---|---|---|
| R16 D01 | Staged verified writes for supported structured sandbox transfer + audit; UI mutation deferred until success. Unsupported multi-artifact operations explicitly advisory-only. | Full cross-artifact atomic persistence and crash/cross-tab recovery remain open; do not claim complete transfer support. |
| R16 D02 | Full JSON read-back equality, verified restore, runtime quarantine on failed restore, R16 checksum recomputation on load. | Browser failure injection, durable recovery across reload and storage adapter corruption semantics need validation. |
| R16 D03 | Reject V2 with missing checksum; archive existing state before explicit recovery. | Full integration and legacy migration tests required. |
| R16 D04 | Replace numeric comparison with explicit provenance for carbohydrate maxima; add typed optional authorized max metadata and distinguish protein target from maximum. | Actual prescriber UI and R5 producer wiring not completed; legacy ambiguous values require review, not authorization. Review all R5 nutrient limits independently. |
| R17 E03 | Same-scope live previous signature; full trigger fingerprint instead of truncated prefix. | Persistent reassessment history across reloads and acknowledgement lifecycle need validation. |
| R17 E06 | Reject missing checksum and wrong scopes; verified write/restore; current-record override and authority checks; corrupt decisions excluded from R17 reasoning, block R18 apply and final approval. | Full workspace-specific priority decision history, durable recovery, concurrent writer handling and current report-release checks remain open. |
| R17 E07 | Correct edible portion property and international prefix. | Full food matrix scientific curation remains open. |
| R18 new audit | Check actual canonical meal carb, energy and protein totals; propagate estimated/missing evidence; block uncertain candidate application; exclude unreviewed/flagged imported foods; bounded flexible audit not proof; bounded search not mathematical proof of infeasibility. Explicit daily scope and custom energy floor handling. | Complete all-bound/unit/scope/recipe/fluid and medication event validation, locks, optimizer search quality and nonblocking execution remain to be independently audited. Fluid limit candidates are kept review-required. |
| R18.1 F01 | Use current runtime instead of original 397 baseline; retain previous IDs, unmatched metadata/aliases; explicit source export version/ref/hash. | Real future-release migration, source record equivalence and idempotency of all files not proven. Fixed-count old tests and future non-USDA schemas need adaptation; do not bypass them. |
| R18.1 F02 | R8 conversion refuses unknown edible factor/yield rather than returning 1. | Audit remaining legacy conversion callers and meal/item display fallbacks. |
| R18.1 F03 | Keep crude fibre distinct from dietary fibre in canonical extraction and future import; published/legacy values no longer automatically analytical measured. | Full nutrient semantic reconciliation of V7.2 data and source metadata pending; old stored numerical fields not rewritten by this installer. |
| R18.1 F04 | Flagged and unreviewed food warnings; exclude both from automatic R18 candidate selection; candidate review gate. | Full clinical food curation, review authorization, recipe and manual/flexible release pathways need validation. |
| R18.1 F05 | Full-bundle snapshot/verified rollback with refusal on edited or corrupt backup; wrapper restores on caught failures. | Crash-atomic commit and concurrency locking not delivered; real importer dry-run/apply/rollback must be tested before future source migration. |
| R18.1 F06 | Selected annex components with strict source identity/unit/basis and missing-data aggregation, plus selenium registry mapping; advisory quality. | Full advanced nutrient registry and chemical definitions, recipe and report integration, independent original-table validation remain open. |
| R19/R20 | Prior uninstalled package incorporated (13 lenses, 35 questions, R7 review, existing assessment and R18 advisory handoff). | Not complete specialty treatment protocols or signed longitudinal decision record. U44 deferred. No new automatic diagnoses, medication changes, or release privileges. |

## Evidence
New pure modules strictly compiled; local synthetic tests: 23/23 TypeScript/Node tests and 4/4 Python bundle tests. This is **not** full repository testing. Exact source blob identifiers checked through connector; updater fails before writes if any anchor or blob differs. Full Next.js application cannot be cloned in authoring environment (DNS unavailable). The installer includes source, tests, and guarded patches rather than replacing full files from an unverified baseline.

Original 528-food database retained; no automatic import or patient-data mutation. Current source licensing, data scientific accuracy, R8 browser 5 existing failures, and main price snapshot reconciliation remain open. R18/R19/R20 integrated clinical validation is not complete. Do not deploy to real patients on the basis of this package.
