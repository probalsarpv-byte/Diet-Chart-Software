# UI01 — Clinical workspace design system

Baseline: `0bdc6f8144f9fd6ab684e71343f4aadb850e59fd`.

## Design intent

Reduce information density without removing clinical information. Provide a calm teal-led visual system, coherent type scale, readable Bengali and English labels, responsive grids, prominent keyboard focus and reduced motion. Reserve status colors and clinical wording for meaningful states. The approved patient A4 report remains separate from screen styling.

## Implementation

`src/app/ui01.css` is imported after the existing global CSS and all rules are screen-only. Styling is scoped to the workspace class, with separate dark tokens. `page.tsx` adds the language and workspace/content hooks, removes decorative ambient blur, and keeps all original routes and authentication branches. `Sidebar.tsx` shortens labels, wraps text, maintains all navigation test IDs and adds selected/expanded accessibility attributes. `Header.tsx` keeps existing actions, adds responsive hooks and missing tab titles. `DashboardTab.tsx` preserves existing metrics, patient/appointment workflow and quick actions, and adjusts hierarchy, layout and selected copy.

No hardcoded patient statistics, fake status, engine rewrites, new runtime AI, mandatory APIs, or new dependencies. No clinical thresholds changed. All safety checks and release authorization remain in existing engines. Clinical release stays NO-GO pending independent validation.

## Acceptance checklist (run in actual app)

- Desktop 1280/1440 and mobile 390/360 width: navigation, header, cards, menus, tables, forms and modals visible and usable; no unintended page overflow.
- Bengali and English labels legible; browser font availability verified; dark and light themes readable; warning colors preserved.
- Patient selection, registration, saving, appointment and follow-up, language/theme, auth and clinical navigation still work; keyboard focus visible; no inaccessible controls.
- Clinical workflow and report gates unchanged; generated PDF layout unaffected by screen CSS.
- Run TypeScript, production build, Dashboard browser and R91 browser suites; review actual logs and screenshots.

## Remaining work

UI02: patient registry and assessment wizard with step summaries, fewer visible actions, field validation and responsive layouts. UI03: clinical intelligence, diet planner, nutrient targets and safety review; structured/flexible/hybrid modes remain distinct. UI04: protocol studio, report preview and follow-up. UI05: comprehensive keyboard/mobile/performance and PDF regression, clinician usability testing. These are proposed phases, not completed work. Full application validation remains pending.
