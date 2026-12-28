# Captación

Cuatro vías, todas en `src/growth`. El ciclo diario de `ops` lanza `runNicheWeek` y `runOutreachDay`; nadie tiene que hacer nada entre semanas.

| Vía | Dónde | Estado de fábrica | Coste |
|---|---|---|---|
| Informes públicos por nicho | `/reports`, RSS en `/reports/feed.xml` y `/reports/{nicho}/feed.xml` | encendida | unos $0.012 por nicho y semana; tope $0.04 |
| Contacto por señal | `outreach.mjs` | **apagada, sin proveedor** | hasta unos $0.01 por marca buscada |
| Clientes del producto 3 | `/ads-clients?code=CODIGO` | encendida si hay `PARTNER_CODES` | $0 |
| Socios (agencias) | `/partners` | encendida, sin pagos | $0 |

## Informes por nicho

- Lista fija en `src/growth/niches.json`: `dog-supplements` y `specialty-coffee` activos, `hot-sauce` en cola. Los 24 dominios respondieron en `/products.json` el 2026-12-28 con país US y moneda USD. La herramienta de treg se probó con las 12 marcas de los nichos activos; las de `hot-sauce` y las vecinas (`peers`) solo con lectura directa.
- Solo se compara con la semana anterior exacta. No se publica con menos de 4 marcas o 60 productos legibles; tampoco, desde el segundo informe, con menos de 3 marcas comparables o menos de 3 cambios. Hay hasta 4 intentos por semana.
- No se cuenta como rebaja un cambio de opciones, un catálogo cortado ni un salto de precio general de más del doble o menos de la mitad.
- "En oferta" no se publica: la fuente no trae el precio tachado. Se publican rebajas reales entre semanas.
- No se copian textos de anuncios ni reseñas. Solo nombres de producto, con enlace.
- **Correcciones y retiradas:** `/reports/corrections`. Quien tenga correo en el dominio de la marca recibe un enlace firmado, confirma y la marca sale al momento, con los totales recalculados.

## Contacto por señal

