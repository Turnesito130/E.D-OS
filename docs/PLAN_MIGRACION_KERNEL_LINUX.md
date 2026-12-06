# Plan de reutilización de componentes Linux para E.D-OS

## Objetivo acordado

E.D-OS debe aspirar a un kernel de nivel profesional. Podemos aprovechar código abierto de Linux para ahorrar trabajo, pero E.D-OS debe arrancar con su propio kernel independiente, no con el kernel Linux.

Por tanto, el objetivo NO es sustituir el kernel E.D-OS por Linux. El objetivo es estudiar, seleccionar, portar y probar componentes concretos de Linux dentro de la arquitectura E.D-OS.

## Referencia fijada

- Árbol de referencia: Linux stable.
- Versión fijada para evaluación: **v6.18.67**, versión LTS publicada el 6 de diciembre de 2026.
- Repositorio oficial: https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git
- Arquitectura de referencia: x86-64.
- Licencia del kernel: GPL-2.0-only con la excepción de syscall indicada por el proyecto. Cada archivo importado debe conservar sus avisos y SPDX y sus dependencias deben revisarse.

## Trabajo automatizado añadido

El workflow `.github/workflows/linux-component-reference.yml`:
1. Compila el ELF del kernel independiente que ya tiene E.D-OS.
2. Descarga una revisión fijada de Linux v6.18.67.
3. Configura y compila una imagen Linux x86-64 de referencia.
4. Guarda el commit exacto, configuración, imagen y avisos de licencia como artefactos.

La compilación Linux sirve como referencia de código y herramienta de comparación. **No convierte Linux en el kernel de arranque de E.D-OS.**

## Orden de evaluación de componentes

No se importará ningún subsistema grande sin estudiar primero sus dependencias y su modelo de concurrencia.

1. Bibliotecas autocontenidas y algoritmos con pruebas vectoriales: CRC, hash y compresión.
2. Primitivas de sincronización y atomics solo después de definir el modelo de interrupciones/SMP de E.D-OS.
3. Drivers pequeños solo cuando exista una API de buses, DMA, interrupciones y recursos compatible.
4. Memoria virtual, scheduler y VFS: estudiar diseños y algoritmos; no copiar archivos centrales de Linux sin portar primero sus contratos y dependencias.

## Criterios para aceptar una importación

- Fuente exacta y commit/tag upstream registrados.
- Licencia SPDX y copyright conservados.
- Dependencias identificadas; sin stubs engañosos.
- Adaptación aislada en `kernel/third_party/linux/` o una carpeta claramente identificada.
- Pruebas unitarias, de integración y regresión del arranque E.D-OS.
- Revisión de seguridad antes de activar el componente por defecto.

## Estado

- Rama de evaluación: `kernel/linux-base-evaluation`.
- Plan de reutilización documentado.
- Workflow de compilación independiente E.D-OS + Linux de referencia añadido.
- Pendiente: resultado de CI y primera importación real de un componente. No afirmar todavía que Linux haya mejorado el kernel E.D-OS ni que exista un 10/10.

## Fuentes oficiales

- Versiones y ramas activas: https://www.kernel.org/releases.html
- Reglas de licencia: https://www.kernel.org/doc/html/latest/process/license-rules.html
- Guía oficial de compilación: https://www.kernel.org/doc/html/latest/admin-guide/quickly-build-trimmed-linux.html
