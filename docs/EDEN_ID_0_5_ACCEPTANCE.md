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
- Añadir eventos de auditoría para alta, aprobación, reclamación y revocación.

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
- Hacer que la paginación use un snapshot estable ante modificaciones concurrentes.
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
- Permitir exportación de datos de la cuenta con reautenticación.
- Diseñar eliminación de cuenta con confirmación, revocación inmediata y limpieza de archivos sincronizada.
- Añadir verificación de correo y cambio de correo con periodo de seguridad.

### Limitación
Exportación completa, eliminación de cuenta y cambio de correo verificado no deben presentarse como disponibles hasta implementarlos y probarlos.

## Puerta de aceptación del nivel 5

- [ ] Pruebas backend y frontend verdes en la rama.
- [ ] Pruebas de aislamiento entre cuentas.
- [ ] Pruebas de errores, expiración, reintentos y operaciones concurrentes.
- [ ] Migraciones revisadas y probadas sobre una base de datos de prueba.
- [ ] Prueba manual en móvil y escritorio.
- [ ] Ningún secreto, token o contraseña en logs, almacenamiento local o respuestas públicas.
- [ ] Las funciones no configuradas aparecen desactivadas con una explicación clara.

## Estado real al crear este documento

Los controles de GitHub del commit anterior terminaron en verde. Eso valida las pruebas ejecutadas por esos workflows, no toda la lista anterior. La corrección de paginación está implementada; las demás capacidades existentes tienen una base parcial y las tareas marcadas para cerrar el hito siguen pendientes de implementación o validación. Eden ID continúa siendo experimental.
