# Puesta en marcha

Todo esto se hace una vez. Después funcionan solos los agentes. Las variables están en [.env.example](../.env.example).

1. **Servidor.** Cualquiera que ejecute un Dockerfile con un disco permanente en `/data`. Una sola instancia: la base es SQLite. Poner `NODE_ENV=production`, `BASE_URL`, `ENCRYPTION_KEY` y `TRUSTED_PROXIES`. El plan gratuito de Vercel no sirve: no admite uso comercial ni un proceso continuo.
2. **treg.** Crear un token de equipo, recargar y poner `TREG_TOKEN`.
3. **Stripe.** Poner `STRIPE_SECRET_KEY`, ejecutar `npm run doctor -- --stripe-webhook` y guardar el secreto que imprime. Activar el portal de clientes. Empezar en modo de prueba y pagar un informe con una tarjeta de prueba.
4. **Correo.** Un dominio aparte con SPF, DKIM y DMARC, y un buzón con SMTP e IMAP. Si no es de Gmail, poner también `MAIL_AUTH_SERVER`. Sin él, quien pida por correo una devolución o una cancelación recibe el enlace a su cuenta, donde se hace con un botón.
5. **Datos legales.** `SENDER_NAME` y `POSTAL_ADDRESS`. Sin ellos no sale ningún correo comercial.
6. **Comprobar.** `npm run doctor` tiene que terminar en «Todo listo» o señalar solo lo opcional.
7. **Encender la captación.** `OUTREACH_ENABLED=true`. Para pararla, `false` y reiniciar.

## Costes medidos el 28 de diciembre de 2026

- Respuesta de ChatGPT, $0.002; de Gemini, $0.0016. Informe completo: unos $0.36. Ciudad: unos $0.11.
- Contacto encontrado y comprobado: entre $0.001 y $0.006 en dos clínicas reales.

## Si algo falla

El vigilante escribe a `OWNER_EMAIL`. Hay copias diarias de la base en `/data/copias`; para volver a una, parar el proceso y sustituir `/data/app.sqlite`.
Una disputa de cobro sí necesita respuesta en Stripe: es lo único que los agentes no resuelven.
