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
