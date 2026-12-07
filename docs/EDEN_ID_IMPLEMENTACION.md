# Eden ID — implementación segura

**Rama:** `arquitectura/0.1`  
**Estado:** base OIDC y migración añadidas; todavía no está conectada a las rutas de la API ni desplegada. No crear cuentas reales.

## Objetivo acordado

Eden ID es la identidad propia del ecosistema Eden. Google se utiliza para verificar la identidad durante el alta inicial; después, la persona inicia sesión con sus credenciales de Eden ID, sin necesitar Google en cada acceso.

## Lo que ya existe en esta rama

El backend `backend/server.mjs` ya implementa:
- Alta por correo y contraseña (hash scrypt con sal aleatoria).
- Inicio y cierre de sesión mediante tokens aleatorios; solo se conserva el hash SHA-256 del token.
- Caducidad de sesión de 12 horas y revocación.
- Cambio de contraseña, listado/revocación de sesiones e historial de seguridad.
- Cuentas, dispositivos vinculados y emparejamiento temporal aprobado.

La interfaz experimental está en `apps/ecosystem.html`. El acceso PIN de `index.html` es local al navegador y no debe confundirse con Eden ID.

## Diferencia pendiente

El alta actual NO usa Google: registra directamente correo y contraseña. Tampoco existe verificación de correo ni recuperación de cuenta. Por tanto, no se debe presentar el flujo actual como el Eden ID acordado.

## Flujo propuesto

1. La pantalla ofrece «Crear Eden ID con Google».
2. El servidor inicia OAuth 2.0 / OpenID Connect con `state` y `nonce` aleatorios, y valida la respuesta y el ID token (firma, emisor, audiencia, expiración y nonce) usando una biblioteca mantenida.
3. Se crea o vincula una identidad Eden mediante el identificador estable `(issuer, sub)`; el correo de Google no debe ser la clave primaria de identidad.
4. La persona establece una contraseña propia de Eden ID. Se almacena únicamente un hash resistente (scrypt ya está implementado).
5. Los siguientes accesos usan Eden ID. Google queda como método de verificación/vinculación y recuperación solo si la persona lo autoriza.
6. El backend emite tokens opacos revocables; nunca se guardan tokens en localStorage ni contraseñas en texto claro.

## Cambios de base de datos necesarios

- Tabla de proveedores externos con `issuer`, `subject` y `account_id`, con restricción única sobre `(issuer, subject)`.
- Estado de verificación de correo y marca de credencial Eden configurada.
- Tabla de desafíos OAuth de un solo uso, con hash, expiración y consumo atómico.
- Política de vinculación explícita para evitar apropiación de cuentas por coincidencia de correo.

No vincular automáticamente una cuenta existente solo porque el correo recibido coincida. Exigir inicio de sesión Eden previo o una prueba de control de ambos métodos.

## Requisitos de despliegue

- Dominio HTTPS y URL de callback registrada en Google Cloud Console.
- `GOOGLE_OIDC_CLIENT_ID` y `GOOGLE_OIDC_CLIENT_SECRET` configurados únicamente como secretos del servidor.
- `EDEN_OIDC_REDIRECT_URI` y lista exacta de orígenes web permitidos.
- PostgreSQL con migraciones y copias de seguridad probadas.
- Límites de intentos distribuidos, protección CSRF, rotación de secretos, alertas y pruebas de aislamiento entre cuentas.

No se debe pedir ni guardar la contraseña de Google. El secreto OAuth nunca se incluye en JavaScript del navegador ni en Git.

## Criterios para declarar Eden ID 1.0

- Alta Google real en navegador con callback HTTPS y validación OIDC.
- Creación de identidad Eden independiente y contraseña Eden.
- Inicio/cierre de sesión Eden sin Google.
- Revocación de sesiones y protección ante CSRF/replay.
- Pruebas automatizadas de alta duplicada, vinculación insegura, expiración, tokens inválidos y aislamiento entre dos cuentas.
- Recuperación de cuenta verificada y documentada.
- Despliegue y pruebas de integración contra PostgreSQL real.

Hasta superar esos criterios, Eden ID debe seguir etiquetado como experimental y no utilizarse para datos personales reales.


## Trabajo realizado en la rama

- Añadido `backend/google-oidc.mjs`: construcción de URL OIDC con PKCE S256, intercambio del código y validación criptográfica RS256 del ID token contra las claves públicas JWKS de Google. Comprueba emisor, audiencia, expiración, emisión, nonce y correo verificado.
- Añadida migración aditiva `backend/migrations/001_eden_id_google_oidc.sql`: identidades externas por `(issuer, subject)`, desafíos OIDC de un solo uso y tokens temporales de configuración inicial. No altera cuentas existentes.
- Añadidas pruebas unitarias iniciales para URL OIDC, entropía de secretos y SHA-256; incluidas en el comando `npm run check`.

## Pendiente antes de que sea funcional

