# SHUDDHO Phase R9 — Deferred Production & Operational Backlog

1. **Server-Side Central Price Publishing & RBAC Enforcement (Post-R15):** Enforce `CLINICAL_DIRECTOR` central price publishing, versioned audit logs, and shared multi-tenant price tables via Supabase RLS/Edge Functions when production database deployment is authorized.
2. **Upstream `.gov.bd` TLS / Portal Sync:** Periodically re-verify DAM/TCB official endpoints (`dam.gov.bd`, `tcb.gov.bd`, `market.dam.gov.bd`) if government portals publish stable JSON/CSV APIs or fix intermediate CA chains.
3. **Expanded Regional Commodity Coverage:** Progressively review and classify the remaining `372` FCTB foods from `unclassified` as verified regional price observations are collected.
4. **Native `.xlsx` Binary Workbook Parser:** Add client/CLI `.xlsx` archive parsing if hospital administrators supply raw Excel workbooks directly without exporting to CSV.
