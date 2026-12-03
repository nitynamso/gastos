# Cuánto

App web para llevar **gastos e ingresos en bolívares**, con el equivalente en
dólares a la **tasa real del día (BCV y Binance P2P)**. Instalable en el teléfono,
funciona **sin internet** y dice claramente **en qué se fuga la plata**.

---

## Lo que ya hace

| | |
|---|---|
| 💸 **Registro en 3 toques** | Teclado numérico propio, Gasto/Ingreso, categoría, fecha y listo |
| 🇻🇪 **Bs y $ a la vez** | Escribes en bolívares o en dólares; ves la conversión en vivo |
| 🔒 **Tasa congelada** | Cada gasto guarda la tasa con la que se registró. Nunca se recalcula con la de hoy |
| 📶 **Offline de verdad** | Todo vive en el teléfono (IndexedDB). La red es opcional |
| 📊 **Día · Mes · Año** | Barras, mapa de calor de 26 semanas, top de días más caros, patrón semanal |
| 🍩 **Por categoría** | Donut + ranking con porcentajes y comparación contra el periodo anterior |
| 💡 **Insights** | "En Bs gastaste 18% más pero en dólares 3% menos: es inflación, no estilo de vida" |
| 📎 **Capturas opcionales** | Foto del pago desde la cámara, comprimida a WebP antes de guardar |
| 💾 **Respaldo** | Exporta JSON completo o CSV para Excel/Google Sheets |

---

## Probarlo ahora

```bash
node server.mjs
# → http://localhost:5173
```

Sin `npm install`. Sin build. No hay dependencias: es HTML, CSS y JavaScript
moderno servido tal cual. (Node 18+ solo hace falta para el servidor local.)

El arranque es tolerante:

- Si el puerto está libre, arranca y **te imprime la IP de tu red local** para
  abrirlo desde el teléfono.
- Si ya hay un Cuánto corriendo, te lo dice y sale limpio (no duplica).
- Si el puerto lo ocupa otra cosa, toma el siguiente libre y te avisa.
- Para fijar el puerto: `node server.mjs --port 8080`.

Para probarlo en el teléfono, ábrelo desde la IP de tu computadora en la misma
red: `http://192.168.x.x:5173`. Para instalarlo como app hace falta HTTPS, así que
usa el despliegue de abajo.

---

## Desplegar gratis en Cloudflare Pages

### Opción A · Subida directa (2 minutos, sin cuenta de GitHub)

