# Eden-OS para Windows

Este proyecto añade un contenedor de escritorio nativo para ejecutar la interfaz web de Eden-OS en Windows. Utiliza Microsoft Edge WebView2 para mostrar páginas web reales dentro de la ventana de la aplicación Google de Eden.

## Qué hace esta primera versión

- Abre la interfaz de Eden-OS en una ventana de Windows.
- Incluye los archivos web de Eden en la publicación, por lo que la interfaz inicial puede cargarse localmente.
- Cuando se abre Google, crea una superficie WebView2 real encima del área de contenido de esa ventana.
- Las búsquedas y direcciones web se envían a esa superficie; las páginas se muestran dentro de Eden en vez de abrir una pestaña del navegador externo.
- Mantiene el perfil WebView2 en el perfil local del usuario para conservar cookies y sesiones entre ejecuciones.

## Compilación

Requisitos para compilar desde el código fuente:

- Windows 10/11.
- .NET 8 SDK.
- Conexión a Internet durante la primera restauración de paquetes.

Abre PowerShell en la carpeta del repositorio y ejecuta:

```powershell
dotnet publish .\desktop-host\Eden.DesktopHost\Eden.DesktopHost.csproj -c Release -r win-x64 --self-contained true -o .\artifacts\Eden-OS-Windows
```

Después inicia `Eden-OS.exe` desde la carpeta publicada.

También se ha añadido un workflow de GitHub Actions que compila el proyecto y publica un ZIP descargable como artefacto de la ejecución.

## Runtime de WebView2

El equipo debe tener Microsoft Edge WebView2 Runtime. En la mayoría de los Windows 11 ya viene incluido; en otros equipos puede ser necesario instalarlo. Si falta, Eden muestra un aviso y abre la página oficial de Microsoft.

## Límites importantes

- Esta es una primera integración para Windows; no añade el motor WebView2 a ChromeOS ni convierte todavía el kernel Eden en un sistema operativo arrancable.
- Google, ChatGPT u otros sitios pueden limitar el inicio de sesión dentro de navegadores integrados por sus propias políticas. Si un servicio rechaza el inicio de sesión integrado, habrá que usar el flujo de autenticación externo que permita ese servicio.
- La integración y la compilación automatizada no sustituyen una prueba manual de inicio de sesión en un equipo Windows real.
- Eden no guarda contraseñas en su propio código. Las cookies y sesiones las administra el perfil WebView2 local.
