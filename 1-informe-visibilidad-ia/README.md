# 1. Informe de visibilidad en IA

Preguntamos muchas veces a ChatGPT y a Gemini lo que preguntaría un cliente. El negocio ve en qué porcentaje de respuestas
aparece, a quién nombran en su lugar y qué corregir. Primer mercado: clínicas de implantes dentales en Tampa.

| Oferta | Precio | Qué incluye |
|---|---|---|
| Comprobación gratis | $0 | Una medición pequeña |
| Informe | $149 | 200 respuestas, competidores, revisión de la web y arreglos listos para copiar |
| Plan mensual | $399 | Informe cada mes y publicación de la página de preguntas en WordPress, con aprobación del cliente. Descuenta los $149 |
| Sin marca, para agencias | $99 | El informe con la marca de la agencia |

## Quién hace cada cosa

Un solo proceso ejecuta todos los agentes. Mateo no interviene en ningún paso.

| Agente | Cada | Qué hace |
|---|---|---|
| Campaña | 1 h | Abre ciudades en orden, busca clínicas y agencias en Google Maps y lanza la medición |
| Selección | por ciudad | Se queda con quien tiene muchas reseñas, poca presencia y un rival claro |
| Contacto | por clínica | Encuentra y comprueba el correo; solo pasa si es válido |
| Redacción y guardián | por mensaje | Escribe con las cifras de esa clínica; otro agente las recalcula y rechaza lo que no cuadre |
| Envío | 5 min | Martes a jueves en horario local; 3 al día la primera semana, 6 la segunda, luego el tope |
| Buzón | 3 min | Contesta preguntas, envía la muestra, tramita bajas, rebotes, cancelaciones y devoluciones |
| Entrega | por pago | Mide, revisa la web, crea el informe y lo envía; si no puede, devuelve el dinero |
| Vigilante | 15 min | Avisa por correo de quejas, disputas, saldo bajo o fallos; hace copias de la base |

La captación y sus reglas están en [docs/CAPTACION.md](docs/CAPTACION.md), la puesta en marcha en
[docs/PUESTA-EN-MARCHA.md](docs/PUESTA-EN-MARCHA.md) y el diseño en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Probarlo sin gastar

Hace falta Node 22.13 o superior.

```bash
npm install
npm run demo    # web, informe y cuenta con datos inventados
npm test        # incluye el recorrido completo, de ciudad vacía a cliente atendido
npm run doctor  # qué falta configurar; no envía ni cobra
npm run agents  # estado de los agentes y del embudo
```
