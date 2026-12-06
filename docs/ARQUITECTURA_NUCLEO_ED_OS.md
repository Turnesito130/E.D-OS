# E.D-OS — Arquitectura del núcleo propio

**Rama de referencia:** `arquitectura/0.1`  
**Estado:** arquitectura y estado técnico del prototipo; consultar también `kernel/README.md` y `docs/ENDURECIMIENTO_TECNICO_0.2.md`.

## Objetivo y decisiones

E.D-OS tendrá un kernel propio x86-64 y no dependerá del kernel Linux para arrancar ni funcionar. Linux se estudia como referencia de ingeniería; cualquier reutilización de código exige revisar el archivo exacto, dependencias, procedencia, SPDX y obligaciones de licencia antes de incorporarlo.

Limine es un cargador externo. Su función es cargar el ELF y transferir el control al kernel E.D-OS; no sustituye al núcleo.

## Capas objetivo

1. Firmware y arranque: BIOS/UEFI y cargador.
2. Kernel: excepciones, interrupciones, memoria, planificación, syscalls e IPC.
3. Drivers y buses: PCI/PCIe, almacenamiento, entrada, red, gráficos y energía.
4. Servicios: VFS, procesos, configuración, registro y red.
5. Seguridad: aislamiento, capacidades, permisos, arranque y actualizaciones verificadas.
6. Plataforma: compositor, runtime y aplicaciones.
7. Ecosistema: cuentas, emparejamiento, sincronización y E.D. Cloud. La nube nunca será requisito para arrancar.
8. E.D.: IA integrada con permisos explícitos y revocables; no tendrá acceso implícito a todos los datos o dispositivos.

## Estado implementado en la rama

La versión del kernel se encuentra en desarrollo. El detalle técnico y los comandos reproducibles están en `kernel/README.md`. El estado resumido es:

- Arranque x86-64 mediante Limine, ELF higher-half y toolchain freestanding.
- Gestión de páginas físicas de 4 KiB, registro de propiedad y heap slab.
- GDT/TSS propios, TSS activo y pilas IST para excepciones críticas.
- IDT, stubs de excepciones, PIC 8259 y PIT.
- Paging x86-64 de cuatro niveles y diagnóstico de page faults.
- Scheduler preemptivo de tareas de kernel en ring 0 y cambios de contexto.
- IPC experimental con colas y recepción bloqueante.
- Dispatcher experimental de syscalls.
- PCI legacy, COM1 y teclado PS/2 mediante IRQ1.
- ATA PIO para el canal primario, dispositivo IDE virtual y API de bloques.
- RAMFS, EDFS y VFS.

El README del kernel registra una ejecución de GitHub Actions en el commit `ce041be4` con pruebas host, arranque BIOS/UEFI en QEMU, scheduler ring 0, IPC, PCI, ATA PIO, EDFS/VFS y recepción de teclado PS/2 inyectada mediante QMP. Esto demuestra esas rutas de prueba concretas en QEMU, no compatibilidad general con equipos físicos.

## Límites importantes

- El scheduler actual ejecuta tareas de kernel ring 0; no equivale a aislamiento de procesos de usuario.
- No hay espacios de direcciones independientes ni una ruta completa de syscalls segura desde ring 3.
- No hay copia validada de memoria usuario/kernel ni recuperación general de page faults.
- No hay guardado completo de estado FPU/SIMD ni SMP.
- No hay APIC/IOAPIC, MSI/MSI-X ni drivers universales.
- Los drivers actuales son experimentales; no hay soporte general de USB, GPU, audio, red, AHCI o NVMe.
- EDFS carece de journaling, permisos completos y directorios jerárquicos.
- El escritorio web es un prototipo de interfaz, no un compositor nativo ni un sustituto de servicios del sistema.
- El backend de E.D. Ecosystem no está desplegado ni auditado para datos personales.

## Contrato de arranque

El prototipo utiliza Limine como bootloader y el protocolo de hand-off para entregar información del firmware y del mapa de memoria al kernel. El kernel prepara su pila y continúa la inicialización desde su propio punto de entrada.

La construcción de un ELF no demuestra que arranque. La aceptación de una versión requiere construir la imagen, arrancar en QEMU BIOS y UEFI, comprobar marcadores serie esperados y conservar logs del resultado.

## Siguiente secuencia técnica

1. Auditoría y pruebas de estrés de PMM, heap y paging.
2. Espacios de direcciones aislados y protección de páginas.
3. Transición ring 3 y syscalls con copia segura de buffers.
4. Robustecer scheduler, IPC, interrupciones y sincronización.
5. Modelo de drivers y APIC/IOAPIC.
6. VFS y almacenamiento con recuperación ante fallos.
7. Red, seguridad de plataforma y actualización verificable.
8. Compositor y runtime nativos.
9. Validación de hardware físico identificado.

Los criterios de aceptación detallados están en `docs/ENDURECIMIENTO_TECNICO_0.2.md`. Ninguna fase se considera terminada por estar solo diseñada.

## Criterios de ingeniería y licencias

- Mantener `main` sin cambios durante esta etapa; trabajar en `arquitectura/0.1`.
- No escribir en discos físicos durante pruebas de almacenamiento.
- No habilitar funciones privilegiadas sin pruebas negativas de aislamiento y autorización.
- Documentar versión, configuración, logs y resultados reproducibles.
- Limitar afirmaciones de compatibilidad a los equipos y entornos realmente probados.
- Revisar licencias y avisos de cada componente externo; conservar atribuciones y cumplir las obligaciones de redistribución.
