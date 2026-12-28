// Página privada del cliente: /account/<token>. El token es la llave; no hay contraseñas.
import { get, all, update, tx, logEvent } from '../db.mjs';
import { PRICES } from '../config.mjs';
import { enqueue } from '../ops/jobs.mjs';
import { dep, parse } from './deps.mjs';
import { html, raw, usd, day, safeUrl } from './html.mjs';
import { REFUND_DAYS, createCheckout, creditFor, portalUrl, refundCheck, refundOrder, cancelSubscription } from './fulfill.mjs';

export function customerByToken(ctx, token) {
  if (!/^[\w-]{24}$/.test(token)) return null;
  const c = get(ctx.db, 'SELECT * FROM customers WHERE access_token=?', token);
  return c && get(ctx.db, 'SELECT 1 FROM orders WHERE customer_id=?', c.id) ? c : null;
}
const planLive = (c) => c.plan === 'monthly' && ['active', 'canceling'].includes(c.status);
const ORDER = { paid: 'In progress', working: 'In progress', fulfilled: 'Ready', failed: 'Not completed, refund in progress', refunding: 'Refund in progress', refunded: 'Refunded', disputed: 'In dispute' };
const FIX = { proposed: 'Waiting for you', approved: 'Publishing', applied: 'Published', manual: 'For you to add', rejected: 'Dismissed' };
const WHY = {
  window_closed: `The ${REFUND_DAYS}-day refund period for this charge is over.`, already_refunded: 'This charge has already been refunded.', disputed: 'You opened a dispute on this charge, so your bank decides it.',
  credited_to_plan: 'This report was taken off the price of your plan. Refund the plan first.', not_found: 'We could not find that charge.',
};

