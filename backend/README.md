# E.D. Ecosystem API — prototipo 0.1

Este servicio es el primer backend ejecutable de E.D. ID y del inventario de dispositivos. Está separado del escritorio web y requiere un servidor Node.js y PostgreSQL.

## Incluye

- Registro de cuenta con correo y contraseña.
- Hash de contraseña con scrypt y sal aleatoria.
- Inicio de sesión con token aleatorio opaco; en PostgreSQL solo se guarda su SHA-256.
- Sesiones con caducidad de 12 horas y cierre de sesión revocable.
- Gestión de seguridad de cuenta: listado y revocación de sesiones propias, cambio de contraseña y revocación de las demás sesiones.
- Historial de eventos de seguridad por cuenta (registro, inicio/cierre de sesión, cambio de contraseña y revocación de sesión).\n- Permisos configurables por aplicación para micrófono, cámara, ubicación, archivos y notificaciones; denegados por defecto.
- Consulta de la cuenta autenticada.
- Alta del primer dispositivo de la cuenta, listado y revocación de dispositivos. Los siguientes requieren emparejamiento.
- Consultas SQL parametrizadas y límite básico de intentos por IP en memoria.

## No incluye todavía

- Verificación de correo y passkeys todavía no están implementadas.
- La recuperación de contraseña está implementada, pero requiere configurar Resend y aplicar las migraciones 001, 002 y 003.
- E.D. Cloud experimental: metadatos en PostgreSQL y bytes en almacenamiento S3-compatible mediante URLs firmadas. Requiere configurar el proveedor; no está desplegado ni auditado.
- Rate limiting distribuido, MFA, auditoría completa ni recuperación segura de claves.
- Despliegue, dominio, certificados TLS, copias de seguridad o monitorización.

**No usar con cuentas ni datos personales reales.** Es una base de desarrollo, no un servicio de producción auditado.

## Requisitos

- Node.js 20 o superior.
- PostgreSQL accesible desde el servidor.
- HTTPS terminado en un proxy inverso o plataforma de despliegue correctamente configurada.

## Preparación local

1. Crear una base de datos PostgreSQL vacía.
2. Ejecutar el esquema:

```sh
psql "$DATABASE_URL" -f schema.sql
```

3. Instalar dependencias:

```sh
npm install
```

4. Configurar las variables de entorno:

- `DATABASE_URL`: cadena de conexión PostgreSQL.
- `PORT`: opcional; por defecto 8787.
- `PGSSLMODE=require`: activa TLS para PostgreSQL cuando el proveedor lo requiera.
- `CORS_ORIGINS`: lista separada por comas de orígenes web autorizados, por ejemplo `https://turnesito130.github.io`. No uses `*`.\n- `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` y opcionalmente `S3_REGION`: configuración S3-compatible; secretos solo en el gestor de secretos del servidor.

5. Configurar `CORS_ORIGINS` con el origen exacto desde el que se abrirá `apps/ecosystem.html`.
6. Iniciar:

```sh
npm run check
npm start
```

La ruta `GET /health` solo comprueba que el proceso responde; no certifica que toda la infraestructura esté lista.

## API 0.1

Todas las respuestas son JSON. Las rutas privadas requieren `Authorization: Bearer <token>`.

