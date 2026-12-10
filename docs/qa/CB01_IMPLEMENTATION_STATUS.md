# CB-01.1 — Clinical benchmark development scaffold

Preserves the original 200-case scenario bank unchanged. It does not certify clinical accuracy. 30 case IDs have mapped, executable engineering probes against existing weekly planner, R8 aggregation, R18 contract/compiler/validator, R91 cross-protocol safety and snapshot loader. These are partial tests of the documented invariant, not complete patient cases. The other 170 scenarios remain PENDING_FIXTURE. Each pending item requires an explicitly structured profile, confirmed domain support, independently verified reference requirements and assertions. No independent clinical gold-standard cases have been validated.

## Run
- `npm run test:cb01`: fast harness tests (case integrity, fail/pending accounting).
- `npm run benchmark:clinical`: runs mapped real-engine probes and lists all 200 scenario outcomes. Exit 1 on any mapped failure; exit 0 means only mapped probes did not fail. No pass is assigned to pending scenarios.
- `npm run benchmark:clinical -- --require-complete`: additionally exits 2 if the independent reference/fixture benchmark is not complete (currently expected even if all probes pass).
- Standard installer validation includes both the harness and benchmark; full regression also includes both.
- Reports are stored in `.git/shuddho-clinical-benchmark/latest.json` plus timestamped JSON, never automatically committed. Each report records HEAD and whether working tree is dirty. For reproducible comparisons run after committing in a safe development branch/worktree. Before/after comparison is not available until equivalent runs on both versions exist.

Test-only fixture numbers are intentionally selected to exercise violations, not clinical recommendations. A synthetic generated seven-day plan is checked for structural validity, not independently validated adequacy. Insulin tests currently exercise meal constraints only, not complete medication regimens. G4/G5-specific cases exercise a subset of renal safeguards, not the full disease-specific prescription. No new medical threshold was invented for production. Tests do not read actual patient records or modify source data.

Full repository execution is pending: the build environment could not clone GitHub. Harness tests may be executed standalone; those results do not prove real-engine probes pass. Do not weaken safety gates or tests merely to make them pass. Clinical release remains NO-GO. All prior clinical and OUT-01 limitations still apply.

Standalone verification in package-authoring environment: 6/6 harness tests PASS, strict TypeScript compilation of harness and runnerCore PASS, TS syntax of four new TS files PASS. Actual repository engine probes: 0/30 executed in this environment.
