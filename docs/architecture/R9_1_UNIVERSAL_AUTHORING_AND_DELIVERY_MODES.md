# SHUDDHO R9.1 — Universal Authoring Modes & Real-Time Clinical Feedback (`W11–W15`)

**Commit Phase:** R9.1-C  
**Core Modules:**
- `src/engine/r91/authoringEngine.ts`
- `src/engine/r4ProtocolStudioEngine.ts`
- `src/components/tabs/DietChartTab.tsx`
- `src/components/protocol-studio/ProtocolStudioTab.tsx`
- `src/context/PracticeContext.tsx`

---

## 1. Dual Independent Axes & Workspace Isolation (`W11`, `E03`, `E04`, `E09`)

Authoring Mode and Delivery Mode are strictly decoupled:
- **Authoring Mode (`automatic` | `manual_assisted` | `hybrid`):** Governs how clinical content is created inside scoped per-mode workspaces (`VisitPrescriptionWorkspaceContainer` & `ProtocolSectionWorkspacesContainer`, `E09`). Automatic, Manual Assisted, and Hybrid drafts persist side-by-side without silently overwriting one another; Manual Assisted uses non-destructive blank initialization and explicit `Copy from Automatic` requires confirmation while copying only content (never copying clinician approval metadata).
- **Delivery Mode (`structured` | `flexible` | `hybrid`):** Synchronized cleanly across Diet Chart, `R9Config`, Flexible Prescription builder, `validateReportReleaseEligibility`, and Report Hub (`E04`):
  - `structured`: requires approved 7-day plan.
  - `flexible`: standalone Flexible Prescription authorized directly with validated meal selection space.
  - `hybrid`: requires clinician sign-off on BOTH the Structured 7-day plan and Flexible Prescription.
- **No Fabricated Targets (`E03`):** Incomplete patient calorie/macro targets never fall back to synthetic `1800 / 75 / 200 / 60` baselines; generation/approval fail explicitly with missing field diagnostics, and candidate cards surface explicit provenance (`target_macros` source, suitability, and cost/sodium warnings).

## 2. True Empty Manual Assisted Workspaces (`W12`, `W13`, `W14`)

- **Diet (`createEmptyManualWeeklyPlan`):** Creates a 7-day empty slot skeleton (`breakfast`, `lunch`, `evening_snack`, `dinner`) with zero prefilled automatic foods. On-demand safe candidates are surfaced via `generateDietCandidateSuggestions`.
- **Protocol Studio (`createManualProtocolTemplate`):** Creates blank `lifestyle.recommendations: []`, `exercise.items: []`, `supplements: []`, and `hydration_events: []`, alongside `getProtocolCandidateSuggestions` for cherry-picking.
- **Reviewed — Not Indicated:** Optional Protocol Studio workflows can be explicitly marked `reviewed_not_indicated` without fabricating unnecessary supplement orders.

## 3. Real-Time Clinical Feedback (`W15`)

`evaluateRealTimeDietFeedback` and `evaluateRealTimeProtocolFeedback` continuously evaluate macros, confirmed allergens, RED/YELLOW foods, R8 nutrient ceilings (K/Na/P), insulin/secretagogue breakfast carb presence, cumulative supplement ULs, and medication-supplement spacing collisions on every edit.
