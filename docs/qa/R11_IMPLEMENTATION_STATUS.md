# R11 — Practice & Team Workflow (engineering preview)

Baseline: `8468283b2c30bfffabc738fa79fb71244d0c1af3` (main). No dependency on R21/R24. New subtab inside the existing Follow-up tab. Existing authentication, patient, consultation, prescription, R10 and clinical approval mechanisms remain authoritative.

## Implemented
- Current-patient appointment queue (upcoming, due today, overdue), date validation, duplicate record detection and same-patient slot checks. New routine follow-up is persisted through existing `scheduleFollowUp`; no new appointment store. Existing schedule and practice dashboard remain available. This does not certify practice-wide availability or conflict-free concurrent booking.
- Fixed bilingual operational checklist registry and starter presets. Explicit draft/approved/retired states, clinician identity, versions, immutable version transitions and template references on tasks. The approval applies to workflow checklists only, not nutrition therapy, doses, treatment or prescriptions.
- Session-scoped task board with due dates, explicit start/complete/cancel, event history, own-role self assignment and cross-role handoff proposals. Assistants cannot approve templates or be assigned clinician-only reviews. Handoff proposals have no assigned recipient; no actual delivery, cross-user notification or task claim. Generic templates survive valid patient/visit changes while the same clinician studio remains mounted; task state resets at patient/visit change. User/role/org changes, missing scope, leaving the studio or reload clear session data. No new patient-data persistence or backend permissions.
- Active authorized clinician, matching non-cancelled visit, organization and patient/visit scoping; fail closed when unavailable. These are client-side workflow checks, not a backend security guarantee. Do not treat them as new role-based access control.

## Pending
- Durable shared template and task repositories; server-authenticated organization/recipient verification, actual delegation, cross-device handoff, backend RLS, immutable audit persistence, conflict locking and notifications. These require a separate reviewed backend migration and integration acceptance. No billing, wearable ingestion, automated patient contact or new clinical decision rights.
- Full actual repository compile/build and browser acceptance; R20.1 correction commits are present in the baseline; their integrated validation is not independently verified here. The browser smoke may cover only blocked mode if an authorized fixture is unavailable; it does not validate persistent appointment creation or real team access. Clinical deployment is NO-GO until independent validation.

## Authoring validation
Pure engine strict TypeScript compilation and 17 synthetic Node tests executed after local transpilation. TSX syntax transpilation tested; complete Next.js typecheck and browser execution not performed in the authoring environment. Guarded installer verified against synthetic Git repository, not executed against the owner's actual repository. No repository modifications performed remotely.

## Rebase verification
Remote main at 8468283 contains R20.1 changes. The R11 patch target blobs for package.json and FollowUpTab.tsx are unchanged. R11 feature code and tests are unchanged from the original package. No actual repository build or browser test was executed for this rebase.
