# Eden-OS — kernel propio x86-64

Eden-OS utiliza un kernel propio. Limine es el bootloader; Linux se estudia como referencia, no se copia como kernel de E.D-OS.

## Verificación confirmada

La ejecución completa de GitHub Actions en la rama `arquitectura/0.1` (commit `ce041be4`) pasó las pruebas host, compiló la ISO híbrida y arrancó el kernel en QEMU BIOS y UEFI con OVMF. También arrancó en una máquina QEMU tipo PC con disco IDE y verificó lectura/escritura ATA PIO.

En la rama `kernel/address-space-isolation-v2`, el commit `bf727b7bf0c64149f1dd27d2e8ed5d20f407499c` pasó GitHub Actions 433: todas las pruebas unitarias, compilación ELF/ISO, arranque BIOS y UEFI, prueba ATA PIO y entrada de teclado PS/2 mediante QMP. Los registros serie BIOS y UEFI confirman `RING3_SYSCALL_WRITE_OK` y `RING3_USERMODE_ISOLATED_SYSCALL_OK`, ya usando copia validada de memoria de usuario y liberando las tablas privadas al terminar. Tras las pruebas, el kernel provoca deliberadamente un page fault sobre una dirección desmapeada para comprobar el diagnóstico de excepciones.

En BIOS y UEFI se verificó:
- PMM con registro de propiedad de páginas y heap slab.
- GDT/TSS propios, TR activo y pilas IST para doble fallo, NMI y page fault.
- Mapeo/desmapeo sobre el CR3 activo y ticks reales del PIT.
- Planificador preemptivo de kernel: dos tareas de carga y una tarea monitor; se comprobó que ambas tareas recibieron CPU y que el estado final del scheduler era válido.
- IPC con endpoints por tarea, recepción bloqueante, despertar y cambio de contexto.
- VFS montado sobre RAMFS y EDFS, además de formato/remontaje de EDFS.
- Enumeración PCI y decodificación de nueve BAR en QEMU.
- Page fault deliberado en una dirección desmapeada, con registro de CR2.

En la prueba ATA PIO se utilizó un disco virtual IDE de 16 MiB: lectura del sector 0, escritura y verificación de un sector de prueba, formato EDFS, escritura de un archivo mediante VFS, remontaje y lectura de vuelta. Otra prueba QMP inyectó la tecla `a` en QEMU y confirmó que el teclado PS/2 la recibió mediante IRQ1.

## Memoria

- PMM de páginas físicas de 4 KiB a partir del mapa Limine y HHDM.
- Lista de páginas libres con validación de nodos e invariantes.
- Tabla hash estática de propiedad de 262.144 entradas (2 MiB de metadatos; límite teórico de 1 GiB de páginas simultáneamente asignadas). Rechaza páginas no asignadas y dobles liberaciones.
- Heap slab con clases de 16 a 4032 bytes, alineación, zero-on-alloc/free, validación de punteros y devolución de slabs vacíos al PMM.

**Límites:** no hay coalescencia general, asignaciones contiguas grandes, bloqueo SMP ni integración completa con buddy.

## CPU, interrupciones y planificación

- IDT de 256 entradas y stubs de excepciones.
- GDT propia con selectores de kernel y usuario; TSS de 64 bits con RSP0 y tres pilas IST (doble fallo, NMI y page fault).
- PIC 8259 remapeado y PIT a aproximadamente 100 Hz. IRQ0 alimenta el planificador preemptivo; IRQ1 recibe scancodes del teclado PS/2.
- Scheduler de hasta 32 tareas: estados READY/RUNNING/BLOCKED/EXITED, cambios cooperativos y preemptivos por IRQ0. Los marcos restauran registros generales y el frame completo de IRETQ en long mode.

**Límites:** la preempción del scheduler sigue limitada a tareas de kernel ring 0. Se ha añadido una prueba de transición Ring 3, pero todavía no existe planificación de procesos de usuario, guardado FPU/SIMD, APIC/IOAPIC ni SMP.

## IPC y syscalls

