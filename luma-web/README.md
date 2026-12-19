# Luma Web

Luma Web comparte las pantallas de Android y utiliza el reproductor web de Luma.
Se instala desde Safari con **Compartir → Añadir a pantalla de inicio**. En iOS,
activa **Abrir como app web** si Safari muestra esa opción.

El catálogo se consulta en Cinemeta. Las colecciones por plataforma y la
biblioteca abierta usan metadatos públicos de la pasarela de Luma durante la
compilación. Las colecciones se actualizan al compilar el sitio. La
disponibilidad por plataforma corresponde a México.

En **Ajustes → Fuentes → Complementos Stremio**, Cinemeta aparece activo para
explorar su catálogo. Los servicios que requieren configuración personal aparecen
como opciones editables. También puedes pegar un manifiesto HTTPS o un enlace
`stremio://`. Los complementos activos que anuncian fuentes se consultan al
reproducir. Los resultados reproducibles deben ofrecer video HTTPS compatible
con el navegador, y la API del complemento debe permitir CORS. Para enlaces
Matroska de Nuve+ y otras fuentes HTTPS, Luma prepara fragmentos en el dispositivo
cuando el navegador admite los códecs y la fuente permite leerlos por rangos.
Si Nuve+ devuelve un aviso corto para una edición anunciada como larga, Luma
continúa con otra fuente disponible. Los torrents, los scripts de
Nuvio, el reproductor Media3 y los conectores de red local requieren una app
nativa. El modo sin conexión abre la interfaz y permite acceder a datos locales.
Ver videos, consultar el catálogo en vivo o sincronizar requiere conexión.

La [pasarela multimedia opcional](media-gateway/README.md) permite servir
fuentes autorizadas por HTTPS sin enviar las credenciales del proveedor a la
PWA. Puede retransmitir HLS y generar HLS a partir de archivos incompatibles.
Sin una pasarela configurada, Safari reproduce
directamente los enlaces compatibles sin pedir permiso CORS; para que Luma lea
un MKV y lo adapte dentro del navegador, el servidor de esa fuente debe permitir
el origen de Luma por CORS. La ruta de streaming usa `Range` y espera `206`
con `Content-Range` visible para JavaScript. Si el servidor ignora el rango y
responde `200`, Luma puede leer hasta 48 MiB temporalmente en memoria. Para
archivos más grandes, el servidor debe ofrecer rangos o HLS. Si el servidor usa autenticación,
también debe aceptar la solicitud previa del navegador. Todos los saltos de
redirección deben terminar en HTTPS con un certificado TLS válido. Un servidor
que no permita esas operaciones debe habilitar acceso para Luma o entregar un
enlace de reproducción compatible; la PWA no puede corregir un certificado,
añadir cabeceras al servidor remoto ni saltarse sus reglas.

Para un reproductor que remultiplexa MKV, el origen debe responder con el
`Access-Control-Allow-Origin` del sitio de Luma; permitir `GET`, `HEAD` y
`OPTIONS`; aceptar `Range` y, si el enlace lo usa, `Authorization` y las demás
cabeceras declaradas; además de exponer `Content-Range`, `Accept-Ranges`,
`Content-Length`, `Content-Encoding` y `ETag`. El `GET` por rango debe responder
`206 Partial Content` con un `Content-Range` correcto. Estas cabeceras tienen
que estar presentes también en la respuesta final tras una redirección.

**Copiar diagnóstico** registra el origen (sin la ruta ni los tokens), HTTPS,
redirecciones observables, estado y TTFB, lectura de rangos, primer fotograma y
tiempos de espera. Safari en iPhone no expone a la página detalles del
certificado ni métricas de red móvil; un error `fetch` aislado tampoco permite
distinguir CORS de TLS, DNS o conectividad. En ese caso hay que comprobar la
URL desde el iPhone y revisar los registros del servidor de origen.

Los perfiles locales se guardan en el navegador. La opción **Iniciar sesión**
usa el mismo servicio de perfiles que Android y Desktop. El PIN nunca se guarda
en la PWA. En un navegador compartido, cierra la aplicación al terminar.

Para Primer Latino, los MP4 identificados se entregan directamente al elemento
`video` de Safari: la PWA no fuerza una lectura CORS ni remultiplexa un MP4
innecesariamente. Si el complemento devuelve un enlace sin extensión, Safari
lo intenta primero como reproducción nativa y Luma registra si el servidor
entregó datos, metadatos o un error. Si el complemento entrega una URL HTTP, se
prueba el mismo host por HTTPS para evitar contenido mixto; el evento
`HTTP-INTENTO-HTTPS` lo deja visible en **Copiar diagnóstico**. Un enlace MKV
solo se puede adaptar dentro de la PWA cuando el servidor autoriza por CORS la
lectura de bytes y rangos. La web no puede convertir una URL de HTTP a HTTPS si
el servidor no ofrece TLS, corregir el certificado remoto ni adjuntar a un
elemento nativo cabeceras privadas que Safari no permite configurar.

## Preparar HLS para una biblioteca propia

Para un archivo autorizado de un servidor sin rangos, o con códecs que el
navegador no admite, el empaquetador de Luma crea HLS VOD con segmentos fMP4.
Necesita `ffmpeg` y `ffprobe` en PATH. Copia las pistas compatibles H.264 y
AAC-LC y convierte solo las que lo requieren. El índice de audio es opcional,
empieza en cero y permite preparar la edición en el idioma deseado.

```sh
node luma-web/package-hls.mjs video.mkv video-hls 0
```

Publica la carpeta completa en el servidor HTTPS de tu biblioteca. Conserva
los nombres relativos y sirve `.m3u8` como `application/vnd.apple.mpegurl` y
`.m4s` como `video/iso.segment`. El servidor debe permitir `GET`, `HEAD` y
`OPTIONS` desde el origen de Luma y exponer `Content-Range`, `Accept-Ranges`
y `Content-Length`. Debe responder `206` con el rango real cuando llegue
`Range`. No comprimas los archivos multimedia al servirlos. Usa la URL
HTTPS de `index.m3u8` como fuente directa o en el complemento de la biblioteca.
Safari usa HLS nativo. Luma usa hls.js en los otros navegadores compatibles con
MediaSource, por lo que los manifiestos y segmentos requieren CORS.

## Compilar y probar

Instala las dependencias de los dos proyectos que comparte la PWA y crea una
compilación estática.

```sh
npm ci --prefix luma-web --ignore-scripts
npm ci --prefix luma-android --ignore-scripts
npm ci --prefix multiverso-local --ignore-scripts
node luma-android/node_modules/vite/bin/vite.js build --config luma-web/vite.config.mjs
node luma-android/node_modules/vite/bin/vite.js preview --config luma-web/vite.config.mjs
```

La configuración predeterminada sirve la app en `/luma/`. Si tu sitio usa otra
ruta, define `LUMA_WEB_BASE` con barras inicial y final antes de compilar. Sirve
`luma-web/dist` por HTTPS para instalarla en iOS.
