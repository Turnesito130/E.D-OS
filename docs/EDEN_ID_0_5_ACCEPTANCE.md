# Eden ID — objetivo de calidad 0.5 (nivel 5 sólido)

Este hito define qué significa llevar cada una de las cuatro áreas a un nivel 5/10 sólido. No es una certificación ni una autorización para usar cuentas reales. La rama sigue siendo experimental.

## Regla general de calidad

Un apartado alcanza el nivel 5 cuando:
- su flujo principal está implementado de extremo a extremo;
- los errores previsibles se muestran sin perder datos ni dejar estados ambiguos;
- las operaciones sensibles se validan en el servidor y se aíslan por cuenta;
- existen pruebas automatizadas para los casos normales, límites y fallos;
- la interfaz explica qué está activo, qué no está configurado y qué sigue siendo experimental.

No se considera nivel 5 por tener solo una pantalla, una ruta sin pruebas o una integración simulada.

## 1. Seguridad de la cuenta — nivel 5

### Incluido en la base actual
- Contraseñas con scrypt y sal.
- Tokens de sesión aleatorios; la base de datos conserva su digest.
- Caducidad, cierre de sesión, revocación de sesiones y límites de intentos.
- Recuperación de contraseña de un solo uso, cuando el proveedor de correo está configurado.
- Registro de eventos de seguridad sin almacenar contraseñas ni tokens.
- Limitación de intentos añadida al cambio de contraseña.
- Exportación JSON de datos de cuenta con reautenticación; excluye hashes, tokens, secretos OIDC y credenciales de aplicaciones.
- Auditoría de aprobación y reclamación de emparejamientos.

### Para cerrar el hito
- Revisar reautenticación para todas las operaciones sensibles.
- Completar pruebas de cambio y recuperación de contraseña, reutilización de enlaces y revocación de sesiones.
- Documentar configuración HTTPS, secretos y límites compartidos entre instancias.
- Mantener passkeys como mejora posterior hasta integrar WebAuthn con una biblioteca mantenida y pruebas reales de navegador.

### No afirmar todavía
Passkeys no están implementadas. La existencia de contraseñas seguras no equivale a autenticación sin contraseña.

## 2. Multidispositivo — nivel 5

### Incluido en la base actual
- Inventario de dispositivos y sesiones vinculadas.
- Emparejamiento con código de ocho cifras, secreto de consulta independiente y caducidad.
- Aprobación desde una sesión vinculada al dispositivo de confianza.
- Bloqueo tras cinco códigos incorrectos.
- Revocación transaccional del dispositivo y sus sesiones.

### Para cerrar el hito
- Probar alta, aprobación, reclamación, expiración, bloqueo y revocación en dos dispositivos.
- Probar aislamiento con dos cuentas diferentes.
- Añadir renombrado y etiquetas de última actividad sin exponer identificadores secretos.
- Añadir y validar eventos de auditoría para alta, aprobación, reclamación y revocación.

### Limitación
La identidad criptográfica resistente a la clonación del dispositivo aún necesita passkeys o credenciales de dispositivo dedicadas. No confiar en UUID enviados por el cliente.

## 3. Eden Cloud y sincronización — nivel 5

### Incluido en la base actual
- Registros JSON por cuenta con control optimista de versiones.
- Paginación por cursor y cliente que recorre todas las páginas.
- Cola local de cambios pendientes y tombstones para borrados.
- Archivos en almacenamiento compatible con S3, con URLs firmadas, límites por archivo y cuota por cuenta.

### Para cerrar el hito
- Probar más de 100 registros, páginas repetidas, cursores inválidos y desconexiones.
- Paginación fijada a un snapshot del servidor; los cambios concurrentes se posponen a la siguiente lectura.
- Prueba de integración con 205 elementos y una modificación entre páginas para detectar saltos y duplicados.
- Mostrar conflictos de versión de forma recuperable, sin sobrescribir silenciosamente.
- Probar cuota bajo cargas concurrentes, cargas abandonadas, checksum y borrado verificable.
- Definir límites de caché en bytes y elementos y recuperación ante cuota local agotada.

### Limitación
La caché y la cola local actuales no están cifradas de extremo a extremo. No almacenar secretos ni datos sensibles ahí. E2EE queda como mejora posterior con diseño de claves y recuperación revisado.

## 4. Perfil y privacidad — nivel 5

### Incluido en la base actual
- Perfil básico de cuenta.
- Consulta y revocación de sesiones.
- Historial de eventos de seguridad.
- Gestión de credenciales y permisos por aplicación, denegados por defecto.
- Cambio y recuperación de contraseña.

### Para cerrar el hito
- Unificarlo en un centro de cuenta comprensible para móvil y escritorio.
- Mostrar correo, métodos de acceso, dispositivos, sesiones y actividad con datos mínimos.
- Exportación JSON de perfil, dispositivos, sesiones, sincronización, permisos, eventos y metadatos de Cloud, protegida por contraseña.
- Diseñar eliminación de cuenta con confirmación, revocación inmediata y limpieza de archivos sincronizada.
- Añadir verificación de correo y cambio de correo con periodo de seguridad.

### Limitación
La exportación actual no incluye el contenido binario de archivos ni secretos de autenticación. Eliminación de cuenta, verificación/cambio de correo y un centro de cuenta completo siguen pendientes.

## Puerta de aceptación del nivel 5

- [ ] Pruebas backend y frontend verdes en la rama.
- [ ] Pruebas de aislamiento entre cuentas.
- [ ] Pruebas de errores, expiración, reintentos y operaciones concurrentes.
- [ ] Migraciones revisadas y probadas sobre una base de datos de prueba.
- [ ] Prueba manual en móvil y escritorio.
- [ ] Ningún secreto, token o contraseña en logs, almacenamiento local o respuestas públicas.
- [ ] Las funciones no configuradas aparecen desactivadas con una explicación clara.

## Estado real de implementación

En la rama `eden-id-sync-hardening` ya se han añadido:
- Exportación de cuenta con reautenticación, limitación de intentos y exclusión de secretos.
- Límite de intentos en cambio de contraseña.
- Auditoría de aprobación y reclamación de dispositivos.
- Cursor de sincronización asociado a un snapshot estable.
- Pruebas de bloqueo tras cinco códigos de emparejamiento incorrectos, exportación y paginación concurrente.

Validación CI del SHA 14233c6: frontend checks y backend integration terminaron en verde; el backend ejecutó tanto `npm run check` como `npm test` con PostgreSQL y el servicio S3 de prueba. Esto valida las pruebas automatizadas disponibles, no sustituye pruebas manuales ni una revisión de seguridad independiente.

Passkeys, cifrado de extremo a extremo, eliminación de cuenta, verificación/cambio de correo y pruebas manuales en dispositivos reales siguen pendientes. Eden ID continúa siendo experimental y todavía no debe usarse con datos personales reales.
