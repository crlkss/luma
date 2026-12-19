# Arquitectura de Luma

Desktop, Android, TV y Web comparten catálogo e interfaz. Cada edición conecta la interfaz con su propio transporte y motor de reproducción.

| Área | Dónde cambiarla |
| --- | --- |
| Pantallas compartidas, tema y navegación | [`multiverso-local/components`](../multiverso-local/components), [`multiverso-local/app`](../multiverso-local/app) |
| Inicio, ficha, biblioteca y ajustes | [`Studio.tsx`](../multiverso-local/components/Studio.tsx) coordina las pantallas y el estado global. [`components/studio`](../multiverso-local/components/studio) contiene las pantallas, la paginación y la búsqueda anticipada. |
| Reproductores React | [`Player.tsx`](../multiverso-local/components/Player.tsx) controla el vídeo HTML. [`NativePlayer.tsx`](../multiverso-local/components/NativePlayer.tsx) controla el motor de Desktop. [`components/player`](../multiverso-local/components/player) mantiene los subtítulos, sus preferencias y su sincronización. |
| Adaptadores de fuentes de Desktop | [`lib/providers.ts`](../multiverso-local/lib/providers.ts) es la entrada pública. [`lib/providers`](../multiverso-local/lib/providers) separa resolución y clasificación, normalización de streams, Stremio, Prowlarr y catálogos HTTP. |
| Motor Windows | [`multiverso-local/desktop/app`](../multiverso-local/desktop/app) contiene Electron, el puente nativo y la integración con los motores multimedia. |
| Motor Android y TV | [`PlayerActivity.java`](../luma-android/app/src/main/java/local/multiverso/luma/android/PlayerActivity.java) coordina Media3 y el ciclo de vida. `TvPlaybackTransport` mantiene el estado del mando y de la búsqueda temporal. `PlayerPictureInPicture`, `PlayerTouchGestures` y `PlayerDiagnostics` encapsulan sus funciones respectivas en el mismo paquete. |
| Capa Web | [`luma-web`](../luma-web) contiene el adaptador de API, HLS, Matroska, persistencia local y la PWA. La [pasarela opcional](../luma-web/media-gateway/README.md) sirve medios compatibles para orígenes autorizados. |
| API, base local y sincronización | [Rutas de Next](../multiverso-local/app/api), [contratos compartidos](../multiverso-local/lib/luma) y [Supabase](../multiverso-local/supabase). Android empaqueta parte de esos contratos para usarlos desde Java. |

## Flujo de reproducción

1. Studio identifica el título o el episodio, recupera las preferencias y solicita fuentes.
2. El adaptador de cada plataforma devuelve resultados normalizados. Desktop publica resultados parciales y puede reutilizar una búsqueda anticipada de la ficha.
3. El reproductor elegido conserva el estado de la sesión, cambia de fuente si corresponde y publica el progreso al perfil.

El directorio `multiverso-local` conserva su nombre por compatibilidad con los procesos de compilación. Es el árbol de la interfaz compartida y del servidor local de Desktop.
