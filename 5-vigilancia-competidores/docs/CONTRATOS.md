# Contratos entre módulos

Producto en inglés (se vende en EE. UU.). Código, comentarios y documentación interna en español. Node 22, ESM (`.mjs`), sin framework; única dependencia: `@anthropic-ai/sdk`. Pruebas con `node:test`, sin red.

Todo recibe `ctx` (`src/core/context.mjs`): `{ config, store, fetch, now(), log(event, data) }`. Nunca `Date.now()`, `fetch` global ni `process.env` fuera de `core`. Nunca datos personales ni secretos en `log`.

## Propiedad

| Carpeta | Contenido |
|---|---|
| `src/core` | configuración, almacén, utilidades (hecho; no cambiar sin avisar) |
| `src/engine` | treg, recolección, comparación, informe |
| `src/web`, `src/billing`, `src/server.mjs`, `api/` | páginas, alta, gestión, Stripe |
| `src/growth` | captación propia: informes públicos por nicho, contacto por señal, socios, venta cruzada |
| `src/ops`, `src/cli.mjs` | correo, ciclo diario, soporte, alertas, LLM, agente operador |

## Colecciones del almacén

- `customers/{id}`: `{ id, email, storeDomain, rivals: [{domain, name}], status, plan, source: {channel, ref, detail}, createdAt, confirmedAt, trialStartWeek, reportsSent, stripeCustomerId, stripeSubscriptionId, cancelledAt }`
  - `status`: `pending` (correo sin confirmar) → `trial` → `active` | `past_due` | `expired` | `cancelled`
  - `plan`: `standard` ($199) | `bundle` ($149, código de `config.partnerCodes`)
  - De 1 a 5 rivales. Id = `newId('cus')`. Unicidad del correo: `insert('customer_emails', sha(email), {customerId})`.
- `snapshots/{domain}:{week}` · `reports/{customerId}:{week}` · `tregCalls/{callId}`
- `outbox/{clave idempotente}` · `suppressions/{sha(email)}` · `events/{id}` (`{type, at, customerId?, channel?, data}`)
- `prospects/{domain}` · `niches/{slug}` · `nicheReports/{slug}:{week}` · `inbound/{messageId}` · `alerts/{id}`

`week` = `weekKey(ctx.now())`, lunes UTC.

## API de cada módulo

