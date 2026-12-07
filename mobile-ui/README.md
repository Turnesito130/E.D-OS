# G-Phone · interfaz móvil (prototipo 0.1)

Prototipo navegable de la experiencia inicial de G-Phone para Eden-OS.

## Incluye
- Asistente de primera puesta en marcha: bienvenida, Wi-Fi (simulada), Eden ID (formulario local sin backend), transferencia (selección simulada), tamaño de letra, voz de Ibi y tutorial.
- Pantalla de inicio con accesos a aplicaciones conceptuales.
- Zona dinámica superior expandible con controles de demostración para reproducción y llamada.
- Navegación por gestos: gesto ascendente para selector de aplicaciones, cierre individual y opción «Cerrar todas» al deslizar de nuevo desde la zona superior.
- Cámara conceptual con selector de modos curvado, desenfoque lateral, perspectiva 3D y efecto lupa.

## Cómo probarlo
Abre `index.html` en un navegador moderno. En ordenador puedes usar el ratón; en móvil, los gestos táctiles.

## Límites deliberados de esta versión
Es una maqueta interactiva de interfaz, no un sistema operativo ni una app nativa. No conecta a Wi-Fi, no crea ni autentica Eden ID, no migra datos entre teléfonos, no accede a cámara/micrófono, no realiza llamadas, no envía archivos por AirTrad y no ejecuta servicios reales de Ibi. Esas integraciones requieren backend, permisos, APIs del sistema y pruebas en dispositivos físicos.

Todo el trabajo está aislado en la rama `iterfaz-movil`; no modifica `main`.
