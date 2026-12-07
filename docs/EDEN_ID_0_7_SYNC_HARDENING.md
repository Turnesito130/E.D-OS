# Eden ID — sincronización reforzada (objetivo 7/10)

Este documento describe una mejora acotada de fiabilidad en la cola local y la sincronización JSON. La puntuación 7/10 se refiere únicamente a esta capa de consistencia y persistencia local; no significa que Eden Cloud completo esté listo para producción.

## Cambios implementados

- **Protección de ediciones durante una petición:** cada envío conserva una copia del cambio enviado. Al recibir respuesta, el cliente vuelve a leer la cola persistida y solo elimina el registro si siguen coincidiendo la versión esperada, la marca temporal y el contenido JSON.
- **Errores asociados al cambio correcto:** una respuesta antigua no marca como conflicto ni modifica una edición más reciente de la misma clave.
- **No sobrescribir la cola completa con una copia antigua:** el vaciado ya no guarda al final una instantánea completa tomada antes de iniciar las peticiones; reconcilia cada resultado con el estado local más reciente.
- **Presupuesto de almacenamiento:** cola y caché se limitan a 2 MiB cada una, además de los límites existentes de 500 elementos y 12 KB por payload. Si el navegador no puede persistir los datos, la operación devuelve un error en vez de aparentar que se guardó.
- **Paginación del servidor:** se mantiene el cursor vinculado al snapshot, el límite de página validado y la prueba de cambios concurrentes entre páginas.

## Pruebas añadidas

- Se elimina el cambio exacto que el servidor confirmó.
- Una edición nueva de la misma clave sobrevive a la respuesta de una petición anterior.
- Un cambio con el mismo payload pero nueva versión/fecha no se confunde con el anterior.
- Cola y caché rechazan escrituras que superan el presupuesto de bytes.

Las pruebas se ejecutan desde `backend/package.json` mediante `npm run check` y `npm test`.

## Límites que siguen abiertos

- `localStorage` no está cifrado; no guardar secretos ni información sensible.
- La coordinación atómica entre varias pestañas del mismo navegador aún necesita un mecanismo de bloqueo compartido.
- No hay cifrado de extremo a extremo ni sincronización de bytes de archivos en esta cola JSON.
- Los conflictos entre dispositivos se detectan por versión, pero la resolución sigue requiriendo una decisión explícita del usuario.
- Faltan pruebas manuales de uso real en móvil y escritorio y una revisión independiente de seguridad.

## Criterio de valoración

La capa mejora de una base 5 a un objetivo 7 porque ahora cubre una carrera real de edición concurrente en el cliente, verifica la persistencia por bytes y añade regresiones automatizadas. No se asigna un 8 o más porque todavía quedan coordinación multi-pestaña, cifrado, resolución guiada de conflictos y validación manual.
