# Captación sin intervención humana

Agentes buscan empresas con una señal pública, escriben, revisan, envían, contestan y aprenden. El código pone los límites; ningún modelo puede saltarlos.

## Antes de encender (una vez)

**Resend no sirve para vender en frío**: su [política](https://resend.com/legal/acceptable-use) prohíbe "cold outreach, purchased lists, or scraped contact data". Resend queda solo para los clientes. La captación usa un buzón propio (`src/nucleo/buzon.js`: SMTP para enviar, IMAP para leer respuestas y rebotes). No sale nada, ni se compran datos, hasta que:
1. Exista un buzón en un dominio aparte, con SPF, DKIM y DMARC, de un proveedor que acepte correo comercial individual en frío. Google Workspace prohíbe el [correo masivo no solicitado](https://workspace.google.com/terms/use_policy.html) y no define "masivo": con 3 a 15 al día es zona gris, no un permiso.
2. Estén `CORREO_VENTAS` (nombre real o de la marca, no una persona inventada), `VENTAS_SMTP_URL`, `VENTAS_IMAP_URL`, `DIRECCION_POSTAL`, `RAZON_SOCIAL`, `URL_PUBLICA` con https, `CORREO_FRIO_AUTORIZADO=si` y `CAPTACION_ACTIVA=si`. Ningún agente puede cambiar estas variables.
3. Para el correo que escriben los clientes, el webhook `/webhooks/resend` reciba `email.complained`, `.bounced` y `.received`.

Las guías, los formularios y las respuestas a quien escribe funcionan sin esto.

## Recorrido

| Rutina | Hace | Descarta |
|---|---|---|
| `captacion-buscar` (diaria) | 2 búsquedas con `crawl4ai.jobs.search`; `hirebase.jobs.search` si aquella cae | puesto, oficio, más de 14 días, fuera de EE. UU., cadenas, selección de personal |
| `captacion-investigar` | `treg.google.serp.maps` (web, estado, categoría) y `treg.web.extract` | sin web propia, más de 5.000 reseñas, franquicia, duplicado por dominio |
| rol `calificador` | solo los dudosos | lo que no encaje |
| rol `perfilador` | `perfil_demo`; el código borra lo que no lleve una cita literal de la web | |
| `captacion-contactar` | `treg.people.search`, `.email.find`, `.email.verify` | todo lo que no sea `valid` y del dominio; un 451 suprime la empresa |
| `captacion-redactar` | rol `redactor`, guardas, rol `revisor`; 3 intentos | |
| `captacion-enviar` | guardas otra vez bajo cerrojo, reserva y envía | |

`crawl4ai.jobs.search`: pide solo puesto y lugar, 99,9 % de respuestas y $0,00015 por llamada; hirebase cuesta $0,00175 por fila. Siempre se prueba antes la ruta `:free`. El tope `TOPE_CAPTACION_MES_USD` cuenta treg (etiqueta `captacion`) y Claude (los seis roles); al llegar, no se compra más. Contestar no se corta.

## Guardas del envío (`guardas.js`)

Encendida y sin frenos; configuración completa; salud del dominio; texto idéntico al aprobado; lead en secuencia; correo y dominio no suprimidos; `valid` de menos de 30 días; no es cliente; nadie de la empresa ha contestado; 4 toques como mucho y 48 h entre ellos; lunes a viernes de 9:30 a 16:00 en su zona; cupo del día (3, 5, 8, 12, 15 según semanas con envíos, con tope `MAX_CORREOS_DIA`); contenido (asunto honesto, sin "Re:", cifras solo de los hechos, sin promesas, enlaces ni teléfonos inventados, texto plano, 25 a 130 palabras) y texto no repetido.

**Paro automático:** una queja, o más del 3 % de rebotes con al menos dos (uno solo entre pocos envíos es azar). Pone `freno_captacion`. Para volver, el operador revisa, fija `captacion_salud_desde` a la fecha actual y suelta el freno.

**Sin duplicados:** se reserva en la base, se envía y se anota. SMTP no tiene clave de idempotencia, así que solo se repite (hasta 20 h) si el servidor dejó claro que no aceptó el mensaje. Ante la duda se da por salido.

**Punto ciego:** por SMTP no llegan avisos de queja de spam. El freno por quejas depende de respuestas y rebotes; conviene mirar Google Postmaster Tools.

## Respuestas

Cualquier respuesta humana para la secuencia en el acto. Baja y amenazas legales se detectan por código, sin modelo: supresión de correo y dominio, sin contestar; las legales van a `alertas_operador`. El rol `respondedor` clasifica el resto y contesta con la hoja de hechos; si la guarda ve una cifra, promesa o enlace ajeno, no se envía y queda `escalada`. Una ausencia automática pospone 7 días o más. A clientes, el enlace de su cuenta va siempre al correo registrado.

## Ley y reglas de los buzones (consultado el 28-12-2026)

- [CAN-SPAM, guía de la FTC](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business): remitente y asunto veraces, aviso de publicidad, dirección postal, baja que funcione 30 días y se cumpla en 10 días hábiles. Sin excepción entre empresas; hasta $53.088 por correo.
- [Gmail](https://support.google.com/mail/answer/14229414?hl=en): spam por debajo del 0,1 % y nunca 0,3 %; baja en un clic RFC 8058; SPF, DKIM y DMARC. [Yahoo](https://senders.yahooinc.com/best-practices): menos del 0,3 %, bajas en 2 días.
- Aquí la baja es inmediata y no caduca. Abrir el enlace no da de baja (los antivirus abren enlaces); el botón y el POST del buzón sí.
- Llamadas de venta con voz de IA: [prohibidas sin consentimiento](https://www.fcc.gov/document/fcc-makes-ai-generated-voices-robocalls-illegal). La demostración es un número al que llama el interesado con su código.

## Canales sin correo

Siete guías en `src/captacion/guias/`, elegidas con búsquedas mensuales en EE. UU. (treg, serpstat): after hours answering service 3.600, hvac answering service 1.000, plumbing answering service 590, conditional call forwarding 390, answering service cost 260. Todas con dificultad baja salvo las de desvío. El rol `editor_seo` relee las fuentes cada mes; una versión nueva solo se publica si cada cita está en el texto leído y no aparecen cifras nuevas.

`/partners` (apagada salvo `SOCIOS_ACTIVO=si`): 20 % de la cuota del primer año para agencias. Es una página con formulario. **No hay seguimiento ni pagos automáticos**: hace falta un acuerdo firmado y pagar a mano.

## Aprender

`embudo(ctx, desde)` da los pasos por señal y el coste por contacto, respuesta y alta. `captacion-aprender`, con 60 contactos entregados: menos de 6 conversaciones → pasa a la señal `abierto_24h` (su ficha de Google dice 24 horas) y, si también falla, deja de buscar y avisa; conversaciones sin demostración → cambia la muestra (web o teléfono primero); demostraciones sin altas → solo recomienda, el precio es del dueño. Variantes A y B: sin 100 entregados en cada una y z ≥ 1,96 no hay ganadora.

## Probar

`node src/captacion/ensayo.js` recorre todo sin red e imprime los correos. Los textos son fijos: enseña el formato, no la calidad de Claude. Pruebas: `node --test tests/captacion.test.js`.
