# Pasarela multimedia de Luma Web

El servicio recibe un identificador del catálogo de Luma desde un perfil
sincronizado. Consulta únicamente orígenes configurados y devuelve una sesión
temporal de reproducción. Las URL del proveedor y sus credenciales se guardan
en el servidor. La app conserva la reproducción directa cuando está disponible.

- HLS abierto se sirve sin recodificar. La pasarela reescribe las variantes,
  segmentos, pistas de audio y subtítulos. Valida cada redirección y puede
  reconstruir rangos acotados cuando un segmento llega con estado 200.
- Los archivos se descargan a disco con límite de tamaño. FFmpeg publica
  HLS con fMP4 en cuanto tiene segmentos. Copia H.264 y AAC-LC compatibles,
  y convierte otras pistas a H.264 de 8 bits o AAC según corresponda. El
  archivo de entrada debe terminar de descargarse antes de convertirlo.
  Este camino conserva hasta ocho pistas de audio y el idioma cuando figura
  en el archivo. La conversión de archivos no publica subtítulos incrustados.
- Safari y los navegadores de iOS con HLS nativo usan el motor del dispositivo.
  Luma usa hls.js con MediaSource en los demás navegadores compatibles.

## Despliegue

1. Usa un servidor propio con Docker y espacio temporal en disco. Guarda
   `sources.json` fuera del repositorio siguiendo `sources.example.json`. En
   `hosts`, lista exactamente los dominios de los servidores autorizados,
   incluidos los CDN de destino. Usa `publicHttp` solo para servidores con
   archivos públicos sin parámetros ni credenciales. Las fuentes de complementos
   privados requieren una lista explícita de UUID de perfiles autorizados.
   Si un complemento devuelve enlaces HTTP pero el mismo servidor admite TLS,
   agrega ese dominio a `hosts` y `upgradeHttp` para solicitarlo por HTTPS.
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
4. Publica `media-gateway.json` junto a `index.html` en el servidor de la PWA
   con el siguiente contenido. Una compilación nueva genera este archivo con
   `origin: null`; conserva tu configuración al publicar nuevas versiones.

   ```json
   {"origin":"https://media.tu-dominio.example"}
   ```

   Si prefieres fijar el servidor en la compilación, define
   `LUMA_WEB_MEDIA_GATEWAY=https://media.tu-dominio.example`. Ese valor tiene
   prioridad. La configuración contiene solo la dirección pública. Los usuarios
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

Apunta el dominio HTTPS a la instancia y habilita sus puertos 80 y 443.
El despliegue con Caddy obtiene y renueva el certificado de ese dominio y
mantiene el puerto del contenedor dentro de la red de Docker.

```sh
LUMA_MEDIA_HOST=media.tu-dominio.example \
LUMA_MEDIA_SOURCES=/srv/luma/sources.json \
docker compose -f luma-web/media-gateway/compose.yaml up -d --build
```

Comprueba `https://media.tu-dominio.example/health` y reproduce un archivo
autorizado desde Safari antes de habilitar el servicio en la PWA pública.

El servicio espera HLS sin cifrado o archivos HTTP(S) autorizados. Las fuentes
con DRM, enlaces caducados, orígenes que rechazan al servidor y formatos sin un
decodificador compatible pueden fallar. El estado 206 se entrega solo para
rangos comprobados. Los enlaces de reproducción son credenciales temporales:
conserva sus rutas fuera de registros y analíticas.
