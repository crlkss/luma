# Publicar actualizaciones de Luma

Las compilaciones públicas de Windows y Android deben compartir una dirección
HTTPS de distribución mediante `LUMA_UPDATE_FEED_URL`. Por ejemplo, puede ser
la carpeta de archivos de la última versión publicada de un repositorio de
GitHub Releases. Las compilaciones locales sin esa variable funcionan sin
buscar actualizaciones.

## Windows

1. Aumenta la versión de `desktop/app` con `npm version` para actualizar también
   el archivo de dependencias.
2. Ejecuta `npm run desktop:package -- --publish never`.
3. Para el canal público de GitHub, proporciona la clave privada Ed25519
   de Luma en `LUMA_UPDATE_SIGNING_KEY` (PKCS#8 DER en base64). Ejecuta
   `node desktop/write-update-manifest.cjs <instalador> <luma-desktop.json>`.
   Sube el instalador NSIS y ese manifiesto juntos. Custodia la clave privada
   fuera del repositorio y de los instaladores. La aplicación ya lleva la clave
   pública con la que valida el manifiesto y el hash de cada descarga.

Los equipos con Luma anterior a 1.0.3 instalan esta versión manualmente una vez.
Para un canal privado con Authenticode, configura `LUMA_UPDATE_FEED_URL`,
`LUMA_UPDATE_PUBLISHER` y la firma de electron-builder. Distribuye también
`latest.yml` y el archivo `.blockmap` de esa compilación.

## Android

1. Aumenta `versionCode` y actualiza `versionName` en `app/build.gradle`.
2. Usa el mismo certificado de firma con el que se distribuyó el APK anterior.
   Configura `LUMA_UPDATE_FEED_URL`, `LUMA_KEYSTORE`, `LUMA_KEYSTORE_PASSWORD`
   y, si corresponden, `LUMA_KEY_ALIAS` y `LUMA_KEY_PASSWORD`.
3. Ejecuta `gradlew.bat :app:writeReleaseUpdateManifest` en el proyecto Android.
   Sube el APK firmado con el nombre `Luma-Android.apk` y el manifiesto de
   `app/build/outputs/updates/luma-android.json`.

Para Fire TV con ARM de 32 bits, compila un APK adicional con
`LUMA_ANDROID_ABI=armeabi-v7a` y un `LUMA_ANDROID_BUILD_DIR` independiente.
Publica el archivo firmado como `Luma-Fire-TV.apk`. El APK universal y su
manifiesto siguen siendo los archivos que consulta el actualizador.

Desde Luma 1.0.20, Android descarga el APK dentro de Luma y comprueba su tamaño,
su SHA-256 y la firma antes de abrir el instalador del sistema. La instalación
la confirma el usuario. En Android y Fire TV, el usuario concede a Luma el
permiso para instalar aplicaciones en la primera actualización interna.
Luma 1.0.19 y anteriores requieren instalar una vez el nuevo APK con el método
habitual de distribución.

## Publicación

Publica los instaladores y sus manifiestos juntos. Si usas GitHub Releases,
carga los archivos primero en un borrador y luego publícalo como la versión
más reciente. Incluye los archivos de ambos sistemas cuando compartan la
misma carpeta de distribución.

Si administras el servidor, configura los manifiestos y el nombre fijo del
APK para que se revaliden en cada consulta. La primera compilación con el
actualizador se instala por el canal que ya usas para distribuir Luma.
