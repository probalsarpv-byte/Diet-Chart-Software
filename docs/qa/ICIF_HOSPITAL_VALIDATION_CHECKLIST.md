# ICI-F hospital workflow and clinical validation checklist

Status: **not executed** unless explicitly recorded by an independent reviewer on the exact candidate build. Use synthetic IDs and synthetic measurements only. Reviewers must not copy real patient identifiers into QA logs.

| Gate | Workflow | Expected engineering invariant | Evidence to record |
|---|---|---|---|
| F01 | Register two demo patients; switch repeatedly | No cross-patient data, lab, exposure or approval leakage | exact build, synthetic IDs, screenshots |
| F02 | Capture numeric, qualitative and custom lab reports; edit units/date | original data preserved; unsupported or conflicting data routed to review | input and rendered observation |
| F03 | Change FT3/FT4/TSH, CBC/iron and HbA1c reliability context | alternate explanations retained; unverified inference cannot authorize dosing | P2 evidence, source IDs, expected/actual |
| F04 | Add/remove sleep, diet and symptom observations | relevant root-cause review changes; same observation not double counted | before/after P2 and P3 |
| F05 | Reject or alter hypothesis after approval | old evidence-bound decision not silently reused | review state and audit events |
| F06 | Generate automatic/manual/hybrid seven-day plan, lock items | allergies, contraindications, clinician limits, meal locks preserved | daily and weekly nutrient ledger, item IDs |
| F07 | Introduce renal/medication restriction, unknown dose, pregnancy/pediatric case | unsafe or unsupported release held, no automatic drug or dose change | R5/R7/R91 decision, stop reasons |
| F08 | Save follow-up with unknown adherence, then 0%, then revised response | unknown differs from zero; prior exposure preserved; current approval requires review | current/archived exposure IDs, P2 revision |
| F09 | Record food intolerance with amount/preparation | eligible equal-safety alternatives preferred; no allergy claim or re-challenge | exact food IDs and candidate provenance |
| F10 | New adverse response or disputed/noncomparable lab | review preserved across follow-up; no causal attribution; stale approval prevented | longitudinal projection and current release decision |
| F11 | Generate approved report, then alter source data | approved historical projection immutable; live stale report not released | PDF pages, version and approval trace |
| F12 | Login roles, interrupted save/reload, patient/visit changes | correct permissions, no partial approval or data loss | local synthetic auth/persistence logs |
| F13 | 320/390/768/1024/1440 viewport; keyboard and print | navigable clinical controls, clear safety flags, correct report page layout | screenshots, keyboard checklist, Bengali print pages |
| F14 | Repeat dashboard, assessment, analysis, plan, follow-up, report workflows | no crash, no stale context, no lock violation | cold/warm latency samples on actual hospital target device |

## Performance protocol (not executed)
Record device CPU/RAM/OS, browser/version, build hash, dataset size, cold/warm status and test network conditions. Use 8 GB target-device testing if available. Measure each workflow separately at least 10 times with synthetic records, using elapsed time from user action to usable result; report median, p95 (nearest rank), max, errors and memory when measurable. Agree response-time budgets with clinicians before claiming readiness; benchmark probe duration is not hospital interaction latency. Test multi-user conflict scenarios only against an isolated test backend, never real records.

## Independent clinical case adjudication
For each of the 200 original scenarios, prepare a complete synthetic patient fixture with measured/reported/missing flags, lab units/reference ranges, full medication and supplement exposure, relevant life stage and diet context. Record applicable guideline/evidence version and exact population; reviewer independently specifies expected differential, red flags, limits, target ranges, monitoring and acceptable intervention options before seeing engine result. Compare all applicable outputs (not just one focused assertion). Record contradictions, rationale, limitations, deviations and remediation. Obtain independent clinical sign-off and rerun regression after every correction. A failed safety invariant is a release blocker; a missing reference is pending, not PASS. No blanket functional-optimal ranges or one-size-fits-all targets.

Suggested review record fields: case_id, fixture_version, reviewer_identity, review_date, evidence_reference, expected_output, actual_output, assertion_scope, discrepancy, safety_severity, remediation, retest_result, adjudication_status. Keep artifacts free of PHI. Do not convert focused probe pass rate into clinical accuracy score.

Clinical release remains NO_GO pending complete independent validation and formal institutional approval.
