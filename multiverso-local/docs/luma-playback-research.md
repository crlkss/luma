# Investigación de reproducción de Luma

Registro del 2 de diciembre de 2026. Los ensayos de red usaron películas abiertas,
servidores de publicación pública y fixtures propios. Las medidas dependen de la red
y del dispositivo. El índice y el proveedor de vídeo son componentes independientes.

## Aplicaciones y proyectos estudiados

| Sistema | Evidencia | Qué aporta |
| --- | --- | --- |
| Movie! Plus 16.9 | APK local con JADX, APKTool, MobSF estático y Logcat de arranque. El manifiesto del catálogo apunta a un gzip versionado, con tamaños, SHA-256 y tres espejos. Se observaron intentos de contactar Firestore y el Worker. El código de vídeo/descarga identifica enlaces de Yandex Disk, almacena los resueltos y comprueba caducidad. La edición mostrada por el usuario era MKV H.264/AC-3 y llevaba 92.5 s acumulados. | Separar publicación del índice, resolución y entrega. Conservar identidad de edición y vigencia. La entrega activa y el origen editorial de todo el catálogo siguen sin verificar. |
| Seekee | Su documentación describe búsqueda web y entrega del recurso y sus pistas al reproductor integrado. Un análisis público de 2025 observó servidores web de terceros en una muestra. Existen APK homónimas con diferentes desarrolladores. | El coste de buscar y el de abrir el medio son distintos. No se midieron el prefetch, TTFB ni el porcentaje de aciertos de la versión que usa el usuario. Falta su APK oficial o el identificador exacto y un título autorizado para un ensayo comparable. |
| Xuper 6.5.7 | APK local `com.msandroid.mobile`, SHA-256 `06BE38FC1549843DFEE5497DADF34D517BEFA09EB15B8E093A1E5737AAB33F14`. AAPT2, APKTool y JADX. Bibliotecas `libijkffmpeg.so`, `libijkplayer.so` y `libijksdl.so`; `PlayAty` procesa una lista agrupada con URL, CDN, calidad y códec y filtra H.265 según la rama de compatibilidad. `VodDao` usa SQLite y `SubtitleManager` conserva preferencias por contenido. JADX terminó con 25 errores parciales. | Separar variantes de un título y capacidad del dispositivo. El APK quedó sin ejecutar. El código inspeccionado no demuestra de dónde salen sus archivos, el algoritmo de salud de sus CDN ni un método de sincronización por voz. |
| Tele Latino | La fiscalía argentina identifica el servicio en su informe. La búsqueda pública no proporcionó un cliente de identidad verificable ni una interfaz de reproducción documentada para ensayar. | Quedan abiertas las hipótesis de catálogo compartido, motor, CDN y caché. La coincidencia de interfaz o nombres no basta para atribuirle la arquitectura de Xuper. |
| PlayerPro | El PlayerPro verificable en Google Play es el de BlastOn. Su ficha se presenta como reproductor de música y vídeo. | No se atribuye a ese paquete el catálogo de una app homónima. Se necesita la variante exacta para inspección comparable. |
| PeerTube / Sepia Search | La API de una instancia devuelve resoluciones, tamaño de representaciones y HLS. Dos copias abiertas de Sintel entregaron un máximo anunciado de 546p y 436p. Se reprodujo la primera. | Es viable como proveedor abierto con validación de licencia, identidad y resolución por edición. Esas dos copias quedaron fuera de los presets por calidad. Una coincidencia por nombre no alcanza. |
| WikiFlix / Wikimedia | La API pública que usa el complemento Kodi devuelve un índice y referencias a diferentes repositorios. La API de Commons devolvió la licencia, derivados y pistas TimedText de una obra conocida. | Usar la identidad exacta del medio y consultar licencia y pistas antes de publicar. Se integró sólo una edición verificada. |
| Kodi / Jellyfin / Plex / Emby | Kodi InputStream Adaptive separa el motor adaptativo del catálogo. Jellyfin documenta Direct Play, remux y transcodificación, y Luma Desktop ya dispone de conector. Plex ofrece vídeo gratuito regional. Se identificaron SDK de Jellyfin e interfaces de reproducción de Emby; no se validó un servidor Emby o un flujo público de Plex como proveedor dentro de Luma. | Priorizar archivo directo compatible y dejar el remux/transcode a un servidor propio cuando convenga. Plex/Emby quedan fuera de las pruebas comparativas. |
| Otros ecosistemas | IJKPlayer de Bilibili usa FFmpeg y decodificación nativa; SRS publica HLS y tiene documentación china e internacional. alass y ffsubsync implementan estrategias distintas de corrección de tiempo. La especificación HLS de Apple describe audio separado y Content Steering; Shaka documenta búfer y reintentos. | Mantener mpv y Media3. Preferir subtítulos de la misma edición. Evaluar por separado desfase constante y ediciones con cortes; el segundo exige corrección por tramos. Un fallback de CDN sólo se puede intercambiar a mitad de segmento si las representaciones son compatibles. |
| VK Video / Niconico | Ingeniería de VK explica cómo genera calidades HLS/DASH, segmentos y cachés separadas del origen. Dwango documenta el tratamiento de audio de alta calidad en las copias que distribuye Niconico. | Dos casos donde el servidor prepara calidad y audio antes de que el cliente reproduzca. Esta estrategia requiere preparar las copias y no resuelve disponibilidad de un doblaje que el editor no tiene. |

