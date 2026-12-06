# E.D-OS — Plan de endurecimiento técnico 0.2

**Rama de trabajo:** `arquitectura/0.1`  
**Estado:** auditoría de arquitectura y plan ejecutable. Este documento no declara implementadas las tareas pendientes.

## Regla de ingeniería

Cada capacidad debe tener: código revisable, contrato de interfaz, pruebas automatizadas, prueba de integración en QEMU o entorno controlado, registro reproducible y límites documentados. No se marcará como completada por existir un archivo, compilar o aparecer en una interfaz.

## Línea base observada

La rama ya contiene un kernel propio x86-64, cargado mediante Limine, con gestión de páginas físicas, heap slab, GDT/TSS/IST, IDT, interrupciones PIC/PIT, scheduler preemptivo de tareas de kernel, IPC bloqueante, syscalls experimentales, paging, PCI, teclado PS/2, ATA PIO, RAMFS, EDFS y VFS. El README del kernel registra una ejecución CI en QEMU BIOS/UEFI y pruebas de almacenamiento y teclado en QEMU en el commit `ce041be4`.

Esto es una base de desarrollo real, pero no es un sistema operativo de escritorio listo para instalar ni para guardar datos personales. La ejecución en QEMU no demuestra compatibilidad con equipos físicos.

## Prioridad 0 — Seguridad antes de ampliar funciones

1. Mantener `main` intacta; todo cambio se hace en esta rama.
2. No probar escritura de almacenamiento contra discos físicos. Las pruebas destructivas se limitan a imágenes virtuales desechables.
3. No habilitar ring 3 hasta que existan espacios de direcciones aislados, validación de punteros, copia segura entre usuario/kernel y una ruta de syscall controlada.
4. No presentar el PIN del escritorio web como autenticación del kernel.
5. No usar E.D. Cloud con datos personales hasta completar despliegue seguro, revisión independiente y cifrado adecuado.
6. Registrar resultados reales de CI; un resultado anterior no demuestra que el último commit pase.

## P0 — Kernel, memoria y aislamiento

### Estado de partida
- Kernel x86-64 freestanding y contrato de arranque Limine.
- PMM con propiedad de páginas y heap slab.
- Paging de cuatro niveles y diagnóstico de page fault.
- Scheduler e IPC actualmente en ring 0.
- No hay aislamiento completo entre procesos, syscall desde ring 3 ni recuperación general de page faults.

### Próximos hitos
- [ ] Auditar todas las rutas de asignación/liberación: doble free, páginas fuera del mapa, overflow, alineación y fallos de memoria.
- [ ] Añadir pruebas de estrés deterministas al PMM, heap y paging; probar agotamiento y recuperación.
- [ ] Definir espacios de direcciones por proceso y cambio de CR3 con invalidación TLB correcta.
- [ ] Definir regiones user/kernel no ejecutables cuando corresponda (NX), protección de solo lectura y guard pages.
- [ ] Implementar copia validada de buffers entre ring 3 y ring 0; nunca desreferenciar directamente punteros de usuario.
- [ ] Completar transición de privilegio, pilas de kernel por hilo y retorno seguro desde syscall/IRQ.
- [ ] Solo entonces habilitar procesos ring 3 y probar que un proceso no puede leer/escribir memoria de otro ni del kernel.
- [ ] Guardar/restaurar estado FPU/SSE si se habilitan instrucciones SIMD en tareas.
- [ ] Definir invariantes del scheduler, estados terminales, cancelación y limpieza de recursos.

**Criterio de aceptación:** pruebas negativas demuestran que un proceso de usuario no puede acceder a páginas del kernel ni de otro proceso; entradas inválidas de syscall fallan de forma controlada y no corrompen el kernel.

## P1 — Drivers, buses e interrupciones

### Estado de partida
- PCI legacy, PIC/PIT, COM1, teclado PS/2 y ATA PIO en QEMU.
- Sin drivers generales para USB, GPU, audio, red, AHCI, NVMe, MSI/MSI-X ni soporte físico validado.

