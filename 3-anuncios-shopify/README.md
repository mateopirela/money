# 3. Anuncios de imagen para tiendas Shopify

La tienda da su URL. El sistema lee sus reseñas, su web y los anuncios de Meta de sus competidores, y entrega imágenes listas para publicar con la fuente de cada frase al lado. Oferta: 2 gratis, 10 por $149, 20 al mes por $399.

Un solo proceso hace todo: web, cobro, producción, entrega, reembolsos y captación. No hay ningún paso diario para una persona.

| Documento | Para qué |
|---|---|
| [ARQUITECTURA.md](ARQUITECTURA.md) | Módulos y contratos |
| [CAPTACION.md](CAPTACION.md) | Cómo consigue clientes y qué límites tiene |
| [AGENTS.md](AGENTS.md) | Qué hace un agente que lo vigila |

## Probarlo sin cuentas
```
npm ci
npm test
npm run demo                      # tienda ficticia, sin red, cobros ni correos
MAIL_DRY_RUN=true npm start       # http://localhost:8080
node src/research/cli.mjs <tienda>  # lee una tienda real; gasta como mucho unos $0.003 de treg
```

## Quién hace cada paso
| Antes, a mano | Ahora |
|---|---|
| Elegir la objeción y escribir | Reglas que solo usan frases literales; con clave de Claude, Claude elige entre ellas |
| Revisar que sea verdad | Control de respaldo literal, reglas de contenido y revisión de Claude. Lo que no pasa se descarta |
| Mirar el diseño | Medición en el navegador: texto cortado, contraste, tamaño, zona segura |
| Entregar menos de lo vendido | Prueba con otros productos de la tienda y, si faltan, devuelve la parte proporcional |
| Cambios | Una revisión gratis, automática |
| Escribir a tiendas | Informes por nicho y socios. Correo 1 a 1 construido y apagado |

## Ponerlo en marcha: lo que solo puede hacer el dueño, una vez
1. **Alojamiento** para el `Dockerfile` con disco persistente en `/data` (por ejemplo Render, Railway o Fly) y un dominio. Hacen falta `PUBLIC_URL`, `APP_SECRET` (`openssl rand -hex 32`) y `TRUST_PROXY_HOPS=1`.
2. **treg:** token de equipo en `TREG_TOKEN` y saldo.
3. **Claude:** `ANTHROPIC_API_KEY`. En producción es obligatoria: sin el revisor no se vende ni se regala nada.
4. **Stripe:** `STRIPE_SECRET_KEY`, y un webhook a `/stripe/webhook` con los eventos de `EVENTS` en `src/shop/webhook.mjs`. Su secreto va en `STRIPE_WEBHOOK_SECRET`. Primero en modo de prueba.
5. **Resend:** dominio verificado, `RESEND_API_KEY` y `MAIL_FROM`.
6. **Identidad:** `BUSINESS_NAME` y `POSTAL_ADDRESS`, que salen en las páginas legales. Conviene que un abogado lea términos y privacidad.
7. **Opcional, correo en frío:** leer antes CAPTACION.md, sección C.

Las claves van en las variables del alojamiento, nunca en este repo, que es público. `npm run status` dice qué está encendido y qué falta.

### Sandbox de Chromium
En producción, si Chromium no puede arrancar con su sandbox no se dibuja, y ventas y muestras quedan apagadas (`status` lo enseña como `cannot_draw`). Los pedidos ya pagados esperan hasta 3 días y luego se devuelven. El servidor tiene que correr sin ser root en un equipo que permita espacios de nombres de usuario. El perfil seccomp por defecto de Docker suele bloquearlos: conviene un alojamiento con máquinas virtuales propias, o un perfil seccomp que los permita. Con `despliegue/seccomp-chromium.json` arranca y dibuja en Docker (comprobado el 28-12-2026); falta verlo en el servidor real.

## Sin comprobar
- Stripe, Resend, la API de Claude, SMTP e IMAP se probaron con simulaciones, no con cuentas reales.
- Nadie ha pagado todavía. No hay datos de si estos anuncios venden.

## Límites conocidos
- Tiendas con otra app de reseñas (por ejemplo Junip) o que bloquean robots: se pide un CSV.
- Marcas de salud, belleza o suplementos: muchas reseñas no se pueden usar en un anuncio, así que salen menos piezas y se devuelve la diferencia.
- Las frases son literales, con las erratas de quien escribió.
- Lo que ponga dentro de la foto del producto no se revisa.
- Quedan para una persona: disputas en Stripe, reembolsos que el banco rechaza dos veces, pagos a socios y respuestas al correo en frío. `status` avisa de todos.
