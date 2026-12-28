# Sistema de diseño

Cinco marcas distintas con las mismas medidas. Cada marca elige su color, su letra, su escena y cuánto redondea las esquinas. Todo lo demás es común, para que quien aprende a usar una página sepa usar las otras.

## Las reglas

**Cada borde dice algo.** Una línea fina (`--linea`, 1 px) separa. Un trazo grueso (`--trazo`, 2 px) se puede pulsar, rellenar o está elegido. El anillo de foco (`--foco`) mide 3 px. Un borde que solo decora, sobra.

**Lo que se pulsa parece que se pulsa.** Los botones y los campos miden lo mismo de alto (`--control`, 56 px; `--control-s`, 44 px en la cabecera y en acciones menores), así que caben en una misma línea y en un dedo.

**La cercanía explica.** Una etiqueta va a 8 px de su campo y a 24 px del anterior. El espacio sale siempre de la escala 4, 8, 12, 16, 24, 32, 48, 64, 96 y 128 (`--e4` a `--e128`; `--e2` es solo para ajustes ópticos).

**No hay que buscar.** El logo está arriba a la izquierda y la acción principal arriba a la derecha, en las cinco, también en el móvil. El contenido empieza bajo el logo y termina bajo el botón: 1280 px como mucho, con 48 px de margen lateral en ordenador y 16 px en móvil (`--lado`). Lo que no cabe en la cabecera del móvil está en el pie.

**Una acción, un nombre.** El mismo destino se llama igual en la cabecera, en el texto y en el botón final. «Pricing» es siempre «Pricing».

**Las secciones respiran igual.** 128 px arriba y abajo en ordenador, 64 px en móvil (`--seccion`). El cambio de ordenador a móvil es a 900 px.

**Ocho tamaños de letra.** De `--t1` a `--t8`: notas 14, botones y campos 16, texto 18, entradas y preguntas 21, subtítulos 28, títulos menores 40, secciones 64 y portada 104. En móvil bajan solos. Una portada puede encoger el suyo para caber en una línea, con `min(var(--t8), …)`, pero nunca agrandarlo.

**Cada marca, su letra.** Instrument Sans, Barlow, Archivo ancha, Schibsted Grotesk y Gabarito, en ese orden. Ninguna se repite.

**Abrir y cerrar se ve igual.** Todo lo que se despliega lleva a la derecha un signo más, que pasa a menos al abrirse, con el trazo de lo que se pulsa. El dibujo va en `medidas.css`; cada hoja solo deja sitio con el relleno derecho.

**Cada nombre lleva su símbolo.** Va a la izquierda del nombre, a 12 px.

## Cómo se usa

- `medidas.css` es la única fuente. Cada producto se despliega solo, así que lleva una copia dentro de su hoja.
- `node diseno/aplicar.mjs` copia las medidas en las cinco hojas.
- `node diseno/revisar.mjs` falla, y dice la línea, si alguna hoja usa un margen, un relleno, un borde o una esquina que no sale del sistema.
- Las esquinas de cada marca van justo debajo del bloque: `--radio` para controles, `--radio-l` para superficies y `--radio-b` para botones.

La letra y los iconos cambian la personalidad de cada marca: se deciden con Mateo antes de tocarlos.
