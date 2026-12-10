# E.D-OS — kernel propio x86-64

E.D-OS utiliza un kernel propio. Limine es el bootloader; Linux se estudia como referencia, no se copia como kernel de E.D-OS.

## Verificación confirmada

La ejecución completa de GitHub Actions en la rama `arquitectura/0.1` (commit `ce041be4`) pasó las pruebas host, compiló la ISO híbrida y arrancó el kernel en QEMU BIOS y UEFI con OVMF. También arrancó en una máquina QEMU tipo PC con disco IDE y verificó lectura/escritura ATA PIO.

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

## Conectividad (fundación de protocolos)

- Ethernet II y ARP Ethernet/IPv4 con validación de longitudes y campos.
- IPv4 con validación de versión, IHL, longitud total y checksum; los fragmentos se rechazan explícitamente hasta implementar reensamblado.
- UDP con validación de longitud y exposición de puertos/carga.
- **Nuevo:** parser acotado de respuestas DHCP (OFFER/ACK/NAK), con validación de BOOTP Ethernet, cookie mágica, dirección ofrecida y opciones de máscara, router, DNS, duración de concesión e identificador del servidor. Rechaza opciones truncadas, duplicados conocidos, opciones de tamaño inválido y paquetes sin terminador.
- Bluetooth HCI: constructor de comandos y parsers estrictos de eventos y ACL.

**Límites reales:** esto todavía no proporciona Internet. Faltan driver NIC e1000/virtio-net, DMA y colas TX/RX, cliente DHCP/renovación y configuración de interfaz, DNS, TCP, sockets y HTTP. DHCP aquí solo analiza respuestas; no envía DISCOVER/REQUEST ni instala una concesión. Bluetooth tampoco funciona todavía con adaptadores reales: faltan xHCI/USB, transporte USB Bluetooth, gestión HCI asíncrona, L2CAP, SMP y perfiles.

## Principio de verificación

Los parsers se prueban como código host mediante GitHub Actions. Un test verde demostraría los casos incluidos, no conectividad real ni compatibilidad con hardware físico. No se debe presentar la base de protocolos como una pila de red operativa.

## Construcción

```sh
make -C kernel clean all
make -C kernel iso LIMINE_DIR=/ruta/a/limine
```
