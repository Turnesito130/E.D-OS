# Eden ID 1.0 — plan de endurecimiento

**Rama de trabajo:** `eden-id-sync-hardening`  
**Estado:** experimental. Este documento define el alcance de las cuatro líneas de mejora; no certifica el sistema ni habilita cuentas reales.  
**Regla de integración:** no modificar `main`, no fusionar automáticamente y no desplegar con datos personales hasta superar los criterios de aceptación.

## Objetivo

Eden ID debe ser la identidad única del ecosistema Eden. Una persona tendrá una cuenta y podrá utilizarla desde móvil, tablet y ordenador. La cuenta, los dispositivos, las sesiones y los datos sincronizados deben tener límites de seguridad claros y verificables.

Google es un proveedor opcional para verificar identidad o iniciar un flujo de alta. No es la identidad principal de Eden ni debe ser necesario para los accesos cotidianos. La contraseña de Google nunca se solicita ni se almacena.

## 1. Seguridad avanzada y passkeys

### Estado observado
- Contraseñas almacenadas con scrypt y sal aleatoria.
- Tokens de sesión opacos; la base de datos conserva su digest.
- Sesiones revocables, límites de intentos y registro de eventos.
- Google OIDC incorpora state, nonce, PKCE y validación de firma/claims.
- La aprobación de emparejamiento exige que la sesión esté vinculada al mismo dispositivo aprobador.
- Una sesión de contraseña nueva no puede recuperar por sí sola el vínculo de un dispositivo anterior. No se debe solucionar confiando en un UUID enviado por el navegador.

### Trabajo necesario
1. Incorporar WebAuthn/passkeys con una biblioteca mantenida y versiones fijadas; no implementar la criptografía del estándar a mano.
2. Guardar credenciales WebAuthn por cuenta: credential ID único, clave pública, contador de uso cuando proceda, transportes, nombre visible y fechas.
3. Guardar desafíos aleatorios de un solo uso, con caducidad breve y consumo atómico en PostgreSQL.
4. Validar origen HTTPS exacto, RP ID, challenge, tipo de ceremonia, presencia/verificación del usuario y firma.
5. Permitir registrar, renombrar y revocar passkeys tras reautenticación.
6. Diseñar recuperación segura cuando se pierden todos los autenticadores; nunca degradar silenciosamente a una pregunta fácil o a un UUID.
7. Añadir límites distribuidos y alertas ante repetición, credenciales desconocidas y fallos anómalos.

### Criterios de aceptación
- Una passkey válida permite autenticarse sin contraseña.
- Se rechazan challenge repetido/caducado, origen o RP ID incorrectos, firma inválida y credencial de otra cuenta.
- La revocación impide el siguiente acceso con esa credencial.
- Las pruebas concurrentes demuestran consumo de challenge exactamente una vez.
- Recuperación y pérdida total de dispositivos están probadas y documentadas.

## 2. Eden ID multidispositivo

### Estado observado
- Hay inventario de dispositivos, revocación y sesiones asociadas.
- El emparejamiento usa un código temporal de ocho cifras, un secreto de consulta separado y expiración corta.
- El servidor limita intentos y solo permite aprobar desde un dispositivo asociado a la sesión autenticada.
- La sesión recién creada mediante correo/contraseña no queda vinculada automáticamente a un dispositivo confiable.

### Trabajo necesario
1. Usar passkey o una credencial de dispositivo protegida para volver a demostrar la posesión del dispositivo; no confiar en identificadores proporcionados por el cliente.
2. Mostrar nombre, tipo, plataforma, fecha de alta, última actividad y estado del dispositivo, sin revelar secretos.
3. Permitir renombrar dispositivos, cerrar sesiones de un dispositivo y revocarlo.
4. Revocar de forma transaccional todas las sesiones del dispositivo al revocarlo.
5. Ofrecer un flujo explícito de “este es mi nuevo dispositivo” y una recuperación con controles contra secuestro de cuenta.
6. Añadir notificaciones de alta, aprobación y revocación cuando exista un canal de notificación seguro.

### Criterios de aceptación
- Un dispositivo no puede hacerse pasar por otro modificando su UUID.
- Revocar un dispositivo invalida inmediatamente todas sus sesiones.
- Los códigos de emparejamiento caducan, son de un solo uso y quedan bloqueados tras cinco intentos fallidos.
- Pruebas con dos cuentas confirman aislamiento absoluto entre dispositivos y sesiones.

## 3. Eden Cloud y sincronización

### Estado observado
- La API separa registros JSON pequeños de archivos almacenados en un servicio compatible con S3.
- Los registros tienen control optimista de versiones y paginación por cursor.
- La cola pendiente y la caché del navegador se guardan en localStorage sin cifrar; por tanto, no son adecuadas para secretos.
- No existe cifrado de extremo a extremo.
- El cliente descargaba solo la primera página de registros aunque la API ya ofrecía cursores.

