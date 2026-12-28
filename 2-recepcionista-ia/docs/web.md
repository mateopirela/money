# Web: sitio público, alta, cobro y panel

Páginas dibujadas en el servidor, sin JavaScript. Pruebas: `node --test tests/web.test.js`.

| Archivo | Qué hace |
|---|---|
| `plantilla.js`, `estilo.css` | Página base, campos de formulario, correo transaccional y diseño |
| `publico.js` | `/`, `/demo/:token`, `/robots.txt`, `/sitemap.xml`, `/estilo.css` |
| `alta.js`, `perfil.js`, `oferta.js` | `/start`, datos del negocio y condiciones que se aceptan |
| `stripe.js` | Pago, webhook, bajas, portal y rutina de cobro |
| `panel.js`, `seguridad.js` | Panel, enlaces de acceso, sesiones, CSRF y límites |
| `legal.js` | `/terms`, `/privacy`, `/ai-disclosure` |
| `vecinos.js` | Única puerta a recepcion y captacion; las pruebas sustituyen sus funciones |

## Cobro
- Checkout abre una suscripción con tarjeta obligatoria y 14 días de prueba. El precio va en la petición: no hay que crear productos en Stripe. Cada cliente conserva el precio que aceptó mientras no se dé de baja.
- **Instalación al acabar la prueba.** Una partida única en Checkout se cobra en la primera factura, o sea el primer día ([Checkout](https://docs.stripe.com/api/checkout/sessions/create)). Por eso, tras el alta se crea una partida pendiente atada a la suscripción, que entra en su siguiente factura ([facturas](https://docs.stripe.com/billing/invoices/subscription)).
- **Al cancelar en prueba se borra esa partida.** Si no, Stripe podría cobrarla en la factura final ([bajas](https://docs.stripe.com/billing/subscriptions/cancel)). Por lo mismo, el portal de Stripe se crea desde el código y solo permite tarjeta y facturas: la baja va siempre por nuestro panel.
- El webhook no se fía del orden: ante cualquier evento lee la suscripción actual y ajusta el estado. Los eventos repetidos se descartan. Si Stripe no responde, devuelve 500 hasta cinco veces y sigue la rutina. Un fallo al crear la línea nunca devuelve error a Stripe.

| Stripe | Cliente |
|---|---|
| `trialing` | `prueba` |
| `active` | `activo` |
| `past_due` | `activo` durante 7 días; después `pausado` y se libera el número |
| `unpaid`, `paused` | `pausado` |
| `canceled`, o 30 días de impago | `cancelado` |

- Baja: en prueba o con impago es inmediata; pagada, al final del mes. Si Stripe está caído, queda pedida y la rutina la termina.
- Quien vuelve tras una baja paga ese día, sin otra prueba.

## Rutinas
- `reconciliar-stripe` (cada hora): eventos atascados, bajas pendientes, pagos sin aviso, impagos, aviso de fin de prueba 7 días antes, un recordatorio de alta a medias y el recordatorio anual. Compara a cada cliente con Stripe una vez al día.
- `limpiar-sesiones` (diaria): accesos caducados y altas sin pagar de más de 30 días.

## Normas tenidas en cuenta (consultadas el 28-12-2026)
- ROSCA sigue vigente: condiciones claras antes de pedir la tarjeta, consentimiento expreso y baja sencilla. La norma de la FTC "click to cancel" fue anulada y en 2026 se reabrió su tramitación ([resumen](https://www.jonesday.com/en/insights/2026/05/ftc-revives-clicktocancel-rule-new-risks-for-subscription-businesses)).
- California: consentimiento aparte, guardar la prueba 3 años, baja en línea, recordatorio anual y aviso de subida de precio 7 a 30 días antes ([resumen](https://www.cooley.com/news/insight/2025/2025-06-04-california-automatic-renewal-law-amendments-take-effect-on-july-1-2025)). Protege a consumidores; se aplica aquí por prudencia.
- El texto aceptado se guarda literal, con fecha, en `consentimientos`.
- **Un abogado debe revisar las tres páginas legales**, sobre todo responsabilidad, ley aplicable y transcripción de llamadas. También falta decidir si el servicio lleva impuesto de ventas en algún estado: hoy no se cobra.

## Configurar Stripe (una vez)
1. `STRIPE_SECRET_KEY` en el entorno.
2. Webhook a `URL_PUBLICA/webhooks/stripe`, versión `2025-03-31.basil`, y su secreto en `STRIPE_WEBHOOK_SECRET`. Eventos: `checkout.session.completed`, `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`, `.trial_will_end`, `invoice.paid`, `invoice.payment_failed`, `charge.dispute.created`.
3. En reintentos de cobro, elegir que la suscripción siga `past_due` o se cancele al agotarlos.

Las disputas aparecen como alerta crítica del operador; la respuesta se envía desde Stripe.
