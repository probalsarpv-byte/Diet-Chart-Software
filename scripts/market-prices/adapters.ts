/**
 * SHUDDHO PHASE R9: OFFICIAL BANGLADESH MARKET DATA ADAPTERS (DAM, TCB, ADMIN CSV)
 * Zero paid APIs, zero CAPTCHA/TLS bypass, strict offline/failure fallback.
 */

import {
  R9CommodityMappingEntry,
  R9FoodPriceObservation,
  R9ManualPriceOverride,
  R9MarketProfile,
  R9PriceSnapshot,
} from '../../src/types/r9Affordability';
import { mergeObservationsIdempotently, validatePriceObservation } from '../../src/engine/r9/priceRegistry';

function computeMedianNum(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 !== 0 ? s[m] : (s[m - 1] + s[m]) / 2;
}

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

export function parseBazarDorRscToObservations(options: {
  html: string;
  source_url: string;
  observation_date: string;
  mappings: R9CommodityMappingEntry[];
  existing_observations?: R9FoodPriceObservation[];
  retrieved_at?: string;
}): AdapterParseOutput {
  const accepted: R9FoodPriceObservation[] = [];
  const staged_for_review: AdapterParseOutput['staged_for_review'] = [];
  const rejected: AdapterParseOutput['rejected'] = [];

  const pushes = options.html.match(/self\.__next_f\.push\(\[1,"[\s\S]*?"\]\)/g) || [];
  let deals: any[] = [];
  for (const rawPush of pushes) {
    try {
      const qStart = rawPush.indexOf('"');
      const qEnd = rawPush.lastIndexOf('"');
      if (qStart < 0 || qEnd <= qStart) continue;
      const decoded = JSON.parse(rawPush.slice(qStart, qEnd + 1));
      if (typeof decoded !== 'string' || !decoded.includes('"deals":[')) continue;
      const idx = decoded.indexOf('"deals":[');
      let depth = 0;
      const arrStart = idx + 8;
      let arrEnd = arrStart;
      for (let i = arrStart; i < decoded.length; i++) {
        if (decoded[i] === '[') depth++;
        else if (decoded[i] === ']') {
          depth--;
          if (depth === 0) {
            arrEnd = i + 1;
            break;
          }
        }
      }
      const parsedDeals = JSON.parse(decoded.slice(arrStart, arrEnd));
      if (Array.isArray(parsedDeals)) {
        deals = parsedDeals;
        break;
      }
    } catch {
      // ignore non-JSON or malformed push chunk
    }
  }

  if (deals.length === 0) {
    return {
      source_name: 'BAZARDOR',
      accepted,
      staged_for_review,
      rejected: [{ raw_label: options.source_url, reason: 'No BazarDor SSR deals payload detected.' }],
    };
  }

  for (const d of deals) {
    const labelEn = String(d.name || '').trim();
    const labelBn = String(d.nameBn || '').trim();
    if (!labelEn) continue;
    const rawUnit = String(d.unit || 'kg').toLowerCase();
    const unit: R9FoodPriceObservation['purchase_unit'] =
      rawUnit === 'litre' || rawUnit === 'l'
        ? 'L'
        : rawUnit === 'piece'
        ? 'piece'
        : rawUnit === 'packet'
        ? 'packet'
        : 'kg';

    const priceEntries = Array.isArray(d.prices) ? d.prices : [];
    const regularVals: number[] = [];
    const shopNames: string[] = [];
    for (const p of priceEntries) {
      const regular = Number(p.regularPrice ?? p.perUnit ?? p.price);
      if (Number.isFinite(regular) && regular > 0) regularVals.push(regular);
      if (p.shopName) shopNames.push(String(p.shopName));
    }
    if (regularVals.length === 0) {
      rejected.push({ raw_label: labelEn, reason: 'No valid numerical shop price.' });
      continue;
    }

    const pMin = Math.round(Math.min(...regularVals) * 100) / 100;
    const pMax = Math.round(Math.max(...regularVals) * 100) / 100;
    const refPrice = Math.round(computeMedianNum(regularVals) * 100) / 100;

    const mapping =
      matchCommodityMapping(labelEn, options.mappings) ||
      (labelBn ? matchCommodityMapping(labelBn, options.mappings) : undefined);

    if (
      !mapping ||
      !mapping.admin_confirmed ||
      mapping.canonical_food_ids.length !== 1 ||
      mapping.mapping_confidence === 'ambiguous' ||
      mapping.mapping_confidence === 'unresolved'
    ) {
      staged_for_review.push({
        raw_label: `${labelEn}${labelBn ? ` (${labelBn})` : ''}`,
        reason: mapping ? `Staged (${mapping.mapping_confidence})` : 'Unmapped BazarDor commodity',
        price: refPrice,
        division: 'Dhaka',
      });
      continue;
    }

    const foodId = mapping.canonical_food_ids[0];
    const validated = validatePriceObservation({
      price_observation_id: `obs_bazardor_${foodId}_dhaka_${options.observation_date}_retail`,
      food_id: foodId,
      source_commodity_id: mapping.mapping_id,
      source_commodity_name: labelEn,
      source_name: 'BazarDor Super Shop Aggregator',
      source_url: options.source_url,
      source_observation_date: options.observation_date,
      retrieved_at: options.retrieved_at || new Date().toISOString(),
      effective_from: options.observation_date,
      division: 'Dhaka',
      district: 'Dhaka',
      market: shopNames.slice(0, 3).join(', ') || 'Dhaka Super Shops',
      shop_name: Array.from(new Set(shopNames)).join(', '),
      market_profile: 'supermarket_retail' as R9MarketProfile,
      is_promotional_price: false,
      regular_price: refPrice,
      price_type: 'retail',
      purchase_unit: unit,
      purchase_quantity: 1,
      price_min: pMin,
      price_max: pMax,
      reference_price: refPrice,
      weight_basis: mapping.purchase_basis,
      verification_status: 'official_verified',
      mapping_confidence: mapping.mapping_confidence === 'exact' ? 'exact' : 'high',
      liquid_density_g_per_ml: unit === 'L' ? 0.92 : undefined,
      known_unit_weight_g: unit === 'piece' && foodId === 'f_11_0001' ? 50 : undefined,
      notes: 'Supermarket regular retail median across Dhaka super shops (kept distinct from local rural wet markets).',
    });

    if (!validated.valid || !validated.normalized) {
      rejected.push({ raw_label: labelEn, reason: validated.reason || 'Validation failed.' });
      continue;
    }
    accepted.push(validated.normalized);
  }

  return { source_name: 'BAZARDOR', accepted, staged_for_review, rejected };
}

