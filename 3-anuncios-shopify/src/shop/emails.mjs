import { PLANS, config } from '../core/config.mjs';
import { getCustomer, canGoAhead } from './orders.mjs';
import { orderUrl, confirmUrl } from './security.mjs';
import { siteName, contactEmail } from './settings.mjs';
import { esc, money, storeLabel } from './html.mjs';

/** Motivos que ve el comprador. Lo que no está aquí se cuenta como fallo nuestro. */
export const FAILURES = {
  not_shopify: 'That address does not look like a Shopify store, so we could not read its products.',
  store_unreachable: 'We could not open the store. It may be password protected or blocking automated visits.',
  product_not_found: 'We could not find the product at that link.',
  no_product_image: 'The product has no photo we can use, and we do not invent one.',
  not_enough_reviews: 'We found fewer than five usable reviews and did not get a review file, so there was not enough evidence to write from.',
  no_ads: 'None of the ads we drafted passed our evidence checks, so we are not sending any.',
};
export const failureText = (code) => FAILURES[code] || 'Something went wrong on our side and we could not finish the ads.';

/** Por qué pedimos las reseñas, según lo que pasó de verdad con este pedido. */
export function reviewsAsk(o) {
  const { askWhy, askMade } = o.notes; const { ads } = PLANS[o.plan]; const store = storeLabel(o);
  if (askWhy === 'zero') return `We found no reviews of this product on ${store}, only reviews about the store or none at all. Without them we can make only a few of your ${ads} ads, and we do not make reviews up.`;
  if (askWhy === 'few') return `With the reviews we could read on ${store}, ${askMade ? `only ${askMade} of your ${ads} ads` : `none of your ${ads} ads`} passed our evidence checks. More reviews usually fix that, and we do not make them up.`;
  return `We could not read at least five usable reviews on ${store}, and we do not make reviews up.`;
}

