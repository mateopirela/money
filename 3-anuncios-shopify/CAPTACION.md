# Captación: cómo consigue clientes el producto

Tres canales, en este orden. Los dos primeros están siempre encendidos y nadie tiene que escribir ni contestar para que funcionen. El tercero está construido y **apagado**.

| Canal | Qué hace | Estado |
|---|---|---|
| A. Entrante | Informes con datos reales por nicho (`/ideas`) que llevan a los 2 anuncios gratis | Encendido |
| B. Socios | Freelancers y agencias se apuntan en `/partners` y cobran el 20 % durante 6 meses | Se abre cuando hay correo (Resend) configurado |
| C. Correo uno a uno | Busca tiendas con un problema concreto, les hace la muestra y les escribe | Apagado hasta que se configure a propósito |

Ningún canal ha traído todavía un cliente. Los topes y reglas de abajo son decisiones de partida, no resultados.

## A. Informes por nicho

- Hay 10 nichos, no cientos. Cada página cuenta cuántos anuncios son imagen o vídeo, cómo empiezan, cuánto llevan activos y cuántos mencionan oferta o garantía. No aparece ninguna marca, texto ni imagen ajena.
- Solo se publica con 30 anuncios o más de al menos 12 anunciantes, con un máximo de 3 por anunciante. La página enseña fecha, muestra, método y límites.
- Se refresca un nicho al día como mucho, y cada uno cada 28 días. A los 75 días sin datos nuevos la página se retira sola.
- Coste: 4 búsquedas por nicho, unos $0.006. Los 10 nichos salen por unos $0.06 al mes.
- Hay índice, RSS (`/ideas/feed.xml`), JSON-LD y entradas en el sitemap. Aparecer en Google tarda semanas o meses y no está garantizado.

## B. Socios

- Alta en `/partners`. El enlace se activa cuando la persona abre el correo que acaba de pedir.
- Comisión: 20 % de lo que paga la tienda, ya descontadas devoluciones, durante 6 meses desde su primer pago. Pasa a ser exigible a los 30 días. Una devolución posterior deja saldo negativo.
- El código se guarda 30 días en el navegador de quien abrió el enlace (sin cookies). Si usa enlaces de dos socios, cuenta el último.
- No cuentan las ventas de la propia tienda, del mismo correo ni del mismo dominio de empresa.
- Los términos obligan a decir, junto al enlace, que se cobra comisión. La FTC avisa de que "affiliate link" a secas puede no entenderse, y espera que la empresa vigile razonablemente a su red. Para cerrar una cuenta: `cli.mjs block <socio>`.
- **Pagar no está automatizado**, porque es mover dinero. `cli.mjs payouts` lista lo que se debe y `cli.mjs paid <socio> <centavos> <referencia>` anota el pago hecho. Antes de pagar hay que revisar si hace falta formulario fiscal.

## C. Correo uno a uno

### Antes de encenderlo
Que sea legal en EE. UU. no significa que a los proveedores les guste:

- CAN-SPAM permite escribir sin permiso previo si se cumplen sus reglas. También se aplica entre empresas, y la multa llega a $53,088 por correo.
- Las pautas de Gmail piden escribir solo a quien lo pidió. Un correo en frío puede acabar en spam o costar la cuenta, aunque sea legal. Usa un dominio distinto del que entrega los pedidos.
- Resend prohíbe el contacto en frío. Por eso este canal usa un buzón propio por SMTP, y el código rechaza Resend, SendGrid, Mailgun y similares.
- Los términos de treg (§07) prohíben el spam y el correo masivo no solicitado. De ahí el tope diario, la muestra previa y el texto basado en datos de cada tienda. Si treg lo considerase spam, se apaga.

### Qué hace
1. Busca en la biblioteca de anuncios de Meta tiendas con anuncios activos desde hace 60 días o más.
2. Comprueba gratis que sea Shopify, venda en dólares en EE. UU. y no sea ni enorme ni diminuta (entre 300 y 150,000 seguidores).
3. Busca una dirección de empresa (`hello@`, `info@`, `support@`...) publicada en su propia web y de su propio dominio. Respeta `robots.txt`, descarta la tienda si pide que no le envíen propuestas y no descifra direcciones ocultas.
4. Lee sus reseñas y el texto de sus anuncios. Sigue solo si una duda se repite en 3 reseñas o más, ningún anuncio la toca y la tienda ya tiene la respuesta.
5. Verifica la dirección. Solo vale `valid`.
6. Hace la muestra **antes** de escribir, en un enlace privado.
7. Escribe un correo con la cita, el recuento y la respuesta de esa tienda. Como mucho manda otro, pasados 5 días.

### Qué impide que salga un correo
`policy.mjs` es la única salida. Vuelve a comprobar todo en el momento de enviar y guarda el motivo de cada decisión.

