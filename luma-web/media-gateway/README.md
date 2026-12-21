# Pasarela multimedia de Luma Web

El servicio recibe un identificador del catálogo de Luma desde un perfil
sincronizado. Consulta únicamente orígenes configurados y devuelve una sesión
temporal de reproducción. Las URL del proveedor y sus credenciales se guardan
en el servidor. La web solicita al proxy todas las ediciones reproducibles. Cada pestaña mantiene su propia sesión de preparación.

- HLS compatible se sirve sin recodificar. Para vídeo bajo demanda con otros códecs se procesan los fragmentos en Docker. La pasarela reescribe las variantes,
  segmentos, pistas de audio y subtítulos. Valida cada redirección y puede
  reconstruir rangos acotados cuando un segmento llega con estado 200.
- FFmpeg inspecciona el inicio del archivo y publica HLS con fMP4 mientras
  recibe los datos. Solo descarga el archivo completo si su índice exige
  acceso aleatorio, como puede ocurrir en MP4. Copia H.264 y AAC-LC
  compatibles. Convierte el resto a H.264 de 8 bits de hasta 1080p o a AAC,
  según la pista. Conserva hasta ocho idiomas de audio. En archivos
  convertidos, los subtítulos incrustados no se incorporan al HLS.
- Safari y los navegadores de iOS con HLS nativo usan el motor del dispositivo.
  Luma usa hls.js con MediaSource en los demás navegadores compatibles.

## Despliegue

1. Usa un servidor propio con Docker y espacio temporal en disco. Guarda
   `sources.json` fuera del repositorio siguiendo `sources.example.json`. En
   `hosts`, lista exactamente los dominios de los servidores autorizados,
   incluidos los CDN de destino. Usa `publicHttp` solo para servidores con
   archivos públicos sin parámetros ni credenciales. Usa `upgradeHttp` solo
   si comprobaste que un origen acepta en HTTPS la misma ruta que publica
   como HTTP. Las fuentes de complementos
   privados requieren una lista explícita de UUID de perfiles autorizados.
2. Monta el archivo de configuración en modo lectura con permisos para el
   usuario del contenedor. Monta un volumen escribible por el UID 1000 en
   `/work` y aplícale una cuota de disco. Dos conversiones pueden ejecutarse
   a la vez. El servidor limita entradas y salidas por separado y elimina
   archivos temporales cuando caducan sus sesiones.

   ```sh
   docker build -t luma-media ./luma-web/media-gateway
   docker run --rm --name luma-media --cpus 4 --memory 2g \
     --cap-drop ALL --security-opt no-new-privileges --read-only \
     -p 127.0.0.1:8080:8080 \
     --mount type=bind,src=/srv/luma/sources.json,dst=/run/secrets/luma-media-config.json,readonly \
     --mount type=bind,src=/srv/luma/work,dst=/work \
     luma-media
   ```

3. Pon el servicio detrás de HTTPS con un certificado válido. Usa una instancia
   o afinidad de sesiones, porque la tabla de enlaces temporales vive en memoria.
   Desactiva caché de CDN y registro de rutas de medios, parámetros y cabeceras
   de autorización. Aplica límites de tráfico también en el servidor frontal.
4. Para una instalación privada, el servidor acepta un `accessHash` de
   64 caracteres hexadecimales (SHA-256 del código de invitación). Publica
   en el mismo sitio de Luma `media-gateway.json` con `inviteHash`
   (SHA-256 del código, un salto de línea y el origen HTTPS). El enlace
   privado lleva el código y el origen en el fragmento, que Luma guarda
   en el dispositivo tras validarlos. También puedes configurar
   `LUMA_WEB_MEDIA_GATEWAY=https://media.tu-dominio.example` para una
   instalación sin invitación. Los usuarios
   deben abrir un perfil sincronizado para consultar las fuentes de la pasarela.
   Guarda las credenciales de los complementos administrados solo en la
   configuración del servidor. Evita instalar esos mismos complementos con
   credenciales privadas en la PWA.

### Oracle Cloud Always Free

Una instancia Ampere A1 en la región principal sirve para pilotear la pasarela.
El contenedor incluye Node y FFmpeg y usa las dependencias ARM64 de Debian.
Para empezar, prueba el paso directo de HLS y una conversión individual con
un vídeo autorizado. Mide el primer fotograma desde iPhone y el uso del disco
antes de aumentar la concurrencia. Oracle puede recuperar instancias gratuitas
inactivas. [Límites y condiciones de Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

El despliegue necesita una instancia accesible para administración y un
nombre HTTPS público. Configura ese nombre en la PWA una vez validada la
reproducción en Safari. El puerto interno del contenedor puede permanecer
en localhost desde el proxy HTTPS.

El servicio espera HLS sin cifrado o archivos HTTP(S) autorizados. Las fuentes
con DRM, enlaces caducados, orígenes que rechazan al servidor y formatos sin un
decodificador compatible pueden fallar. El estado 206 se entrega solo para
rangos comprobados. Los enlaces de reproducción son credenciales temporales:
conserva sus rutas fuera de registros y analíticas.

En la configuración privada de un proveedor, `httpRedirects` acepta pares
`{ "from": "distribuidor.example", "to": ["video.example"] }` para saltos
HTTP aprobados expresamente. Cada salto necesita su propio par. El proxy
comprueba la dirección pública y descarta las cabeceras de autenticación al
cambiar de origen. Una ruta enviada por HTTP es visible en ese tramo.
La opción `torboxMedia` admite los nodos HTTPS numerados de la región SNAM
para el proveedor que la habilita.