- Integrar inicio/callback OIDC y consumo atómico de desafíos en `backend/server.mjs`.
- Implementar finalización del alta: token de onboarding de un solo uso, contraseña Eden (scrypt) y emisión de sesión.
- Añadir la interfaz de popup y el intercambio de mensajes con comprobación estricta del origen.
- Crear pruebas de integración con PostgreSQL para repetición de state/nonce, doble callback, cuentas existentes, colisión de correo, caducidad y aislamiento.
- Ejecutar `npm run check` en Node.js 20+ y pruebas con PostgreSQL; revisar logs reales.
- Configurar el cliente OAuth en Google Cloud, dominio HTTPS, callback exacto y secretos del servidor.

**No desplegar ni permitir altas reales todavía.** El módulo OIDC es una pieza de la implementación, no una autenticación ya conectada. La contraseña de Google nunca debe solicitarse ni almacenarse.


## Integración Eden ID añadida en `arquitectura/0.1`

Se han añadido rutas de servidor para el flujo Google OIDC y la recuperación de contraseña:

- `GET /v1/auth/google/start`: crea state, nonce y PKCE de un solo uso (10 minutos).
- `GET /v1/auth/google/callback`: intercambia el código, valida firma/JWKS, issuer, audience, expiración, nonce y correo verificado. No vincula cuentas por coincidencia de correo.
- `POST /v1/auth/google/complete`: crea la contraseña independiente de Eden y emite una sesión; el token de onboarding dura 20 minutos y solo se consume una vez.
- `POST /v1/auth/password-reset/request`: envía un enlace de recuperación si el proveedor de correo está configurado.
- `POST /v1/auth/password-reset/complete`: cambia la contraseña con token de un solo uso, caducidad de 30 minutos y revocación de las sesiones existentes.

La interfaz `apps/ecosystem.html` ya tiene botón de Google, finalización del alta y solicitud de recuperación. Se añadió `apps/reset-password.html` para completar el restablecimiento.

### Variables necesarias en el servidor

- `DATABASE_URL` y la migración `backend/migrations/001_eden_id_google_oidc.sql`.
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_OAUTH_REDIRECT_URI` (callback exacto: `https://TU_API/v1/auth/google/callback`).
- `EDEN_ID_APP_ORIGIN`: origen HTTPS exacto de la página de Eden ID, sin ruta.
- `CORS_ORIGINS`: debe incluir ese mismo origen HTTPS para las llamadas fetch desde la interfaz.
- `EDEN_ID_PUBLIC_URL`: URL base pública de la aplicación, incluyendo la ruta del sitio si existe; se utiliza para construir `/apps/reset-password.html`.
- Para recuperación: `RESEND_API_KEY` y `EDEN_ID_FROM_EMAIL` con un remitente verificado en Resend.

Google y correo no quedan habilitados hasta que el operador configure esos secretos en el entorno del servidor. Nunca se guardan en GitHub ni en el navegador. No introducir contraseñas de Google en Eden ni en el chat.

### Estado de verificación

La integración backend se ha validado en GitHub Actions: `npm run check` y `npm test` finalizaron correctamente en el commit más reciente de backend `ce92075aa9d9e5881a78677e45cbce992421ff8e` (ejecución 101). Esto valida sintaxis y pruebas automatizadas del backend, no el flujo OAuth real. Todavía faltan pruebas con PostgreSQL de una instancia desplegada, prueba completa en navegador, configuración real de Google/Resend y despliegue. No debe utilizarse con cuentas reales hasta completar esas comprobaciones.


## Endurecimiento adicional de recuperación de cuenta (PR #4)

- Las solicitudes de recuperación tienen un límite compartido por correo en PostgreSQL, además del límite por IP. Solo se conserva el hash SHA-256 del correo normalizado y se permite un envío por dirección cada 60 segundos.
- El token de recuperación se coloca en el fragmento de URL, no en la query. La página lo lee, limpia la barra de direcciones y declara `Referrer-Policy: no-referrer` y una CSP restrictiva.
- Los tokens inválidos se rechazan antes del cálculo scrypt; el token válido se vuelve a bloquear y comprobar dentro de la transacción para conservar el uso único ante peticiones simultáneas.
- La ruta de solicitud y finalización también usa el límite reforzado de autenticación.
- La migración `backend/migrations/003_password_reset_throttles.sql` crea el almacén de cooldown sin guardar direcciones de correo.

## Endurecimiento adicional de cuentas y dispositivos (PR #4)

- El alta por contraseña y el inicio de sesión ahora agrupan la creación/validación de la cuenta, la emisión de la sesión y el evento de auditoría en una transacción PostgreSQL. Un fallo no debe dejar una cuenta o sesión parcial.
- La aprobación de un nuevo dispositivo exige que el identificador presentado coincida con el dispositivo vinculado a la sesión autenticada. No basta con conocer o indicar el UUID de otro dispositivo de la cuenta.
- Las sesiones asociadas actualizan la marca `last_seen_at` del dispositivo al utilizar la API.
- La interfaz solo ofrece como aprobador el dispositivo asociado a la sesión actual. Las sesiones antiguas o no vinculadas no pueden aprobar emparejamientos.
- El popup de Google ahora exige tanto el origen HTTPS de la API como que el mensaje proceda de la ventana emergente que inició el flujo.
- Se añadieron pruebas unitarias para la regla de aprobación y se incorporaron a `npm run check`.

