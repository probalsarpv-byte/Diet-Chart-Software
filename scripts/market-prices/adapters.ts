/**
 * SHUDDHO PHASE R9: OFFICIAL BANGLADESH MARKET DATA ADAPTERS (DAM, TCB, ADMIN CSV)
 * Zero paid APIs, zero CAPTCHA/TLS bypass, strict offline/failure fallback.
 */

import {
  R9CommodityMappingEntry,
  R9FoodPriceObservation,
  R9ManualPriceOverride,
  R9PriceSnapshot,
} from '../../src/types/r9Affordability';
import { mergeObservationsIdempotently, validatePriceObservation } from '../../src/engine/r9/priceRegistry';

export interface AdapterParseOutput {
  source_name: string;
  accepted: R9FoodPriceObservation[];
  staged_for_review: Array<{ raw_label: string; reason: string; price?: number; division: string }>;
  rejected: Array<{ raw_label: string; reason: string }>;
}

function parseCsvLines(csvText: string): string[][] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  return lines.map(line => {
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  });
}

function matchCommodityMapping(
  label: string,
  mappings: R9CommodityMappingEntry[]
): R9CommodityMappingEntry | undefined {
  const clean = label.trim().toLowerCase();
  return mappings.find(
    m =>
      m.source_commodity_label_en.toLowerCase() === clean ||
      m.source_commodity_label_bn.toLowerCase() === clean ||
      clean.includes(m.source_commodity_label_en.toLowerCase()) ||
      clean.includes(m.source_commodity_label_bn.toLowerCase())
  );
}

/**
 * Parses Administrator CSV or DAM/TCB CSV exports cleanly.
 * Columns supported (header-matched): commodity, division, district, market, price_type, unit, quantity, price_min, price_max, reference_price, observation_date
 */
export function parseMarketPriceCsv(options: {
  csv_text: string;
  source_name: 'DAM' | 'TCB' | 'CSV_IMPORT';
  source_url?: string;
  default_division?: string;
  mappings: R9CommodityMappingEntry[];
  existing_observations?: R9FoodPriceObservation[];
  retrieved_at?: string;
}): AdapterParseOutput {
  const rows = parseCsvLines(options.csv_text);
  const accepted: R9FoodPriceObservation[] = [];
  const staged_for_review: AdapterParseOutput['staged_for_review'] = [];
  const rejected: AdapterParseOutput['rejected'] = [];

  if (rows.length < 2) {
    return { source_name: options.source_name, accepted, staged_for_review, rejected: [{ raw_label: 'CSV', reason: 'Empty or header-only CSV.' }] };
  }

  const headers = rows[0].map(h => h.toLowerCase().replace(/\s+/g, '_'));
  const idx = (name: string, alt?: string) => {
    const i = headers.indexOf(name);
    return i >= 0 ? i : alt ? headers.indexOf(alt) : -1;
  };

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rawLabel = row[idx('commodity', 'commodity_name')] || row[0] || '';
    const division =
      options.source_name === 'TCB'
        ? 'Dhaka' // TCB daily RMPS reports are Dhaka metro scope; never mislabel as national/other districts
        : row[idx('division')] || options.default_division || 'Dhaka';
    const district = options.source_name === 'TCB' ? 'Dhaka' : row[idx('district')] || division;
    const market = row[idx('market')] || (options.source_name === 'TCB' ? 'Dhaka Metro Retail' : undefined);
    const priceTypeRaw = (row[idx('price_type')] || 'retail').toLowerCase();
    const priceType = priceTypeRaw === 'wholesale' ? 'wholesale' : 'retail';
    const unitRaw = (row[idx('unit', 'purchase_unit')] || 'kg') as R9FoodPriceObservation['purchase_unit'];
    const qty = Number(row[idx('quantity', 'purchase_quantity')] || 1);
    const pMin = row[idx('price_min')] ? Number(row[idx('price_min')]) : undefined;
    const pMax = row[idx('price_max')] ? Number(row[idx('price_max')]) : undefined;
    const refPrice = row[idx('reference_price', 'price')] ? Number(row[idx('reference_price', 'price')]) : undefined;
    const obsDate = row[idx('observation_date', 'date')] || new Date().toISOString().slice(0, 10);

    const checkPrice = refPrice ?? pMin ?? pMax ?? NaN;
    if (!Number.isFinite(checkPrice) || checkPrice <= 0) {
      rejected.push({ raw_label: rawLabel, reason: 'Invalid or negative numerical price.' });
      continue;
    }

    const mapping = matchCommodityMapping(rawLabel, options.mappings);
    if (!mapping || !mapping.admin_confirmed || mapping.canonical_food_ids.length !== 1 || mapping.mapping_confidence === 'ambiguous' || mapping.mapping_confidence === 'unresolved') {
      staged_for_review.push({
        raw_label: rawLabel,
        reason: mapping ? `Ambiguous/unconfirmed mapping (${mapping.mapping_confidence})` : 'Unmapped commodity label',
        price: checkPrice,
        division,
      });
      continue;
    }

    const foodId = mapping.canonical_food_ids[0];
    const validated = validatePriceObservation({
      food_id: foodId,
      source_commodity_id: mapping.mapping_id,
      source_commodity_name: rawLabel,
      source_name: options.source_name === 'TCB' ? 'TCB Daily Retail Market Report' : options.source_name === 'DAM' ? 'DAM Market Report' : 'Administrator CSV Import',
      source_url: options.source_url,
      source_observation_date: obsDate,
      retrieved_at: options.retrieved_at || new Date().toISOString(),
      effective_from: obsDate,
      division,
      district,
      market,
      price_type: priceType,
      purchase_unit: unitRaw,
      purchase_quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
      price_min: pMin,
      price_max: pMax,
      reference_price: refPrice as number,
      weight_basis: mapping.purchase_basis,
      verification_status: options.source_name === 'CSV_IMPORT' ? 'admin_reviewed' : 'official_verified',
      mapping_confidence: mapping.mapping_confidence === 'exact' ? 'exact' : 'high',
      known_unit_weight_g: unitRaw === 'piece' && foodId === 'f_11_0001' ? 50 : unitRaw === 'piece' && foodId === 'f_11_0004' ? 65 : undefined,
    });

    if (!validated.valid || !validated.normalized) {
      rejected.push({ raw_label: rawLabel, reason: validated.reason || 'Validation failed.' });
      continue;
    }

    // Outlier check (>45% spike vs existing price -> stage for review rather than auto-publishing)
    const prev = options.existing_observations?.find(o => o.food_id === foodId && o.division === division && o.price_type === priceType);
    if (prev && Math.abs(validated.normalized.normalized_price - prev.normalized_price) / prev.normalized_price > 0.45) {
      staged_for_review.push({
        raw_label: rawLabel,
        reason: `Large price shift (>45% vs prior ${prev.normalized_price} BDT); staged for admin review.`,
        price: validated.normalized.normalized_price,
        division,
      });
      continue;
    }

    accepted.push(validated.normalized);
  }

  return { source_name: options.source_name, accepted, staged_for_review, rejected };
}