| Método | Ruta | Acceso | Función |
|---|---|---|---|
| GET | `/health` | Público | Estado básico del proceso |
| POST | `/v1/auth/register` | Público | Crear cuenta |
| POST | `/v1/auth/login` | Público | Iniciar sesión |
| POST | `/v1/auth/logout` | Sesión | Revocar sesión actual |
| POST | `/v1/auth/change-password` | Sesión | Cambiar contraseña y revocar las demás sesiones |
| GET | `/v1/security/sessions` | Sesión | Listar sesiones activas propias |
| DELETE | `/v1/security/sessions/{id}` | Sesión | Revocar una sesión propia |
| GET | `/v1/security/events` | Sesión | Consultar los últimos 100 eventos de seguridad propios |\n| GET | `/v1/security/app-permissions` | Sesión | Consultar permisos de aplicaciones |\n| PUT | `/v1/security/app-permissions/{appId}` | Sesión | Guardar concesiones de permisos para una aplicación |
| GET | `/v1/account/me` | Sesión | Consultar identidad |
| GET | `/v1/devices` | Sesión | Listar dispositivos activos |
| POST | `/v1/devices` | Sesión | Registrar dispositivo |
| POST | `/v1/devices/{id}/revoke` | Sesión | Revocar un dispositivo propio |
| POST | `/v1/pairing/requests` | Público | Crear solicitud temporal en el nuevo dispositivo |
| POST | `/v1/pairing/approve` | Sesión | Aprobar solicitud desde una sesión de la cuenta |
| POST | `/v1/pairing/claim` | Secreto temporal | Completar una vez el emparejamiento y obtener sesión |
| GET | `/v1/sync/items` | Sesión | Listar hasta 500 registros JSON |
| PUT | `/v1/sync/items/{key}` | Sesión | Crear/actualizar con control de versión |
| DELETE | `/v1/sync/items/{key}` | Sesión | Borrado lógico con control de versión |\n| GET | `/v1/cloud/files` | Sesión | Listar archivos completados |\n| POST | `/v1/cloud/files` | Sesión | Crear reserva y URL firmada de subida (máx. 50 MB) |\n| POST | `/v1/cloud/files/{id}/complete` | Sesión | Verificar archivo tras la subida |\n| GET | `/v1/cloud/files/{id}/download` | Sesión | Obtener URL temporal de descarga |\n| DELETE | `/v1/cloud/files/{id}` | Sesión | Eliminar objeto y metadatos |

Ejemplo de registro:

```json
{
  "email": "persona@example.com",
  "password": "una-frase-larga-de-12-caracteres"
}
```

Ejemplo de alta de dispositivo:

```json
{
  "deviceName": "Mi móvil E.D.",
  "deviceType": "phone",
  "platform": "android"
}
```

Tipos admitidos: `phone`, `tablet`, `computer`, `watch`, `earbuds`, `other`.

## E.D. Cloud experimental\n\nEl cliente solicita una URL PUT firmada y sube directamente al almacenamiento de objetos. Después llama a `POST /v1/cloud/files/{id}/complete`; el servidor comprueba tamaño y tipo MIME con HEAD antes de marcar el archivo como disponible. Las descargas usan URLs GET firmadas de cinco minutos. Límite: 50 MB por archivo y cuota lógica de 2 GB por cuenta. Configura CORS del bucket para permitir PUT desde el origen del escritorio y el header `Content-Type`. Las reservas de cuota se serializan por cuenta con bloqueos transaccionales de PostgreSQL. Las cargas que siguen en estado `uploading` tras 60 minutos pasan a `deleting`; un proceso periódico las elimina del almacenamiento y después de la base de datos. Si el proveedor falla, la fila permanece en `deleting` para reintentarse en la siguiente ejecución. El barrido se inicia 30 segundos después del arranque y se repite cada 15 minutos. No hay cifrado E2EE ni análisis antimalware.\n\nSi faltan variables S3, las rutas Cloud devuelven 503; no se guarda el archivo localmente como sustituto.\n\n### Seguridad de cuenta 0.2\n\n- Ejecuta de nuevo `psql "$DATABASE_URL" -f schema.sql` para crear la tabla `account_security_events` en una base de datos existente. El esquema usa `CREATE TABLE IF NOT EXISTS`.\n- `GET /v1/security/sessions` devuelve solo sesiones activas y señala la sesión actual. `DELETE /v1/security/sessions/{id}` solo puede revocar sesiones de la cuenta autenticada.\n- `POST /v1/auth/change-password` recibe `currentPassword` y `newPassword` (12–200 caracteres). Tras verificar la contraseña actual, guarda un nuevo hash scrypt y revoca todas las demás sesiones; la sesión actual permanece activa.\n- `GET /v1/security/events` devuelve hasta 100 eventos de la cuenta autenticada. No incluye contraseñas ni tokens. La IP de conexión se registra para investigación de seguridad.\n- Estas funciones todavía no equivalen a MFA, passkeys, recuperación segura ni auditoría externa.\n\n### Recuperación de contraseña