1. Entra a [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.
2. Arrastra esta carpeta completa (incluye `functions/`).
3. Cloudflare te da una URL `https://algo.pages.dev`. Ábrela en el teléfono y elige
   **"Agregar a pantalla de inicio"**. Ya queda como app.

### Opción B · Desde Git (recomendado para iterar)

1. Sube el repo a GitHub.
2. Pages → **Connect to Git** → elige el repo.
3. **Build command:** vacío. **Build output directory:** `/`.
4. Deploy.

Cada `git push` redepliega. El plan gratuito no cobra ancho de banda ni tiene
límite de visits: sirve para siempre.

---

## Cómo funcionan las tasas

El endpoint `GET /api/rates?date=YYYY-MM-DD` vive en `functions/api/rates.js`
(Cloudflare Pages Function) y en `server.mjs` para desarrollo. Devuelve:

```json
{
  "date": "2026-12-03",
  "bcv":     { "rate": 934.2954, "source": "dolarapi", "stale": false, "confidence": "high" },
  "binance": { "rate": 1078.1, "buy": 1078.1, "sell": 1077, "spread_pct": 0.1, "samples": 30 },
  "sources": ["dolarapi", "binance_p2p"],
  "degraded": false
}
```

- **BCV:** consulta tres fuentes (API espejo + `dolarapi` + scraping de
  `bcv.org.ve`) y usa la **mediana** de las que coincidan dentro de ±1%. Si solo
  responde una, la marca con `confidence: low`.
- **Binance P2P:** POST al endpoint público de anuncios, descarta anuncios raros y
  toma la **mediana** de precios de los mejores 15 (no el primero, que suele ser un
  outlier). Calcula compra, venta y **spread**.
- **Caché:** el día de hoy 20 min en la Cache API de Cloudflare; los días pasados
  30 días (una tasa publicada no cambia).
- **Nunca se cae la app:** si todo falla, se devuelve la última tasa conocida con
  `stale: true`. Y en **Ajustes → Tasa del día** puedes escribirla a mano.

Diagnóstico: `/api/rates?debug=1`.

---

## La decisión que hace la diferencia: la tasa se congela

En un país con devaluación, recalcular los gastos viejos con la tasa de hoy
destruye el análisis. Aquí cada movimiento guarda:

```
amount_original · currency_original · rate_used · rate_source · rate_date
amount_ves_cents · amount_usd_cents      ← congelados al guardar
```

Por eso "gasté 3.000 Bs en marzo" sigue costando lo que costó, y el total en
dólares del año es comparable. Los montos se guardan en **centésimas enteras**
(`bigint`), nunca en coma flotante.

Las fechas se agrupan en **America/Caracas**, no en UTC: un gasto de las 11 pm no
cae en el día siguiente.

---

## Tus datos

- Viven en el **IndexedDB** del navegador. Nadie más los ve.
- El navegador puede borrarlos si se queda sin espacio; la app pide
  `navigator.storage.persist()` y te avisa en Ajustes.
- **Respaldo:** Ajustes → *Respaldar todo* (JSON) o *Exportar a CSV*.
- Todavía **no hay nube**: la sincronización con Supabase es la fase siguiente, y
  es opcional por diseño. `supabase/schema.sql` ya está listo (tablas, RLS y
  bucket de capturas) para cuando la actives.

---

## Estructura

```
index.html              shell + sprite de iconos
app.css                 sistema de diseño completo (tokens, dark/light)
sw.js                   service worker: shell offline + tasas network-first
manifest.webmanifest    PWA: nombre, iconos, atajos

js/
  main.js               arranque, shell, acciones globales
  store.js              estado, datos semilla, agregados
  router.js             pestañas y re-render
  ui.js                 HTML seguro, toasts, bottom sheets
  charts.js             gráficas en SVG puro (barras, donut, heatmap)
  sheet.js              registro rápido, detalle y tasa manual
  screens/              home · moves · analytics · settings
  lib/
    db.js               IndexedDB (fuente de verdad)
    money.js            centésimas, formato es-VE, conversión
    dates.js            calendario en America/Caracas
    rates.js             tasas: caché, frescura, manual, fallback
    input.js            lógica del teclado numérico

functions/api/          Pages Function de tasas (y su núcleo compartido)
supabase/schema.sql     esquema + RLS para la fase de sincronización
server.mjs              servidor local sin dependencias
tools/                  iconos de la PWA y descarga de la skill de diseño
skills/                 skill mobile-android-design + su adaptación a web
tests/                  pruebas de lógica y de la app completa
```

---

## Pruebas

```bash
npm test                      # todo: imports + lógica + app + arranque

node tools/check-imports.mjs  # ¿cada import existe realmente como export?
node tests/logic.test.mjs     # dinero, fechas, tasas, teclado, gráficas
node tests/app.test.mjs       # IndexedDB falso + render de las 4 pantallas
node tests/boot.test.mjs      # importa main.js y verifica que arranque
```

38 pruebas. Tres capas distintas:

1. **`check-imports`** — un `import { x } from './y.js'` donde `x` no existe no da
   error de sintaxis: el navegador aborta el módulo entero y la pantalla se queda
   en el logo. Este chequeo lo detecta en un segundo.
2. **`app`** — levanta IndexedDB en memoria y renderiza las pantallas reales;
   atrapa errores de plantilla y de cálculo.
3. **`boot`** — importa `main.js` de verdad con un DOM de mentira y comprueba que
   `__cuantoReady` se marque. Es el test que dice "la app arranca", no solo que
   las piezas por separado funcionen.

> Nota: usa `node tests/...` y no `node --test`, porque el runner de Node lanza
> procesos hijos y algunos entornos restringidos lo bloquean.

---

## Diseño móvil · Material 3 adaptado a web

El diseño sigue los principios de **Material Design 3** traducidos a CSS y DOM
(no hay Kotlin aquí). Lo que se aplicó:

- Escala **tonal** de superficies en vez de sombras duras (se ve mejor en OLED).
- **Onda táctil** que nace donde pones el dedo + capa de estado al 9%.
- Barra inferior con **indicador tipo píldora**, alto de 68 px (el mínimo táctil de
  Android es 48 px; aquí el más pequeño es 44).
- **Arrastrar la hoja hacia abajo para cerrarla**, con umbral o velocidad.
- El **botón/gesto atrás de Android cierra la hoja**, no la app.
- Curvas y duraciones de M3, `interactive-widget=resizes-content` para el teclado,
  soporte de `prefers-contrast` y `forced-colors`.

La skill original (Kotlin/Compose) vive en `skills/mobile-android-design/` y la
traducción concepto por concepto, con lo que **no** se puede portar, está en
[`skills/mobile-android-design/ADAPTACION-WEB.md`](skills/mobile-android-design/ADAPTACION-WEB.md).

---

## Llevarla a nativa (Cordova / Capacitor)

Hoy la app es **100 % local**: no habla con Supabase ni con ninguna base de datos
en la nube. De Cloudflare usa **una sola cosa**: la Function `GET /api/rates`
(las tasas BCV/Binance) más el hosting estático de Pages.

Eso es buena noticia para empaquetarla: solo hay **una** llamada de red que
redirigir.

### Lo que ya está adaptado

| Pieza | Qué hace |
|---|---|
| `Ajustes → Servidor de tasas` | URL absoluta del endpoint. Obligatoria en nativo |
| `NATIVE` en `main.js` | Detecta `window.cordova` / `window.Capacitor` y no registra el service worker |
| `bridgeNative()` | Botón atrás de Android: cierra la hoja → vuelve a Hoy → sale. Y `resume` refresca la tasa |
| `db.js` | Mensaje claro si el WebView no permite IndexedDB |

### Pasos

1. **Crea el proyecto y copia la web**

   ```bash
   cordova create cuanto com.tuapp.cuanto Cuanto
   # copia index.html, app.css, manifest.webmanifest, icons/ y js/ a cuanto/www/
   ```

2. **`config.xml`** — lo importante:

   ```xml
   <!-- acceso a tu endpoint en Cloudflare y a Supabase si algún día lo activas -->
   <access origin="*" />

   <!-- cordova-android 10+ usa https://localhost por defecto: IndexedDB
        funciona. NO uses file:// -->
   <preference name="scheme" value="https" />
   <preference name="hostname" value="localhost" />
   ```

3. **Apunta la app a tu endpoint**: despliega primero en Cloudflare Pages
   (arrastrando la carpeta) y pega `https://tu-app.pages.dev/api/rates` en
   *Ajustes → Servidor de tasas*. La Function ya responde con
   `Access-Control-Allow-Origin: *`, así que el WebView la puede llamar aunque
   el origen sea `https://localhost`.

4. **Plugins** (opcionales pero recomendados):

   ```bash
   cordova plugin add cordova-plugin-statusbar      # barra de estado del color del tema
   cordova plugin add cordova-plugin-camera         # capturas más fiables que <input capture>
   cordova plugin add cordova-plugin-splashscreen
   ```

5. **Lo que puedes borrar del bundle nativo**: `sw.js`, `_headers` y
   `functions/` (eso vive en Cloudflare, no en la app).

### Lo que falta si quieres cuenta y multi-dispositivo

`supabase/schema.sql` ya está escrito (tablas, RLS por usuario, bucket de
capturas), pero **no hay una línea de cliente que lo use**. Activar la nube
implica: login con magic link, cola de subida (outbox), pull incremental y
subida de capturas a Storage. Antes de eso, `cordova-plugin-sqlite` o
`@capacitor-community/sqlite` no son necesarios: IndexedDB rinde bien hasta
decenas de miles de movimientos.

---

## Lo que sigue

- **Fase 3 · Sync:** login con magic link, outbox y sincronización bidireccional
  con Supabase (el esquema y las políticas ya están escritos).
- **Fase 4 · Más análisis:** comparación año contra año, proyección de cierre
  basada en hábitos.
- **Fase 5 · Presupuestos:** tope por categoría con alerta al 80%.

---

Hecho para llevar las cuentas como se llevan aquí: en bolívares, pensando en
dólares, sin depender de la señal.
