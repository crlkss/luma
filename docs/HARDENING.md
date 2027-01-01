# Seguridad y arquitectura de Luma

## Límites de confianza

- La API Desktop se sirve por loopback. Las solicitudes validan host, origen y tamaño antes de interpretar JSON.
- Los manifiestos de proveedores se consultan desde un destino público validado. Cada redirección se vuelve a verificar y la conexión usa las direcciones DNS ya comprobadas.
- Los complementos que ejecutan JavaScript usan QuickJS con límites de memoria, pila y tiempo de CPU. HTML se analiza dentro del mismo entorno.
- Electron conserva el aislamiento de contexto y el sandbox. Los mensajes IPC, ventanas externas y permisos se controlan en `desktop/app/luma/security.cjs`.
- Los manifiestos sincronizados se asocian al perfil autenticado. La web usa el almacén cifrado del dispositivo, Android usa su bóveda y Supabase utiliza el RPC `luma_provider_sync` con cifrado y comprobación de sesión.
- Plex conserva el acceso explícito a servidores de red local. Las conexiones a proveedores públicos de Android validan direcciones y evitan redirecciones con credenciales a dominios distintos.
- La pasarela multimedia valida orígenes de navegador, sesión, proveedores y segmentos. Su configuración y sus expresiones de protocolo se mantienen separadas del servidor HTTP.

## Organización por responsabilidad

| Módulo | Responsabilidad |
| --- | --- |
| `multiverso-local/lib/provider-network.ts` | DNS, conexión e IP públicas de proveedores |
| `multiverso-local/lib/luma/request-body.ts` | Límites de lectura y JSON |
| `multiverso-local/lib/provider-accounts.ts` | Configuración privada por perfil Desktop |
| `multiverso-local/components/studio/profile-state.ts` | Validación y conciliación de información del perfil |
| `multiverso-local/components/player/usePlaybackDiagnosis.ts` | Diagnóstico de reproducción con ocultación de credenciales |
| `multiverso-local/desktop/app/luma/security.cjs` | Navegación, permisos y origen de IPC |
| `multiverso-local/desktop/app/luma/track-donors.cjs` | Identificación y selección de ediciones de audio |
| `luma-web/browser-provider-accounts.ts` | Bóveda y aislamiento de fuentes en Web |
| `luma-web/media-gateway/config.mjs`, `protocol.mjs` | Configuración y validación del gateway |
| `ProviderAccountSync.java`, `PublicNetworkAddress.java`, `PlaybackMediaPolicy.java` | Cuenta, transporte público y política de reproducción Android/TV |

## Verificación

- `npm run check` en `multiverso-local` comprueba tipos y regresiones.
- `node --test luma-web/media-gateway/gateway.test.mjs` comprueba sesiones, redirecciones, rangos y conversión de medios de prueba.
- `npm audit` se ejecuta en el proyecto compartido, Desktop, Web y Android en CI.
- Para una publicación oficial se siguen utilizando firmas de actualizador, comprobaciones de hashes y reconstrucción OTA verificada.

Las pruebas automatizadas no reemplazan las pruebas de reproducción con dispositivos físicos, la revisión de políticas Supabase y la revisión periódica de los servicios de terceros. La interfaz de Studio, PlayerActivity y el proceso principal de Electron todavía contienen coordinación entre múltiples módulos. Las nuevas responsabilidades deben implementarse en sus módulos correspondientes.
