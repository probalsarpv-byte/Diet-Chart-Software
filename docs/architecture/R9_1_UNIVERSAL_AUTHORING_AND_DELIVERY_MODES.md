# SHUDDHO R9.1 — Universal Authoring Modes & Real-Time Clinical Feedback (`W11–W15`)

**Commit Phase:** R9.1-C  
**Core Modules:**
- `src/engine/r91/authoringEngine.ts`
- `src/engine/r4ProtocolStudioEngine.ts`
- `src/components/tabs/DietChartTab.tsx`
- `src/components/protocol-studio/ProtocolStudioTab.tsx`
- `src/context/PracticeContext.tsx`

---

## 1. Dual Independent Axes (`W11`)

Authoring Mode and Delivery Mode are strictly decoupled:
- **Authoring Mode (`automatic` | `manual_assisted` | `hybrid`):** Governs how clinical content is created.
- **Delivery Mode (`structured` | `flexible` | `hybrid`):** Governs patient presentation format without silently overwriting a Manual Assisted plan with automatic content.

## 2. True Empty Manual Assisted Workspaces (`W12`, `W13`, `W14`)

- **Diet (`createEmptyManualWeeklyPlan`):** Creates a 7-day empty slot skeleton (`breakfast`, `lunch`, `evening_snack`, `dinner`) with zero prefilled automatic foods. On-demand safe candidates are surfaced via `generateDietCandidateSuggestions`.
- **Protocol Studio (`createManualProtocolTemplate`):** Creates blank `lifestyle.recommendations: []`, `exercise.items: []`, `supplements: []`, and `hydration_events: []`, alongside `getProtocolCandidateSuggestions` for cherry-picking.
- **Reviewed — Not Indicated:** Optional Protocol Studio workflows can be explicitly marked `reviewed_not_indicated` without fabricating unnecessary supplement orders.

## 3. Real-Time Clinical Feedback (`W15`)

`evaluateRealTimeDietFeedback` and `evaluateRealTimeProtocolFeedback` continuously evaluate macros, confirmed allergens, RED/YELLOW foods, R8 nutrient ceilings (K/Na/P), insulin/secretagogue breakfast carb presence, cumulative supplement ULs, and medication-supplement spacing collisions on every edit.
