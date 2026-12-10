# UI-02 & UI-03 — Clinical workspace presentation update

Baseline: `0bdc6f8144f9fd6ab684e71343f4aadb850e59fd`. This is a targeted layout implementation on top of UI-01, not a new clinical engine or complete app rewrite.

## UI-02
- Patient directory and selected dossier remain separate, with direct section links and a responsive single/two-column layout. Search and existing group filter retain their current data sources; adolescent, lactation and malnutrition-risk filters added. Missing phone values no longer crash search.
- Assessment preserves all existing steps, mode switch, draft saving, reset confirmation, remote intake and reconciliation. Step labels wrap; current step and progress expose accessibility state; a direct jump reaches the active questions. Desktop retains the clinical snapshot at 1024px and above (stacked when space is limited); smaller screens retain the existing snapshot toggle.

## UI-03
- Clinical Intelligence keeps all eleven sections and original review handlers; sections are grouped into Review & safety, Clinical findings, and Care planning. Selected state is accessible. Heading no longer calls hypothesis generation diagnosis.
- Diet Planner retains the traceability bar, original approval controls, all authoring and delivery modes, candidate suggestions, locks, meal editing, seven day buttons and weekly matrix. Section shortcuts navigate meals, weekly summary and nutrition/safety inspector. Layout stacks at smaller widths; uses a two-column layout at >=1440px. Tables scroll within labeled keyboard-focusable regions rather than forcing wider documents.
- Safety alerts and clinical results are not hidden or recalculated by the new UI. No new patient data is collected. No clinical gates or nutrient calculations are changed by UI01–03.

## Validation
`npm run test:ui03:browser` requires a freshly built local/demo static export with no production patient data. It checks navigation, visible section structure, filter options, selected state, snapshot toggle and overflow at desktop/mobile sizes. Real application integration and PDF visual inspection must be run on the actual repository. Synthetic CSS tests do not establish actual application usability or accessibility compliance.

Remaining: deeper field-by-field redesign of the individual assessment modules, comprehensive Diet Planner interaction testing, UI04 protocol/report/follow-up and UI05 accessibility/performance validation. Existing font fallback uses the original loaded fonts and system fonts; no font files or new network dependencies are bundled.