- `POST /v1/auth/password-reset/request` responde con el mismo mensaje tanto si el correo existe como si no.
- La solicitud se limita por IP y por correo mediante PostgreSQL compartido: un nuevo enlace por dirección cada 60 segundos. La tabla conserva únicamente el SHA-256 del correo normalizado, nunca la dirección.
- Los enlaces duran 30 minutos y se consumen una sola vez. El token viaja en el fragmento `#token=...` de la URL, se elimina de la barra de direcciones al abrir la página y no se envía en el encabezado Referer.
- `POST /v1/auth/password-reset/complete` rechaza tokens inválidos antes de ejecutar scrypt y vuelve a comprobarlos bajo bloqueo transaccional antes de consumirlos.
- Aplicar `migrations/003_password_reset_throttles.sql` además de `001_eden_id_google_oidc.sql` y `002_pairing_attempt_limits.sql` en bases existentes.
- El proveedor de correo debe estar configurado y probado; la recuperación no está activa en este repositorio por sí sola.

## Reglas antes de producción

- Añadir verificación de correo y recuperación de cuenta segura.
- Añadir una pantalla cliente que cree y apruebe emparejamientos, y pruebas automatizadas de caducidad, uso único y revocación.
- Incorporar límites de intentos distribuidos y protección frente a abuso.
- Configurar HTTPS, secretos fuera del repositorio, copias de seguridad cifradas y monitorización.
- Añadir pruebas automatizadas de aislamiento entre cuentas, caducidad, conflictos de sincronización y revocación.
- Realizar revisión de seguridad independiente.
- Verificar CORS del bucket desde un navegador real; la prueba de integración de CI usa un simulador HTTP S3 en memoria para recorrer PUT/HEAD/GET/DELETE desde Node; no sustituye una prueba contra un proveedor real ni valida CORS desde el navegador.

## Flujo de emparejamiento

1. El nuevo equipo envía `POST /v1/pairing/requests` con `deviceName`, `deviceType` y `platform`.
2. La respuesta contiene `requestId`, `pairingCode` (8 cifras), `pollSecret` (secreto privado) y caducidad de cinco minutos. Mostrar el código en el nuevo equipo; guardar el secreto solo en memoria segura del cliente.
3. En una sesión autenticada de la cuenta, el usuario selecciona un dispositivo ya vinculado y envía `POST /v1/pairing/approve` con `requestId`, `pairingCode` y `approvedByDeviceId`.
4. El nuevo equipo envía `POST /v1/pairing/claim` con `requestId` y `pollSecret`. Mientras espera, recibe HTTP 202. Tras aprobarse, recibe una sesión una sola vez.

Ejemplo de creación:

```json
{
  "deviceName": "Móvil E.D.",
  "deviceType": "phone",
  "platform": "android"
}
```

Ejemplo de aprobación:

```json
{
  "requestId": "UUID-devuelto-al-crear",
  "pairingCode": "12345678",
  "approvedByDeviceId": "UUID-de-un-dispositivo-de-la-cuenta"
}
```

El código de ocho cifras caduca en cinco minutos y solo se guarda su hash. El secreto de consulta es independiente del código. La aprobación exige una sesión válida de la cuenta y un ID de dispositivo activo de esa misma cuenta. El backend no implementa todavía escaneo QR ni límites de intentos distribuidos. La interfaz experimental está en `apps/ecosystem.html`; necesita una URL HTTPS de API desplegada y no conserva el token de sesión al cerrar la página. Por tanto, esta es una API experimental y no una garantía de seguridad de producción.


La descarga ahora admite paginación por cursor para cuentas con más de una página de elementos:
- `GET /v1/sync/items?limit=100` devuelve como máximo 100 elementos, `hasMore` y `nextCursor`.
- Continúa con `GET /v1/sync/items?limit=100&cursor=<nextCursor>` mientras `hasMore` sea `true`.
- El límite permitido es 1–500; el valor predeterminado es 100. La ordenación desempata por `item_key` y conserva la precisión temporal de PostgreSQL.
- La paginación evita truncar silenciosamente colecciones grandes, pero no ofrece una instantánea consistente frente a modificaciones concurrentes. Para eso falta un diario de cambios con cursor monotónico.

## Sincronización JSON experimental

