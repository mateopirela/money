# Recepcionista con IA para plomería y HVAC

Contesta las llamadas que la oficina no coge, apunta el trabajo, pide cita y avisa al dueño por SMS si es urgente. Se vende en EE. UU. a $297 al mes más $299 de instalación, con 14 días de prueba y tarjeta.

**Estado (28-12-2026): construido y probado en local. No hay nada publicado, ningún cliente y ningún correo enviado.** Falta la configuración de abajo.

## Quién hace cada cosa

| Paso | Quién |
|---|---|
| Encontrar empresas (vacantes de recepcionista y despachador), verificar el correo y preparar su demo | Rutinas y treg |
| Escribir, revisar, enviar y contestar | Agentes redactor, revisor y respondedor, con barreras en código |
| Alta, cobro, compra del número y configuración | Automático |
| Atender llamadas | Voz de AgentLine, a través de treg. Solo entrantes: las salientes con IA están bloqueadas en código |
| Auditar llamadas, vigilar fallos y frenar | Agentes y rutinas (`operador/LEEME.md`) |
| Bajas y devolver el número | Automático |

## Lo que solo puede hacer el dueño, una vez

Los valores van en las variables del servidor, nunca en el repo ni en un chat. `.env.example` explica cada una.

**Para vender y atender**
1. **Servidor.** Proyecto en Vercel con esta carpeta como raíz y plan Pro (el reloj de cada minuto lo exige), más una base Postgres: `DATABASE_URL`. Tres secretos propios: `SECRETO_APP`, `CRON_SECRET`, `OPERADOR_TOKEN`.
2. **Dominio y Resend** para el correo a clientes: `URL_PUBLICA`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `CORREO_SERVICIO`.
3. **Stripe** con datos fiscales y banco: `STRIPE_SECRET_KEY` y un webhook (`docs/web.md`).
4. **treg:** recarga de $10 o más y `TREG_TOKEN`. Cada alta cuesta unos $5 antes del primer cobro.
5. **Claude:** `ANTHROPIC_API_KEY`, o una sesión programada de Claude Code que siga `operador/LEEME.md`.
6. **Identidad y legal:** razón social, dirección postal, `CORREO_DUENO` para el informe, y un abogado que revise las tres páginas legales y diga si hay que cobrar impuesto de ventas.

**Para salir a buscar clientes por correo**

7. **Buzón de ventas** en otro dominio, de un proveedor que acepte correo comercial en frío: `CORREO_VENTAS`, `VENTAS_SMTP_URL`, `VENTAS_IMAP_URL`. Resend lo prohíbe.
8. Encender `CORREO_FRIO_AUTORIZADO=si` y `CAPTACION_ACTIVA=si`.

Después, `npm run op -- comprobar` revisa cada servicio y dice qué falta. La línea de demostración se enciende con `npm run op -- demo on` (unos $5 el primer mes, más las llamadas).

**Lo que puede volver a necesitar al dueño:** recargar treg, disputas de Stripe, amenazas legales y claves caducadas. Llega en el informe diario.

## Desarrollo

`npm ci`, `npm test`, `npm start` (sin `DATABASE_URL` usa una base en memoria). Documentos: `docs/CONTRATO.md`, `recepcion.md`, `web.md`, `captacion.md`, `operador.md`.

## Sin comprobar todavía

- Una llamada real: exige comprar un número. Sí se comprobó, gratis, que AgentLine acepta el agente, el webhook, las habilidades y los datos.
- Un cobro real o en modo de prueba de Stripe, el envío real por Resend, la lectura IMAP contra un proveedor y el despliegue en Vercel.
- Las respuestas del modelo por la API. Las llamadas simuladas las hicieron agentes que jugaban los dos papeles.
- Los códigos de desvío de AT&T Wireless, Comcast, Spectrum y Cox: a esos clientes se les manda a su operadora.
