/**
 * SHUDDHO PHASE R9: DAILY MULTI-SOURCE BANGLADESH MARKET PRICE SYNCHRONIZATION RUNNER
 * - Processes ONLY public market prices; zero patient, clinical, or private records.
 * - Isolates per-source failures, never bypasses TLS, enforces polite delays, and never overwrites valid snapshots on failure.
 */

import fs from 'node:fs';
import path from 'node:path';
import { R9PriceSnapshot, R9SyncSourceRecord } from '../../src/types/r9Affordability';
import { getInitialR9PriceSnapshot } from '../../src/engine/r9/priceRegistry';
import {
  applySyncResultsToSnapshot,
  parseAgoraHtmlToObservations,
  parseBazarDorRscToObservations,
  parseHtmlTableToObservations,
} from './adapters';

const SNAPSHOT_PATH = path.resolve('src/data/r9/priceSnapshot.json');
const REGISTRY_PATH = path.resolve('src/data/r9/priceSourceRegistry.json');

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function runLiveMarketSyncCheck(): Promise<{
  snapshot: R9PriceSnapshot;
  updatedSources: R9SyncSourceRecord[];
  logs: string[];
}> {
  const snapshot = getInitialR9PriceSnapshot();
  const logs: string[] = [];
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  let workingSnapshot = snapshot;
  const updatedSources: R9SyncSourceRecord[] = [];

  for (const src of snapshot.sync_sources) {
    if (src.rate_limit_ms && src.rate_limit_ms > 0) {
      await sleep(Math.min(src.rate_limit_ms, 2000));
    }
    const baseRecord: R9SyncSourceRecord = {
      ...src,
      last_attempt_at: nowIso,
    };

    try {
      const res = await fetch(src.url, {
        signal: AbortSignal.timeout(9000),
        headers: { 'User-Agent': 'SHUDDHO-Clinical-Nutrition-MarketSync/1.0 (+public-price-research)' },
      });

      if (!res.ok) {
        logs.push(`[${src.source_id}] HTTP ${res.status} — preserving existing verified snapshot.`);
        updatedSources.push({
          ...baseRecord,
          status: 'offline_fallback',
        });
        continue;
      }

      const html = await res.text();
      let parsed;
      if (src.source_id === 'BAZARDOR_AGGREGATOR') {
        parsed = parseBazarDorRscToObservations({
          html,
          source_url: src.url,
          observation_date: today,
          mappings: workingSnapshot.commodity_mappings,
          existing_observations: workingSnapshot.observations,
          retrieved_at: nowIso,
        });
      } else if (src.source_id === 'AGORA_ONLINE') {
        parsed = parseAgoraHtmlToObservations({
          html,
          source_url: src.url,
          observation_date: today,
          mappings: workingSnapshot.commodity_mappings,
          retrieved_at: nowIso,
        });
      } else if (src.source_id === 'DAM_PORTAL' || src.source_id === 'DAM_DIVISION_REPORT' || src.source_id === 'TCB_DAILY' || src.source_id === 'TCB_30DAY') {
        parsed = parseHtmlTableToObservations({
          html,
          source_name: src.source_id.startsWith('TCB') ? 'TCB' : 'DAM',
          source_url: src.url,
          observation_date: today,
          mappings: workingSnapshot.commodity_mappings,
        });
      } else {
        // SHWAPNO_ONLINE, DAAM_KEMON_AGGREGATOR (SPA/client-rendered shells)
        parsed = {
          source_name: src.source_id,
          accepted: [],
          staged_for_review: [],
          rejected: [],
        };
      }

      if (parsed.accepted.length > 0) {
        const applied = applySyncResultsToSnapshot(workingSnapshot, parsed);
        workingSnapshot = applied.snapshot;
        logs.push(
          `[${src.source_id}] Synced ${parsed.accepted.length} verified prices (added=${applied.added}, updated=${applied.updated}, staged=${parsed.staged_for_review.length}).`
        );
        updatedSources.push({
          ...baseRecord,
          status: 'operational',
          last_successful_sync_at: nowIso,
          latest_observation_date: today,
          imported_count: parsed.accepted.length + parsed.staged_for_review.length,
          mapped_count: parsed.accepted.length,
          rejected_count: parsed.rejected.length,
          unresolved_count: parsed.staged_for_review.length,
        });
      } else {
        logs.push(
          `[${src.source_id}] HTTP ${res.status}, 0 directly auto-mapped rows (staged=${parsed.staged_for_review.length}) — portal/SPA/review mode preserved.`
        );
        updatedSources.push({
          ...baseRecord,
          status: 'portal_js_only',
          unresolved_count: parsed.staged_for_review.length,
          rejected_count: parsed.rejected.length,
        });
      }
    } catch (err: any) {
      const code = err?.cause?.code || err?.message || 'fetch_failed';
      logs.push(`[${src.source_id}] Unavailable (${code}) — preserving existing snapshot (${workingSnapshot.observations.length} observations).`);
      updatedSources.push({
        ...baseRecord,
        status: code.includes('CERT') || code.includes('LEAF') || code.includes('TLS') ? 'tls_or_network_blocked' : 'offline_fallback',
      });
    }
  }

  workingSnapshot = {
    ...workingSnapshot,
    sync_sources: updatedSources,
  };

  return { snapshot: workingSnapshot, updatedSources, logs };
}

if (require.main === module) {
  const shouldWrite = process.argv.includes('--write');
  runLiveMarketSyncCheck()
    .then(({ snapshot, updatedSources, logs }) => {
      console.log('=== SHUDDHO R9 BANGLADESH MULTI-SOURCE MARKET PRICE SYNC ===');
      logs.forEach(l => console.log(' ', l));
      console.log(`Total observations: ${snapshot.observations.length}, historical: ${snapshot.historical_series.length}`);

      if (shouldWrite) {
        const snapshotJson = {
          snapshot_version: `r9-sync-${new Date().toISOString().slice(0, 10)}`,
          published_at: new Date().toISOString(),
          published_by: 'shuddho-market-sync',
          observations: snapshot.observations,
          historical_series: snapshot.historical_series,
        };
        fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshotJson, null, 2) + '\n');
        fs.writeFileSync(REGISTRY_PATH, JSON.stringify(updatedSources, null, 2) + '\n');
        console.log(`Updated ${SNAPSHOT_PATH} and ${REGISTRY_PATH}`);
      }
    })
    .catch(err => {
      console.error('Sync failed:', err);
      process.exit(1);
    });
}