export function accountPage(ctx, c, { csrf, notice, error, values = {} } = {}) {
  const orders = all(ctx.db, 'SELECT * FROM orders WHERE customer_id=? ORDER BY id DESC', c.id);
  const b = c.business_id && get(ctx.db, 'SELECT * FROM businesses WHERE id=?', c.business_id);
  const reports = all(ctx.db, "SELECT * FROM reports WHERE customer_id=? AND kind<>'sample' ORDER BY id DESC", c.id);
  const fixes = reports.length ? all(ctx.db, 'SELECT * FROM fixes WHERE report_id=? ORDER BY id', reports[0].id) : [];
  const wp = parse(get(ctx.db, "SELECT data_json FROM events WHERE type='connection.saved' AND entity=? ORDER BY id DESC LIMIT 1", `customer:${c.id}`)?.data_json, null)
    && get(ctx.db, 'SELECT 1 FROM settings WHERE key=?', `connection:${c.id}`);
  const live = planLive(c);
  const form = (action, label, { extra, cls = 'btn quiet' } = {}) => html`<form method="post" action="/account/${c.access_token}"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="action" value="${action}">${extra}<button class="${cls}">${label}</button></form>`;
  const id = (v) => html`<input type="hidden" name="id" value="${v}">`;
  const busy = orders.some((o) => ['paid', 'working'].includes(o.status));
  const status = { active: 'Active', canceling: 'Ends when the month you paid for is over', past_due: 'Payment failed. Update your card to keep the plan.', canceled: 'Ended', disputed: 'Stopped because of a payment dispute' }[c.status] || c.status;

  const fix = (f) => {
    const x = parse(f.content_json), r = parse(f.result_json, null);
    const canPublish = live && f.kind === 'faq';
    return html`<li><details${f.status === 'proposed' && canPublish && raw(' open')}><summary><strong>${f.title}</strong><span class="state">${canPublish || f.status !== 'proposed' ? FIX[f.status] || f.status : 'Ready to copy'}</span></summary>
${r?.reason && html`<p class="alert">${r.reason}</p>`}${r?.url && safeUrl(r.url) && html`<p><a href="${safeUrl(r.url)}" rel="noopener">See it on your website</a></p>`}
${x.basis && html`<p class="fine">${x.basis}</p>`}${Array.isArray(x.instructions) && !(canPublish && f.status === 'proposed') && html`<ol>${x.instructions.map((s) => html`<li>${s}</li>`)}</ol>`}
<pre tabindex="0">${x.text}</pre>
${canPublish && ['proposed', 'manual', 'rejected'].includes(f.status) && html`<div class="buttons">${wp ? form('approve', 'Approve and publish', { extra: id(f.id), cls: 'btn' }) : html`<p>Connect your WordPress site below and we can publish this page for you.</p>`}${f.status === 'proposed' && form('reject', 'Dismiss', { extra: id(f.id) })}</div>`}</details></li>`;
  };

  return {
    path: '/account', title: 'Your account', refresh: busy && !notice && !error ? 120 : undefined,
    body: html`<div class="wrap narrow page account"><h1>${b?.name || 'Your account'}</h1>${notice && html`<p class="alert ok" role="status">${notice}</p>`}${error && html`<p class="alert" role="alert">${error}</p>`}
${busy && html`<section><h2>We are working on your report</h2><p>We are asking the questions and reading the website. We will email you when it is ready. If we can't finish, we refund you automatically.</p></section>`}
${reports.length > 0 && html`<section><h2>Reports</h2><ul class="lines">${reports.map((r) => html`<li><a href="/r/${r.token}">${r.kind === 'monthly' ? 'Monthly report' : 'Report'}, ${day(parse(r.data_json).measuredAt || r.created_at)}</a></li>`)}</ul></section>`}
${fixes.length > 0 && html`<section><h2>Fixes</h2><p>${live ? 'Nothing goes on your website until you approve it. Read every line first.' : 'Each one is written out so you or your web person can add it.'}</p><ul class="fixes">${fixes.map(fix)}</ul></section>`}
${live && html`<section><h2>Your WordPress site</h2>${wp && html`<p>Connected. Fill this in again only if the password changed.</p>`}<p>In WordPress, open Users, then Profile, and create an application password. It is separate from your login password and you can revoke it whenever you like. We store it encrypted.</p>
<form method="post" action="/account/${c.access_token}" class="card" autocomplete="off"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="action" value="connect"><div class="fields">
<div class="field wide"><label for="w-url">Website address</label><input id="w-url" name="url" required maxlength="300" value="${values.url || b?.website || parse(orders.at(-1)?.details_json).website}"></div>
<div class="field"><label for="w-user">WordPress username</label><input id="w-user" name="username" required maxlength="200" value="${values.username}"></div>
<div class="field"><label for="w-pass">Application password</label><input id="w-pass" name="app_password" type="password" required maxlength="200" autocomplete="off"></div></div><button class="btn">${wp ? 'Update connection' : 'Connect'}</button></form></section>`}
${c.plan === 'report' && html`<section><h2>Keep measuring</h2><p>The monthly plan is ${usd(PRICES.monthly.cents)} a month: a new measurement each month, and we publish your questions-and-answers page on WordPress once you approve it.${creditFor(ctx, c.id) && ` Your ${usd(PRICES.report.cents)} comes off the first month. If this report is less than 30 days old, that month starts from it instead of a new measurement.`}</p>${form('upgrade', 'Start the monthly plan', { cls: 'btn' })}</section>`}
${c.plan === 'monthly' && html`<section><h2>Plan</h2><p>Monthly plan. ${status}</p><div class="buttons">${c.stripe_customer_id && form('portal', 'Card and invoices')}${['active', 'past_due'].includes(c.status) && html`<details class="confirm"><summary>Cancel the plan</summary><p>${c.status === 'past_due' ? 'Your last payment failed, so the plan ends right away. We cancel the unpaid invoice and you won\'t be charged for it.' : 'You won\'t be charged again. It stays active until the end of the month you paid for.'}</p>${form('cancel', 'Yes, cancel it')}</details>`}</div></section>`}
<section><h2>Payments</h2><ul class="lines">${orders.map((o) => {
    const check = refundCheck(ctx, o);
    return html`<li><div><strong>${o.kind === 'monthly' ? 'Monthly plan' : o.kind === 'whitelabel' ? 'White-label report' : 'Report'}, ${usd(o.amount_cents ?? 0)}</strong><br><span class="fine">${day(o.created_at)}. ${ORDER[o.status] || o.status}.</span></div>
${check.ok && o.status !== 'failed' ? html`<details class="confirm"><summary>Refund this charge</summary><p>We return ${usd(o.amount_cents ?? 0)} to your card.${o.kind === 'monthly' ? ' The plan ends right away.' : ''}</p>${form('refund', 'Yes, refund it', { extra: id(o.id) })}</details>` : check.reason === 'credited_to_plan' && html`<p class="fine">${WHY.credited_to_plan}</p>`}</li>`;
  })}</ul>${c.plan !== 'monthly' && c.stripe_customer_id && form('portal', 'Receipts and billing details')}</section>
<p class="fine">Anyone with the address of this page can open it, so don't share it.</p></div>`,
  };
}

