# 5. Vigilancia de competidores

Cada lunes, un correo a tiendas Shopify de EE. UU. con lo que cambió en hasta cinco competidores (precios, productos, anuncios y quejas) y qué hacer. $199 al mes, o $149 para clientes del producto 3. "Rival Monday" es un nombre provisional (`BRAND_NAME`); falta comprobar marca y dominio.

**Estado:** construido y probado en local con datos reales de treg. No está publicado y no tiene clientes. Stripe, Resend, Supabase, Vercel y la API de Claude solo se han probado con dobles.

## Cómo funciona sin nadie

1. **Llegan** por la consulta gratis (`/free-check`), los informes públicos por nicho (`/reports`), el enlace del producto 3 o el de un socio.
2. **Prueban** con dos informes gratis y sin tarjeta.
3. **Pagan** en Stripe desde el correo de fin de prueba.
4. **Se atienden solos:** cambian rivales, cancelan o piden la devolución en su página; los correos los contesta el soporte automático.
5. **Vigila** un agente operador diario, que abre pull requests cuando algo falla.

## Coste

Medido el 28 de diciembre de 2026: $0.0078 por rival y semana con todas las fuentes. Cinco rivales más la tienda propia son unos $0.04 por semana, menos de $0.20 al mes por cliente.

## Usarlo

```bash
npm ci
npm test
npm start                     # web local en http://localhost:8787 (necesita APP_SECRET para las altas)
npm run -s cli -- preflight   # qué falta y qué deja apagado
npm run -s cli -- demo --store nativepet.com --rivals zestypaws.com --out informe.html --max-usd 0.05
```

## Lo que solo puede hacer el dueño (una vez)

1. Publicarlo: proyecto de Vercel con esta carpeta como raíz, dominio propio y las variables de `.env.example`.
2. Supabase: ejecutar `docs/schema.sql`.
3. treg: un token de equipo y saldo.
4. Stripe: precios de $199 y $149, webhook y cancelar la suscripción al agotar reintentos.
5. Resend: dominio verificado, recepción activada y webhook. Además, una dirección postal real, que exige la ley de EE. UU.
6. Leer y aprobar `/terms` y `/privacy`, incluida la devolución automática en 7 días.
7. Nada con el contacto en frío: está apagado y no puede enviar, porque Resend lo prohíbe. Si lo quieres, hay que conectar antes otro proveedor.
8. Crear la rutina diaria con `agents/operador.md`.

El detalle de cada paso está en [docs/OPERACION.md](docs/OPERACION.md). Además: [captación](docs/CAPTACION.md) y [contratos entre módulos](docs/CONTRATOS.md).

## Límites

- Precios y existencias solo de tiendas Shopify con catálogo público; de las demás, anuncios y reseñas.
- Se leen como máximo 30 anuncios de Meta y 40 de Google por marca.
- Los reembolsos fuera de la política, los mensajes legales y las recargas de treg avisan al dueño.
