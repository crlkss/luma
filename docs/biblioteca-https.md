# Biblioteca HTTPS

El índice separa la ficha del medio de sus fuentes de reproducción. Cada clave
de película tiene el formato `movie:<id TMDB>`. Las series y el anime
episódico usan `tv:<id TMDB>:<temporada>:<episodio>`. Cada clave puede tener
varias ediciones y más de un origen. Luma carga el índice incluido en la
instalación. Se distribuye una copia pública para revisar sus entradas.
Si una edición enumera episodios de forma acumulada, `episodeAliases` cruza
explícitamente su número absoluto con la temporada y el episodio de TMDB.

Cada entrada contiene URL HTTPS, origen, calidad y datos de atribución.
Cuando se conocen, también incluye tamaño, pistas de audio y subtítulos.
Aporta enlaces del editor o de un espejo autorizado y documenta la licencia
del medio. Los vídeos se sirven desde sus respectivos orígenes. Ajustes →
La biblioteca muestra el inventario de TMDB y la cobertura de esta fuente.

## Conectar una biblioteca Plex

En Windows o Android, abre **Ajustes → La biblioteca** e introduce la raíz
HTTPS del servidor Plex y un token de una cuenta con acceso. Luma busca
la película o el episodio correspondiente y abre archivos que admiten
reproducción directa con sus pistas integradas. La conexión se configura
en cada dispositivo. La misma sección ofrece accesos a archivos comunitarios.

Si tienes un perfil sincronizado, Luma guarda las dimensiones, el códec, el
transporte y los idiomas detectados en la última reproducción de cada
película o episodio. Utiliza el documento privado de progreso en Supabase.
Las direcciones de los archivos y el token de Plex quedan en el dispositivo.

## Actualizar el recuento de Biblioteca HTTPS

`node media-library/refresh-coverage.cjs AAAA-MM-DD` vuelve a generar las
cifras con las dos exportaciones diarias de [TMDB](https://developer.themoviedb.org/docs/daily-id-exports).
El script escribe los inventarios locales de identificadores debajo de
`data/tmdb-inventory`. Windows y Android reciben únicamente el resumen y las
ediciones de vídeo verificadas.

Al buscar entre los conectores configurados, Windows reutiliza respuestas
recientes en memoria y registra el tiempo de arranque de la edición que sí
reprodujo. Las URL de las cuentas permanecen fuera del índice público. La
prioridad, el idioma, la calidad y la estabilidad siguen interviniendo en
la elección de fuente.

Desde `multiverso-local`, ejecuta `node media-library/verify.cjs` para
volver a verificar las fuentes con mpv. Puedes pasar claves concretas o indicar otro
binario en `LUMA_MPV`.
