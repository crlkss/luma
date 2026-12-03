# Luma

Luma organiza catálogos y reproduce fuentes configuradas en Windows y Android.
Este repositorio contiene el código, el índice de la Biblioteca HTTPS y las
versiones de prueba para Windows.

- [Versiones de Windows](https://github.com/crlkss/luma/releases)
- [Biblioteca HTTPS](multiverso-local/media-library/index.json)
- [Publicación de actualizaciones](multiverso-local/desktop/ACTUALIZACIONES.md)
- [Compilar Android](luma-android/README.md)

## Biblioteca HTTPS

El índice separa la ficha del medio de sus fuentes de reproducción. Cada clave
de película tiene el formato `movie:<id TMDB>`. Las series y el anime
episódico usan `tv:<id TMDB>:<temporada>:<episodio>`. Cada clave puede tener
varias ediciones y más de un origen. Luma carga el índice incluido en la
instalación. Se distribuye una copia pública para revisar sus entradas.

Cada entrada contiene URL HTTPS, origen, calidad y datos de atribución.
Cuando se conocen, también incluye tamaño, pistas de audio y subtítulos.
Aporta enlaces del editor o de un espejo autorizado y documenta la licencia
del medio. El índice inicial cubre tres títulos con cinco enlaces de vídeo.
Los vídeos se sirven desde sus respectivos orígenes.

Desde `multiverso-local`, ejecuta `node media-library/verify.cjs` para
reprobar las fuentes con mpv. Puedes pasar claves concretas o indicar otro
binario en `LUMA_MPV`.

## Compilar Desktop

Instala las dependencias en `multiverso-local` y en `multiverso-local/desktop/app`
con `npm ci`. Para el instalador necesita los binarios de ejecución en
`desktop/runtime` y los motores multimedia en `desktop/vendor`. Los
componentes y sus orígenes están documentados en `desktop/app/THIRD-PARTY.md`.
Con esos componentes disponibles, ejecuta `npm run desktop:package`.

Las versiones de Windows sin certificado muestran el aviso de actualización
y abren GitHub para su instalación manual. Las compilaciones con instalación
automática requieren el canal firmado descrito en la guía.
