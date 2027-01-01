# Luma Originals

Biblioteca de medios privados, organizada por identificadores TMDB e IMDb. El servicio implementa la interfaz de complementos de Luma/Stremio y utiliza Cloudflare R2 como origen. Solo se publican archivos para los que el administrador tiene autorización de almacenamiento y reproducción.

## Despliegue

El bucket `luma-originals-private` utiliza almacenamiento Standard y permanece privado. El Worker `luma-originals` es la única entrada de reproducción. No habilitar `r2.dev` ni un bucket público.

```powershell
npm ci
npx wrangler login
npx wrangler r2 bucket list
npx wrangler r2 bucket create luma-originals-private
npx wrangler deploy
npx wrangler secret put ADDON_TOKEN
npx wrangler secret put MEDIA_SIGNING_KEY
```

Los dos secretos deben ser independientes, de 32 bytes aleatorios representados en 64 caracteres hexadecimales. Guardarlos en la bóveda local y en Worker Secrets, sin incorporarlos a Git. El enlace para instalar la fuente es `https://<worker>/addon/<ADDON_TOKEN>/manifest.json`. Solo se entrega a perfiles autorizados; Luma sincroniza las configuraciones privadas de esos perfiles mediante su sistema actual.

## Ingesta

Crear una credencial R2 S3 de lectura y escritura limitada a este bucket. Configurar `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` como variables de entorno de la sesión de carga. La utilidad usa FFprobe para leer las pistas reales y una carga multipart con SHA-256. Publica el índice después de comprobar el tamaño y hash almacenado como metadato.

```powershell
npm run upload -- "C:\Medios\pelicula-autorizada.mp4" 123456 --authorized --imdb tt1234567
npm run upload -- "C:\Medios\episodio-autorizado.mkv" 123456 --authorized --episode 1:2 --imdb tt1234567
```

El ID de IMDb es opcional y permite búsquedas por ambos identificadores. La versión original del archivo se conserva, incluyendo las pistas de audio y subtítulos incrustadas. Para reproducción web nativa, MP4 con H.264/AAC es la opción más compatible; Luma puede procesar otros contenedores a través de sus reproductores compatibles.

## Acceso y rendimiento

- `GET` y `HEAD` con rangos simples, `206`, `416`, `Content-Length`, `Content-Range`, `ETag` y `If-Range`.
- Enlaces HTTPS firmados durante 12 horas, con validación antes de servir cualquier byte.
- Caché interna de rangos de hasta 8 MiB. Los segmentos privados se almacenan como respuestas internas de 200 y se devuelven al reproductor como 206. El Worker comprueba que el objeto sigue existiendo en R2 antes de usar la caché.
- El resto de solicitudes se transmite directamente desde R2 con backpressure; los archivos grandes no se cargan enteros en memoria.
- R2 Standard tiene 10 GB-mes gratuitos y franquicias mensuales de operaciones. Supervisar el almacenamiento total antes de subir archivos y configurar alertas de consumo en Cloudflare. El acceso gratuito a Internet no implica almacenamiento ilimitado.

## Comprobaciones

`npm test` ejecuta la política de rangos y un Worker real en Miniflare con R2 local. `npm run deploy -- --dry-run` comprueba el empaquetado. Después de activar el servicio se verifica `/health`, se carga únicamente un archivo de prueba autorizado y se comprueba un rango de dos bytes, una consulta inválida y la respuesta de una segunda solicitud desde caché.
