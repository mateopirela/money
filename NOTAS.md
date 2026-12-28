# Notas de treg

## Qué hay en esta carpeta

- `treg-dashboard/`: el panel local. Se abre con `cd treg-dashboard && npm start`, en http://localhost:4848
- `pruebas/`: la búsqueda de TikTok y la imagen que generamos para probar

## Configuración

- CLI: `~/.local/bin/treg` (1.4.0), con la sesión iniciada en el equipo `my-team-yifi2r`
- La skill de treg está en Claude Code, Cursor, Codex y Windsurf. El servidor MCP está en los tres primeros.
- El token no está en esta carpeta. Lo guarda el CLI en su propia configuración.
- Comandos útiles: `treg balance`, `treg catalog search "lo que necesito"`, `treg catalog get <id>`, `treg call <id>`

## Precios de imágenes (28 de diciembre de 2026)

| Modelo | Precio por imagen |
|---|---|
| FLUX schnell | $0.003-$0.012 |
| MiniMax image-01 | $0.0035-$0.0315 |
| Nano Banana Pro (reapi) | $0.03-$0.034 |
| GPT Image 2 (reapi) | $0.03-$0.081 |

## Ideas

1. Recepcionista con IA para negocios que no contestan. Buscar en Yelp reseñas que digan que nadie contesta el teléfono, montar una demo con número propio y mandársela al dueño por email. Es la que haría primero.
2. Productos a partir de quejas. Juntar reseñas de 1 estrella de App Store, Google Play y G2, agrupar las quejas y ver cuáles tienen búsquedas en Google.
3. Tendencias de China a Latinoamérica. Ver qué formatos crecen en Douyin y Xiaohongshu, revisar si ya están en TikTok en español y rehacer los que falten.
4. Anuncios probados. Buscar anuncios de la competencia que lleven meses activos, leer las objeciones en los comentarios y generar anuncios que las respondan.
5. Vacantes como señal de compra. Si una empresa abre tres puestos de soporte, escribirle a quien dirige soporte esa misma semana.
6. Ruido contra precio. Comparar menciones de una marca en TikTok y Reddit con sus reseñas de Amazon y su acción, y probar si las menciones se adelantan.
7. Páginas de prueba. Elegir cada noche una búsqueda que sube, buscar un dominio libre, publicar una página y construir solo lo que reciba registros.
8. Radio personal. Un episodio de 3 minutos cada mañana con Hacker News, tus acciones, los videos de tu nicho y el clima.

## Siguiente paso

Para la idea 1: elegir ciudad y tipo de negocio, cotizar y buscar 10 con quejas de llamadas sin contestar.