- IPC: colas de 16 mensajes, payload de hasta 64 bytes y endpoints asociados a una tarea propietaria. El emisor debe ser la tarea actual; la recepción puede bloquear y el envío despierta al receptor.
- Dispatcher experimental con `WRITE`, `EXIT`, `YIELD` y `GETPID`. `YIELD` realiza un cambio real de contexto si las tareas están preparadas.
- La IDT expone `int 0x80` a Ring 3 y el arranque incorpora una prueba de humo que entra en modo usuario, consulta PID, ejecuta `WRITE` y sale mediante `EXIT`.
- La prueba usa un CR3 de usuario separado: espacio inferior privado y mapeos del kernel compartidos en la mitad superior con el bit USER desactivado.
- `edos_paging_copy_from_user` comprueba PRESENT y USER en cada nivel de las tablas, copia por páginas y rechaza direcciones de kernel o páginas no accesibles desde Ring 3.
- `edos_paging_copy_to_user` valida PRESENT, USER y WRITE en todos los niveles y en cada página de destino; prevalida el rango completo antes de modificar memoria, admite cruces de página y rechaza destinos de solo lectura sin dejar una escritura parcial.
- El dispatcher `WRITE` copia a un búfer del kernel en bloques de 256 bytes antes de llamar al callback, limitando el uso de pila y evitando entregar punteros de usuario directamente.
- `edos_paging_release_user_tables` libera la raíz y las tablas privadas inferiores sin tocar los mapeos compartidos del kernel; los marcos de datos mapeados siguen siendo responsabilidad del llamador.

**Límites:** sigue sin existir un ABI de syscalls estable, `copy_to_user`, recuperación ante page faults durante copias, planificador de procesos Ring 3, gestión completa de procesos ni validación de aislamiento entre múltiples procesos concurrentes. La copia de entrada validada y la prueba Ring 3 se ejecutaron correctamente en QEMU BIOS y UEFI en la ejecución 430.

## Memoria virtual y fallos

- Tablas x86-64 de cuatro niveles, traducción, mapeo y desmapeo de páginas de 4 KiB.
- Creación de espacios de usuario con PML4 independiente, mitad inferior privada y mitad superior del kernel compartida como supervisor.
- Se rechazan mapeos USER en la mitad alta y las operaciones de map/unmap sobre la mitad del kernel compartida.
- Prueba QEMU adopta el CR3 de Limine, mapea una dirección libre, verifica un alias físico, desmapea e invalida TLB con `invlpg`.
- Page fault controlado registra vector, error, RIP y CR2.

**Límites:** el espacio de usuario separado solo se utiliza en la prueba de humo; no hay todavía un ciclo de vida completo de procesos ni gestión automática de propiedad de marcos de datos. El page fault es diagnóstico; no hay recuperación ni demanda de páginas.

## Almacenamiento y sistemas de archivos

- API de dispositivos de bloques con comprobación de rangos, modo solo lectura y ramdisk.
- ATA PIO del canal primario, master/slave, IDENTIFY y LBA28, sectores de 512 bytes; lectura/escritura por sondeo con timeout. QEMU valida lectura, escritura y verificación.
- EDFS: sistema plano sobre bloques de 512 bytes, superblock versionado, directorio fijo de 16 entradas y un sector por archivo (máximo 512 bytes). Formato, montaje, creación, lectura, escritura, borrado, stat y readdir.
- RAMFS temporal de hasta 16 archivos de 256 bytes.
- VFS con backends RAMFS y EDFS: descriptores, rutas absolutas, creación/truncado, lectura/escritura por posición, seek, stat y readdir. QEMU prueba EDFS y VFS sobre un disco ATA de test tras remontar el volumen.

**Límites:** EDFS no tiene directorios jerárquicos, permisos, journal ni recuperación ante corte de energía. El disco ATA de test solo se formatea si el sector 1 contiene la firma explícita `EDOSATA1`; así se evita escribir en discos normales. ATA PIO no incluye DMA, LBA48, ATAPI, hotplug, AHCI/SATA ni NVMe.

## Drivers y buses

- COM1: UART 16550 por sondeo para diagnósticos.
- Teclado PS/2: IRQ1, cola circular de 64 scancodes y decodificación básica set 1 con Shift y Caps Lock. Una prueba QMP envía `a` al teclado virtual y verifica la recepción del carácter desde la cola de IRQ1.
- PCI legacy CF8/CFC: enumeración de buses, slots y funciones multifunción; decodifica BAR de E/S, memoria 32/64 bits y prefetchable. QEMU detecta seis dispositivos y nueve BAR.

**Límites:** no hay drivers de red, USB, audio, GPU, AHCI ni PCIe MSI/MSI-X. El teclado aún no está conectado a una shell y utiliza una distribución básica tipo US.

## Pendiente principal

Completar el modelo de procesos Ring 3 y el syscall ABI; integrar propiedad y liberación automática de marcos de datos; recuperación de page faults, APIC/IOAPIC, SMP, drivers DMA/AHCI/NVMe, red, directorios/permisos/journal, pruebas de estrés y hardware físico.

## Construcción

```sh
make -C kernel clean all
make -C kernel iso LIMINE_DIR=/ruta/a/limine
```

GitHub Actions ejecuta las pruebas unitarias, construye ELF e ISO híbrida y valida los arranques BIOS/UEFI y el disco ATA PIO en QEMU. Un resultado verde demuestra esas rutas concretas; no equivale a un sistema operativo de producción.