- Falta configuración, no hay muestra o la dirección no está verificada.
- Está fuera de horario (12:00 a 17:00 del Este, lunes a viernes, sin festivos federales, que se calculan para cualquier año).
- Se llegó al tope: 2 al día la primera semana, luego 3 y luego 5. `OUTREACH_DAILY_MAX` puede subirlo hasta 15.
- Ya se escribió a otra persona de la tienda, hace menos de 48 h del último correo o ya hubo un segundo.
- La tienda o la dirección pidieron no recibir más, o ya son clientes. Se compara el dominio registrado, así que `shop.marca.com`, `marca.com` y su dirección `*.myshopify.com` cuentan como la misma tienda.
- El texto se parece más de un 50 % a otro reciente (sin contar el pie legal).
- Falta la dirección postal, el aviso de que es publicidad o el enlace de baja.
- **No se han leído las respuestas en las últimas 24 h.** Sin eso no sabríamos si alguien pidió parar, así que no se escribe a nadie, ni el primer correo ni el segundo.

También vale contestar. Se entiende "stop", "not interested", "leave us alone" y similares, aunque el correo venga codificado o marcado como respuesta automática. Un "no" corto y ambiguo cuenta como baja.

La baja funciona con el botón de Gmail o con una página de un solo botón, y cubre todo el dominio de la tienda.

### Para encenderlo
```
OUTREACH_ENABLED=true
OUTREACH_SMTP_URL=smtps://usuario%40dominio.com:clave@servidor   # TLS directo, puerto 465
OUTREACH_IMAP_URL=imaps://usuario%40dominio.com:clave@servidor   # para leer respuestas y rebotes
OUTREACH_FROM=usuario@dominio.com                                # mismo dominio que el buzón
BUSINESS_NAME=   POSTAL_ADDRESS=   PUBLIC_URL=https://...   APP_SECRET=   # 32 caracteres o más
```
El dominio necesita SPF y DKIM. La lectura del buzón es de solo lectura y mira únicamente mensajes de las tiendas contactadas y avisos de rebote. Si las respuestas las lee otro sistema, puede avisar con `POST /growth/inbound` firmado (`reply`, `optout`, `bounce`, `complaint` o `heartbeat`).

## Reglas automáticas

| Si pasa esto | El sistema hace esto |
|---|---|
| Una queja de spam | Para el correo hasta `cli.mjs resume` |
| 60 tiendas contactadas y menos de 2 pagos | Para el correo hasta `resume` |
| Más del 5 % pide la baja (mínimo 2) | Para el correo hasta `resume` |
| Más del 3 % rebota | Pausa de 7 días. La segunda vez, para hasta `resume` |
| 3 fallos seguidos del servidor de correo | Pausa de 1 día |
| Menos de 2 tiendas válidas en las últimas 25 de un nicho | Ese nicho descansa 60 días |
| 21 días sin respuesta | La tienda pasa a perdida. A los 180 días se borran sus datos de contacto |
| Muestra de un informe demasiado pequeña | No se publica y sigue el informe anterior |
| Captación gasta $0.03 de treg en un día | No busca más hasta mañana |

## Órdenes
`node src/growth/cli.mjs` sin nada más enseña la lista. Las principales: `status` (embudo por canal), `find <nicho>` (busca, no contacta) y `preview <id>` (el correo exacto y por qué saldría o no).

## Lo que falta para que no haga falta nadie
- **Contestar a quien responde.** El sistema detecta la respuesta, deja de escribir y la enseña en `status` como `waitingForAnswer`, pero no contesta. La tienda puede comprar sola desde su página de muestra.
- **Pagar a los socios**, por lo dicho arriba.
- La carpeta de spam del buzón no se lee.

## Lo que no se ha construido, y por qué
- **Mensajes automáticos por Instagram.** La API de Meta está hecha para contestar a quien escribió antes, normalmente dentro de 24 horas.
- **Rellenar formularios de contacto en masa.** Es correo no solicitado por otra puerta, sin baja posible.
- **Publicar solo en foros y comunidades.** Suele ir contra sus normas y quema la marca.
- **Cuentas o reseñas falsas.** Es engañoso e ilegal.
- **Correo masivo o listas compradas.** Lo prohíben treg, Gmail y Resend.

## Fuentes (consultadas el 28 de diciembre de 2026)
- [FTC: guía de CAN-SPAM](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) y [texto de la ley](https://www.ftc.gov/sites/default/files/documents/cases/2007/11/canspam.pdf). La sección 5(b)(1) agrava recoger direcciones automáticamente en webs que avisan de que no las ceden.
- [Gmail: requisitos para remitentes](https://support.google.com/mail/answer/81126?hl=en): quejas por debajo del 0.3 %, SPF o DKIM y subir el volumen poco a poco.
- [Resend: uso aceptable](https://resend.com/legal/acceptable-use)
- [Meta: política de mensajería](https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy.md)
- [FTC: preguntas sobre recomendaciones pagadas](https://www.ftc.gov/business-guidance/resources/ftcs-endorsement-guides-what-people-are-asking)
- [treg: términos, §07](https://treg.to/terms)

Esto resume las reglas para operar el producto; no es asesoría legal.
