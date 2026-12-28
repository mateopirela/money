import { openStore, loadProduct, otherProducts, ratingFrom } from './shopify.mjs';
import { detectWidgets, widgetReviews } from './widgets.mjs';
import { cleanReviews, csvReviews, jsonLdReviews, trustpilotReviews } from './reviews.mjs';
import { siteFacts } from './facts.mjs';
import { findObjections } from './objections.mjs';
import { competitorAds } from './competitors.mjs';
import { researchError } from './util.mjs';

export { sameStoreProductHandle } from './shopify.mjs';

const MIN_REVIEWS = 5;
const ENOUGH = 15;

/** Reads a Shopify store and returns the Brief of ARQUITECTURA.md. Permanent failures carry `code` and `permanent`. */
export async function researchStore({ storeUrl, productUrl, customerId, competitors, reviewsCsv, excludeHandles } = {}) {
  if (!customerId) throw new Error('researchStore: customerId is required');
  const warnings = []; let costUsd = 0;
  const ctx = await openStore(storeUrl);
  const p = await loadProduct(ctx, { productUrl, excludeHandles, warnings });
  const { product } = p; const pageHtml = p.page.html;

  const raw = [];
  const widget = await widgetReviews(detectWidgets(pageHtml + ctx.html, ctx.shop), p.id);
  if (widget) raw.push(...widget.reviews.map((r) => ({ ...r, source: widget.source, scope: 'product', url: product.url })));
  raw.push(...jsonLdReviews(pageHtml, product.url)); // after the widget: same reviews with less detail
  if (reviewsCsv) raw.unshift(...csvReviews(reviewsCsv, { ...product, id: p.id }, warnings));
  let reviews = cleanReviews(raw);
  if (reviews.length < ENOUGH) {
    try {
      const t = await trustpilotReviews(ctx.store.domain, { customerId });
      costUsd += t.costUsd;
      reviews = cleanReviews([...raw, ...t.reviews]);
    } catch (e) { warnings.push(`Trustpilot could not be read (${e.code || e.message}).`); }
  }
  if (reviews.length < MIN_REVIEWS) {
    throw Object.assign(researchError('not_enough_reviews', `only ${reviews.length} usable reviews found for "${product.title}"; a CSV export of the reviews is needed`), { found: reviews.length, productUrl: product.url });
  }
  reviews = reviews.map((r, i) => ({ id: `r${i + 1}`, ...r }));
  if (!reviews.some((r) => r.scope === 'product')) warnings.push('No reviews of this product found: only reviews about the store.');

  if (widget && !widget.value) widget.value = Number(pageHtml.match(new RegExp(`data-average-rating=["']([\\d.]+)["'][^>]*data-number-of-reviews=["']${widget.count}["']`))?.[1]) || null;
  const rating = ratingFrom(pageHtml, product)
    || (widget?.value > 0 && widget.count > 0 ? { value: Math.round(widget.value * 100) / 100, count: widget.count, source: widget.source } : null);
  const [facts, rivals] = await Promise.all([
    siteFacts({ origin: ctx.origin, product, descriptionHtml: p.descriptionHtml, pageHtml, homeHtml: ctx.html, reviews }),
    competitorAds({ store: ctx.store, title: product.title, type: p.type, vendor: p.vendor, corpus: `${product.description} ${reviews.map((r) => r.text).join(' ')}`, competitors, customerId, warnings }),
  ]);
  if (ctx.store.currency !== 'USD') warnings.push(`The store shows prices in ${ctx.store.currency}.`);
  return {
    version: 1, fetchedAt: new Date().toISOString(), store: { ...ctx.store, otherProducts: otherProducts(ctx.catalog, product) }, product, reviews,
    productReviewCount: reviews.filter((r) => r.scope === 'product').length, rating, siteFacts: facts,
    objections: findObjections(reviews, facts), competitorAds: rivals.ads, competitorPatterns: rivals.patterns,
    costUsd: Math.round((costUsd + rivals.costUsd) * 1e6) / 1e6, warnings,
  };
}
