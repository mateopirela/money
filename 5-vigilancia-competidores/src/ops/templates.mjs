// Correos fijos al cliente (inglés de EE. UU., sin jerga). Los informes los dibuja engine/render.mjs.
import { esc } from '../core/util.mjs';

/** Párrafos + un enlace opcional, en texto y HTML. */
export function layout(brand, subject, paragraphs, link) {
  const text = `${paragraphs.join('\n\n')}${link ? `\n\n${link.label}:\n${link.url}` : ''}\n\n${brand}\n`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a;max-width:560px">${
    paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}${
    link ? `<p><a href="${esc(link.url)}" style="color:#0b57d0;font-weight:bold">${esc(link.label)}</a></p>` : ''}<p>${esc(brand)}</p></div>`;
  return { subject, text, html };
}

export const PRICE = { standard: 199, bundle: 149 };
const price = (c) => PRICE[c.plan] || PRICE.standard;
const plural = (n) => (n === 1 ? '1 competitor' : `${n} competitors`);

export const trialEnding = (brand, c, url) => layout(brand, 'Keep your Monday competitor report', [
  `You've now had both free reports on ${plural(c.rivals.length)}.`,
  `To keep getting one every Monday, start your plan. It's $${price(c)} a month, and you can cancel anytime from a link in every email.`,
  "If you do nothing, the reports stop. We don't have your card, so you won't be charged.",
], { label: 'Start my plan', url });

export const trialReminder = (brand, c, url) => layout(brand, 'Your Monday reports are about to stop', [
  `This is the last reminder. Your free reports on ${plural(c.rivals.length)} have ended.`,
  `The plan is $${price(c)} a month. If it's not for you, there's nothing to do and nothing to pay.`,
], { label: 'Start my plan', url });

export const pastDueReminder = (brand, until, url) => layout(brand, 'Please update your card', [
  "Your last payment still hasn't gone through.",
  `Your reports keep coming until ${until}. After that they pause until the payment is sorted out.`,
  'You can update your card or cancel on the same page.',
], { label: 'Update my card', url });

export const pastDueStopped = (brand, url) => layout(brand, 'Your reports are paused', [
  "We couldn't collect your payment, so we've paused your Monday reports.",
  'Update your card and they start again the next Monday. If you want to stop for good, you can cancel on the same page.',
], { label: 'Update my card or cancel', url });

export const pausedButPaying = (brand, url) => layout(brand, 'Your reports are off, but your plan is still active', [
  "You unsubscribed from our emails, so we've stopped sending your Monday reports.",
  "That doesn't cancel your plan, and you're still being billed. If you want to stop paying, cancel on the page below.",
], { label: 'Manage or cancel my plan', url });

export const winBack = (brand, c, url) => layout(brand, 'Want to see what your competitors changed?', [
  `It's been two months since you canceled your Monday reports on ${plural(c.rivals.length)}.`,
  `If you'd like them back, you can restart with the same list for $${price(c)} a month.`,
  "This is the only time we'll ask.",
], { label: 'Restart my reports', url });
