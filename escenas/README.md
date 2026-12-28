# Escenas

Los mundos en 3D que abren las cinco webs. Están programados con three.js: no hay video ni imágenes de pago.

- `kit.js`: piezas de maqueta (cajas, tejados, árboles, coches) que se funden en una sola malla.
- `motor.js`: lleva la cámara de un capítulo al siguiente con el scroll normal de la página, coloca los rótulos y baja la calidad si el equipo va lento. Con «reducir movimiento» salta de capítulo a capítulo; sin WebGL queda la imagen fija.
- Un archivo por web: `visibilidad.js`, `noche.js`, `anuncios.js`, `senales.js`, `rivales.js`.

Tras cambiar algo:

```sh
npm ci
npm run build                     # deja cada scene.js en su producto; esos archivos sí se suben
node foto.mjs <url> <carpeta> <nombre>   # rehace la imagen fija con la web abierta en local
```
