# ICI-A — data coverage, range applicability and combined laboratory review

Baseline: `0bdc6f8144f9fd6ab684e71343f4aadb850e59fd`. Cumulative with CA-01–07, OUT-01, CB-02BC, UI-01–05. No new screen, dashboard, production dependency, treatment rule, or release authorization. Previous 200 benchmark mappings retained without modification.

## Targeted implementation (not completed clinical validation)
- ICI-01: internal P2 source inventory with all 25 IL IDs and candidate source paths. `source_present_needs_review` is not completeness, verification, current patient suitability, quantitative intake or established interlink. Existing default fields can be present; source paths for body composition, previous response, family history etc. require actual P1 capture and validation in later ICI work. No new data entry fields. P2 retains canonical R7 patterns separately rather than duplicating observations. Patient/explicit visit identity checks added. Legacy scalar labs in P2 no longer labelled lab-confirmed; Vitamin D scalar interpretation aligned with R7's ng/mL convention. Historic scalar inputs without unit provenance still require review.
- ICI-02: existing exploratory ranges remain separate from lab reference and diagnostic thresholds. Require adult context, finite ordered bounds, exact eligible observation and known sex for sex-specific ranges. Pediatric/pregnancy/lactation and missing age suppress generic exploratory range. Invalid laboratory interval bounds not accepted as provided reference. No new universal optimal ranges invented; source-by-source scientific review and all range conversions still pending.
- ICI-03: R7 iron/CBC context expands to RBC, RDW, MCH, MCHC, hematocrit, iron/TIBC, ferritin, inflammation and B12/folate. Differential review for thalassemia/iron/inflammation/mixed deficiency; no diagnosis or automatic supplement order. Low FT3/non-low FT4 requires compatible collection timing and TSH before joint interpretation; consider energy restriction, illness, medication and assay as possible explanations. B12/folate review includes CBC and renal context. HbA1c reliability cross-panel review suppresses HbA1c-only support in R7 joint glycemic pattern and selected P2 observation tags when CBC/history raises concern. Raw HbA1c remains visible; no universal bias correction. Other scalar consumers (P2 metabolic calculations, R5/R17, reports and actual prescription) need separate propagation audits in ICI-B–D.

## References reviewed (9 Dec 2026)
- AAFP, Alpha- and Beta-thalassemia: Rapid Evidence Review (2022): https://www.aafp.org/afp/2022/0300/p272 — microcytosis and non-low ferritin/RDW differential, confirmation needed; not a stand-alone diagnostic rule.
- WHO 2020 ferritin guideline: https://www.who.int/publications/i/item/9789240000124 — inflammation confounds ferritin.
- ASH 2026 iron deficiency guidelines: https://doi.org/10.1182/bloodadvances.2025015950 — combined ferritin and TSAT in inflammation; conditional evidence. Do not apply universal numeric iron therapy threshold.
- NIDDK A1C Test and Diabetes: https://www.niddk.nih.gov/health-information/diagnostic-tests/a1c-test — RBC/hemoglobin interference; no fixed direction or universal invalidity.
- ATA thyroid function tests: https://www.thyroid.org/thyroid-function-tests/ — interpret TSH/FT4 and clinical context.
- Endotext Non-Thyroidal Illness Syndrome: https://www.ncbi.nlm.nih.gov/books/NBK285570/ — illness/starvation can alter thyroid hormone metabolism; low FT3 is not proof of a conversion defect.
Existing R7 evidence IDs retained; new reference documents above require formal R16 Living Evidence registry review before clinical release. No claim of IFM certification or full 25-domain interlinking.

## Validation
- 18 standalone TypeScript helper tests executed PASS.
- 6 R7 integration tests authored, full repository execution pending.
- Previous benchmark case bank and probe mapping unchanged. No actual clinical benchmark pass rate claimed.
- Full build and integrated regression require local checkout. GitHub connector source inspected; direct git clone blocked by DNS in build environment.
- Pending ICI-B through F: missing/contradictory evidence and causal qualifications, all-domain linkage, clinical decision handoff, longitudinal response, integrated report, actual hospital performance. Patient release NO-GO pending scientific and independent validation.
