# Evaluación de migración del kernel de E.D-OS a Linux

## Decisión de arquitectura

Se autoriza evaluar Linux como base del kernel para acelerar E.D-OS. La meta pasa a ser un sistema operativo E.D-OS construido sobre un kernel Linux adaptado, manteniendo la identidad del producto en el espacio de usuario: escritorio, aplicaciones, servicios, configuración, experiencia de usuario y ecosistema E.D. Cloud.

Esto significa que el kernel dejaría de ser íntegramente propio. No se debe presentar el resultado como un kernel escrito desde cero por E.D-OS.

## Reglas de seguridad del cambio

- No modificar `main`.
- No borrar ni sobrescribir el kernel experimental propio existente.
- Mantener esta migración en una rama separada hasta que arranque y supere pruebas.
- No mezclar fuentes de Linux con el kernel actual como si fueran módulos intercambiables: primero crear una ruta de arranque/build independiente para Linux.
- Fijar una versión estable/LTS concreta y registrar el commit exacto; no seguir automáticamente una rama móvil.
- Conservar avisos de copyright, archivos de licencia y etiquetas SPDX originales.
- Revisar la licencia de cada componente importado. El kernel Linux se distribuye bajo GPL-2.0-only con la excepción de syscall indicada por el proyecto; las obligaciones de redistribución del kernel y sus modificaciones deben cumplirse. El software de espacio de usuario que solo usa la interfaz de llamadas al sistema no queda automáticamente bajo GPL por ese mero hecho.

## Plan por etapas

1. **Inventario y viabilidad**
   - Auditar árbol del repositorio, cargador Limine, scripts de ISO, CI y objetivo x86-64.
   - Confirmar que el entorno de build puede descargar/preparar el código fuente Linux y compilarlo de forma reproducible.
   - Elegir versión estable/LTS y configuración mínima para QEMU.

2. **Prototipo aislado**
   - Añadir Linux como fuente externa/versionada, sin eliminar el kernel propio.
   - Crear configuración x86-64 mínima y compilar un kernel Linux.
   - Arrancar primero en QEMU con initramfs mínimo y consola serie.
   - Registrar logs y criterios de éxito.

3. **Integración E.D-OS**
   - Preparar un initramfs/raíz de usuario para iniciar los servicios y la interfaz E.D-OS.
   - Portar o sustituir servicios de bajo nivel solo cuando exista una interfaz clara.
   - Definir estrategia de drivers, almacenamiento, actualizaciones y recuperación.

4. **Pruebas y decisión**
   - CI: compilación reproducible, arranque QEMU, memoria, almacenamiento, entrada y apagado/reinicio.
   - Revisar seguridad, configuración y licencias.
   - Solo después decidir si Linux pasa a ser la base principal. El kernel propio queda archivado como experimento y referencia, no se elimina.

## Estado

- Rama de evaluación creada desde `arquitectura/0.1`.
- Aún no se ha importado ni compilado el código fuente de Linux.
- No hay todavía un arranque Linux de E.D-OS confirmado.
- El PR anterior del kernel propio no se debe fusionar automáticamente; se revisará por separado para evitar mantener dos rutas incompatibles por accidente.

## Referencias oficiales

- Reglas de licencia del kernel Linux: https://www.kernel.org/doc/html/latest/process/license-rules.html
- Introducción y licencia del kernel Linux: https://www.kernel.org/doc/html/latest/process/1.Intro.html