- [Manifiesto de Movie! Plus](https://raw.githubusercontent.com/dev-mplus01/mplus01T/main/db/list/catalog_manifest.json)
- [Política de Seekee](https://www.seekeeverge.com/privacy) · [Observación de 2025](https://torrentfreak.com/seekee-browser-app-is-a-magnet-for-movie-tv-show-and-anime-pirates-250426/)
- [PlayerPro de BlastOn](https://play.google.com/store/apps/details?id=com.tbig.playerpro)
- [Ministerio Público Fiscal de Argentina sobre Tele Latino](https://www.fiscales.gob.ar/ciberdelincuencia/operacion-tarjeta-roja-bloquearon-14-sitios-web-que-transmitian-ilegalmente-senales-televisivas-y-partidos-de-la-copa-mundial-de-futbol-2026/)
- [PeerTube VideoDetails](https://docs.joinpeertube.org/api-rest-reference/api/models/videodetails.html) · [Cliente WikiFlix para Kodi](https://github.com/magnusmanske/wikistream/tree/main/kodi) · [Ficha y licencia de Sintel en Commons](https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm)
- [Kodi InputStream Adaptive](https://github.com/xbmc/inputstream.adaptive) · [Jellyfin](https://jellyfin.org/docs/general/post-install/transcoding/) · [Emby SDK](https://github.com/MediaBrowser/Emby.ApiClients) · [Plex](https://watch.plex.tv/es/on-demand)
- [Bilibili IJKPlayer](https://github.com/bilibili/ijkplayer) · [SRS HLS](https://ossrs.io/lts/en-us/docs/v8/doc/hls) · [HLS Content Steering](https://developer.apple.com/streaming/HLSContentSteeringSpecification.pdf) · [HTTP Range](https://www.rfc-editor.org/rfc/rfc9110.html#name-range-requests) · [Shaka](https://github.com/shaka-project/shaka-player/blob/main/docs/tutorials/network-and-buffering-config.md) · [alass](https://github.com/kaegi/alass) · [ffsubsync](https://github.com/smacke/ffsubsync)
- [Ingeniería de VK Video](https://habr.com/ru/companies/vk/articles/1000000/) · [Audio de Niconico](https://dwango.co.jp/news/5124768101564416/)

## Ensayos reproducibles

En Windows, desde el árbol Desktop, con Node y los binarios incluidos. El banco
usa el relay HTTP y las sondas reales de Luma con mpv sin ventana. `wallMs`
incluye la salida del proceso. `startupMs` suma la verificación y el tiempo
interno de mpv hasta el indicador de reproducción, que excluye la creación del
proceso. `firstByteMs` empieza en la apertura del relay; la búsqueda de la ficha
y la interfaz de Electron quedan fuera. Un proceso que termina con un error
registra el fallo en vez de incluirlo en la mediana.

Una consulta HTTP pública por servicio tardó 1.18 s en devolver la búsqueda
de Sintel en Sepia, 1.06 s en devolverla en WikiFlix y 0.27 s en devolver
derivados y subtítulos por nombre exacto en Commons. Se trata de una sola
muestra por API, con operaciones distintas. La variante integrada se obtiene
por clave en el índice local y evita esas consultas al reproducir.

```powershell
node tests/measure-open-playback.cjs blender reuse
node tests/measure-open-playback.cjs commons reuse
node tests/measure-open-playback.cjs blender reuse 35
node tests/measure-open-playback.cjs peertube baseline
node tests/measure-open-playback.cjs peertube reuse
node --test tests/http-contract.test.cjs tests/startup-race.test.cjs
```

| Medio | TTFB | Primer fotograma / salida del proceso | Vídeo y audio |
| --- | --- | --- | --- |
| Wikimedia, Sintel directo con relay | 169 y 215 ms | 366 y 370 ms internos; 755 y 788 ms de pared. Un intento adicional y la prueba de 35 s devolvieron 429. | 1920×818 VP9, Opus 5.1 en inglés, 253,111,686 bytes, ~2.28 Mb/s de media para 888 s. |
| Blender, Sintel directo con relay | 325, 331 y 738 ms | 448, 462 y 857 ms internos; 1039, 1068 y 1494 ms de pared. Reprodujo 35 s con salida en 36.3 s, TTFB 898 ms. | 1920×818 H.264, AC-3 5.1, 1,180,090,590 bytes, ~10.63 Mb/s de media. Diez pistas SRT integradas, una marcada como español sin región. |
| PeerTube, Sintel HLS | 537–550 ms | Mediana interna de 6796 ms base frente a 7956 ms con reutilización habilitada. El servidor anuncia `max-age=0`, por lo que su manifiesto raíz se revalida. Tres intentos por modo intercalados. La medida no demostró una mejora en ese origen. | 1282×546 H.264/AAC, fuera del mínimo de 720p para las nuevas fuentes. |
| Android, Wikimedia, Media3 | 1611 ms desde la petición del medio hasta bytes entregados al cliente en la segunda ejecución. | 3873 y 3793 ms desde prepare en Android 15 emulado. | Verificados el formato de vídeo de 1920 px, audio presente y la pista de texto `es-419`. |

En una petición de 8 MiB a Blender el servidor devolvió 206, TTFB de 316 ms,
935 ms totales y 8.97 MB/s incluyendo la espera inicial. Otra petición devolvió
200 y se detuvo antes de bajar el archivo completo. No se extrapola una sola
petición a una película completa ni a otros servidores. El WebM 4K de Commons
decodificó el primer fotograma en mpv, pero anunció una cadencia anómala de
1000 fps y no se evaluó sostenidamente en Android, así que quedó fuera de la
integración. La fuente Commons 1080p contiene audio original. Los VTT publicados
en inglés, español y español latinoamericano devuelven 26 cues y comparten
los mismos límites inicial y final. Falta comparar el texto y el tiempo contra
cada diálogo para certificar cobertura y sincronía de toda la obra.

## Cambios y decisiones

- El índice de fuentes abiertas usa claves de título y un módulo compartido por
  Windows y Android. Sintel tiene dos orígenes independientes y permisos de
  publicación públicos. La variante Commons incluye tamaño, idioma de audio,
  clase de resolución y subtítulos del mismo archivo. Usa un User-Agent
  identificable: con el cliente HTTP sin User-Agent se observó un 403.
- Desktop entrega a mpv, una sola vez y por hasta 2.4 s, las listas HLS vistas
  durante la verificación de VOD si pueden reutilizarse. El ensayo local confirma
  que la primera apertura evita las peticiones duplicadas del master y de la
  lista multimedia, y que las listas en vivo o `no-store` se consultan de nuevo.
  Los datos son por sesión, acotados y se invalidan al cambiar el enlace.
- Android incorpora el contrato de catálogo HTTP que ya usaba Desktop. Envía
  la clave exacta, acepta variantes de esa misma clave, y usa la normalización
  y la recuperación ya existentes. La renovación negociada de enlaces por
  `catalog-resolve-v1` sigue siendo exclusiva de Desktop. Android reconoce
  WebVTT de Commons aunque la URL termine en `api.php`. El diagnóstico mide
  el primer byte del recurso inicial sin imprimir direcciones ni cabeceras.
- No se añadió ningún gasto obligatorio ni un servicio central nuevo. Los
  orígenes de Blender y Commons pueden aplicar límites y cambiar URLs. La
  cobertura comprobada de este incremento es un título con dos orígenes.
  Español latinoamericano aquí es una pista de subtítulos, todavía no de audio.

El fixture propio a 1280×720 confirma que mpv cambia entre las pistas
etiquetadas original, latina y castellana sin reiniciar el vídeo; las pistas
de prueba son tonos distintos. Los ensayos con mpv reanudaron a 6.065 s tras
caducidad simulada, en 178 ms para HLS y 65 ms para DASH. Pasaron 52 pruebas
de Desktop, el chequeo de tipos, las pruebas unitarias Android y tres pruebas
en emulador: la fuente pública de Commons, el fixture local de Media3 y el
rechazo de una respuesta del catálogo HTTP con la clave de otro episodio.

## Pendientes comprobables

Medir en un Android físico la primera respuesta HTTP, preparación, tiempo de
audio y fotograma por separado. Repetir los mismos orígenes con procesos fríos
y calientes y comparar también después de un salto. Probar fallos de CDN con
un HLS 720p propio, audio `es-419`, `es-ES` y original, y un corte conocido
en subtítulos para validar drift. Ampliar la cobertura con catálogos abiertos
que declaren el audio por pista, conservando candidatos que superen 720p
y reproduzcan vídeo, audio y subtítulos en ambos motores. Para Tele Latino,
Seekee y PlayerPro falta el paquete exacto, evidencia de acceso autorizado y
una muestra reproducible. El objetivo de menos de un segundo todavía no está
demostrado en ambos sistemas ni con un catálogo amplio.