- `PUT /v1/sync/items/{key}` requiere `expectedVersion: 0` al crear y la versión devuelta para actualizar.
- Si otro dispositivo ya modificó el elemento, responde HTTP 409; el cliente debe descargar el estado actual y resolver el conflicto explícitamente.
- `DELETE` requiere la versión actual y crea un tombstone versionado.
- `GET` devuelve como máximo 500 elementos recientes.
- No se sincronizan archivos, fotos ni secretos; el contenido se almacena como JSONB en el servidor y **no tiene cifrado de extremo a extremo**.


### Permisos de aplicaciones 0.3

- Las concesiones se guardan por cuenta y aplicación. Las capacidades admitidas son `microphone`, `camera`, `location`, `files` y `notifications`; las no registradas se consideran denegadas.
- `GET /v1/security/app-permissions` lista las concesiones de la cuenta autenticada.
- `PUT /v1/security/app-permissions/{appId}` recibe `{ "grants": { "microphone": true, "camera": false, "location": false, "files": false, "notifications": false } }`. Se rechazan capacidades desconocidas y valores que no sean booleanos.
- **Límite importante:** este primer paso almacena y administra las preferencias de consentimiento. Todavía no intercepta llamadas al micrófono/cámara ni restringe el acceso del sistema operativo a archivos o ubicación. Cada API/controlador que entregue esos recursos deberá consultar la concesión en el servidor/núcleo antes de autorizar el acceso.
- En bases de datos existentes, vuelve a ejecutar `psql "$DATABASE_URL" -f schema.sql` para crear la tabla nueva.


### Motor de autorización de aplicaciones (paso hacia 5/10)

- El titular registra una app con `POST /v1/security/apps` (sesión de usuario y JSON `{ "appId": "ed.notes" }`). La API devuelve un secreto aleatorio `appToken` una sola vez. Guardar el secreto de forma privada en la aplicación; no incluirlo en código público ni registros.
- La app solicita autorización con `POST /v1/security/authorize`, cabecera `X-ED-App-Token: <appToken>` y JSON `{ "capability": "microphone" }`. El servidor identifica la app a partir del digest del secreto (no confía en un appId enviado por el solicitante) y comprueba la concesión de la cuenta. Sin concesión, responde HTTP 403. Credencial ausente, inválida o revocada: HTTP 401.
- El titular revoca la credencial con `DELETE /v1/security/apps/{appId}`. Las credenciales revocadas no pueden autorizar solicitudes.
- Las decisiones permitidas y denegadas se añaden al registro de seguridad. El secreto nunca se almacena en claro.
- **Límite:** esto aplica control en la API de autorización, pero aún no intercepta directamente syscalls, drivers ni APIs del navegador. El programa consumidor debe solicitar autorización al backend antes de acceder al recurso; la integración con el kernel/controladores queda pendiente.
- Migración: ejecutar `psql "$DATABASE_URL" -f schema.sql` en la base existente.


## Seguridad de códigos de emparejamiento

Las solicitudes de emparejamiento admiten como máximo cinco códigos de aprobación incorrectos. Al alcanzar el límite, la solicitud queda rechazada y debe crearse otra. Para bases ya existentes, ejecutar la migración `migrations/002_pairing_attempt_limits.sql` antes de desplegar esta versión.


## Resistencia a la enumeración de cuentas

El backend genera un hash scrypt ficticio aleatorio al arrancar y lo verifica cuando el correo no corresponde a una cuenta activa. Así se reduce la diferencia temporal entre un correo inexistente y una contraseña incorrecta. Esto es una mitigación parcial, no una garantía de tiempo constante ni un sustituto de rate limiting distribuido o MFA.


## Registro del primer dispositivo

El endpoint de inicialización bloquea la fila de la cuenta dentro de una transacción antes de comprobar si existe un dispositivo activo. La inserción, la vinculación de la sesión y el evento de auditoría se confirman juntos. Esto evita carreras entre dos altas simultáneas. Si la cuenta ya tiene un dispositivo activo, debe utilizarse el flujo de emparejamiento aprobado.

### Sesiones Eden ID

- `GET /v1/security/sessions`: lista sesiones activas, con datos del dispositivo asociado cuando está vinculado; nunca devuelve credenciales.
- `POST /v1/security/sessions/revoke-others`: cierra de forma atómica todas las sesiones de la cuenta excepto la sesión autenticada que ejecuta la acción.
- La interfaz de Eden ID incluye un control de confirmación para cerrar las demás sesiones.
