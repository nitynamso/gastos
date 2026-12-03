# Adaptación de la skill a la web

La skill original (`SKILL.md` + `references/`) enseña **Material Design 3 y Jetpack
Compose**, o sea Android nativo en Kotlin. Cuánto es una **PWA**: mismo teléfono,
mismo pulgar, pero el motor es el navegador. Este documento traduce los conceptos
que sí aplican y marca los que no, para no copiar código que aquí no corre.

> Regla: se copia el **principio de diseño**, nunca el código Kotlin.

---

## 1. Tabla de equivalencias

| Material 3 / Compose | En Cuánto (web) |
|---|---|
| `MaterialTheme.colorScheme.primary` | `var(--accent)` |
| `colorScheme.surfaceContainerHigh` | `var(--surface-2)` · `--surface-3` · `--surface-4` |
| `colorScheme.onSurfaceVariant` | `var(--text-2)` / `var(--text-3)` |
| `colorScheme.error` | `var(--expense)` |
| `Typography.titleLarge` | `.topbar h1` (25px, 720) |
| `Typography.autoSize` / display | `.hero-amount` (`clamp(34px, 11vw, 46px)`) |
| `FontFamily.Default` (Roboto) | stack del sistema: `ui-sans-serif, Roboto…` |
| `dp` | `px` (misma unidad práctica en CSS a densidad 1x) |
| `RoundedCornerShape(12.dp)` | `--r-sm: 11px` · `--r-md: 15px` · `--r-lg: 20px` |
| `ShapeDefaults.ExtraLarge` (28dp) | `.sheet { border-radius: 28px 28px 0 0 }` |
| `ElevatedCard` | `.card` (borde + superficie tonal, no sombra dura) |
| `ModalBottomSheet` | `.sheet` + `.scrim` (`openSheet()` en `js/ui.js`) |
| `Scaffold` + `NavigationBar` | `.app` + `.tabbar` |
| `NavigationBarItem` (indicador) | `.tab-ind` (píldora de 56×32 detrás del icono) |
| `FloatingActionButton` | `.fab` (56px, elevado, esquina 19px) |
| `Ripple` (`indication = ripple()`) | `spawnInk()` en `js/ui.js` + `.ink` en `app.css` |
| Capa de estado (8% al presionar) | `::before` con `opacity: .09` en `:active` |
| `snackbarHost` | `toast()` |
| `AlertDialog` | `confirmSheet()` |
| `contentDescription` | `aria-label` / `role="tab"` / `<title>` en SVG |
| `WindowSizeClass` | `@media (min-width: 640px)` (hoy solo centra el layout) |
| `@Preview` | `tests/app.test.mjs` (renderiza las 4 pantallas sin navegador) |
| `rememberSaveable` | `localStorage`/IndexedDB o estado del módulo (`ui` en pantallas) |
| Back handler (`OnBackPressedDispatcher`) | `history.pushState` + `popstate` en `openSheet()` |

---

## 2. Lo que NO se puede portar tal cual

- **Jetpack Compose**: no hay `@Composable`, ni recomposición, ni `remember`. Aquí el
  equivalente es HTML + re-render por pantalla (`js/main.js`).
- **Dynamic Color (Monet)**: el navegador no puede leer la paleta del fondo de
  pantalla de Android 12+. Lo más cercano es dejar que el usuario elija acento, o
  respetar `prefers-color-scheme` (ya se hace con el tema `auto`).
- **Predictive back animation**: la vista previa del gesto atrás es del sistema
  Android; en web solo se puede reaccionar a `popstate`, no animar la salida previa.
- **Haptics ricos**: `navigator.vibrate()` existe en Android y es tosco; en iOS no
  existe. Está usado con moderación y envuelto en `try`.
- **Navigation Compose / deep links tipados**: se resuelven con `?action=expense` y
  el manifiesto (`shortcuts`).
- **`LazyColumn`**: todavía no hay lista virtualizada. Con más de ~2.000 movimientos
  conviene añadirla (ventana de render + `IntersectionObserver`).

---

## 3. Reglas duras que sí se aplican siempre

1. **Objetivo táctil ≥ 48×48 px.** Botones 48, teclas 54, filas 62, iconos 44.
2. **Nada depende de `:hover`.** En el teléfono no existe.
3. **Safe areas.** `env(safe-area-inset-*)` arriba (notch) y abajo (barra de gestos).
4. **El botón atrás cierra la hoja abierta**, no la app.
5. **Respuesta inmediata al dedo** (< 100 ms): `:active` + onda antes de cualquier red.
6. **Contraste AA** sobre superficie; hay overrides para `prefers-contrast: more` y
   `forced-colors: active`.
7. **Una acción primaria por pantalla.** El FAB; el resto, secundario.
8. **Números tabulares** (`font-variant-numeric: tabular-nums`) para que las cifras
   no bailen al actualizarse.

---

## 4. Qué se aplicó en esta pasada

- Escala tonal de superficies (`--surface-4`, `--surface-5`) en vez de solo sombras.
- Curvas y duraciones de M3 (`--emph-dec`, `--emph-acc`, `--spring`, 150/250/400 ms).
- Onda táctil real que nace en el punto de contacto (`.ink` + `spawnInk`).
- Capa de estado al 9% en todos los controles.
- Barra inferior con **indicador tipo píldora** y alto de 68 px.
- Botones y chips en forma de píldora (forma "full" de M3).
- Hojas arrastrables hacia abajo para cerrar, con umbral de 120 px o velocidad.
- Botón/gesto atrás de Android integrado con el historial.
- Objetivos táctiles de 44–56 px y `touch-action: manipulation`.
- `interactive-widget=resizes-content` para que el teclado no tape el campo.
- Soporte de `prefers-contrast` y `forced-colors`.

## 5. Pendiente (cuando haya datos de verdad)

- Lista virtualizada para miles de movimientos.
- Transición compartida entre la fila y el detalle (container transform).
- Barra superior que colapsa al hacer scroll (large top app bar de M3).
- Selector de acento con 4 paletas derivadas del celeste.