### Mejora implementada en esta rama
- El cliente ahora sigue `nextCursor` y descarga las páginas de `/v1/sync/items` en lugar de tratar los primeros 100 registros como el conjunto completo.
- La caché local sigue limitada a 500 elementos. Si se supera el límite, la descarga se detiene con un error explícito y no presenta el resultado parcial como sincronización completa.

### Trabajo necesario
1. Sustituir el límite rígido de caché por una política explícita de almacenamiento con límites de bytes y elementos, gestión de cuota y recuperación ante falta de espacio.
2. Implementar sincronización incremental real (marcador de cambios/deletes) y una estrategia de snapshot consistente mientras llegan modificaciones concurrentes.
3. Diseñar resolución de conflictos visible: conservar ambas versiones cuando corresponda, comparar y permitir elegir; no sobrescribir silenciosamente.
4. Añadir borrado/tombstones, retención y limpieza segura.
5. Para datos sensibles, cifrado de extremo a extremo con claves controladas por el usuario/dispositivo, rotación y recuperación; TLS y cifrado del proveedor no equivalen a E2EE.
6. En Eden Cloud, validar checksum, límites de cuota bajo concurrencia, limpieza de cargas abandonadas, permisos de descarga y borrado verificable.
7. Probar desconexiones, reintentos, duplicados, orden de páginas, modificaciones concurrentes y restauración en un segundo dispositivo.

### Criterios de aceptación
- Más de 100 registros se descargan sin saltos ni duplicados.
- Los cambios concurrentes no se pierden y los conflictos se muestran.
- Una respuesta incompleta nunca se etiqueta como sincronización completa.
- Los límites de bytes/cuota se respetan bajo cargas concurrentes.
- Ningún secreto se guarda en localStorage; el estado experimental queda claramente advertido hasta implementar almacenamiento protegido/E2EE.

## 4. Perfil, cuenta y centro de privacidad

### Estado observado
- La interfaz permite iniciar sesión, recuperar/cambiar contraseña, listar/revocar sesiones, consultar eventos y gestionar credenciales/permisos de aplicaciones.
- El perfil todavía es básico y no existe un flujo completo para gestionar correo, identidad externa y preferencias de privacidad.
- La recuperación por correo depende de un proveedor transaccional configurado en el servidor.

### Trabajo necesario
1. Crear un perfil Eden con identificador de cuenta, correo verificado, métodos de acceso vinculados y dispositivos.
2. Permitir cambiar correo con verificación de la dirección nueva y periodo de seguridad; no cambiarlo solo por editar un campo.
3. Mostrar sesiones y actividad con etiquetas comprensibles, fechas y dispositivo; ocultar o minimizar IP en la interfaz ordinaria.
4. Añadir un panel claro de privacidad: permisos por aplicación, credenciales activas, exportación y eliminación de cuenta.
5. La exportación debe incluir datos de la cuenta en un formato documentado y comprobar la identidad antes de generarla.
6. La eliminación debe requerir reautenticación, explicar qué se borra y qué se conserva por obligación técnica/legal, revocar sesiones y programar la eliminación de objetos asociados.
7. Añadir accesibilidad móvil, estados vacíos, errores recuperables y confirmaciones antes de acciones destructivas.

### Criterios de aceptación
- La persona puede entender y controlar qué dispositivos, sesiones y aplicaciones tienen acceso.
- Cambios sensibles exigen reautenticación y verificación independiente.
- Exportar y eliminar no afectan a otras cuentas.
- Las acciones quedan auditadas sin guardar contraseñas, tokens ni secretos en los eventos.

## Orden de ejecución recomendado

1. **Seguridad base:** revisión de amenazas, passkeys, desafíos de un solo uso y pruebas de recuperación.
2. **Dispositivos:** vínculo criptográfico, revocación transaccional y pruebas multi-cuenta.
3. **Sincronización:** paginación completa, snapshots, conflictos, cuotas y posteriormente E2EE.
4. **Cuenta y privacidad:** perfil, correo verificado, exportación y eliminación.
5. **Validación final:** CI, PostgreSQL real, navegador móvil y escritorio, revisión de seguridad independiente y despliegue HTTPS.

## Puerta de lanzamiento 1.0

Eden ID solo puede llamarse 1.0 cuando todos los criterios anteriores estén probados en un entorno desplegado, con migraciones y copias de seguridad verificadas, secretos configurados fuera del repositorio, pruebas de aislamiento entre cuentas y revisión de seguridad. Un CI verde o una prueba unitaria aislada no demuestra que Google, correo, almacenamiento o sincronización estén operativos en producción.

**Estado actual honesto:** se ha corregido la descarga incompleta por paginación en el cliente. Las demás mejoras están especificadas pero todavía no implementadas ni validadas. No usar con cuentas reales ni datos personales.