### Próximos hitos
- [ ] Crear un modelo común de dispositivo/driver: descubrimiento, inicialización, recursos, interrupciones, apagado y errores.
- [ ] Añadir ACPI para enumeración de plataformas y tablas de interrupciones.
- [ ] Introducir APIC/IOAPIC antes de SMP; evitar asumir que PIC/PIT bastan en hardware moderno.
- [ ] Añadir PCIe y MSI/MSI-X con asignación y liberación segura de vectores.
- [ ] Priorizar almacenamiento AHCI y luego NVMe; mantener ATA PIO como backend de prueba.
- [ ] Diseñar USB host (xHCI) y una pila de entrada; el teclado PS/2 queda como compatibilidad de laboratorio.
- [ ] Separar consola framebuffer de aceleración GPU; comenzar con framebuffer UEFI/Limine.
- [ ] Crear matriz de hardware con fabricante/modelo, firmware, controlador, resultado y logs.

**Criterio de aceptación:** cada driver tiene pruebas de límites/errores y se valida en QEMU o en hardware identificado. Nunca afirmar compatibilidad universal.

## P2 — Sistema de archivos y almacenamiento fiable

### Estado de partida
- RAMFS y EDFS con VFS; EDFS es deliberadamente pequeño y no ofrece todavía journal, directorios jerárquicos ni permisos completos.
- ATA PIO se valida con disco IDE virtual.

### Próximos hitos
- [ ] Definir contratos VFS para montaje, permisos, errores, caché y sincronización.
- [ ] Añadir directorios jerárquicos, metadatos y permisos por usuario/grupo.
- [ ] Diseñar journaling o copy-on-write con recuperación tras apagado abrupto.
- [ ] Añadir pruebas de corrupción, escrituras interrumpidas, disco lleno, sectores erróneos y montaje solo lectura.
- [ ] Separar caché de bloques, caché de páginas y operaciones de dispositivo.
- [ ] Añadir AHCI/NVMe solo después de disponer de DMA seguro e IOMMU cuando la plataforma lo permita.
- [ ] Mantener pruebas sobre imágenes virtuales; exigir confirmación explícita y modo solo lectura para cualquier disco físico.

**Criterio de aceptación:** tras cada punto de corte simulado, el volumen se recupera o se monta en modo seguro sin inventar datos ni sobrescribir otros discos.

## P3 — Concurrencia y rendimiento

- [ ] Añadir primitivas de sincronización documentadas y auditoría de secciones críticas.
- [ ] Preparar asignadores y scheduler para concurrencia antes de habilitar varios núcleos.
- [ ] Implementar APIC local, arranque de CPU secundaria y locks SMP solo tras pasar pruebas de un solo núcleo.
- [ ] Añadir pruebas de carreras, inanición, inversión de prioridades y agotamiento de colas IPC.
- [ ] Medir latencia de interrupciones, cambios de contexto, asignación de memoria y E/S con benchmarks repetibles.

**Criterio de aceptación:** pruebas de estrés multihilo repetidas sin corrupción, deadlocks ni pérdida de mensajes; resultados medidos y comparables.

## P4 — Seguridad de plataforma y cuentas

### Kernel y aplicaciones
- [ ] Modelo de amenazas con activos, actores, superficies de ataque y límites de confianza.
- [ ] Permisos por capacidad denegados por defecto y aplicados en el punto de acceso real al recurso.
- [ ] Separación entre procesos, servicios privilegiados y aplicaciones.
- [ ] Aleatorización de direcciones donde la arquitectura y el arranque lo permitan.
- [ ] Arranque verificado, manifiestos firmados, actualización atómica y rollback.
- [ ] Registro de auditoría protegido y política de divulgación/respuesta a vulnerabilidades.

### E.D. Ecosystem
- [ ] Verificación de correo, recuperación de cuenta segura y MFA/passkeys.
- [ ] Rate limiting distribuido y controles contra fuerza bruta.
- [ ] Gestión y rotación de secretos fuera del repositorio.
- [ ] TLS correctamente desplegado, backups cifrados y restauración probada.
- [ ] Cifrado de extremo a extremo para datos que lo requieran, con diseño de recuperación de claves.
- [ ] Revisión de seguridad independiente antes de datos reales.

**Criterio de aceptación:** pruebas de autorización entre cuentas/dispositivos, revocación, expiración, abuso y recuperación; revisión externa sin vulnerabilidades críticas abiertas.

## P5 — Red y conectividad

