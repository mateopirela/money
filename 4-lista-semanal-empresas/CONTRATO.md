# Contrato entre módulos

Node 22, ESM, sin dependencias. Comentarios y documentos en español; todo lo que ve el cliente, en inglés.
Las funciones reciben `ctx` = `{ env, fetch, now(), log, store }` (ver `makeCtx` en `src/core/util.mjs`). Nada lee el reloj, la red o `process.env` por su cuenta: las pruebas pasan los suyos.

## Reglas que no se negocian

1. **Sin datos personales de terceros.** Ni nombres, ni correos, ni teléfonos, ni enlaces a perfiles de personas. Se vende empresa + puesto + análisis + enlace a la vacante.
2. **No se guarda ni publica el texto de la vacante.** Se lee en memoria para detectar herramientas y se descarta.
3. **Solo fuentes con `use: "list"` en `config/sources.json` llegan a un cliente.** El resto solo sirve para descubrir.
4. **Ningún correo a quien no se apuntó o compró.** Solo doble confirmación o pago. No existe código de correo en frío.
5. **No se inventa volumen.** La web dice la media real de las últimas 4 semanas; un nicho que no llega a su mínimo no se vende.
6. treg pasa por una sola función (`src/pipeline/treg.mjs`) con tope por llamada y por ejecución.
7. Los registros de GitHub Actions son públicos: nunca escribir en ellos correos, enlaces firmados ni la lista de pago. Solo recuentos.

## Datos (colección → documento)

- `boards` `ats:slug` → `{ ats, slug, company, site|null, source, addedAt }`; los fallos seguidos van en `flags/scan`. La semilla está en `data/boards.json` (mismos campos mínimos: ats, slug, company, site).
- `issues` `nicho:2026-W53` → `{ niche, week, items:[Signal], stats:{ boardsScanned, matched, published, droppedByEditor }, publishedAt }`
- `Signal` = `{ company, slug, ats, site|null, role, url, publishedAt, location, remote, score (0-100), reasons:[texto], relatedOpenRoles (n), openRoles (n), tools:[..], why, angle, lookFor }`
- `leads` `sha(email)` → `{ email, niche, status:'pending'|'active'|'unsubscribed', createdAt, confirmedAt, source, step }`
- `subs` `<stripe subscription id>` → `{ email, niche, customerId, seat, status:'active'|'past_due'|'canceled', startedAt, termsAcceptedAt, firstInvoiceId|null, refundedAt|null }`
- `seats` `nicho:1..n` → `{ subId, sessionId, at }`. La plaza se toma al pagar; si no queda, se devuelve el dinero en el momento.
- `checkouts` `<sesión de Stripe>` → `{ at }`: pagos abiertos, para recuperar un aviso perdido.
- `optouts` `sha(email)` → `{ at }`: bajas. Se mira antes de cada envío.
- `sent` `<clave única>` → `{ at }`: `create()` antes de cada envío, `del()` si falla.
- `events` `<id de evento de Stripe>` → `{ at }`
- `suppressed` `<dominio o ats:slug>` → `{ at }`: empresas que pidieron no aparecer.
- `runs` `<agente>:<ISO>` → `{ ok, counts, error|null }`
- `flags` `<nombre>` → libre.

## Funciones

`src/pipeline/index.mjs` (agentes explorador, analista y editor)
- `discover(ctx, { maxCalls, maxUsd })` → `{ calls, usd, found, added }`: busca tableros nuevos con treg y los guarda.
- `buildIssues(ctx, { week })` → `[{ niche, week, published }]`: lee tableros, detecta señales, puntúa, analiza, pasa el editor y guarda `issues`. Repetirla en la misma semana no cambia un número ya publicado salvo `{ force:true }`.
- `latestIssue(ctx, nicheId)` → issue | null
- `volume(ctx, nicheId)` → `{ weeks, avg }` con las últimas 4 semanas.

`src/commerce/index.mjs` (agentes cajero y repartidor)
- `sellable(ctx, nicheId)` → `{ ok, reason:null|'volume'|'seats'|'stripe', seatsLeft, avg }`
- `startCheckout(ctx, { niche, termsAccepted, source })` → `{ url }` | `{ error }`
- `handleStripeWebhook(ctx, rawBody, signatureHeader)` → `{ status, body }`
- `deliverWeekly(ctx, { week })` → `{ sent, skipped, failed }`: correo a cada cliente con su enlace firmado.
- `issueForToken(ctx, token)` → `{ sub, issue, issues }` | null; `toCsv(issue)` → texto
- `portalUrl(ctx, sub)`; `refundFirstPayment(ctx, sub)` → `{ ok, reason }` (garantía de 14 días, una vez, primer pago; cancela y libera la plaza)
- `sendEmail(ctx, { to, subject, html, text, key, unsubscribeUrl|null })` → `{ ok, skipped }` en `src/commerce/email.mjs`, por Resend, con `sent` + cabecera `Idempotency-Key`. Sin RESEND_API_KEY no envía y lo dice.

`src/growth/index.mjs` (agentes captador, publicador y medidor)
- `subscribe(ctx, { email, niche, source })` → `{ ok }` (respuesta igual exista o no el correo); `confirm(ctx, token)` → `{ ok, niche }`; `unsubscribe(ctx, token)` → `{ ok }`
- `runNurture(ctx)` → `{ sent }`: muestra de 10 al confirmar, luego un resumen gratis semanal con 3 empresas y oferta. Deja de enviar la oferta a quien ya compra.
- `postWeekly(ctx, { week })` → `[{ channel, ok, skipped }]`: página de LinkedIn por API oficial y X, solo publicaciones propias con datos agregados.
- `adsPlan(ctx)` → `{ csv, dailyCapUsd }`: campaña de Google Ads lista para importar, en pausa.
- `measure(ctx)` → `{ funnel, decisions }`: embudo por nicho y fuente, y regla de seguir/cambiar/parar.
- `removeCompany(ctx, { email, site })` → `{ ok }` y `confirmRemoval(ctx, token)`: solo vale un correo del mismo dominio que la web.

`src/web/app.mjs`
- `handle(request, ctx)` → `Response` (estándar fetch). Rutas GET: `/`, `/n/:niche`, `/confirm`, `/unsubscribe`, `/list`, `/list.csv`, `/account`, `/terms`, `/privacy`, `/remove`, `/sitemap.xml`, `/robots.txt`, `/healthz`. POST: `/subscribe`, `/confirm`, `/checkout`, `/stripe/webhook`, `/unsubscribe`, `/account/portal`, `/account/refund`, `/remove`. Un GET nunca cambia nada (los escáneres de correo abren enlaces): confirmar y darse de baja muestran un botón que hace POST. `POST /unsubscribe` acepta la baja de un clic (RFC 8058).

`src/cli.mjs`: `turno | explorar | ads | doctor`. `turno` corre a diario y es seguro repetirlo.

## Entorno

`SITE_URL`, `LSE_SECRET` (≥32), `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `MAIL_FROM`, `POSTAL_ADDRESS`, `TREG_TOKEN` (en la nube de Claude lo pone el proxy), `ANTHROPIC_API_KEY` (opcional), `LINKEDIN_TOKEN` + `LINKEDIN_ORG` (opcional), `X_TOKEN` (opcional).
Propósitos de `sign()`: `confirm`, `unsub`, `list`, `removal`.
