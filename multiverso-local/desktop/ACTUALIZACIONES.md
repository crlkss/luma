# Publicar actualizaciones de Luma

Las compilaciones públicas de Windows y Android deben compartir una dirección
HTTPS de distribución mediante `LUMA_UPDATE_FEED_URL`. Por ejemplo, puede ser
la carpeta de archivos de la última versión publicada de un repositorio de
GitHub Releases. En Windows, la edición empaquetada sin esa variable consulta
la publicación pública de Luma y abre la descarga en GitHub. Las sesiones de
desarrollo locales permanecen fuera del actualizador.

## Windows

1. Aumenta la versión de `desktop/app` con `npm version` para actualizar también
   el archivo de dependencias.
2. Configura `LUMA_UPDATE_FEED_URL`, `LUMA_UPDATE_PUBLISHER` con el nombre del
   titular del certificado y la firma de electron-builder, por ejemplo
   `CSC_LINK` y `CSC_KEY_PASSWORD`.
3. Ejecuta `npm run desktop:package -- --publish never`. Sube el instalador
   NSIS, el archivo `.blockmap` y el `latest.yml` de esa compilación.

La instalación automática requiere firma. El actualizador verifica el
instalador antes de ejecutarlo. Conserva la identidad del titular entre
versiones. La edición con instalación manual utiliza el nombre
`luma-<versión>-Instalador.exe` de GitHub Releases.

## Android

1. Aumenta `versionCode` y actualiza `versionName` en `app/build.gradle`.
2. Usa el mismo certificado de firma con el que se distribuyó el APK anterior.
   Configura `LUMA_UPDATE_FEED_URL`, `LUMA_KEYSTORE`, `LUMA_KEYSTORE_PASSWORD`
   y, si corresponden, `LUMA_KEY_ALIAS` y `LUMA_KEY_PASSWORD`.
3. Ejecuta `gradlew.bat :app:writeReleaseUpdateManifest` en el proyecto Android.
   Sube el APK firmado con el nombre `Luma-Android.apk` y el manifiesto de
   `app/build/outputs/updates/luma-android.json`.

Android abre la descarga del APK en el navegador. La instalación la confirma
el usuario en Android, que comprueba el paquete y su firma.

## Publicación

Publica los instaladores y sus manifiestos juntos. Si usas GitHub Releases,
carga los archivos primero en un borrador y luego publícalo como la versión
más reciente. Incluye los archivos de ambos sistemas cuando compartan la
misma carpeta de distribución.

Si administras el servidor, configura los manifiestos y el nombre fijo del
APK para que se revaliden en cada consulta. La primera compilación con el
actualizador se instala por el canal que ya usas para distribuir Luma.
