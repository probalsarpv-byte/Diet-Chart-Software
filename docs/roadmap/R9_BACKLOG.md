# SHUDDHO Phase R9 — Deferred Production & Operational Backlog

1. **Server-Side Central Price Publishing, Household & Recipe Persistence (Post-R15):** Enforce `CLINICAL_DIRECTOR` central price publishing, shared audit trails, household registries, and patient recipe history in PostgreSQL/Supabase RLS when live database deployment is authorized (zero production DDL touched in R8/R9).
2. **Upstream `.gov.bd` TLS / Portal API Re-Verification:** Re-enable automated direct sync for `dam.gov.bd`, `tcb.gov.bd`, and `market.dam.gov.bd` if government portals repair intermediate TLS CA chains or publish stable JSON/CSV endpoints; manual CSV import + BazarDor live public sync remain active.
3. **Clinician & Admin Review of Provisional Structural Tiers:** Progressively promote the remaining `provisional_seed` baseline affordability classifications across the 381 FCTB foods to `approved` as additional regional division wet-market prices are imported.
4. **Native `.xlsx` Binary Workbook Parser:** Add client/CLI `.xlsx` archive parsing alongside the verified CSV import/export pipeline if hospital administrators supply raw Excel workbooks directly.
