export interface RawFeedItem {
  vertical?: string;
  merchant?: string;
  vendor?: string;
  title?: string;
  name?: string;
  sku?: string;
  product_url?: string;
  url?: string;
  affiliate_url?: string | null;
  price_cents?: number | string;
  price_usd?: number | string;
  shipping_cents?: number | string;
  shipping_usd?: number | string;
  transfer_fee_cents?: number | string;
  transfer_fee_usd?: number | string;
  free_shipping?: number | boolean | string;
  map_enforced?: number | boolean | string;
  map_price_cents?: number | string | null;
  in_stock?: number | boolean | string;
  stock_status?: string;
  caliber?: string | null;
  grain_weight?: number | string | null;
  velocity_fps?: number | string | null;
  is_subsonic?: number | boolean | string | null;
  round_count?: number | string | null;
  mount_pattern?: string | null;
  thread_pitch?: string | null;
  material?: string | null;
  hub_compatible?: number | boolean | string | null;
  min_barrel_length?: string | null;
  length_in?: number | string | null;
  diameter_in?: number | string | null;
  technical_notes?: string | null;
}

export interface NormalizedListing {
  vertical: 'ammo' | 'hub_mount' | 'suppressor';
  merchant: string;
  title: string;
  sku: string;
  product_url: string;
  affiliate_url: string | null;
  price_cents: number;
  shipping_cents: number;
  transfer_fee_cents: number;
  true_out_the_door_cents: number;
  free_shipping: number;
  map_enforced: number;
  in_stock: number;
  caliber: string | null;
  grain_weight: number | null;
  velocity_fps: number | null;
  is_subsonic: number | null;
  round_count: number | null;
  cost_per_round_cents: number | null;
  mount_pattern: string | null;
  thread_pitch: string | null;
  material: string | null;
  hub_compatible: number | null;
  min_barrel_length: string | null;
  length_in: number | null;
  diameter_in: number | null;
  technical_notes: string | null;
}

export interface AlertEvent {
  listing_id: number;
  vertical: 'ammo' | 'hub_mount' | 'suppressor';
  merchant: string;
  title: string;
  sku: string;
  product_url: string;
  affiliate_url: string | null;
  caliber: string | null;
  mount_pattern: string | null;
  previous_tod_cents: number;
  new_tod_cents: number;
  new_cpr_cents: number | null;
  in_stock: boolean;
  price_dropped: boolean;
  restocked: boolean;
}

export interface IngestSummary {
  processed: number;
  inserted: number;
  updated: number;
  skipped: number;
  events: AlertEvent[];
}

function toBoolFlag(val: unknown, fallback = false): number {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val !== 0 ? 1 : 0;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (['1', 'true', 'yes', 'y', 'in_stock', 'in stock', 'available'].includes(clean)) return 1;
    if (['0', 'false', 'no', 'n', 'out_of_stock', 'out of stock', 'oos'].includes(clean)) return 0;
  }
  return fallback ? 1 : 0;
}

function toIntOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function toFloatOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function resolveCents(centsVal: unknown, usdVal: unknown, fallback = 0): number {
  const c = toIntOrNull(centsVal);
  if (c !== null && c >= 0) return c;
  const u = toFloatOrNull(usdVal);
  if (u !== null && u >= 0) return Math.round(u * 100);
  return fallback;
}

function normalizeVertical(raw?: string): 'ammo' | 'hub_mount' | 'suppressor' | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'ammo' || v === 'ammunition' || v === 'subsonic_ammo') return 'ammo';
  if (v === 'hub_mount' || v === 'hub' || v === 'mount' || v === 'mounts' || v === 'muzzle_device') {
    return 'hub_mount';
  }
  if (v === 'suppressor' || v === 'suppressors' || v === 'can' || v === 'nfa') return 'suppressor';
  return null;
}

