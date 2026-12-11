import { ingestFeedItems, parseCsvFeed, RawFeedItem, runScheduledIngestion } from './ingest';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  FEED_URLS_JSON?: string;
  INGEST_SECRET?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // GET /api/listings?vertical=ammo|hub_mount|suppressor
    if (url.pathname === '/api/listings' && request.method === 'GET') {
      const vertical = url.searchParams.get('vertical');
      const query = vertical
        ? env.DB.prepare(
            `SELECT * FROM listings WHERE vertical = ? ORDER BY in_stock DESC, true_out_the_door_cents ASC`
          ).bind(vertical)
        : env.DB.prepare(
            `SELECT * FROM listings ORDER BY in_stock DESC, true_out_the_door_cents ASC`
          );

      const { results } = await query.all();
      return Response.json({ listings: results });
    }

    // POST /api/alerts — save a price-drop / restock subscription
    if (url.pathname === '/api/alerts' && request.method === 'POST') {
      const body = await request.json<{
        email: string;
        vertical: 'ammo' | 'hub_mount' | 'suppressor';
        listing_id?: number | null;
        caliber?: string | null;
        mount_pattern?: string | null;
        target_price_cents?: number | null;
        target_cpr_cents?: number | null;
        alert_on_restock?: boolean;
      }>();

      if (!body.email || !body.vertical) {
        return Response.json({ error: 'email and vertical are required' }, { status: 400 });
      }

      await env.DB.prepare(
        `INSERT INTO price_alerts (
          email, vertical, listing_id, caliber, mount_pattern,
          target_price_cents, target_cpr_cents, alert_on_restock
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          body.email.trim().toLowerCase(),
          body.vertical,
          body.listing_id ?? null,
          body.caliber ?? null,
          body.mount_pattern ?? null,
          body.target_price_cents ?? null,
          body.target_cpr_cents ?? null,
          body.alert_on_restock === false ? 0 : 1
        )
        .run();

      return Response.json({ ok: true });
    }

    // POST /api/admin/ingest — protected manual feed test route (JSON array or CSV)
    if (url.pathname === '/api/admin/ingest' && request.method === 'POST') {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!env.INGEST_SECRET || token !== env.INGEST_SECRET) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const contentType = request.headers.get('content-type') || '';
      let items: RawFeedItem[] = [];

      if (contentType.includes('text/csv')) {
        const csvText = await request.text();
        items = parseCsvFeed(csvText);
      } else {
        const body = await request.json<{ items?: RawFeedItem[] } | RawFeedItem[]>();
        if (Array.isArray(body)) items = body;
        else if (Array.isArray(body.items)) items = body.items;
      }

      const result = await ingestFeedItems(env.DB, items);
      return Response.json(result);
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledIngestion(env));
  }
};
