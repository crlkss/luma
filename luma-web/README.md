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

Los perfiles locales se guardan en el navegador. La opción **Iniciar sesión**
usa el mismo servicio de perfiles que Android y Desktop. El PIN nunca se guarda
en la PWA. En un navegador compartido, cierra la aplicación al terminar.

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