export function normalizeFeedItem(raw: RawFeedItem): NormalizedListing | null {
  const vertical = normalizeVertical(raw.vertical);
  const merchant = (raw.merchant || raw.vendor || '').trim();
  const title = (raw.title || raw.name || '').trim();
  const sku = (raw.sku || '').trim();
  const productUrl = (raw.product_url || raw.url || '').trim();

  if (!vertical || !merchant || !title || !sku || !productUrl) {
    return null;
  }

  const priceCents = resolveCents(raw.price_cents, raw.price_usd, 0);
  if (priceCents <= 0) return null;

  const freeShipping = toBoolFlag(raw.free_shipping, false);
  const rawShipping = resolveCents(raw.shipping_cents, raw.shipping_usd, 0);
  const shippingCents = freeShipping ? 0 : rawShipping;
  const transferFeeCents =
    vertical === 'suppressor' ? Math.max(0, resolveCents(raw.transfer_fee_cents, raw.transfer_fee_usd, 0)) : 0;

  const trueOutTheDoorCents = priceCents + shippingCents + transferFeeCents;

  const mapPriceCents = toIntOrNull(raw.map_price_cents);
  const belowMap = mapPriceCents !== null && mapPriceCents > 0 && priceCents < mapPriceCents;
  const mapEnforced = toBoolFlag(raw.map_enforced, false) || belowMap ? 1 : 0;

  const inStock =
    raw.stock_status !== undefined
      ? toBoolFlag(raw.stock_status, true)
      : toBoolFlag(raw.in_stock, true);

  const caliber = raw.caliber ? String(raw.caliber).trim() : null;
  const grainWeight = toIntOrNull(raw.grain_weight);
  const velocityFps = toIntOrNull(raw.velocity_fps);
  const roundCount = vertical === 'ammo' ? Math.max(1, toIntOrNull(raw.round_count) ?? 1) : null;

  const isSubsonic =
    vertical === 'ammo'
      ? raw.is_subsonic !== undefined && raw.is_subsonic !== null && raw.is_subsonic !== ''
        ? toBoolFlag(raw.is_subsonic, false)
        : velocityFps !== null && velocityFps > 0 && velocityFps <= 1080
        ? 1
        : 0
      : null;

  const costPerRoundCents =
    vertical === 'ammo' && roundCount && roundCount > 0
      ? Number((trueOutTheDoorCents / roundCount).toFixed(2))
      : null;

  const mountPattern = raw.mount_pattern ? String(raw.mount_pattern).trim() : null;
  const threadPitch = raw.thread_pitch ? String(raw.thread_pitch).trim() : null;
  const material = raw.material ? String(raw.material).trim() : null;
  const hubCompatible =
    vertical === 'suppressor'
      ? raw.hub_compatible !== undefined && raw.hub_compatible !== null && raw.hub_compatible !== ''
        ? toBoolFlag(raw.hub_compatible, false)
        : mountPattern && mountPattern.toLowerCase().includes('hub')
        ? 1
        : 0
      : null;

  const minBarrelLength = raw.min_barrel_length ? String(raw.min_barrel_length).trim() : null;
  const lengthIn = toFloatOrNull(raw.length_in);
  const diameterIn = toFloatOrNull(raw.diameter_in);
  const technicalNotes = raw.technical_notes ? String(raw.technical_notes).trim() : null;
  const affiliateUrl = raw.affiliate_url && String(raw.affiliate_url).trim() ? String(raw.affiliate_url).trim() : null;

  return {
    vertical,
    merchant,
    title,
    sku,
    product_url: productUrl,
    affiliate_url: affiliateUrl,
    price_cents: priceCents,
    shipping_cents: shippingCents,
    transfer_fee_cents: transferFeeCents,
    true_out_the_door_cents: trueOutTheDoorCents,
    free_shipping: freeShipping ? 1 : 0,
    map_enforced: mapEnforced,
    in_stock: inStock,
    caliber,
    grain_weight: grainWeight,
    velocity_fps: velocityFps,
    is_subsonic: isSubsonic,
    round_count: roundCount,
    cost_per_round_cents: costPerRoundCents,
    mount_pattern: mountPattern,
    thread_pitch: threadPitch,
    material,
    hub_compatible: hubCompatible,
    min_barrel_length: minBarrelLength,
    length_in: lengthIn,
    diameter_in: diameterIn,
    technical_notes: technicalNotes
  };
}

export function parseCsvFeed(csvText: string): RawFeedItem[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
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
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const rows: RawFeedItem[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cells = splitRow(lines[r]);
    const item: Record<string, string> = {};
    headers.forEach((h, idx) => {
      item[h] = cells[idx] ?? '';
    });
    rows.push(item as RawFeedItem);
  }

  return rows;
}