/** → {redirect} o {notice} o {error}. */
export async function accountAction(ctx, c, f) {
  const own = (table) => (/^\d{1,12}$/.test(f.id || '') ? get(ctx.db, `SELECT * FROM ${table} WHERE id=? AND customer_id=?`, Number(f.id), c.id) : null);
  switch (f.action) {
    case 'approve': case 'reject': {
      const x = own('fixes');
      if (!x || x.kind !== 'faq' || !planLive(c)) return { error: 'That fix is not available on your plan.' };
      const from = f.action === 'approve' ? ['proposed', 'manual', 'rejected'] : ['proposed'];
      if (!from.includes(x.status)) return { notice: 'That fix was already handled.' };
      tx(ctx.db, () => {
        update(ctx.db, 'fixes', x.id, { status: f.action === 'approve' ? 'approved' : 'rejected' });
        if (f.action === 'approve') enqueue(ctx, 'fix.apply', { fixId: x.id });
        logEvent(ctx, f.action === 'approve' ? 'fix.approved' : 'fix.rejected', `fix:${x.id}`);
      });
      return { notice: f.action === 'approve' ? 'Approved. We are publishing it now.' : 'Dismissed. You can still approve it later.' };
    }
    case 'connect': {
      if (!planLive(c)) return { error: 'Connecting a website is part of the monthly plan.' };
      try {
        const r = await (await dep(ctx, 'saveConnection'))(ctx, c.id, { type: 'wordpress', url: f.url, username: f.username, appPassword: f.app_password });
        return { notice: r.verified ? 'Connected. WordPress accepted the password.' : 'Saved, but we could not confirm it with your site yet. We will try when we publish.' };
      } catch (err) {
        if (!err.public) throw err;
        return { error: err.message };
      }
    }
    case 'portal': return { redirect: await portalUrl(ctx, c.id) };
    case 'upgrade': {
      if (c.plan !== 'report') return { error: 'The plan is not available from this account.' };
      const b = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', c.business_id ?? 0);
      const d = parse(get(ctx.db, 'SELECT details_json FROM orders WHERE customer_id=? ORDER BY id LIMIT 1', c.id)?.details_json);
      return { redirect: (await createCheckout(ctx, { plan: 'monthly', customerId: c.id, businessId: b?.id, details: b ? { name: b.name, city: b.city, state: b.state, website: b.website, vertical: d.vertical || b.vertical } : d, source: 'account' })).url };
    }
    case 'refund': {
      const r = await refundOrder(ctx, own('orders')?.id ?? 0, 'customer_request');
      if (!r.ok) return { error: WHY[r.reason] || 'We could not refund that charge.' };
      return { notice: r.pending ? 'Refund accepted. We are finishing it with our payment provider and will email you.' : 'Refunded. Banks usually take 5 to 10 business days to show it.' };
    }
    case 'cancel': {
      const r = await cancelSubscription(ctx, c.id);
      return r.ok ? { notice: `Cancelled. You won't be charged again.${r.endsAt ? ` The plan stays active until ${day(r.endsAt)}.` : ''}` } : { error: 'There is no active plan to cancel.' };
    }
    default: return { error: 'Unknown action.' };
  }
}
