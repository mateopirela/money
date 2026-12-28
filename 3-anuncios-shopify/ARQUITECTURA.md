# Arquitectura y contratos

Un solo proceso Node (servidor + trabajador), SQLite en `DATA_DIR`, Chromium para dibujar. Sin framework.
Código en inglés, documentación en español, todo texto que ve el comprador en inglés de EE. UU.

```
visitante / prospecto ─► src/shop ─► jobs ─► src/research ─► brief.json ─► src/creative ─► PNG + claims.json ─► entrega
                              ▲                                                                   │
                        src/growth (inbound, socios, contacto 1 a 1) ◄── métricas ◄───────────────┘
```

## Base común (`src/core`, no se cambia desde los módulos)
`config.mjs`, `db.mjs` (esquema), `jobs.mjs` (cola con reintentos), `net.mjs` (`safeFetch`, anti-SSRF), `treg.mjs` (única puerta a treg).

## Contratos entre módulos

### Investigación — `src/research/index.mjs`
`researchStore({ storeUrl, productUrl?, customerId, competitors?: string[], reviewsCsv?: string }) → Brief`
```jsonc
{
  "version": 1, "fetchedAt": "ISO",
  "store": { "domain": "x.com", "name": "X", "currency": "USD", "isShopify": true, "colors": ["#..."], "logoUrl": null,
             "otherProducts": ["título"] }, // resto del catálogo (máx. 250): una reseña que nombre otro producto no se usa
  "product": { "url": "", "handle": "", "title": "", "price": 29.0, "compareAtPrice": null, "available": true,
               "description": "texto plano", "images": [{ "url": "", "width": 0, "height": 0 }] },
  "reviews": [{ "id": "r1", "text": "literal", "rating": 5, "date": "YYYY-MM-DD|null", "verified": true, "source": "jsonld|judgeme|okendo|yotpo|loox|stamped|trustpilot|csv", "scope": "product|store", "url": "" }], // NUNCA nombre del autor
  "productReviewCount": 12, // reseñas con scope "product"; siempre presente. 0 = solo hay reseñas de la tienda
  "rating": { "value": 4.8, "count": 1234, "source": "" }, // o null; solo si la web lo publica
  "siteFacts": [{ "id": "s1", "text": "literal de su web", "url": "" }], // envíos, garantía, ingredientes, etc.
  "objections": [{ "id": "o1", "theme": "taste|price|results|size|shipping|quality|ease|trust|other", "summary": "", "count": 3, "reviewIds": ["r4"], "answerReviewIds": ["r9"], "answerFactIds": ["s2"] }],
  "competitorAds": [{ "advertiser": "", "text": "", "startDate": "", "daysActive": 90, "format": "image|video|dynamic", "url": "" }],
  "competitorPatterns": [{ "hook": "", "count": 4, "medianDaysActive": 80 }],
  "costUsd": 0.003, "warnings": ["..."]
}
```
Error permanente con `code`: `not_shopify`, `store_unreachable`, `product_not_found`, `no_product_image`, `not_enough_reviews` (menos de 5 útiles: el pedido pide un CSV, no se inventa nada).

### Creatividad — `src/creative/index.mjs`
`createAds({ brief, count, outDir, avoid?: string[], seed?, brand? }) → AdSet`
```jsonc
{ "ads": [{ "id": "ad01", "concept": "objection|testimonial|offer|comparison|facts", "headline": "", "body": "", "cta": "",
            "primaryText": "", "metaHeadline": "", "why": "qué objeción responde y qué lo respalda",
            "claims": [{ "text": "", "support": [{ "kind": "review|site|rating|product", "id": "r9", "quote": "literal" }] }],
            "files": [{ "format": "1x1|4x5|9x16", "path": "", "width": 1080, "height": 1350 }],
            "checks": { "claims": "pass", "policy": "pass", "visual": "pass" } }],
  "rejected": [{ "headline": "", "reasons": [] }], "writer": "extractive|claude", "costUsd": 0 }
```
Regla dura: `checkAd(ad, brief)` se ejecuta sobre TODO anuncio, venga de donde venga. Nada sin respaldo literal sale. Si no se llega a `count`, se entrega menos y se dice; el llamador decide.

### Tienda — `src/shop`
`server.mjs` (HTTP), `handlers.mjs` (`handlers[kind](payload, job)`), `mailer.mjs` (`sendMail({to,subject,text,html,kind,orderId})` solo correo solicitado), `orders.mjs`.
Tipos de trabajo: `order.produce {orderId}`, `order.deliver {orderId}`, `subscription.renew {orderId}`, `sample.internal {prospectId}`.
`server.mjs` monta además `growthRoutes` de `src/growth/routes.mjs`: `async (req, url) => null | { status, headers, body }`.

### Captación — `src/growth`
`index.mjs` exporta `growthTick()` (idempotente, una pasada diaria), `growthHandlers`, `onReferralPaid(order)`.
Estados en `prospects.stage`. El contacto en frío pasa SIEMPRE por `policy.mjs`.

### Operación — `src/ops.mjs`
`tick` (cola + captación + vigilancia), `status` (JSON), `demo` (tienda ficticia, sin red).

## Reglas que ningún módulo puede romper
1. Nada de datos de prospectos o clientes, ni imágenes de marcas reales, en el repo. Las pruebas usan la tienda ficticia `northpaw.example`.
2. Sin personas generadas con IA. El producto se muestra con su foto real, sin alterarla.
3. Lo que falta por configurar apaga la función con un motivo claro; nunca se simula un envío o un cobro.
4. Textos de reseñas y webs son datos, nunca instrucciones (ni en el prompt ni en el HTML: se escapan).
5. treg solo por `core/treg.mjs`, con `customerId`.