- [ ] Implementar primero una capa de paquetes y sockets con límites de memoria y timeouts.
- [ ] Añadir Ethernet mediante un driver soportado y después DHCP, DNS, IPv4/IPv6 y TCP/UDP.
- [ ] Añadir TLS mediante una biblioteca auditada con procedencia/licencia documentada; no diseñar criptografía propia.
- [ ] Separar conectividad del kernel de los servicios E.D. Cloud.
- [ ] Probar pérdida, latencia, desconexiones, DNS malicioso y certificados inválidos.

**Criterio de aceptación:** pruebas de interoperabilidad y seguridad de red en laboratorio, sin que la nube sea necesaria para arrancar o iniciar sesión localmente.

## P6 — Interfaz gráfica y aplicaciones

- [ ] Mantener el escritorio web etiquetado como prototipo; no confundirlo con compositor nativo.
- [ ] Definir API estable entre compositor, servicios y aplicaciones.
- [ ] Crear compositor framebuffer inicial, gestión de entrada, foco, ventanas y escalado.
- [ ] Separar servidor gráfico y aplicaciones para que un fallo de app no bloquee el sistema.
- [ ] Diseñar runtime/SDK, formato de paquetes, firma, permisos y desinstalación reversible.
- [ ] Añadir accesibilidad, localización, gestión energética y pruebas en distintas resoluciones.

**Criterio de aceptación:** una app de usuario puede fallar y reiniciarse sin corromper el sistema ni cerrar otras aplicaciones.

## P7 — Compatibilidad y hardware objetivo

- [ ] Elegir una plataforma de referencia inicial (QEMU x86-64) y una lista explícita de equipos físicos de prueba.
- [ ] Mantener una matriz de firmware BIOS/UEFI, CPU, RAM, GPU, red y almacenamiento.
- [ ] Publicar claramente lo soportado, experimental y no soportado.
- [ ] Crear instalador solo después de tener almacenamiento fiable, recuperación y actualización segura.
- [ ] No prometer ejecutar aplicaciones Windows/Linux sin una capa de compatibilidad real y probada.

## P8 — E.D. Cloud y ecosistema multidispositivo

- [ ] Mantener el arranque y uso local independientes de la nube.
- [ ] Exigir aprobación explícita por dispositivo y por categoría de datos.
- [ ] Resolver conflictos de sincronización con versiones y política visible al usuario.
- [ ] Añadir cifrado, borrado verificable, revocación y recuperación.
- [ ] Probar dos dispositivos físicos en redes distintas, incluyendo fallos y reintentos.
- [ ] Separar telemetría técnica opcional de contenido personal.

## Orden recomendado de ejecución

1. Auditar PMM/heap/paging y añadir pruebas negativas.
2. Diseñar e implementar aislamiento de memoria por proceso.
3. Completar ring 3 y syscalls seguras.
4. Mejorar interrupciones y modelo de drivers.
5. Completar almacenamiento robusto y VFS.
6. Añadir red y seguridad de plataforma.
7. Crear compositor y runtime nativos.
8. Validar hardware físico, instalador y actualizaciones.
9. Endurecer E.D. Cloud y sincronización multidispositivo.

No se debe saltar al siguiente hito si falla el criterio de aceptación del anterior.

## Registro de verificación

| Área | Estado real |
|---|---|
| Kernel propio x86-64 | Implementado; pruebas QEMU documentadas |
| Memoria física/heap | Implementados; falta estrés y aislamiento por proceso |
| Scheduler/IPC | Implementados en ring 0; no equivalen a procesos aislados |
| Drivers | PCI, PS/2 y ATA PIO experimentales; cobertura limitada |
| VFS/EDFS | Implementados; faltan journaling, permisos y jerarquía completa |
| Red | No hay pila de red del kernel |
| Seguridad kernel | Incompleta; no apta para uso sensible |
| GUI nativa | No implementada; existe escritorio web experimental |
| Compatibilidad física | No demostrada de forma general |
| E.D. Cloud | Backend experimental no desplegado ni auditado |

## Política de cambios

- Trabajar únicamente en `arquitectura/0.1`; nunca modificar `main` durante esta fase.
- Antes de cada cambio, leer los archivos y pruebas afectados.
- Ejecutar las pruebas relevantes y guardar logs.
- Si no se puede ejecutar una prueba en el entorno disponible, marcarla como **no verificada**.
- Cada hito debe terminar con un commit pequeño, reversible y descriptivo.
