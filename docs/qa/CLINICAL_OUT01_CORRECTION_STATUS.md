# Clinical correction + OUT-01 — engineering candidate (not clinical acceptance)

Reviewed Main `0bdc6f8144f9fd6ab684e71343f4aadb850e59fd` (9 December 2026). This combined package replaces the not-yet-installed OUT-01 package and preserves its full payload. It is a targeted correction, not an assertion that every patient, clinical condition or diet can be handled safely. Do not apply both packages. No clinical threshold, drug dose, food composition value or patient data has been invented. No automatic clinical approval.

## Clinical finding matrix

| Finding | Implemented correction | Remaining verification / limitation |
|---|---|---|
| CA01 generic compiled nutrient bounds | R18 validates each compiled daily minimum and maximum using recalculated canonical food portions; unsupported/invalid units or incomplete data remain review-required. Existing constraints and violation codes for common nutrients retained. | Full R18 integration/solver regressions and independent nutrient calculations pending. This is post-candidate verification, not a new globally optimal solver. |
| CA02 estimated energy/protein | Estimated/missing hard-bound exposures cannot be called verified. Measured subtotal already exceeding a maximum remains a violation. Supplemental exposure is review-required if not fully verified; units retained. | Dietary minima are evaluated using food exposure only. Supplement day-specific peak/average reconciliation and full source curation pending. Mixed food subtotal is labeled conservatively as estimated in legacy R18 exposure output; exact measured/estimated split is not recovered from the legacy aggregator. |
| CA03 authorization | Preserve existing CA-01 resolver. R17 nonrenal calculated protein target is no longer called clinician-authorized. Explicit R5 therapeutic limits rechecked at structured release; legacy recorded constraints with unclear provenance require review. | Clinician identity, timestamps and authorization migration, population-specific rule verification and end-to-end producer UI still require audit. |
| CA04 recipes | R18 verifies ingredient IDs, excluded ingredients and review status. R91 structured-plan release rechecks canonical food/ingredient identity and existing patient eligibility/allergy/exclusion logic. Substitution output rejects flagged/unreviewed alternatives. | Cross-contact, compound/brand ingredients, flexible-only pathways and recipe authorization fingerprints still require dedicated testing. Unknown custom ingredients cannot be released as verified. |
| CA05 fluids | Remove raw grams-as-mL inference and checkbox-only assumption. Preserve an over-limit schedule finding and add fail-closed restricted-fluid total verification hold. | IMPORTANT: current schema does not have a measured, day-scoped, approved fluid ledger; all active numeric fluid-restriction cases remain blocked from final release until a verified ledger is implemented. This is containment, not complete fluid functionality. |
| CA06 meal carbohydrate | Validate min and max per actual meal; required occasions cannot disappear, duplicates cannot hide intake, optional max-only snacks may be absent. Structured R91 release independently rechecks explicit R5 meal bounds. | Full insulin/meal timing, rescue instructions, medication-specific constraints and flexible combinations require clinical review. No insulin dose change. |
| CA07 Warfarin specificity | Existing interaction hard stops preserved. | Dose/formulation/INR-specific interaction redesign not completed. No change to dietary vitamin K advice. |
| CA08 recipe yield | Missing/invalid recipe base servings are no longer defaulted to one; invalid ingredient data lead to incomplete aggregation. | Food-specific raw/cooked yields, household measures, edible portions and independent source reconciliation still need full CA-02 audit. |
| CA09 context | R18 now detects plan/compiled patient and visit mismatch; OUT-01 uses sealed patient projection for released diet. | Complete R18 live context reconstruction (workspace, locks, R19/R20 inputs and other context) not fixed by this package; existing fingerprint logic retained. |

Additional guard: missing/unverified ferritin no longer qualifies for the existing iron UL exception path. Structured release also rejects incomplete core nutrient exposures, invalid portions and missing/duplicate days; existing selected energy floor policies are rechecked without inventing new floors. Existing clinical approval, food modes and historic approved content remain authoritative.

## Reporting

See `OUT01_IMPLEMENTATION_STATUS.md` for the retained report implementation and limitations. The new clinical checks do not invent additional report data. Patient-specific narratives and approved food/portion/medication content are rendered from existing data and approval pathways. Historical snapshots are not rewritten. No real patient fixture or source patient PDF is included.

## Authoring verification and deployment status

- Standalone strict TypeScript compilation of `constraintAudit.ts` passed.
- 20 clinical arithmetic/provenance/recipe/meal-slot helper tests and 14 existing OUT-01 presentation helper tests executed locally via TypeScript transpilation: 34/34 PASS.
- Five additional actual-repository integration cases supplied, not executed in the authoring environment. They use synthetic patients and existing canonical data.
- Actual repository clone failed (DNS unavailable). Full project typecheck, build, existing regression suites, browser, printed PDFs and independent clinical benchmark are NOT independently executed here. Existing tests may need additional review if they encode the old unsafe assumptions; do not weaken safety just to make them pass.
- Some additional review-required cases may now appear in the optimizer, especially if food composition or exposure is uncertain. No automatic constraint relaxation. This package cannot guarantee that a chart is available for every clinical condition. Do not use real patient records to test.

**Engineering integration acceptance: pending local validation. Clinical release: NO-GO until independent validation and the remaining blockers are resolved.**
