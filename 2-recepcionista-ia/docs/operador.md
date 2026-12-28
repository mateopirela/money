# Operador

Lo que mantiene el negocio en marcha sin personas en los pasos. Código en `src/operador/`, guías para agentes en `operador/`.

## Piezas

- **Reloj.** `/cron/tick` (Bearer `CRON_SECRET`) ejecuta las rutinas que tocan. Responde solo con números, sin datos personales.
- **Vigilar** (5 min): clientes sin línea, avisos urgentes sin entregar, rutinas atrasadas, tareas que fallan, webhooks sin procesar, saldo de treg, gasto raro, hallazgos de otros módulos y líneas mudas. Una alerta por problema; se cierra sola.
- **Informe diario** a `CORREO_DUENO`: desde las 8 de la mañana (ajuste `zona_informe`, por defecto `America/Bogota`), uno al día como mucho, solo resultados y lo que solo el dueño puede hacer. Si no pasó nada, nada. Los lunes, resumen.
- **Retención** (diaria): transcripciones y tareas a los 180 días (ajuste `dias_retencion_transcripciones`), webhooks procesados a los 30.
- **Salud.** `/salud` dice en público `ok` sí o no. Con Bearer `OPERADOR_TOKEN`, el detalle.

## Frenos

`freno_altas` (no se vende), `freno_captacion` (no se escribe a nadie), `freno_general` (las dos cosas y no se compran líneas). La alarma suelta solo los que puso ella. Si el saldo de treg no cubre 7 días de renovaciones y minutos más un alta ($5), pone `freno_altas`. Los costes se corrigen con los ajustes `coste_numero_usd` (3) y `coste_minuto_usd` (0.12).

## Tareas con criterio

Con `ANTHROPIC_API_KEY` las resuelve la app. Sin ella, una sesión programada de Claude Code sigue `operador/LEEME.md` (trae el texto para pegar). Pueden convivir: cada tarea se reserva.

## Órdenes

`npm run op -- ayuda`. Antes de abrir: `npm run op -- comprobar`, que revisa cada servicio con una consulta gratis. Necesitan las variables en el entorno (`node --env-file=.env src/operador/cli.js ...` en local). Cada escritura queda en `auditoria_operador`.

`npm run op -- simular todos` evalúa a la recepcionista con 16 llamadas inventadas, contra el prompt, las habilidades y la firma reales. Cuesta dinero con la API (tope `--tope`, $2); gratis con `--modo archivos` o `--modo stdin`.

## Vercel

`vercel.json` manda todo a `api/index.js`, migra la base al desplegar y llama a `/cron/tick` cada minuto. Vercel envía `CRON_SECRET` como `Authorization: Bearer`. **Cada minuto exige el plan Pro**: en Hobby el mínimo es 15 minutos, con hasta 15 de retraso, y ese plan no permite uso comercial.

Límites y configuración: https://vercel.com/docs/schedules/limits · https://vercel.com/docs/schedules/configuration

## Reloj de repuesto

Si el de Vercel no sirve, guarda esto como `.github/workflows/reloj.yml` y crea los secretos `URL_PUBLICA` y `CRON_SECRET`. GitHub no garantiza la hora y su mínimo son 5 minutos. No importa que coincidan los dos: las rutinas se bloquean.

```yaml
name: reloj
on:
  schedule: [{ cron: '*/5 * * * *' }]
  workflow_dispatch:
permissions: {}
jobs:
  tick:
    runs-on: ubuntu-latest
    timeout-minutes: 6
    steps:
      - run: curl --fail --silent --show-error --max-time 300 -H "Authorization: Bearer $CRON_SECRET" "$URL_PUBLICA/cron/tick"
        env: { URL_PUBLICA: '${{ secrets.URL_PUBLICA }}', CRON_SECRET: '${{ secrets.CRON_SECRET }}' }
```