export async function ingestFeedItems(db: D1Database, rawItems: RawFeedItem[]): Promise<IngestSummary> {
  const summary: IngestSummary = {
    processed: rawItems.length,
    inserted: 0,
    updated: 0,
    skipped: 0,
    events: []
  };

  for (const raw of rawItems) {
    const item = normalizeFeedItem(raw);
    if (!item) {
      summary.skipped++;
      continue;
    }

    const existing = await db
      .prepare(
        `SELECT id, true_out_the_door_cents, in_stock
         FROM listings
         WHERE vertical = ? AND merchant = ? AND sku = ?`
      )
      .bind(item.vertical, item.merchant, item.sku)
      .first<{ id: number; true_out_the_door_cents: number; in_stock: number }>();

    if (!existing) {
      await db
        .prepare(
          `INSERT INTO listings (
            vertical, merchant, title, sku, product_url, affiliate_url,
            price_cents, shipping_cents, transfer_fee_cents, true_out_the_door_cents,
            free_shipping, map_enforced, in_stock,
            caliber, grain_weight, velocity_fps, is_subsonic, round_count, cost_per_round_cents,
            mount_pattern, thread_pitch, material, hub_compatible, min_barrel_length,
            length_in, diameter_in, technical_notes, last_seen_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, datetime('now'), datetime('now')
          )`
        )
        .bind(
          item.vertical,
          item.merchant,
          item.title,
          item.sku,
          item.product_url,
          item.affiliate_url,
          item.price_cents,
          item.shipping_cents,
          item.transfer_fee_cents,
          item.true_out_the_door_cents,
          item.free_shipping,
          item.map_enforced,
          item.in_stock,
          item.caliber,
          item.grain_weight,
          item.velocity_fps,
          item.is_subsonic,
          item.round_count,
          item.cost_per_round_cents,
          item.mount_pattern,
          item.thread_pitch,
          item.material,
          item.hub_compatible,
          item.min_barrel_length,
          item.length_in,
          item.diameter_in,
          item.technical_notes
        )
        .run();

      summary.inserted++;
      continue;
    }

    await db
      .prepare(
        `UPDATE listings SET
          title = ?,
          product_url = ?,
          affiliate_url = COALESCE(?, affiliate_url),
          price_cents = ?,
          shipping_cents = ?,
          transfer_fee_cents = ?,
          true_out_the_door_cents = ?,
          free_shipping = ?,
          map_enforced = ?,
          in_stock = ?,
          caliber = COALESCE(?, caliber),
          grain_weight = COALESCE(?, grain_weight),
          velocity_fps = COALESCE(?, velocity_fps),
          is_subsonic = COALESCE(?, is_subsonic),
          round_count = COALESCE(?, round_count),
          cost_per_round_cents = ?,
          mount_pattern = COALESCE(?, mount_pattern),
          thread_pitch = COALESCE(?, thread_pitch),
          material = COALESCE(?, material),
          hub_compatible = COALESCE(?, hub_compatible),
          min_barrel_length = COALESCE(?, min_barrel_length),
          length_in = COALESCE(?, length_in),
          diameter_in = COALESCE(?, diameter_in),
          technical_notes = COALESCE(?, technical_notes),
          last_seen_at = datetime('now'),
          updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        item.title,
        item.product_url,
        item.affiliate_url,
        item.price_cents,
        item.shipping_cents,
        item.transfer_fee_cents,
        item.true_out_the_door_cents,
        item.free_shipping,
        item.map_enforced,
        item.in_stock,
        item.caliber,
        item.grain_weight,
        item.velocity_fps,
        item.is_subsonic,
        item.round_count,
        item.cost_per_round_cents,
        item.mount_pattern,
        item.thread_pitch,
        item.material,
        item.hub_compatible,
        item.min_barrel_length,
        item.length_in,
        item.diameter_in,
        item.technical_notes,
        existing.id
      )
      .run();

    summary.updated++;

    const priceDropped = item.true_out_the_door_cents < existing.true_out_the_door_cents;
    const restocked = existing.in_stock === 0 && item.in_stock === 1;

    if (priceDropped || restocked) {
      summary.events.push({
        listing_id: existing.id,
        vertical: item.vertical,
        merchant: item.merchant,
        title: item.title,
        sku: item.sku,
        product_url: item.product_url,
        affiliate_url: item.affiliate_url,
        caliber: item.caliber,
        mount_pattern: item.mount_pattern,
        previous_tod_cents: existing.true_out_the_door_cents,
        new_tod_cents: item.true_out_the_door_cents,
        new_cpr_cents: item.cost_per_round_cents,
        in_stock: item.in_stock === 1,
        price_dropped: priceDropped,
        restocked
      });
    }
  }

  return summary;
}

export async function runScheduledIngestion(env: { DB: D1Database; FEED_URLS_JSON?: string }): Promise<IngestSummary> {
  if (!env.FEED_URLS_JSON) {
    return { processed: 0, inserted: 0, updated: 0, skipped: 0, events: [] };
  }

  let urls: string[] = [];
  try {
    const parsed = JSON.parse(env.FEED_URLS_JSON);
    if (Array.isArray(parsed)) urls = parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
  } catch {
    return { processed: 0, inserted: 0, updated: 0, skipped: 0, events: [] };
  }

  const collected: RawFeedItem[] = [];
  for (const feedUrl of urls) {
    try {
      const resp = await fetch(feedUrl, { headers: { 'User-Agent': 'HushScout-Ingestor/1.0' } });
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || '';
      const text = await resp.text();

      if (contentType.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
        const json = JSON.parse(text);
        if (Array.isArray(json)) collected.push(...json);
        else if (Array.isArray(json.items)) collected.push(...json.items);
        else if (Array.isArray(json.listings)) collected.push(...json.listings);
      } else {
        collected.push(...parseCsvFeed(text));
      }
    } catch {
      // Skip unreachable feed source during scheduled tick
    }
  }

  return ingestFeedItems(env.DB, collected);
}