/**
 * Parses public HTML <table> rows (from DAM/TCB web pages when accessible) into CSV format.
 */
export function parseHtmlTableToObservations(options: {
  html: string;
  source_name: 'DAM' | 'TCB';
  source_url: string;
  observation_date: string;
  mappings: R9CommodityMappingEntry[];
}): AdapterParseOutput {
  const rowMatches = options.html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const csvRows: string[] = ['commodity,price_min,price_max,reference_price,unit,observation_date'];

  for (const tr of rowMatches) {
    const cells = (tr.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || []).map(c =>
      c.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim()
    );
    if (cells.length >= 2 && /[0-9]/.test(cells.slice(1).join(' '))) {
      const label = cells[0].replace(/,/g, ' ');
      const nums = cells.slice(1).join(' ').match(/[0-9]+(?:\.[0-9]+)?/g) || [];
      if (nums.length >= 2) {
        csvRows.push(`"${label}",${nums[0]},${nums[1]},,kg,${options.observation_date}`);
      } else if (nums.length === 1) {
        csvRows.push(`"${label}",,,${nums[0]},kg,${options.observation_date}`);
      }
    }
  }

  if (csvRows.length === 1) {
    return {
      source_name: options.source_name,
      accepted: [],
      staged_for_review: [],
      rejected: [{ raw_label: options.source_url, reason: 'No parsable HTML price table rows found.' }],
    };
  }

  return parseMarketPriceCsv({
    csv_text: csvRows.join('\n'),
    source_name: options.source_name,
    source_url: options.source_url,
    mappings: options.mappings,
  });
}

export function applySyncResultsToSnapshot(
  snapshot: R9PriceSnapshot,
  parsed: AdapterParseOutput,
  activeOverrides: R9ManualPriceOverride[] = snapshot.manual_overrides
): { snapshot: R9PriceSnapshot; added: number; updated: number; conflicts: string[] } {
  if (parsed.accepted.length === 0) {
    // Never overwrite or erase existing verified observations when sync yields 0 valid records
    return { snapshot, added: 0, updated: 0, conflicts: [] };
  }
  const merged = mergeObservationsIdempotently(snapshot.observations, parsed.accepted, activeOverrides);
  return {
    snapshot: {
      ...snapshot,
      observations: merged.merged,
    },
    added: merged.added,
    updated: merged.updated,
    conflicts: merged.conflicts,
  };
}
