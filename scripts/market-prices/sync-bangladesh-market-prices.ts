/**
 * SHUDDHO PHASE R9: DAILY BANGLADESH MARKET PRICE SYNCHRONIZATION RUNNER
 * Only processes public market prices — never touches patient, clinical, or private records.
 * Preserves existing verified snapshot cleanly if official sites are TLS-blocked or portal-only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { R9PriceSnapshot } from '../../src/types/r9Affordability';
import { getInitialR9PriceSnapshot } from '../../src/engine/r9/priceRegistry';
import { applySyncResultsToSnapshot, parseHtmlTableToObservations } from './adapters';

const SNAPSHOT_PATH = path.resolve('src/data/r9/priceSnapshot.json');

export async function runLiveMarketSyncCheck(): Promise<{
  snapshot: R9PriceSnapshot;
  logs: string[];
}> {
  const snapshot = getInitialR9PriceSnapshot();
  const logs: string[] = [];
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  const targets: Array<{ id: 'DAM_PORTAL' | 'DAM_DIVISION_REPORT' | 'TCB_DAILY' | 'TCB_30DAY'; url: string; source: 'DAM' | 'TCB' }> = [
    { id: 'DAM_PORTAL', url: 'https://market.dam.gov.bd/', source: 'DAM' },
    { id: 'DAM_DIVISION_REPORT', url: 'https://dam.gov.bd/pages/static-pages/6922e0d1933eb65569e28b21', source: 'DAM' },
    { id: 'TCB_DAILY', url: 'https://tcb.gov.bd/pages/daily-rmps', source: 'TCB' },
    { id: 'TCB_30DAY', url: 'https://tcb.gov.bd/pages/last30-rmps', source: 'TCB' },
  ];

  let workingSnapshot = snapshot;

  for (const t of targets) {
    try {
      const res = await fetch(t.url, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'SHUDDHO-Clinical-Nutrition-MarketSync/1.0' },
      });
      if (!res.ok) {
        logs.push(`[${t.id}] HTTP ${res.status} — preserving last verified snapshot.`);
        continue;
      }
      const html = await res.text();
      const parsed = parseHtmlTableToObservations({
        html,
        source_name: t.source,
        source_url: t.url,
        observation_date: today,
        mappings: workingSnapshot.commodity_mappings,
      });
      if (parsed.accepted.length > 0) {
        const applied = applySyncResultsToSnapshot(workingSnapshot, parsed);
        workingSnapshot = applied.snapshot;
        logs.push(`[${t.id}] Synced ${parsed.accepted.length} observations (added=${applied.added}, updated=${applied.updated}).`);
      } else {
        logs.push(`[${t.id}] HTTP 200 but 0 parsable price tables (portal JS/form interface); manual import fallback active.`);
      }
    } catch (err: any) {
      const code = err?.cause?.code || err?.message || 'fetch_failed';
      logs.push(`[${t.id}] Unavailable (${code}) — preserving existing snapshot (${workingSnapshot.observations.length} observations).`);
    }
  }

  return { snapshot: workingSnapshot, logs };
}

if (require.main === module) {
  runLiveMarketSyncCheck()
    .then(({ snapshot, logs }) => {
      console.log('=== SHUDDHO R9 BANGLADESH MARKET PRICE SYNC ===');
      logs.forEach(l => console.log(' ', l));
      console.log(`Preserved observations: ${snapshot.observations.length}, file: ${SNAPSHOT_PATH}`);
    })
    .catch(err => {
      console.error('Sync failed:', err);
      process.exit(1);
    });
}