**Límite importante que sigue pendiente:** una nueva sesión de contraseña no se vincula automáticamente a un dispositivo existente. Para permitir aprobaciones seguras tras volver a iniciar sesión, hace falta un mecanismo de vinculación de dispositivo resistente a suplantación (preferiblemente passkeys/WebAuthn o credenciales de dispositivo protegidas), con recuperación y revocación. No se debe resolver confiando en un UUID enviado por el navegador. También faltan pruebas reales de navegador/dispositivo, despliegue HTTPS, límites distribuidos, cifrado de extremo a extremo y auditoría externa. Este PR es una mejora de seguridad, no una certificación 10/10 ni autorización para datos reales.


## Paginación por cursor de sincronización (endurecimiento)

- `GET /v1/sync/items` acepta `limit` (1–500; por defecto 100) y un cursor opaco `cursor`.
- La ordenación usa conjuntamente `updated_at` e `item_key`, de modo que varios registros con la misma marca temporal no se saltan entre páginas.
- La respuesta incluye `hasMore` y `nextCursor`. El cliente debe seguir solicitando páginas hasta que `hasMore` sea falso.
- Cada consulta sigue filtrando por la cuenta autenticada; el cursor solo controla la posición de lectura y no concede acceso a otra cuenta.
- Se añadieron pruebas unitarias para el formato, validación y límites del cursor.

Esta mejora evita truncar colecciones grandes al descargar una sola página. No es todavía un diario incremental ni una instantánea consistente: si los datos cambian mientras se recorren varias páginas, el cliente debe volver a sincronizar. Siguen pendientes un registro duradero de cambios, reintentos, resolución de conflictos en cliente y pruebas end-to-end con varios dispositivos.


## Endurecimiento adicional de emparejamiento (PR #4)

- Los códigos de aprobación de ocho dígitos quedan limitados a cinco intentos fallidos por solicitud.
- El contador se incrementa dentro de la misma transacción que bloquea la solicitud; al quinto fallo, el estado pasa a `rejected`.
- Cada fallo queda registrado en el historial de seguridad sin almacenar el código introducido.
- La política de contador tiene pruebas unitarias y se incluye en `npm run check`.
- Para bases de datos existentes, aplicar `backend/migrations/002_pairing_attempt_limits.sql`. En bases nuevas, el esquema principal también incluye la columna y su restricción.

Este control reduce el riesgo de adivinar el código de emparejamiento, pero no sustituye un límite distribuido de peticiones ni una credencial de dispositivo resistente a phishing. La vinculación persistente tras un inicio de sesión nuevo sigue pendiente.


## Protección adicional del inicio de sesión

- Las cuentas inexistentes o suspendidas realizan también una verificación scrypt contra un hash ficticio aleatorio generado al arrancar el backend.
- Esto reduce la diferencia temporal entre un correo inexistente y una contraseña incorrecta, evitando una vía sencilla de enumeración de cuentas por tiempo de respuesta.
- No sustituye límites distribuidos, MFA/passkeys ni una auditoría de seguridad independiente.


## Registro del primer dispositivo

- El alta del primer dispositivo se ejecuta en una transacción que bloquea la fila de la cuenta (`SELECT ... FOR UPDATE`).
- Esto serializa intentos concurrentes y evita que dos sesiones sin dispositivo creen dos dispositivos iniciales a la vez.
- La creación del dispositivo, la vinculación de la sesión y el evento de auditoría se confirman juntos.
- Si la sesión ya está vinculada o ya existe un dispositivo activo, la operación se rechaza; los dispositivos adicionales siguen usando el emparejamiento aprobado.
- La política se cubre con pruebas unitarias y el endpoint se valida con la suite backend de CI.


## Gestión de sesiones y respuesta ante accesos desconocidos

- `GET /v1/security/sessions` devuelve las sesiones activas y, cuando existe, el nombre y la plataforma del dispositivo asociado. No devuelve tokens.
- `POST /v1/security/sessions/revoke-others` revoca en una transacción todas las sesiones activas de la cuenta salvo la sesión autenticada que solicita la operación. Registra el evento y devuelve el número de sesiones cerradas.
- La interfaz muestra el dispositivo asociado a cada sesión y ofrece «Cerrar las demás sesiones» con confirmación explícita.
- La prueba de integración verifica que la sesión actual permanece activa, que las otras se revocan y que los tokens revocados dejan de autenticar.

Este control mejora la respuesta ante un acceso desconocido, pero no sustituye la verificación de correo, passkeys/WebAuthn ni una revisión de seguridad independiente.
