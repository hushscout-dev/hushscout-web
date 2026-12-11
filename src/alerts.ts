import type { AlertEvent } from './ingest';

export interface PriceAlertRow {
  id: number;
  email: string;
  vertical: 'ammo' | 'hub_mount' | 'suppressor';
  listing_id: number | null;
  caliber: string | null;
  mount_pattern: string | null;
  target_price_cents: number | null;
  target_cpr_cents: number | null;
  alert_on_restock: number;
  is_active: number;
  last_triggered_at: string | null;
}

const BUSINESS_ADDRESS = '4539 N 22nd St, Ste R, Phoenix, AZ 85016';
const FROM_ADDRESS = 'HushScout Alerts <deals@hushscout.com>';

function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function matchesAlert(alert: PriceAlertRow, event: AlertEvent): boolean {
  if (alert.vertical !== event.vertical) return false;
  if (alert.listing_id !== null && alert.listing_id !== event.listing_id) return false;

  if (alert.caliber && event.caliber) {
    if (alert.caliber.trim().toLowerCase() !== event.caliber.trim().toLowerCase()) return false;
  }

  if (alert.mount_pattern && event.mount_pattern) {
    if (alert.mount_pattern.trim().toLowerCase() !== event.mount_pattern.trim().toLowerCase()) return false;
  }

  const priceHit =
    event.price_dropped &&
    ((alert.target_price_cents !== null && event.new_tod_cents <= alert.target_price_cents) ||
      (alert.target_cpr_cents !== null &&
        event.new_cpr_cents !== null &&
        event.new_cpr_cents <= alert.target_cpr_cents));

  const restockHit = alert.alert_on_restock === 1 && event.restocked && event.in_stock;

  return Boolean(priceHit || restockHit);
}

export async function dispatchPriceAlerts(
  db: D1Database,
  resendApiKey: string | undefined,
  baseUrl: string,
  events: AlertEvent[]
): Promise<{ matched: number; sent: number; skippedNoKey: boolean }> {
  if (!events.length) {
    return { matched: 0, sent: 0, skippedNoKey: !resendApiKey };
  }

  const { results } = await db
    .prepare(
      `SELECT id, email, vertical, listing_id, caliber, mount_pattern,
              target_price_cents, target_cpr_cents, alert_on_restock,
              is_active, last_triggered_at
       FROM price_alerts
       WHERE is_active = 1`
    )
    .all<PriceAlertRow>();

  const activeAlerts = results || [];
  let matched = 0;
  let sent = 0;

  for (const event of events) {
    for (const alert of activeAlerts) {
      if (!matchesAlert(alert, event)) continue;
      matched++;

      if (!resendApiKey) continue;

      const dealUrl = event.affiliate_url || event.product_url;
      const unsubscribeUrl = `${baseUrl}/api/unsubscribe?id=${alert.id}&email=${encodeURIComponent(alert.email)}`;
      const reasons: string[] = [];
      if (event.price_dropped) {
        reasons.push(`Price dropped from ${formatUsd(event.previous_tod_cents)} to ${formatUsd(event.new_tod_cents)} pre-tax landed`);
      }
      if (event.restocked) {
        reasons.push('Back in stock');
      }

      const subject = event.price_dropped
        ? `Price Drop: ${event.title} (${formatUsd(event.new_tod_cents)})`
        : `Back in Stock: ${event.title}`;

      const textBody = [
        `HushScout Alert — ${reasons.join(' • ')}`,
        '',
        `Item: ${event.title}`,
        `Merchant: ${event.merchant}`,
        `Pre-Tax Landed Cost: ${formatUsd(event.new_tod_cents)}`,
        ...(event.new_cpr_cents !== null ? [`Cost Per Round: ${event.new_cpr_cents.toFixed(1)}¢/rd`] : []),
        `View Listing: ${dealUrl}`,
        '',
        '---',
        `HushScout LLC • ${BUSINESS_ADDRESS}`,
        `Unsubscribe: ${unsubscribeUrl}`
      ].join('\n');

      const htmlBody = `
        <div style="font-family:Inter,Arial,sans-serif;background:#0b0e14;color:#f8fafc;padding:24px;border-radius:10px;max-width:560px;">
          <p style="font-size:12px;color:#38bdf8;font-family:monospace;text-transform:uppercase;margin:0 0 8px;">HushScout Price &amp; Stock Alert</p>
          <h2 style="font-size:18px;margin:0 0 8px;color:#f8fafc;">${escapeHtml(event.title)}</h2>
          <p style="font-size:14px;color:#10b981;margin:0 0 14px;">${escapeHtml(reasons.join(' • '))}</p>
          <p style="font-size:13px;color:#cbd5e1;margin:0 0 18px;">
            Merchant: <strong>${escapeHtml(event.merchant)}</strong><br/>
            Pre-Tax Landed Cost: <strong>${formatUsd(event.new_tod_cents)}</strong>
            ${event.new_cpr_cents !== null ? `<br/>Cost Per Round: <strong>${event.new_cpr_cents.toFixed(1)}&cent;/rd</strong>` : ''}
          </p>
          <a href="${escapeAttr(dealUrl)}" style="display:inline-block;background:#38bdf8;color:#0b0e14;font-weight:700;padding:10px 16px;border-radius:8px;text-decoration:none;font-size:13px;">View Listing &rarr;</a>
          <hr style="border:none;border-top:1px solid #253047;margin:24px 0 14px;"/>
          <p style="font-size:11px;color:#94a3b8;line-height:1.5;margin:0;">
            HushScout LLC &bull; ${BUSINESS_ADDRESS}<br/>
            <a href="${escapeAttr(unsubscribeUrl)}" style="color:#38bdf8;">Unsubscribe from this alert</a>
          </p>
        </div>
      `;

      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: FROM_ADDRESS,
          to: [alert.email],
          subject,
          text: textBody,
          html: htmlBody
        })
      });

      if (resp.ok) {
        sent++;
        await db
          .prepare(`UPDATE price_alerts SET last_triggered_at = datetime('now') WHERE id = ?`)
          .bind(alert.id)
          .run();
      }
    }
  }

  return { matched, sent, skippedNoKey: !resendApiKey };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str: string): string {
  return str.replace(/"/g, '&quot;');
}
