# Luma Android y Android TV

Android empaqueta los componentes React, estilos, animaciones y presets del árbol de Luma Desktop. Capacitor hospeda esa interfaz y conecta sus solicitudes locales con el catálogo, las fuentes, la biblioteca SQLite y la sincronización del perfil. Media3 reproduce en una actividad nativa y abre enlaces HTTPS, HLS, DASH y recursos P2P mediante jlibtorrent. Los enlaces configurados y los tokens de sesión se guardan en Android Keystore.

La navegación se adapta a pantallas táctiles estrechas y a horizontal. El reproductor Media3 ofrece paneles directos de fuentes, audio, subtítulos, episodios, velocidad y pantalla. La decodificación de NextLib amplía la compatibilidad de audio y vídeo. Los avisos y enlaces al código fuente de ese componente se incluyen en el APK. La reproducción P2P solicita bloques según la posición, limita la caché de una sesión a 2 GiB y la borra al cerrar. El catálogo compartido ofrece metadatos públicos y Cinemeta también se usa para la búsqueda.

La sincronización automática de subtítulos por voz, las miniaturas al mover la barra, las vistas previas de Jellyfin y los conectores que requieren los servicios locales de Desktop siguen pendientes.

## Android TV

El mismo APK incluye la actividad de televisión y el acceso desde el lanzador
de Android TV. Jetpack Compose para TV adapta el selector de perfiles, el
catálogo, Continuar viendo, Mi lista, la búsqueda y las pantallas de episodios
y fuentes al mando. Comparte el catálogo, Plex y el progreso del perfil con
la app. Los controles de Media3 admiten los botones de reproducción del mando
y conservan las pistas y los subtítulos del reproductor de Android.

Los ajustes avanzados y las funciones sociales conservan la interfaz compartida
de Android, accesible desde Ajustes en TV.

## Compilar

Usa JDK 21, Node y npm, el SDK Android 35 y el Gradle Wrapper. Instala primero las dependencias del árbol Desktop. Por defecto se lee desde ../multiverso-local. Puedes definir LUMA_DESKTOP_SOURCE con su ruta.

```powershell
npm ci
.\gradlew.bat :app:testDebugUnitTest :app:assembleDebug
.\gradlew.bat :app:assembleDebugAndroidTest
.\gradlew.bat :app:assembleRelease
```

Para firmar Release usa LUMA_KEYSTORE, LUMA_KEYSTORE_PASSWORD y, si aplica, LUMA_KEY_ALIAS y LUMA_KEY_PASSWORD. Mantén el certificado de la distribución anterior para permitir actualizaciones sobre la app instalada. La variante Debug usa un identificador separado.

