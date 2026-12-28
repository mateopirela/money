# treg para hacer dinero en EE. UU.

Fecha: 2026-12-28. Todo lo vendible se vende solo a personas y negocios en Estados Unidos.

## Punto de partida

- treg 1.4.0 ya estaba instalado en este Mac (`~/.local/bin/treg`), firmado como `mateopirela08@gmail.com`, equipo `my-team-yifi2r` (owner).
- Saldo al arrancar: $0.9960 de crédito promocional (de $1.00 otorgado hoy).
- El skill de treg ya estaba instalado para Claude Code, Codex, Cursor y Windsurf.
- Prueba hecha: una llamada gratis a `treg.web.search:free` con la búsqueda "deepseek harness agent". Devolvió el README de DeepSeek Harness en GitHub y dos forks. Costo $0.

## Qué es treg (lo que importa para el negocio)

- Un solo token y una sola URL dan acceso a más de 4,600 herramientas de más de 150 proveedores: SEO, SERP, backlinks, redes, emails, teléfonos, ads, scraping, imagen, video y voz.
- Las llamadas cuestan fracciones de centavo. Ejemplos del catálogo: búsqueda web ~$0.001, imágenes ~$0.003, varias llamadas en ruta gratis 30 al día.
- Los proveedores ponen las credenciales; no hace falta cuenta propia con cada uno.
- treg permite construir un producto encima y cobrarle a tus propios clientes (tags por cliente, topes de gasto, facturación desde el ledger). Ellos no cobran comisión por eso.
- Se maneja por CLI (`treg`), HTTP, MCP y SDK (TypeScript y Python). Los skills instalables: `lead-signals`, `make-ugc`, `web-access`, `recruit`, `doomscroll`, `follower-analysis`, `review-analysis`.

## La lógica del negocio

treg abarata los datos, no la venta. El cuello de botella son los clientes que pagan. El margen sale de vender el resultado terminado (un reporte, un anuncio, una lista), no los datos crudos. Un cliente paga $49 a $399 por algo que cuesta menos de $1 producir.

Lo que cambia al vender solo en EE. UU.:

- Allí la competencia es más dura, pero el cliente paga más y hay más volumen.
- En EE. UU. nadie compra por barato; compran por tiempo ahorrado o clientes conseguidos.
- Precios en dólares más altos que en LATAM y discurso de resultado.

## Las 3 ideas, con mayor facilidad para los primeros usuarios

### 1. Anuncios UGC hechos con IA (la más fácil de arrancar)

La muestra es el anzuelo: se produce un anuncio gratis con el producto real de la tienda y se le envía. "Ya te hice un video de 15 segundos para tu producto, ¿quieres 5 más?" Se manda a cientos porque cada muestra cuesta centavos.

Productos:
- Pack de 5 anuncios UGC por $199, hechos con IA, listos para TikTok, Reels y Ads.
- Plan mensual de $399: 10 anuncios nuevos al mes.
- Muestra gratis de un anuncio de 15 segundos como puerta de entrada.

Cliente: tiendas Shopify y marcas de e-commerce en EE. UU. (suplementos, skincare, ropa, gadgets). Se encuentran en TikTok Shop, Instagram y Shopify App Store. Ya gastan en Ads, así que $199 es poco para su presupuesto.

### 2. Reporte de visibilidad en IA (la de mejor recurrencia)

El gancho es la curiosidad: cuando alguien le pregunta a ChatGPT por un dentista en su ciudad, aparecen tres y el cliente no está. Un mini reporte gratis muestra lo que la IA dice de su negocio.

Productos:
- Reporte único por $79: qué dicen ChatGPT, Google y las reseñas del negocio, y qué lo está frenando.
- Monitoreo mensual por $149: el mismo reporte cada mes.
- Versión white-label para agencias por $39 por reporte; ellas lo revenden a sus clientes.

Cliente: negocios locales que pagan bien (dentistas, abogados, contratistas de roofing y HVAC, gimnasios, clínicas estéticas) y agencias de marketing local. Una agencia que revenda son 30 a 100 reportes al mes.

### 3. Listas de leads por nicho (la más rápida en efectivo)

Un dolor concreto que se entiende en cinco segundos: "100 contratistas de techos en Texas, con email y teléfono verificados, listos para tu campaña".

Productos:
- Lista de 100 leads por $49 (un nicho y una ciudad).
- Suscripción semanal de $129 al mes, con leads nuevos.
- Paquete de 3 nichos por $119, para agencias y freelancers.

Cliente: agencias, freelancers de marketing, vendedores y consultores en EE. UU. Se encuentran en LinkedIn, grupos de Facebook y directorios de agencias.

## Orden recomendado

1. Anuncios UGC primero: convierte más rápido porque el producto mismo es la muestra.
2. Listas de leads en paralelo: da efectivo rápido y construye la propia lista de compradores.
3. Reporte de visibilidad en IA: es el que se vuelve recurrente; se monta cuando ya entran clientes.

Patrón común: muestra gratis hecha a la medida, producto de $49 a $399, plan mensual.

## Operación para EE. UU.

- Pagos con Stripe o Lemon Squeezy en USD. Compra en un clic con link de pago.
- Outreach por email en inglés, corto, con muestra gratis. También LinkedIn y DMs de Instagram para tiendas.
- Primeros 5 clientes: primer entregable a mitad de precio a cambio de testimonio.
- Enviar correos en horario laboral de EE. UU.
- Listas de leads: incluir unsubscribe y cumplir CAN-SPAM; usar emails de negocio para reducir riesgo.
- Poner tope por llamada (`X-Treg-Route-Max-Cost`) para que un bucle no drene el saldo.

## Advertencias anotadas

- El margen es alto porque treg hace el trabajo por centavos y uno vende el criterio; el costo real es el tiempo en escribir la plantilla una vez y en encontrar compradores.
- Datos de treg son en gran parte públicos. Se cobra por el atajo, porque el comprador no va a correr 16 scrapers él mismo.
- Zonas grises que se mencionaron: listas de leads con consentimiento débil (GDPR/CAN-SPAM) y anuncios de IA presentados como de un creador humano. Los reportes e infoproductos quedan limpios.

## Próximos pasos

1. Generar un anuncio UGC de muestra con treg y el email de outreach en inglés para tiendas de EE. UU.
2. Armar la plantilla del reporte de visibilidad en IA y correrla sobre un negocio local real.
3. Montar la primera lista de leads (un nicho, una ciudad) y el link de pago.
4. Recargar el saldo de treg (hoy queda $0.9960) antes de hacer volumen.

## Cómo se verificó treg

```
treg                 # account, team, balance, next commands
treg balance         # $0.9960
treg catalog search "web search"
treg catalog get treg.web.search
treg call treg.web.search:free --data '{"q":"deepseek harness agent","limit":3}'
```
