# Lista semanal de empresas

Cada semana, empresas de EE. UU. que acaban de publicar una vacante reveladora, con el motivo, una frase para abrir la conversación y el cargo al que buscar. Se vende a agencias por $249 al mes y nicho, con 3 compradores por nicho.

Hay 5 nichos: soporte al cliente, ventas salientes, RevOps y CRM, captación de pago, y seguridad y cumplimiento.

## Quién hace qué

| Agente | Trabajo | Código |
|---|---|---|
| Explorador | Encuentra empresas nuevas que vigilar, con treg | `src/pipeline/discover.mjs` |
| Analista | Lee las vacantes públicas, puntúa y explica cada caso | `src/pipeline/analyst.mjs` |
| Editor | Rechaza datos personales, enlaces dudosos y afirmaciones sin prueba | `src/pipeline/editor.mjs` |
| Cajero | Plazas, cobro, bajas y devoluciones con Stripe | `src/commerce/` |
| Repartidor | Envía el número a cada cliente, una sola vez | `src/commerce/` |
| Captador | Página pública, muestra gratis con doble confirmación y resumen semanal | `src/growth/leads.mjs` |
| Publicador | LinkedIn y X, solo en cuentas propias y con datos agregados | `src/growth/posts.mjs` |
| Medidor | Embudo y regla de seguir, cambiar o parar | `src/growth/measure.mjs` |
| Operador | Agente de Claude semanal que revisa y corrige | `OPERADOR.md` |

Todos menos el operador corren en un turno diario (`.github/workflows/4-lista-semanal.yml`). Repetirlo no duplica nada, y un fallo del lunes se recupera el martes.

## Decisiones

- **Sin contactos personales.** Casi todos los proveedores prohíben revenderlos, y venderlos nos convertiría en «data broker» en California (unos $9,500 al año, más obligaciones de borrado). Se vende empresa, puesto y análisis.
- **Las vacantes se leen de los tableros públicos de cada empresa** (Greenhouse, Lever y Ashby), no de agregadores: ninguno permite revender sin condiciones. Esos tableros no publican una licencia ni una prohibición para quien los lee. Es la vía con menos restricciones, no un permiso. Ver `config/sources.json`.
- **Sin contacto en frío.** Los servicios de correo, LinkedIn, Reddit y treg prohíben automatizarlo.
- **Un nicho solo se vende si promedia 20 empresas por semana.** La web enseña la media real, y si no llega, ofrece lista de espera.

## Probar en local

```bash
npm test
npm run cli -- doctor        # qué falta por configurar
npm run dev                  # web local, con datos en .local/store.json
```

## Puesta en marcha

Lo recomendado es el servidor común de [`despliegue/`](../despliegue/README.md): web, turno diario y datos (SQLite, `LSE_SQLITE`) en un solo proceso, sin Supabase, Vercel ni GitHub Actions. En ese caso no pongas `LSE_ACTIVO`. Lo que sigue es la alternativa.

Solo la primera vez. Los nombres exactos de las variables están en `CONTRATO.md` y en el flujo de GitHub.

1. **Supabase:** crear el proyecto y ejecutar `db/schema.sql`.
2. **Dominio y Resend:** verificar el dominio. Hace falta una dirección postal para el pie de los correos.
3. **Stripe:** activar la cuenta. Crear un webhook a `SITE_URL/stripe/webhook`, versión `2026-12-16.endive`, con `checkout.session.completed`, `checkout.session.expired`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded` y `charge.dispute.created`. Los cobros fallidos deben acabar en cancelación. El portal debe permitir cancelar y no cambiar el correo.
4. **Web:** desplegar esta carpeta en Vercel con las mismas variables. El plan gratuito de Vercel no admite uso comercial.
5. **GitHub:** crear el entorno `lista-semanal` con los secretos y las variables, y poner la variable de repositorio `LSE_ACTIVO=si`.
6. **Primer ensayo en modo de prueba de Stripe:** compra, devolución y cancelación.
7. **Opcional:** clave de Claude para textos más variados, página de LinkedIn con acceso a su API, X y Google Ads (`npm run --silent cli -- ads > campaña.csv`, sale en pausa).
