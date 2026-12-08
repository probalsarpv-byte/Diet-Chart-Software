# R19 + R20 — Specialty and Practical Care Integration (engineering draft)

Baseline: `900dcebeea30e8449f5845d4cca08cd63820a60b` (`r18-1-food-database-integration`).
Combined branch: `r19-r20-consolidated-correction`. This document records the original draft; see `CONSOLIDATED_CORRECTION_STATUS.md` for the correction overlay and current limitations.

## Implemented scope
- U43: 13 specialty lenses, activated from the existing population, disease and expanded-pathway selections. Anemia and sports can be explicitly requested without diagnosing a condition. Shared read-only canonical R17/R18 nutrient priorities. No separate disease prescription or disease registry.
- U45: supplement indication, duration, duplicate product/nutrient and R7 cumulative exposure review. Current, proposed and fortified contributions are displayed separately. No automatic deprescribing.
- U46: product identity/formulation/elemental amount, metadata, regulatory status and availability review. No independent brand rating or quality certification.
- U47–U49: 35 bilingual questions in the combined registry (specialty and practical), conditional follow-ups, food access concern, household/work/cooking/time barriers and review suggestions. Food access questions are not a validated severity scale. Unknown and declined responses stay unresolved.
- U50: patient-reported candidate priority and shared discussion status, existing R18 candidate comparison and explicit optional routine/soft-objective controls. The canonical R18 application and Final Approval workflow remain authoritative. This is not a complete signed shared-decision audit record.
- Native assessment steps 8 and 9; existing laboratory and review steps move to 10 and 11. Existing category step already selects population, pathways and multiple confirmed conditions before general assessment. No duplicate intake form. New namespaced answers are in the native visit-scoped answer store and exported with the existing P2 handoff. The steps are optional; mandatory existing safety checks are unchanged. R18 receives same-patient/same-visit reviewed advisory inputs only after a fresh structured assessment with completed existing clinical-safety checks; editing/reset invalidates that handover. Re-analysis is needed after reload if no current exported assessment is available.
- No new clinical nutrient ceilings, diagnoses, medication adjustments, supplement prescriptions, release privileges, or patient-data storage mechanisms.

## Verification performed in the package-authoring environment
- 13 existing target-file Git blob identifiers obtained from the exact remote baseline.
- All targeted textual replacement anchors checked against the actual source at that commit; each found exactly once. (package.json is parsed structurally.)
- New pure TypeScript engines: strict standalone compilation passed (TypeScript 5.8.3).
- New engine test suite: 12/12 passed after local transpilation and Node 22.16 execution.
- New TSX files and browser test: syntax transpilation passed; not full application typecheck.
- Python installer syntax check passed. Synthetic temporary Git repo: apply/read-back, edited-file refusal, rollback, injected write-failure recovery passed.

## Validation pending on the real repository
No local clone of the full remote repository was available (network/DNS restricted). Existing source was inspected through the GitHub connector. Full integration TypeScript check, Next.js build, browser execution, actual repo apply/rollback and earlier phase regression tests have NOT been run in the authoring environment. No claim of final engineering acceptance or clinical readiness. Run RUN-UPDATE.cmd and RUN-VALIDATION.cmd locally and retain the actual terminal results. Existing R8 browser failures from R18.1 must be investigated rather than ignored or weakened. U44 proteostasis remains deferred. Advanced specialty-specific treatment protocols, new clinical targets, full formal food-security assessment, independently verified supplement quality and longitudinal response/decision audit integration are not delivered by this package. They require further implementation and scientific review. No source or patient data was uploaded or pushed.

## Open inherited backlog
- R16 D01–D04; R17 E03/E06/E07; R18 independent audit pending.
- R18.1 F01–F06 (future identity-preserving imports, unknown weight/yield fallback, nutrient-definition/provenance, clinical review gate, full bundle rollback, advanced-nutrient aggregation). No new advanced nutrient calculations are performed here; the specialty studio only displays existing canonical priorities and R7 exposures. Do not treat this package as resolving those defects.
- Market-price update on main `17f11ae4a12d86b7b5fbd0949edd193e8a67c7f2` is not merged automatically. Installer accepts exact baseline or verified price-only descendant with unchanged target blobs. Reconcile legitimate price changes separately before final acceptance.

Decision: **DRAFT — LOCAL_INTEGRATION_AND_REGRESSION_REQUIRED**.
