# Eden-OS

Proyecto experimental para construir, por etapas, un sistema operativo y ecosistema tecnológico propios.

## Estado actual

- Escritorio web experimental en `index.html`, con gestor de ventanas múltiples en `js/window-manager.js`, búsqueda local y centro de notificaciones en `js/system-tools.js` (pendiente de pruebas reales).
- Aplicación experimental de archivos locales en `apps/archivos.html`, con límites explícitos (500 archivos, 100 carpetas, 500 KB por archivo y 5 MB totales), sanitización de nombres y validación de copias antes de restaurar.
- Eden Freedom en `js/freedom.js`: búsquedas web, apertura directa de dominios, accesos rápidos a sitios conocidos y enlace alternativo si el navegador bloquea una ventana emergente. Los inicios de sesión ocurren en el sitio oficial dentro del navegador; no se almacenan contraseñas ni se evitan restricciones del dispositivo. Pendiente de pruebas reales.
- Aplicación de preferencias locales en `apps/ajustes.html` (tema, tamaño de texto, movimiento y reloj).
- Prueba WebRTC de conexión directa en `connect.html`; todavía no verificada entre dos dispositivos reales.

**Esto todavía no es un sistema operativo completo, instalable ni una plataforma segura para datos personales.** El escritorio web no sustituye a los servicios del sistema, controladores ni aplicaciones nativas.

## Núcleo propio

- [Arquitectura del núcleo Eden-OS](docs/ARQUITECTURA_NUCLEO_ED_OS.md)
- [Código y pruebas del kernel](kernel/README.md)

Eden-OS tendrá kernel propio y no dependerá del kernel Linux para arrancar ni funcionar. Para el primer prototipo se ha integrado Limine como cargador externo; Limine entrega el control al ELF del kernel Eden-OS, no sustituye al núcleo.

La última ejecución completa confirmada del kernel pasó en `arquitectura/0.1` (commit `bef389e9`): pruebas host, compilación del ELF e ISO, arranque BIOS y UEFI en QEMU, scheduler preemptivo ring 0, IPC, VFS sobre RAMFS/EDFS, PCI, ATA PIO con lectura/escritura y EDFS/VFS tras remontar un disco IDE virtual. Una prueba QMP también inyectó una tecla y confirmó su recepción por IRQ1 del teclado PS/2. Esta iteración endurece IPC para rechazar destinatarios inexistentes o terminados y acota la lectura de nombres en RAMFS/VFS. El flujo completo de GitHub Actions terminó correctamente. Aún no se ha habilitado ni validado ring 3; tampoco hay aislamiento de procesos, APIC/SMP, DMA/AHCI/NVMe ni soporte universal de hardware.

## Backend de Eden Ecosystem

- Servicio experimental en `backend/`: cuentas, sesiones, inventario de dispositivos, emparejamiento temporal aprobado, sincronización versionada de registros JSON pequeños y controles de seguridad de cuenta (sesiones, cambio de contraseña e historial de eventos). La interfaz `apps/ecosystem.html` incorpora un panel de Seguridad y usuarios.
- Instrucciones y rutas disponibles: [backend/README.md](backend/README.md).
- **No está desplegado como servicio público para usuarios ni verificado entre dispositivos físicos.** El workflow de backend incluye pruebas de integración con PostgreSQL y almacenamiento S3 simulado; no usar con datos personales reales. Faltan verificación y recuperación de cuenta, MFA/passkeys, cifrado de extremo a extremo y revisión de seguridad independiente.

## Entorno de escritorio nativo para Windows (experimental)

- Proyecto: [desktop-host](desktop-host/README.md).
- Añade una aplicación Windows que aloja el escritorio Eden y una superficie web real dentro de la ventana Google.
- Utiliza Microsoft Edge WebView2; no es un navegador nuevo creado por Eden, sino un motor web integrado en la aplicación.
- El workflow `.github/workflows/windows-host.yml` compila Windows x64 y publica un ZIP como artefacto de GitHub Actions.
- Esta primera integración está pendiente de compilación automatizada y prueba manual en un equipo Windows. Algunos servicios pueden restringir la autenticación en navegadores integrados.

## Desarrollo

Rama de trabajo: `arquitectura/0.1`. Mantener `main` sin cambios durante esta etapa.


## Mejoras generales del escritorio (0.1)

- El acceso local ya no usa un PIN fijo publicado en el código. En el primer uso se configura un PIN de 6–12 cifras; el verificador se deriva con PBKDF2-SHA-256 y una sal aleatoria, y el bloqueo aplica esperas exponenciales de 5 minutos hasta un máximo de 24 horas.
- Este control solo protege la apertura casual de esta página en el navegador. No es autenticación del kernel, no cifra los datos del perfil y puede eludirse manipulando el almacenamiento del navegador o el código cliente. No debe usarse como frontera de seguridad para datos sensibles.
- El panel «Estado del sistema» informa de conexión, contexto seguro, estimación de almacenamiento web y memoria JavaScript cuando el navegador expone esa métrica. Los datos no disponibles se muestran como no compatibles, no como cero.
- La aplicación Terminal ofrece `help`, `clear`, `date`, `status`, `open`, `echo`, `history` y `about`. Es un intérprete de órdenes del escritorio web: no ejecuta binarios, procesos del kernel ni comandos del dispositivo.
- El workflow `.github/workflows/frontend-check.yml` comprueba la sintaxis de los módulos JavaScript en cada cambio relevante.

## Endurecimiento técnico aplicado en esta iteración

- El acceso local rechaza verificadores/sales con formato incorrecto y limita el contador de fallos guardado. El bloqueo sigue siendo una barrera local y manipulable, no autenticación del sistema operativo.
- Archivos limita importaciones y restauraciones, valida el conjunto completo antes de sustituir los datos, normaliza nombres y conserva los datos anteriores si la copia nueva no se puede guardar.
- Se han ejecutado las comprobaciones de sintaxis de JavaScript y scripts HTML inline en GitHub Actions para el commit `9c365c8`; resultado: correcto.
- El kernel sí recibió cambios en IPC, validación de nombres RAMFS/VFS y pruebas asociadas; `main` permanece intacta. La compilación, BIOS, UEFI, ATA PIO y teclado emulado se han comprobado en GitHub Actions.

## Endurecimiento técnico 0.2

- [Plan de endurecimiento técnico](docs/ENDURECIMIENTO_TECNICO_0.2.md): auditoría de las áreas difíciles, límites actuales, hitos y criterios de aceptación para kernel, memoria, drivers, almacenamiento, seguridad, red, interfaz, compatibilidad y nube.
