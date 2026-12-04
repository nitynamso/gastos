# Cuánto · Android (Cordova)

Aquí vive el empaquetado nativo. El código de la app **no se duplica**: `www/`
se genera desde la carpeta raíz con `node tools/build-www.mjs`.

---

## Requisitos

| | |
|---|---|
| Node | 18+ |
| JDK | **17** (lo instala Android Studio) |
| Android SDK | Platform 35 + Build-Tools |
| Variable | `ANDROID_HOME` apuntando al SDK |

Android Studio → *Settings → Languages & Frameworks → Android SDK*: instala
**Android 15 (API 35)** y marca *Android SDK Command-line Tools*.

---

## Puesta en marcha (una vez)

```bash
cd native
npm install                       # instala el CLI de Cordova
npx cordova platform add android  # crea platforms/android
npx cordova plugin add cordova-plugin-camera cordova-plugin-statusbar cordova-plugin-splashscreen
```

Cada plugin tarda unos segundos. Al terminar, `config.xml` y `package.json`
quedan con la lista de plugins.

## Compilar

Desde la raíz del proyecto, con firma de release y versión que sube sola:

```bash
node tools/apk.mjs            # o doble clic en "Actualizar APK.cmd"
```

Eso deja `dist/Cuanto-<versión>.apk` firmado, listo para instalar. Es el camino
recomendado: fija el JDK, el `gradle-home` y el `TMP` del proyecto, así que no
depende de cómo esté configurada la PC. Detalle de los flags en el
[README principal](../README.md#el-apk-y-el-actualizador).

Para un APK de depuración con el script de siempre:

```bash
.\build.cmd
```

El script fija todo lo que hay que fijar y al final te dice dónde quedó el APK:

```
platforms/android/app/build/outputs/apk/debug/app-debug.apk
```

Con el teléfono conectado por USB y depuración activada:

```powershell
.\build.ps1 -Run
```

Y para tener las herramientas (una sola vez, si faltan):

```powershell
node ..\tools\get-gradle.mjs   # Gradle 8.14.2  (~130 MB)
node ..\tools\get-jdk.mjs      # JDK 21        (~195 MB)
```

### Por qué el proyecto trae su propio JDK

El JBR que instala Android Studio hoy es **Java 25**. Gradle 8.14.2 —el que exige
`cordova-android 15`— solo soporta hasta Java 24 y muere con:

```
Unsupported class file major version 69
```

Por eso `build.ps1` prefiere `.tools/jdk-21` antes que el JBR. Si algún día
actualizas Cordova a una versión que soporte Java 25, puedes borrar esa carpeta.

### Sobre la firma

El APK de depuración se firma con `~/.android/debug.keystore`, que Android
Studio genera sola. Si instalas un APK compilado en otra máquina y luego el
tuyo, Android lo rechaza por firma distinta: desinstala el anterior primero.

---

## Qué se configuró y por qué

| Ajuste en `config.xml` | Motivo |
|---|---|
| `scheme=https` + `hostname=localhost` | **Lo más importante.** Con `file://` el WebView bloquea IndexedDB y la app no guarda nada. Con `https://localhost` funciona todo |
| `access origin="*"` | La app llama a la Function de Cloudflare en otro dominio |
| `Orientation=portrait` | La app está diseñada a una columna |
| `StatusBarOverlaysWebView=true` | Deja que el `env(safe-area-inset-top)` del CSS haga su trabajo |
| `background #0A0C10` | Que el destello del arranque no sea blanco |
| `AndroidInsecureFileModeEnabled=false` | Evita el modo `file://` antiguo |

`tools/build-www.mjs` hace dos cosas que el WebView necesita:

1. Inyecta `<script src="cordova.js"></script>` **antes** del módulo principal.
   Sin eso no existe el puente y la cámara no responde.
2. Quita el `<link rel="manifest">` (una app nativa no se "instala" como PWA).

---

## Las tasas ya vienen configuradas

No hay que hacer nada: la app llama directo a

```
https://ve.dolarapi.com/v1/dolares
```

que manda CORS abierto y trae el BCV (oficial) y el paralelo (promedio) en una
sola respuesta. Funciona igual en el APK que en la web.

Solo si querés usar tu propia Function: **Ajustes → Servidor de tasas
(avanzado)** y pegás la URL completa (`https://tu-app.pages.dev/api/rates`).
Dejando el campo vacío gana dolarapi.

---

## Si algo falla

| Síntoma | Causa |
|---|---|
| Se queda en el logo / "No se pudo abrir la base local" | El WebView está en `file://`. Revisa `scheme=https` y `hostname=localhost` |
| La cámara no abre | Falta `cordova-plugin-camera` o no se recompiló después de añadirlo |
| Las tasas no actualizan | El teléfono no tiene red, o en Ajustes quedó una URL propia que no responde (vacío = dolarapi) |
| Pantalla en blanco | `www/` vacío: corre `npm run www` |
| Gradle falla con "SDK location not found" | Falta `ANDROID_HOME` o el `local.properties` |
| Gradle muere con `Failed to load native library 'native-platform.dll'` | El `~/.gradle` de la PC está corrupto. `tools/apk.mjs` ya usa `.tools/gradle-home` y lo esquiva |
| Gradle falla con `AccessDeniedException` en `%TEMP%` | Procesos hijos sin permiso de escritura en el temp del sistema. `tools/apk.mjs` apunta `TMP`/`TEMP` a `.tools/tmp` |
| `build.ps1` no arranca: "la ejecución de scripts está deshabilitada" | Llamá al `.cmd` (`build.cmd` / `Actualizar APK.cmd`), que invoca PowerShell con `-ExecutionPolicy Bypass` |

En **Ajustes → Sistema** la app muestra el origen actual y si IndexedDB está
disponible. Es la forma rápida de confirmar que el empaquetado quedó bien.