**Hoy no puede enviar, aunque se active.** Los correos del producto salen por Resend, y su [política de uso](https://resend.com/legal/acceptable-use) prohíbe el correo no solicitado: usarlo aquí podría costar la cuenta que entrega los informes. `src/ops/email.mjs` lo rechaza siempre. Para abrir el canal hay que conectar otro proveedor que lo admita, con su propio envío y su aviso de rebotes y quejas, y poner su nombre en `outreach.transport` (`src/core/config.mjs`). Las otras tres vías no usan correo en frío.

Con ese proveedor, exige además de tu sí: `OUTREACH_ENABLED=true`, `OUTREACH_FROM` en un dominio distinto del de los informes, `POSTAL_ADDRESS`, `RESEND_API_KEY`, `EMAIL_REPLY_TO`, `EMAIL_WEBHOOK_SECRET` y `BASE_URL` con https. Si falta algo, no gasta ni escribe.

- Solo escribe a una marca del nicho si otra hizo esa semana un cambio de gravedad 3. Un mismo hecho llega como mucho a 2 marcas. De lunes a viernes, `OUTREACH_DAILY_MAX` al día (5; máximo 10), recordatorios incluidos.
- Un recordatorio entre 5 y 21 días después. Luego, nunca más a esa empresa.
- Persona: `treg.people.search` (2 fichas, $0.00365 medido) → `treg.people.email.find` (~$0.001 según catálogo) → `treg.people.email.verify` (~$0.0008 según catálogo). Solo vale `valid` en el dominio de la marca. Si no hay, una dirección genérica publicada en su web, también verificada.
- Freno: más del 3 % de rebotes, una queja de spam o 3 respuestas negativas. Con pocos envíos, **un solo rebote ya lo para** (1 de 33 pasa del 3 %). Es deliberado. Para reanudar: `resumeOutreach(ctx)`.
- Datos personales: solo en `prospects`. Se borran al cerrar el contacto y, como máximo, a los 90 días. Después queda el dominio de la empresa en `outreachDone`.
- Límite real: hay 18 marcas posibles en los dos nichos activos. El canal se agota en semanas; para seguir hay que añadir marcas verificadas a `peers`.

## Producto 3: qué tiene que hacer

Poner este enlace en sus entregas, y nada más:

```
https://DOMINIO/ads-clients?code=CODIGO
```

`CODIGO` debe estar en `PARTNER_CODES`. Texto sugerido:

> See what your competitors change each week: prices, launches and ads, by email every Monday. $149 a month for our clients, $199 for everyone else. It's a separate service from the same owner. [Start a free trial](https://DOMINIO/ads-clients?code=CODIGO)

El código viaja solo hasta el alta y Stripe. Los códigos que crea `/partners` **no** bajan el precio.

## Socios

`/partners` crea un enlace `/?src=partner&ref=p-…`. `partnerReport(ctx)` da altas y clientes de pago por código. La comisión del 20 % es una propuesta: `payouts` es `manual_off`, no hay cálculo ni pago, y la página lo dice.

## Medición

Enlaces: `src` es el canal y `ref` el detalle. Canales: `niche`, `outreach`, `ads-client`, `partner`, `free-check`, `direct`. Las visitas son contadores diarios sin IP ni cookies, y descartan robots que se identifican.

`growthMetrics(ctx, días)` devuelve por canal visitas, consultas gratis, altas, confirmadas y de pago, más el gasto de treg por alta. Reglas que se aplican solas:

1. Nicho activo 6 semanas, con 4 informes y ninguna visita: se pausa y entra el siguiente en cola.
2. Cuatro semanas seguidas sin poder publicar: igual.
3. Sin nada en cola y con un solo nicho activo: sigue, y sale una alerta para añadir otro.

## Dónde darlo de alta

Nada se ha enviado. Los requisitos son de conocimiento general y no se comprobaron hoy: hay que leer las normas de cada sitio antes de enviar. Nada de reseñas falsas, votos pedidos, cuentas inventadas ni mensajes en foros fingiendo ser cliente.

| Lugar | ¿Puede un agente solo? | Nota |
|---|---|---|
| IndexNow (Bing y otros) | Sí, sin cuenta | Requiere publicar una clave en la web; aún no está construido |
| Lectores RSS | Sí | Ya está el feed |
| Google Search Console, Bing Webmaster Tools | No: cuenta del dueño, una vez | Verificar dominio y enviar `/sitemap.xml`. Lo primero que conviene hacer |
| SaaSHub, AlternativeTo, BetaList | No: cuenta del dueño | Ficha honesta, firmada por la empresa |
| Product Hunt | No: cuenta personal del dueño | Un lanzamiento, diciendo quién lo hizo |
| Hacker News (Show HN) | No: cuenta personal del dueño | Solo la consulta gratis, que se prueba sin registro |
| G2, Capterra | No: cuenta de empresa | Cuando haya clientes reales que puedan opinar |
| Shopify App Store | No aplica | No es una app de Shopify |
| Reddit, Shopify Community | No | No se automatiza |

### Textos listos

**Name:** Rival Monday

**Tagline (53):** Monday email on what your Shopify competitors changed

**Short description:** Rival Monday reads the public pages of up to five Shopify competitors and emails you every Monday: price moves, new products, new ads and complaints, plus what to do about them.

**Long description:**
> Checking competitors by hand takes time, and it's the first thing to slip in a busy week. Rival Monday does it for you. Pick up to five Shopify stores. Every Monday you get one email with their price changes, launches, stockouts, new Meta and Google ads, and fresh low-star reviews, each with a link to the source, and a short list of what to do.
>
> When we can't read a source, the report says so. We read at most 30 Meta ads per competitor per check, and prices only work for Shopify stores with a public product feed.
>
> $199 a month, month to month. The trial has two reports and needs no card. You can also check one competitor for free without an email address.

**Categories:** Competitor monitoring, Price tracking, E-commerce

**Pricing:** Free trial; $199/month

**Show HN:** Show HN: Check any Shopify store's prices, stock and running ads

**First comment (Product Hunt or HN), from the owner's own account:**
> I made this. AI agents run it day to day. The free check reads a store's public product feed and Meta's public ad library, and shows the price range, stock and longest-running ad. It can't see sales or traffic, and it reads up to 30 ads per store. The paid version compares week to week and emails the changes. I'd like to know which numbers look wrong for stores you know.

## Qué tráfico esperar

Poco. Es un dominio nuevo con dos páginas nuevas por semana. Lo razonable es casi nada de buscadores durante los primeros 2 o 3 meses, y quizá decenas de visitas al mes después si Google las indexa. Con eso no salen clientes de forma fiable. La vía con más opciones de dar los primeros es el enlace en las entregas del producto 3, y depende de cuántos clientes tenga. Son estimaciones, no datos.