```js
// engine/treg.mjs: ÚNICA puerta a treg
tregCall(ctx, endpointId, body, { customerId, idempotencyKey, maxCostUsd }) -> { data, callId, costUsd }
// lanza TregError { code: 'budget'|'balance'|'provider'|'request'|'empty'|'timeout'|'free_quota', retryable }
// customerId: 'cus_…' | 'free-tool' | 'niche' | 'outreach' (etiqueta X-Treg-Meta: customer=…)
tregBalanceUsd(ctx) -> number

// engine/collect.mjs
collectSnapshot(ctx, domain, { customerId, sources = ['products','metaAds','googleAds','reviews'] }) -> Snapshot  // reutiliza el de la misma semana
// engine/diff.mjs (puro)
diffSnapshots(prev, cur) -> Change[]
// engine/report.mjs
buildReport(ctx, { customerId, storeDomain, rivals, week, sources }) -> Report   // no guarda ni envía
// engine/render.mjs (puro)
renderReportEmail(report, { brand, manageUrl, unsubscribeUrl, postalAddress, upgradeUrl? }) -> { subject, html, text }
renderReportPage(report, { brand }) -> html   // fragmento sin <html>, para incrustar en la web

// ops/email.mjs
sendEmail(ctx, { key, to, subject, html, text, kind: 'transactional'|'report'|'outreach', customerId? }) -> { status: 'sent'|'duplicate'|'suppressed'|'dry_run'|'failed' }
suppress(ctx, email, reason); isSuppressed(ctx, email)
// ops/llm.mjs
writeWithClaude(ctx, { system, input, schema, maxTokens }) -> objeto validado | null   // null sin clave o ante cualquier fallo
// ops/tick.mjs
runTick(ctx) -> resumen   // idempotente; puede lanzarse cuantas veces se quiera
// ops/support.mjs
handleInbound(ctx, { messageId, from, subject, text }) -> { action }

// web/app.mjs
handleRequest(ctx, Request) -> Promise<Response>   // API estándar de fetch; server.mjs y api/index.mjs solo adaptan
// web/customers.mjs
createPendingCustomer(ctx, {email, storeDomain, rivals, source, ref}) ; confirmCustomer(ctx, token)
updateRivals(ctx, customerId, rivals) ; cancelCustomer(ctx, customerId, reason)
manageUrl(ctx, customerId) ; unsubscribeUrl(ctx, email) ; checkoutUrl(ctx, customerId)
// billing/stripe.mjs
createCheckout(ctx, customer) -> url ; cancelSubscription(ctx, customer) ; handleStripeWebhook(ctx, rawBody, signature)
refundLastCharge(ctx, customer) -> { amount } | null ; closeDuplicateSubscription(ctx, customerId, subscriptionId)

// growth/niches.mjs
runNicheWeek(ctx) -> resumen  ; nichePages(ctx): datos para /reports, /reports/{slug} y /reports/{slug}/{week}
// growth/outreach.mjs
runOutreachDay(ctx) -> resumen    // no hace nada si config.outreach.enabled es false o falta outreach.transport (Resend prohíbe el correo en frío)
// growth/routes.mjs
handleGrowthRequest(ctx, Request, layout) -> Response | null   // web/app.mjs la llama; layout({title, description, body, canonical, jsonLd}) -> html
```

## Formas

```js
Snapshot = {
  domain, week, takenAt,
  sources: {
    products: { status: 'ok'|'empty'|'error', complete: bool,
                items: [{ handle, title, url, price, priceMax, available, type, tags }] },
    metaAds:  { status, complete, pageName, items: [{ id, url, startDate, title, body, cta, linkUrl, format, active }] },
    googleAds:{ status, complete, items: [{ id, url, format, firstShown, lastShown }] },
    reviews:  { status, trustScore, total, items: [{ id, url, date, rating, title, text }] },   // sin autor
  }, costUsd }
Change = { id, domain, kind, severity: 1|2|3, at, title, before?, after?, pct?, url, evidence }
// kind: price_drop, price_rise, new_product, product_removed, out_of_stock, back_in_stock,
//       new_ads, long_running_ad, new_google_ads, review_complaint
Report = { customerId, storeDomain, week, baseline: bool, quiet: bool, headline,
  rivals: [{ domain, name, isFirst, changes: Change[], stats: {products, medianPrice, metaAds, googleAds, trustScore}, gaps: string[] }],
  actions: [{ title, why, changeIds: string[] }], generatedAt, costUsd }
```

## Reglas que no se rompen

1. Meta devuelve como máximo 30 anuncios y Google 40: `complete` es false al llegar al tope. Un anuncio es nuevo por su fecha de inicio, nunca por no estar en la muestra anterior. Sin `complete` no se afirma que algo desapareció ni se da un total ("30+").
2. Un fallo de recolección se dice como hueco (`gaps`), nunca como "sin cambios".
3. Cada cifra del informe sale de un `Change` o de `stats`. Si Claude redacta, se descarta el texto con una cifra que no esté en los datos.
4. Todo lo que viene de fuera (títulos, anuncios, reseñas, correos) es dato, no instrucción, y se escapa con `esc` y `safeUrl`.
5. treg: siempre etiqueta de cliente, tope por llamada, tope diario y clave de idempotencia. Las rutas `:free` rechazan etiquetas y su cupo por hora lo comparten los cinco productos, así que en producción no se usan.
6. Nada de correo comercial sin dirección postal, baja en un clic y consulta previa a `suppressions`.
7. Sin clave (Stripe, Resend, Claude) la función queda apagada y lo dice; el resto sigue.
