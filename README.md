# Glaciaciones y órbita

Página web interactiva con los casquetes de hielo, los glaciares de montaña y la órbita de la Tierra de hace
798.000 años a hoy, comparados con datos de paleoclima: insolación, nivel del mar, temperatura de la Antártida,
CO₂ y δ¹⁸O de Groenlandia.

Funciona sin servidor propio: son archivos estáticos que se pueden publicar tal cual en GitHub Pages.

## Vistas

- **Polos y Europa**: hemisferio norte, Europa (frente escandinavo, Alpes y Pirineos) y hemisferio sur.
- **Mapamundi**: casquetes y glaciares de montaña de todo el mundo.
- **Zonas**: hasta tres zonas elegidas en un mapamundi o en una tabla. La tabla dice desde cuándo hay datos y de qué
  tipo son (casquetes, simulación o geología).

Para cada edad se ven:
- la órbita y la inclinación del eje;
- una tabla con los valores del momento;
- las curvas con un cursor.

Se puede reproducir, mover la barra de tiempo y encender o apagar las capas.

La dirección de la página guarda la vista, las zonas y la edad (por ejemplo `#vista=zonas&zonas=iberia,alpes,pirineos&t=21`).
Así se puede enlazar un momento concreto.

## Archivos

| Archivo | Qué es |
| --- | --- |
| `index.html`, `estilo.css`, `app.js` | La página |
| `datos/global.json` | Edades, nivel del mar, órbita, textos, curvas y tabla de zonas |
| `datos/hielo_mundo.gz` | Casquetes en la malla mundial de 0,5°, en grupos de 24 fotogramas |
| `datos/paneles/*.json`, `*.gz` | Relieve, geología, glaciares simulados y textos de cada mapa |
| `datos/creditos.json` | Fuentes, citas y licencias |
| `.nojekyll` | Para que GitHub Pages sirva los archivos tal cual |

## Cómo se actualiza

Los datos los genera el programa del proyecto en Python, que no se publica aquí:

```
...\04 Estudios paleoclimáticos\Python\Casquetes y órbita\casquetes_orbita_exportar_web.py
```

El programa lee los datos procesados de la versión completa y escribe la carpeta `datos/`. Tarda unos 15 minutos.
Para publicar los cambios basta con hacer commit y push.

La versión completa tiene 24 zonas. Aquí se publican 15: se quedan fuera las de glaciares muy pequeños o con poco hielo
(África oriental, Sierra Nevada de Granada, Altái y Siberia oriental). Su hielo sí se ve en el mapamundi.

## Probarla en el ordenador

Abrir `index.html` con doble clic no funciona, porque el navegador no deja leer los datos desde el disco. Hace falta
un servidor local:

```
python -m http.server 8000
```

Después se abre http://localhost:8000. En Windows, `glaciaciones_orbita_ver_local.bat` hace las dos cosas.

## Requisitos del navegador

Hace falta un navegador actual: Chrome o Edge 80 o posterior, Firefox 113 o posterior, o Safari 16.4 o posterior.
La página descomprime los datos con `DecompressionStream`.

## Fuentes

En la propia página, en «Cómo se ha hecho, fuentes y licencias», están las citas y las licencias de cada conjunto de datos.
Las principales son:
- **Casquetes**: PaleoMIST, GLAC-1D, ICE-6G_C y Ganopolski y Calov (Krapp et al.).
- **Antártida**: PISM (Chandler et al.).
- **Alpes**: Seguinot et al.
- **Glaciares de montaña**: Barndon et al.
- **Geología**: GLACIMONTIS y Batchelor et al.
- **Relieve**: ETOPO1 y SRTM15+.
- **Órbita**: Laskar et al.
- **Nivel del mar**: Spratt y Lisiecki.
- **EPICA y CO₂**: Bereiter et al.
- **NGRIP**.
