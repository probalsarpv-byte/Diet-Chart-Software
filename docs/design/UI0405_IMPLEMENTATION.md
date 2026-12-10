# UI-04 and UI-05 — Initial presentation and usability implementation

Baseline Main `0bdc6f8144f9fd6ab684e71343f4aadb850e59fd`. This extends UI01–03 without replacing clinical calculations or changing any existing approval handler, condition, medication rule or patient output projection.

## UI-04
- Protocol Studio: nine existing sections, grouped into overview/safety, daily care, and medication/timing. Selected state uses aria-pressed and explicit test IDs. All existing save, draft and safety review operations are preserved.
- Report Hub: clinician and patient modes visually distinguished, with text derived from the existing OUT01 final release gate. No new approval mechanism, no fabricated readiness, no relaxation of existing print gating. Clinician report choices wrap instead of forcing horizontal scrolling.
- Pre-intervention report: clearer header, same existing referral and diet navigation.
- Follow-up: six existing sections including R10/R11 wrap, retain their existing handlers, and display selected state. Two wide tables are independently horizontally scrollable. Existing appointment and team workflow data/authorization remain unchanged.

## UI-05
- Mobile navigation: dialog semantics, initial focus on close button, Tab/Shift+Tab containment, Escape, focus restoration, body-scroll restoration, temporary sibling inert state, responsive desktop close. Only the mobile navigation uses this hook; it is not a universal modal accessibility solution.
- Skip-to-main link, visible focus, current-stage semantics and named status, patient context wrapping, mobile 44px action targets in selected areas, 16px form controls on small screens, reduced-motion handling, less decorative blur/pulsing in selected chrome.
- All new CSS is screen-only; no report calculations or print styles are changed. No new runtime dependency or remote assets. Existing fonts remain unchanged. No claims of measured speedup or full WCAG conformance.

## Verification
`npm run test:ui05:browser` requires a fresh local/static synthetic export (no real patient records). Verify all sections, mobile navigation keyboard behavior, report mode/release controls and layout. Additional manual testing of real Bengali/English rendering, desktop keyboard flow, 320px, zoom, screen readers, tablet, PDF output and slower hardware is required. The package's local synthetic fixture checks do not establish real application integration or clinical validity. Preserve existing R91/OUT01 regression checks. Clinical release remains NO-GO pending independent validation.
