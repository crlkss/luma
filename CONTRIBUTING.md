# Contribuir a Luma

Usa Node.js 24 y npm. Para Android y TV instala también JDK 21 y Android SDK 35. Los comandos siguientes se ejecutan desde la raíz del repositorio.

## Interfaz compartida y Desktop

```sh
npm ci --prefix multiverso-local
npm --prefix multiverso-local run build
```

El empaquetado de Windows usa además las dependencias de `multiverso-local/desktop/app`, los binarios de `desktop/runtime` y los motores de `desktop/vendor`. Consulta el inventario de terceros y el flujo de publicación. [Dependencias de Desktop](multiverso-local/desktop/app/THIRD-PARTY.md), [actualizaciones](multiverso-local/desktop/ACTUALIZACIONES.md)

## Web y PWA

```sh
npm ci --prefix luma-android
npm ci --prefix luma-web
node luma-android/node_modules/vite/bin/vite.js build --config luma-web/vite.config.mjs
```

La PWA se compila en `luma-web/dist`. La ruta pública y la pasarela multimedia se configuran según el despliegue. [Guía web](luma-web/README.md)

## Android y Android TV

Con las dependencias npm de `multiverso-local` y `luma-android` instaladas, ejecuta el comando siguiente desde `luma-android`.

```sh
sh ./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest
```

En Windows usa `gradlew.bat`. En un emulador, `connectedDebugAndroidTest` ejecuta las pruebas de dispositivo. [SDK y APK de distribución](luma-android/README.md)

## Antes de abrir un cambio

Identifica qué capa mantiene el estado que modificas. Si tocas la interfaz compartida, comprueba también las variantes de Capacitor y Web. Para cambios del reproductor de TV, prueba con un mando o con las teclas del emulador. Usa los medios abiertos de las pruebas y guarda los perfiles de prueba fuera del repositorio.

GitHub Actions ejecuta TypeScript y las pruebas de catálogo, conectores, caché y reproducción con datos de prueba en cada cambio a `main` y en cada pull request. Para ejecutarlas localmente, usa este comando desde `multiverso-local`.

```sh
npm run check
```

Adjunta en la descripción las plataformas que probaste y los pasos para comprobar el cambio. Los paquetes, datos locales y credenciales se administran fuera de Git.