const T = {
  confirm: (o) => ({
    subject: 'Confirm your 2 free ads',
    lines: [`You asked for two free ads for ${storeLabel(o)}. Confirm and we will start.`, 'The link works for 48 hours. If this was not you, ignore this email and nothing happens.'],
    cta: ['Confirm and start', confirmUrl(o.id)],
  }),
  sample_exists: (o) => ({
    subject: `Your ads for ${storeLabel(o)}`,
    lines: [`You asked for free ads for ${storeLabel(o)} again. We make one free set per store, and yours is here:`],
    cta: ['Open your ads', orderUrl(o.id)],
  }),
  received: (o) => ({
    subject: `Order confirmed: ${PLANS[o.plan].label}`,
    lines: [
      `We have your payment of ${money(o.amount_usd)} for ${storeLabel(o)} and production has started. We will email you when the ads are ready.`,
      ...(o.plan === 'monthly20' ? [`This plan renews at ${money(PLANS.monthly20.usd)} every month until you cancel. You can cancel yourself at any time from your order page; you keep the month you paid for.`] : []),
      'Keep this link. It is the page where your ads, your free revision and your billing options live.',
    ],
    cta: ['Open your order', orderUrl(o.id)],
  }),
  renewed: (o) => ({
    subject: 'Your monthly plan renewed',
    lines: [`We charged ${money(o.amount_usd)} for this month and started 20 new ads for ${storeLabel(o)}.`, 'You can cancel from the order page at any time.'],
    cta: ['Open this month\'s order', orderUrl(o.id)],
  }),
  delivered: (o, x) => ({
    subject: `Your ${o.result.ads.length} ${o.result.ads.length === 1 ? 'ad is' : 'ads are'} ready`,
    lines: [
      `${o.result.ads.length} ${o.result.ads.length === 1 ? 'ad' : 'ads'} for ${storeLabel(o)}. Next to each one is the exact review or page text that backs every claim.`,
      ...(o.result.ads.length < o.result.promised && !x.refundCents ? [`We planned ${o.result.promised}, but the others did not pass our evidence checks, so we left them out.`] : []),
      ...(x.refundCents ? [`You paid for ${o.result.promised}. The other ${o.result.promised - o.result.ads.length} did not pass our evidence checks, so ${x.refundDone ? `we refunded ${money(x.refundCents / 100)} to your card` : `we are refunding ${money(x.refundCents / 100)} to your card`}. You do not need to do anything.`] : []),
      ...(o.amount_usd > 0 ? ['One free revision is included for 14 days: mark the ads you want replaced on the page.'] : []),
      'Files stay available for 90 days.',
    ],
    cta: ['See and download', orderUrl(o.id)],
  }),
  revision_delivered: (o, x) => ({
    subject: 'Your revision is ready',
    lines: [
      x.replaced === x.asked ? `We replaced the ${x.asked === 1 ? 'ad' : `${x.asked} ads`} you marked.` : `You marked ${x.asked} and we replaced ${x.replaced}.`,
      ...(x.refundCents ? [`We could not make a replacement we can back with evidence for ${x.asked - x.replaced}, so ${x.refundDone ? 'we refunded' : 'we are refunding'} ${money(x.refundCents / 100)}.`] : []),
    ],
    cta: ['See the new ads', orderUrl(o.id)],
  }),
  needs_reviews: (o) => ({
    subject: 'We need your reviews to continue',
    lines: [`${reviewsAsk(o)} Export them from your review app as a CSV, or paste them, and we will pick up where we stopped.`,
      ...(canGoAhead(o) ? ['If you would rather not, there is a button on that page to get the ads we can make now, with a refund for the rest. If we do not hear from you in 3 days, we do that for you.']
        : o.amount_usd > 0 ? ['If we do not hear from you in 14 days we refund the order in full.'] : [])],
    cta: ['Add your reviews', orderUrl(o.id)],
  }),
  refund_failed: (o, x) => ({
    subject: `Your refund of ${money(x.cents / 100)} did not go through`,
    lines: [`Your bank did not accept the ${money(x.cents / 100)} we sent back for ${storeLabel(o)}, so you do not have that money yet. We still owe it to you.`,
      x.again ? 'We will try again tomorrow and email you when it is sent. You do not need to do anything.'
        : `We tried twice, so we will not send it to that card again. ${contactEmail() ? `Write to ${contactEmail()} and tell us another way to pay you.` : 'Please reply to this email and tell us another way to pay you.'}`],
    cta: ['Open your order', orderUrl(o.id)],
  }),
  failed: (o) => ({
    subject: 'We could not make your free ads',
    lines: [failureText(o.error)],
    cta: ['See the details', orderUrl(o.id)],
  }),
  refunded: (o, x) => ({
    subject: x.partial ? `Refund sent: ${money(x.cents / 100)}` : 'We refunded your order',
    lines: [
      ...(x.partial ? [`We sent back ${money(x.cents / 100)} for the ads we could not deliver.`] : [failureText(o.error), `We refunded the full ${money(o.amount_usd)}.`]),
      'Banks usually take 5 to 10 business days to show it.',
      ...(x.canceled ? ['We also canceled the monthly plan, so you will not be charged again.'] : []),
    ],
    cta: ['Open your order', orderUrl(o.id)],
  }),
  payment_failed: (o) => ({
    subject: 'Your monthly payment did not go through',
    lines: ['Your card was declined for this month\'s 20 ads. Nothing is produced until it clears. You can update the card, or cancel, from your order page.'],
    cta: ['Fix payment', orderUrl(o.id)],
  }),
  canceled: (o) => ({
    subject: 'Your monthly plan is canceled',
    lines: ['You will not be charged again. Everything already delivered stays available for 90 days after delivery.'],
    cta: ['Open your order', orderUrl(o.id)],
  }),
};

export function renderEmail(what, order, extra = {}) {
  const { subject, lines, cta } = T[what](order, extra);
  const { business } = config();
  const foot = [siteName(), business.postalAddress].filter(Boolean).join(', ');
  const text = [...lines, `${cta[0]}: ${cta[1]}`, `-- \n${foot}`].join('\n\n');
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#edf0f4;font-family:Arial,Helvetica,sans-serif;color:#101b33"><div style="max-width:540px;margin:0 auto;padding:32px 24px;background:#fff">
<p style="margin:0 0 24px;font-weight:bold">${esc(siteName())}</p>${lines.map((l) => `<p style="margin:0 0 16px;line-height:1.5">${esc(l)}</p>`).join('')}
<p style="margin:24px 0"><a href="${esc(cta[1])}" style="display:inline-block;background:#101b33;color:#fff;padding:13px 20px;border-radius:4px;text-decoration:none;font-weight:bold">${esc(cta[0])}</a></p>
<p style="margin:0;font-size:13px;color:#51607a;word-break:break-all">${esc(cta[1])}</p><p style="margin:24px 0 0;font-size:13px;color:#51607a">${esc(foot)}</p></div></body></html>`;
  return { to: getCustomer(order.customer_id).email, subject, text, html, kind: what, orderId: order.id };
}
