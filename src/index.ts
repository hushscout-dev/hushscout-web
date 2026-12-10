export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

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

    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // Scheduled feed ingestion hook
  }
};