export function parseAgoraHtmlToObservations(options: {
  html: string;
  source_url: string;
  observation_date: string;
  mappings: R9CommodityMappingEntry[];
  retrieved_at?: string;
}): AdapterParseOutput {
  const accepted: R9FoodPriceObservation[] = [];
  const staged_for_review: AdapterParseOutput['staged_for_review'] = [];
  const rejected: AdapterParseOutput['rejected'] = [];

  // Extract product card headings alongside ৳ prices conservatively without fabricating promotional vs regular splits
  const cardRegex = /<h[2-5][^>]*>([\s\S]{3,120}?)<\/h[2-5]>[\s\S]{0,400}?(?:৳|TK\.?)\s*([0-9]+(?:\.[0-9]+)?)/gi;
  let match: RegExpExecArray | null;
  let hits = 0;
  while ((match = cardRegex.exec(options.html)) !== null && hits < 80) {
    hits++;
    const title = match[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const price = Number(match[2]);
    if (!title || !Number.isFinite(price) || price <= 0) continue;

    // Require clear 1kg weight indicator before auto-normalizing superstore product cards
    const isPerKg = /\b1\s*kg\b|\bper\s*kg\b|\(kg\)/i.test(title);
    const mapping = matchCommodityMapping(title, options.mappings);
    if (!isPerKg || !mapping || !mapping.admin_confirmed || mapping.canonical_food_ids.length !== 1) {
      staged_for_review.push({
        raw_label: title,
        reason: !isPerKg ? 'Non-standard pack weight; staged for admin unit verification' : 'Unmapped Agora SKU',
        price,
        division: 'Dhaka',
      });
      continue;
    }

    const foodId = mapping.canonical_food_ids[0];
    const validated = validatePriceObservation({
      price_observation_id: `obs_agora_${foodId}_dhaka_${options.observation_date}_retail`,
      food_id: foodId,
      source_commodity_id: mapping.mapping_id,
      source_commodity_name: title,
      source_name: 'Agora Superstores',
      source_url: options.source_url,
      source_observation_date: options.observation_date,
      retrieved_at: options.retrieved_at || new Date().toISOString(),
      effective_from: options.observation_date,
      division: 'Dhaka',
      district: 'Dhaka',
      market: 'Agora Dhaka Supermarket',
      shop_name: 'Agora Superstores',
      market_profile: 'supermarket_retail',
      is_promotional_price: false,
      regular_price: price,
      price_type: 'retail',
      purchase_unit: 'kg',
      purchase_quantity: 1,
      reference_price: price,
      weight_basis: 'as_purchased',
      verification_status: 'official_verified',
      mapping_confidence: 'high',
    });
    if (validated.valid && validated.normalized) accepted.push(validated.normalized);
  }

  if (hits === 0) {
    rejected.push({ raw_label: options.source_url, reason: 'No parsable Agora product price cards found.' });
  }
  return { source_name: 'AGORA', accepted, staged_for_review, rejected };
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
  const histIds = new Set(snapshot.historical_series.map(h => h.price_observation_id));
  const newHist = parsed.accepted.filter(o => !histIds.has(o.price_observation_id));
  return {
    snapshot: {
      ...snapshot,
      observations: merged.merged,
      historical_series: [...snapshot.historical_series, ...newHist],
    },
    added: merged.added,
    updated: merged.updated,
    conflicts: merged.conflicts,
  };
}
