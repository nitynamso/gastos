# Cuánto

App web para llevar **gastos e ingresos en bolívares**, con el equivalente en
dólares a la **tasa real del día (BCV y el promedio del paralelo)**. Instalable en el teléfono,
funciona **sin internet** y dice claramente **en qué se fuga la plata**.

---

## Lo que ya hace

| | |
|---|---|
| 💸 **Registro en 3 toques** | Teclado numérico propio, Gasto/Ingreso, categoría, fecha y listo |
| ⌨️ **O escribís y listo** | `35k mercado ayer` → monto, moneda, fecha y categoría. `20$ cena`, `1,5m alquiler` |
| 🔁 **Lo de siempre** | Los gastos que repetís aparecen como chips: un toque y queda cargado |
| ⏰ **Recordatorio de las 21:00** | Todos los días, aunque no hayas registrado. Al tocarlo abre el registro (solo APK) |
| 📊 **Resumen semanal** | Los domingos al mediodía: cuánto gastaste y en qué (solo APK) |
| 🇻🇪 **Bs y $ a la vez** | Escribes en bolívares o en dólares; ves la conversión en vivo |
| 🔒 **Tasa congelada** | Cada gasto guarda la tasa con la que se registró. Nunca se recalcula con la de hoy |
| 📶 **Offline de verdad** | Todo vive en el teléfono (IndexedDB). La red es opcional |
| 📊 **Día · Mes · Año** | Barras, mapa de calor de 26 semanas, top de días más caros, patrón semanal |
| 🍩 **Por categoría** | Donut + ranking con porcentajes y comparación contra el periodo anterior |
| 💡 **Insights** | "En Bs gastaste 18% más pero en dólares 3% menos: es inflación, no estilo de vida" |
| 📎 **Capturas opcionales** | Foto del pago desde la cámara, comprimida a WebP antes de guardar |
| 🧾 **Deudas con abonos** | Anotas lo que debes y **no cuenta como gasto**; abonás por partes y cada abono registra su gasto con la tasa de ese día |
| 💾 **Respaldo** | Exporta JSON completo o CSV para Excel/Google Sheets |

---

## Probarlo ahora

```bash
node server.mjs
# → http://localhost:5173
```

O doble clic en `Iniciar Cuanto.cmd`, que hace lo mismo y abre el navegador.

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

**Por defecto la app llama directo a `https://ve.dolarapi.com/v1/dolares`.** Esa
API permite CORS, así que funciona igual en la web y dentro del APK, sin
configurar nada y sin servidor propio de por medio.

Una sola llamada trae las dos tasas:

```json
[
  { "fuente": "oficial",  "promedio": 934.2954,   "fechaActualizacion": "..." },
  { "fuente": "paralelo", "promedio": 1082.231865, "fechaActualizacion": "..." }
]
```

| En la app | Sale de | Se muestra como |
|---|---|---|
| `bcv` | `oficial.promedio` | **BCV** |
| `binance` | `paralelo.promedio` | **Promedio** |

> El id interno sigue siendo `binance` (así está guardado en IndexedDB y en cada
> movimiento desde la 1.0.0). Cambiar la etiqueta no toca los datos ya
> registrados: en la app se lee **Promedio**.

- **Sin histórico:** dolarapi solo publica la tasa del día (ignora cualquier
  fecha). Cada tasa que se obtiene queda guardada en IndexedDB con su día, y para
  una fecha pasada la app usa la última conocida y la marca como vieja.
- **Nunca se cae la app:** sin red se usa la última tasa guardada (`stale: true`).
  Y en **Ajustes → Tasa del día** puedes escribirla a mano.
- **Cambiar la ruta:** en **Ajustes → Servidor de tasas (avanzado)**. Si dejás el
  campo vacío gana dolarapi; si pegás una URL propia, la app usa esa.

### El endpoint propio (opcional)

Sigue existiendo `GET /api/rates?date=YYYY-MM-DD` en `functions/api/rates.js`
(Pages Function) y en `server.mjs`, con la forma vieja:

```json
{
  "date": "2026-12-03",
  "bcv":     { "rate": 934.2954, "source": "dolarapi", "stale": false },
  "binance": { "rate": 1082.2319, "buy": 1082.23, "sell": 1082.23, "spread_pct": 0, "samples": 0 },
  "sources": ["dolarapi"],
  "degraded": false
}
```

La app entiende **las dos formas** (`parseRatesPayload`), así que sirve para
tener tu propio caché o para seguir usando la Function si algún día la querés.
Además de dolarapi, ese endpoint mantiene respaldos: BCV también prueba
`pydolarve` y el scraping de `bcv.org.ve` (mediana de las que coincidan), y si
dolarapi falla el paralelo cae al P2P de Binance. Diagnóstico: `/api/rates?debug=1`.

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
    quick.js            entrada por texto ("35k mercado ayer")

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
node tests/app.test.mjs       # IndexedDB falso + render de las 5 pantallas
node tests/boot.test.mjs      # importa main.js y verifica que arranque
```

54 pruebas. Tres capas distintas:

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
- Barra con **4 secciones y el botón de agregar en el centro**: 5 ranuras, así el
  `+` cae exactamente en el medio. Ajustes no es sección: se entra por el
  **engranaje del encabezado de Hoy** (o con la tecla `S` en desktop).
- **Arrastrar la hoja hacia abajo para cerrarla**, con umbral o velocidad.
- El **botón/gesto atrás de Android cierra la hoja**, no la app.
- Curvas y duraciones de M3, `interactive-widget=resizes-content` para el teclado,
  soporte de `prefers-contrast` y `forced-colors`.

La skill original (Kotlin/Compose) vive en `skills/mobile-android-design/` y la
traducción concepto por concepto, con lo que **no** se puede portar, está en
[`skills/mobile-android-design/ADAPTACION-WEB.md`](skills/mobile-android-design/ADAPTACION-WEB.md).

---

## Llevarla a nativa (Cordova)

La app es **100 % local**: no habla con Supabase ni con ninguna base de datos en
la nube. La única llamada de red es la de las tasas, y va **directo a
`ve.dolarapi.com`** (que permite CORS), así que el APK funciona sin configurar
nada. Cloudflare solo hace falta para alojar la web; la Function `/api/rates` es
opcional.

El proyecto Android ya está armado en [`native/`](native/README.md): `config.xml`
con el esquema correcto, `package.json` con los scripts y `www/` generado desde
esta misma carpeta (sin duplicar código).

```bash
cd native
npm install
npx cordova platform add android
npx cordova plugin add cordova-plugin-camera cordova-plugin-statusbar cordova-plugin-splashscreen
npm run build
```

### Lo que se adaptó en el código

| Pieza | Qué hace |
|---|---|
| `takePhoto()` en `sheet.js` | Usa `cordova-plugin-camera` si existe (DATA_URL, 1600 px, orientación corregida); si no, cae al input del navegador. Cancelar no rompe nada |
| `config.xml` → `scheme=https` | **Sin esto no hay IndexedDB** y la app no guarda nada |
| `Ajustes → Servidor de tasas` | URL absoluta del endpoint; en nativo no existe `/api` |
| `Ajustes → Sistema` | Muestra el origen actual y si IndexedDB y la cámara están disponibles |
| `NATIVE` en `main.js` | Detecta `cordova`/`Capacitor`: no registra service worker, conecta el botón atrás y el evento `resume` |
| `db.js` | Error explícito si el WebView no expone IndexedDB |

Guía completa de compilación y diagnóstico: [`native/README.md`](native/README.md).

### Lo que falta si quieres cuenta y multi-dispositivo

`supabase/schema.sql` ya está escrito (tablas, RLS por usuario, bucket de
capturas), pero **no hay una línea de cliente que lo use**. Activar la nube
implica: login con magic link, cola de subida (outbox), pull incremental y
subida de capturas a Storage. Antes de eso, `cordova-plugin-sqlite` o
`@capacitor-community/sqlite` no son necesarios: IndexedDB rinde bien hasta
decenas de miles de movimientos.

---

## Escribir en vez de tocar

En la hoja de registro, debajo del monto, hay un campo donde podés escribir el
movimiento completo. El teclado numérico sigue ahí; esto es un atajo, no un
reemplazo.

| Escribís | Queda |
|---|---|
| `35k mercado ayer` | Bs 35.000 · Mercado · ayer |
| `20$ cena` | $ 20 · Comida |
| `1,5m alquiler` | Bs 1.500.000 · Casa |
| `50 usd freelance` | $ 50 · Freelance · **ingreso** |
| `1.234,56 farmacia` | Bs 1.234,56 · Salud |
| `12000 taxi al trabajo` | Bs 12.000 · Transporte · nota "al trabajo" |

### Varios movimientos de una vez

La **coma** separa movimientos:

```
25.5$ aurora, 30$ comida
```

Son dos gastos distintos. La hoja muestra el total y la lista de lo que va a
guardar, y el botón pasa a decir **Guardar 2**. Cada uno conserva su monto, su
moneda y su fecha si la escribiste.

La coma decimal no parte nada: `1,5k mercado, 2k taxi` son dos movimientos, no
tres. Si un trozo no tiene monto, aparece como **"No entendí"** en la lista en vez
de perderse.

### Categorías por la inicial

Mientras escribís, si la última palabra coincide con el comienzo de una categoría
aparecen las que empiezan así:

- `35k c` → muestra **Comida** y **Casa**; tocás la que quieras.
- `35k g` → solo **Gasolina**, así que se completa sola al confirmar (Enter, coma
  o al salir del campo).

Las letras suelta `k` y `m` no sugieren nada: son multiplicadores del monto.

### Lo de siempre, en un toque

Con el uso, la hoja aprende qué repetís. Arriba de las categorías aparecen hasta
**5 chips** con esos movimientos: `pasaje Bs 15`, `café Bs 5`, `uber $ 3`.
Tocás uno y la hoja queda cargada —monto, moneda, categoría y nota—; solo falta
**Guardar**.

Cómo se calcula (`js/lib/frequent.js`, función pura):

- Mira los últimos **90 días** del tipo que estés registrando (gasto o ingreso).
- Agrupa por **categoría + nota**: "pasaje" y "pasaje al centro" son distintos.
  Sin nota, agrupa solo por categoría.
- Se queda con los que aparecen **2 veces o más** y ordena por frecuencia.
- El monto es el **que más repitió** (no el último): si pagaste el pasaje 4 veces
  a 15 y una a 20, propone 15.

---

## Escanear el recibo (OCR)

Cuando adjuntás una captura en el registro, la app **lee el total** de la foto y
te lo deja escrito en el monto. Solo en el APK.

| | |
|---|---|
| Motor | **Google ML Kit**, con el modelo **dentro del APK** |
| Internet | **No hace falta**, ni siquiera la primera vez |
| Qué busca | La línea de `TOTAL` / `MONTO TOTAL` / `TOTAL A PAGAR`, y toma el último monto de esa línea |
| Qué evita | `SUBTOTAL`, IVA, descuentos y las cantidades de los artículos |
| Moneda | Por el símbolo o la palabra: `$`/`USD` → dólares; `Bs`/`REF` → bolívares |
| Nota | Si la nota está vacía, pone el nombre del comercio (sirve para los frecuentes) |
| Si no encuentra el total | No toca el monto y te avisa: lo escribís a mano |

Debajo de la foto queda una línea con lo que leyó (`Leí: TOTAL BS 1.160,00`), para
que veas de dónde salió el número.

### El plugin es propio

El plugin público ([`cordova-plugin-ocr`](https://www.npmjs.com/package/cordova-plugin-ocr))
**está roto**: su `plugin.xml` declara la clase `com.bszar.ocrplugin.OCRText` pero
el Java define `com.neutrinos.mltextplugin.Mltext`, y el JS llama a un servicio
con otro nombre. No compila ni funcionaría.

Por eso el proyecto trae el suyo en [`native/plugins-local/mlkit-ocr/`](native/plugins-local/mlkit-ocr):
~90 líneas de Java, un `plugin.xml` y un JS de 8 líneas. Usa el modelo
**incluido** (`com.google.mlkit:text-recognition`), no el que descarga Play
Services, justamente para que funcione sin red.

> Costo: el APK crece ~4 MB por el modelo. Es el precio de que el OCR funcione
> sin internet.

### Asistente con IA (fase 1)

En **Ajustes → Asistente (IA)** se pega la **API key de DeepSeek**. Con eso la app
puede ordenar los recibos con un modelo (fase siguiente).

- La clave **no viaja dentro del APK**: la escribe cada usuario y se guarda en el
  IndexedDB de ese teléfono.
- **No se incluye en los respaldos** (`exportAll` la excluye a propósito: un JSON
  de respaldo puede terminar compartido).
- Se muestra enmascarada (`sk-…cdef`) y hay un botón para borrarla.
- **"Probar conexión"** consulta `GET /v1/models`, que no consume tokens: sirve
  para saber si la clave vale sin gastar saldo.
- La API de DeepSeek permite CORS desde el teléfono, así que no hace falta un
  servidor intermedio.

Modelo elegido: `deepseek-flash` — es el barato y además entiende imágenes, que es
lo que hace falta para leer el recibo directamente.

#### Ordenar el recibo (fase 2)

Con la clave puesta, después de adjuntar la foto aparece **"Ordenar con IA"**.

1. Manda la foto en JPEG (máximo 1024 px) **y** el texto del OCR, para que el
   modelo tenga dos fuentes.
2. Le pide `response_format: json_object`, así no hay que parsear prosa.
3. Devuelve los ítems con **descripción, monto, categoría, tipo y "para quién"**.
4. Los carga en la **lista de lote** (la misma de las comas): se revisan y recién
   ahí se guardan. **Nada se guarda solo.**

Guardas:

- **Categorías cerradas**: el prompt le da los ids reales y `normalizeAiReceipt`
  descarta cualquier categoría inventada (cae en "Otros").
- **Montos válidos**: los que no son números positivos se tiran.
- **Sin ítems pero con total**: se guarda un solo movimiento con el total.
- **La moneda que dice el modelo manda** sobre la del formulario (si dice `USD`,
  los ítems van en dólares).
- **Si falla** (sin red, clave vencida, saldo), avisa y **deja todo como estaba**:
  el monto del OCR sigue puesto.

"para" va a la **nota** del movimiento, excepto cuando es "casa" (el caso normal):
`Galleta · personal`. Así los frecuentes lo agrupan sin inventar un campo nuevo.
Si la descripción ya nombra al destinatario (`Cobro a Aurora`), no se repite.

#### Corregir hablándole (fase 3)

Debajo de la lista aparece un campo:

> Corregí: *"la galleta es personal, lo de Aurora es ingreso"*

Al dar Enter, el modelo **reescribe el JSON** y la lista se actualiza en el momento.

- **No vuelve a leer la foto**: se le manda el JSON anterior y la frase. Es la
  llamada más barata de todas (~300 tokens), porque no lleva imagen.
- **Mantiene lo que no mencionaste**: el prompt se lo pide explícitamente.
- **Solo aparece** cuando la lista la armó el modelo; si la escribiste a mano,
  no hay nada que corregir por chat.
- Se puede corregir varias veces seguidas: cada vuelta parte del último JSON.

#### Que aprenda (fase 4)

Cada corrección deja una **regla**: la palabra que identifica el ítem y cómo
quedó (categoría, tipo de movimiento y destinatario).

- Se guardan en `kv` → `aiRules` (**sí van en el respaldo**: es tu
  configuración, no una clave).
- **Se aplican solas** antes de mostrar la lista: si el modelo vuelve a decir que
  la galleta es un gasto, la regla la deja como ingreso. No hace falta corregir
  dos veces lo mismo ni gastar una llamada.
- También **se le recuerdan al modelo** en el prompt (las 8 más recientes), para
  que acierte de entrada.
- Tolera plurales: `galleta` aplica a `galletas`.
- Ajustes → Asistente muestra **cuántas reglas aprendió** y permite borrarlas.

Se aprende **solo de lo que cambió**: si corregís un ítem que el modelo ya había
puesto bien, no se guarda nada redundante.




## Color de la app

En Ajustes → **Color de la app** hay 7 temas (Cuánto, Aurora, Océano, Menta,
Fuego, Rosa, Ámbar) y un **color personalizado** libre.

Un tema es solo un **tono** y una saturación: el resto de la paleta —fondo,
superficies, líneas, brillos— se **deriva** con luminosidades fijas. Eso es lo
que garantiza que se vea bien: el contraste no depende del color que elijas.

- `pickAccent()` elige el color del acento y **ajusta su luminosidad** hasta que
  el texto encima llegue a 4.5:1. Hacía falta: el violeta de Aurora caía justo
  en el punto donde ni blanco ni negro contrastaban lo suficiente.
- El **tema por defecto no toca nada**: `paletteFor()` devuelve `null` y queda el
  CSS original, sin cálculos.
- Las sombras y brillos que estaban fijos en cian ahora usan `--accent-rgb`, así
  que el halo del botón + sigue el color del tema.
- Hay una prueba que recorre los 7 temas × 2 modos y verifica tres contrastes:
  acento vs fondo, texto del botón, y texto principal vs superficie. Más otra con
  colores extremos (`#FFFF00`, `#000000`, `#FFFFFF`) para el personalizado.

La paleta se aplica en `applyTheme()`, que la recalcula cuando cambiás de tema o
de modo claro/oscuro.

---

## El recordatorio de las 21:00

Todos los días a las 21:00 el teléfono avisa: **"¿Registraste lo de hoy?"**. Tocar
la notificación abre la hoja de registro.

- **Es a propósito que avise siempre**, aunque ya hayas registrado: la idea es no
  olvidarse, no solo avisar cuando falta algo.
- **Solo funciona en el APK.** En el navegador no hay notificaciones programadas
  confiables; en Ajustes la fila lo dice.
- **Se apaga en Ajustes → Recordatorios** y no vuelve a pedir permiso.
- **Se reprograma en cada arranque y al volver del segundo plano**, porque Android
  borra las alarmas cuando reiniciás el teléfono. El plugin además trae un
  `RestoreReceiver` que las rearma solo.
- **Puede llegar unos minutos tarde.** En Android 12+ el sistema usa alarmas
  inexactas salvo que la app pida `SCHEDULE_EXACT_ALARM`; para un recordatorio
  cotidiano es un intercambio razonable (no gasta batería ni requiere permiso
  especial).

Plugin: [`cordova-plugin-local-notifications-continued`](https://www.npmjs.com/package/cordova-plugin-local-notifications-continued),
con la lógica aislada en `js/lib/reminders.js` (si no hay plugin, no hace nada).

### Aviso de deudas

Un día antes del vencimiento, a las 9:00: **"Vence mañana — Alquiler · faltan
Bs 800,00"**. Al tocarlo abre la pestaña Deudas. Se apaga en Ajustes →
Recordatorios, junto al diario.

- Solo avisa de deudas **pendientes y con fecha**: las pagadas o sin fecha no
  generan nada.
- Muestra el **saldo real**, no el monto original (si ya abonaste, avisa lo que
  falta).
- **Se reprograma todo** cada vez que cambiás una deuda: se cancelan todos los
  avisos y se vuelven a crear. Así no queda un recordatorio huérfano de algo que
  ya pagaste o cuya fecha moviste.
- Si el "día antes" ya pasó (por ejemplo, anotaste una deuda que vence mañana por
  la tarde), no se programa nada.

### Resumen semanal

Los **domingos al mediodía**:

> **Tu semana** — Gastaste Bs 12.345 ($ 11,50) en 8 movimientos · lo más: Comida

Al tocarlo abre Análisis. Se apaga en Ajustes → Recordatorios.

- **Los números se calculan al programarlo**, y como todo se reprograma cada vez
  que guardás un movimiento, el texto siempre refleja la semana real. Es un aviso
  de una sola vez justamente por eso: no repite cifras viejas.
- **Solo cuenta la semana en curso** (lunes a domingo), con la tasa congelada de
  cada movimiento.
- **Si no hubo movimientos, no avisa.** Si solo hubo ingresos, lo dice en vez de
  mostrar "gastaste 0".




Lo que entiende:

- **Monto:** `35k`, `35 mil`, `1,5k`, `2m`, `1,5 millones`, `1.234,56`, `1234`.
  Si el número lleva puntos de miles se lee como miles (`1.234` = mil doscientos).
- **Moneda:** `$`, `usd`, `dólares` → dólares; `bs`, `bolívares` → bolívares. Si no
  dice nada, se usa la moneda que tenga el formulario.
- **Fecha:** `hoy`, `ayer`, `anteayer`, el nombre de un día (`el martes`), `3 dic`
  o `28 nov`.
- **Categoría:** por cómo se dice en la calle (`mercado`, `pasaje`, `luz`, `farmacia`,
  `netflix`…) o por el nombre de la categoría. Si aparece más de una, gana la que
  esté primero en la frase.
- **Tipo:** `sueldo`, `cobré`, `venta` → ingreso; `pagué`, `gasté` → gasto.
- **Nota:** todo lo que sobra, sin perder nada.

La nota se aplica al confirmar (Enter o al salir del campo), no mientras escribís,
para que no queden pedazos de palabra a medio tipear. El parser vive en
`js/lib/quick.js` y es una función pura: se prueba sin navegador.

---

## Me deben: el mismo motor, al revés

La pantalla **Deudas** tiene un switch arriba:

```
[ Debo | Me deben ]
```

- **Debo** (`dir: 'owe'`, el valor por defecto) — lo que debés. No es gasto hasta
  que lo pagás.
- **Me deben** (`dir: 'owed'`) — lo que te deben. No es ingreso hasta que lo
  cobrás.

Es el mismo motor: mismas fechas, mismos abonos parciales, mismos recordatorios.
Lo único que cambia es el sentido del dinero y las palabras ("Pagada" →
"Cobrada", "Vence mañana" → "Te pagan mañana").

**Al cobrar** se crea una transacción de **ingreso** (no de gasto) y te pregunta
**en qué cuenta te la pagaron** — igual que al pagar te deja elegir de dónde
salió. Cada cuenta queda en el movimiento, así el saldo de cada banco es real.

El último lado que miraste se guarda en `debtsView` y la app abre ahí.


Una deuda **no vive** en `tx`. Tiene su propio almacén (`debts` en IndexedDB) y su
propia pantalla, así que **ningún total la cuenta**: ni el gasto del mes, ni el
día promedio, ni las gráficas de Análisis. Sale automáticamente de todo porque no
es una transacción.

```
debt = { what, amountCents, currency, categoryId, dueDate,
         rateRef,                                    ← tasa de referencia al anotarla
         payments: [ { amountCents, day, rate,
                       rateSource, txId } ],         ← los abonos, cada uno con su gasto
         paidAt, paidDay,                            ← se llenan cuando el saldo llega a 0
         deletedAt }
```

## Deudas: se puede abonar por partes

Cada deuda admite **abonos**: pagos parciales con su propia fecha y su propia tasa.
El saldo se calcula solo (`amountCents − suma de abonos`) y es lo que se muestra en
la lista y suma en el total.

**Cada abono hace esto:**

1. Crea una transacción real (`expense`) por **el monto del abono**, en la moneda
   de la deuda y **con la tasa de ese día** — igual que cualquier gasto.
2. Guarda el abono en `payments` con el `txId` de esa transacción.
3. Suma a los gastos del mes, al neto y a las gráficas **solo lo abonado**.

La deuda sigue pendiente hasta que el saldo llega a cero; ahí pasa a *Pagadas*.
Sin escribir nada en el campo de monto, el abono es por todo el saldo (equivale a
"pagar la deuda").

**Para deshacer:** en el detalle de la deuda cada abono tiene su botón de borrar,
que elimina el gasto que generó y devuelve el saldo. *Volver a pendiente* borra
todos los abonos de una vez.

Una diferencia a propósito: el equivalente en Bs de una deuda en dólares se
calcula **con la tasa de hoy**, no con la de cuando la anotaste. Lo que debes
cuesta hoy, aunque no sea un gasto todavía. Los gastos ya registrados siguen
congelados como siempre.

En `dist/` los respaldos JSON incluyen `debts`, y borrar todo también las borra.
Las deudas de versiones anteriores (que guardaban un solo `paidTxId`) se migran
solas a la lista de abonos al leerlas.

---

## Publicación: dos sitios

| Sitio | Qué se sube | Para qué |
|---|---|---|
| **cuanto.neoweb.lat** | la carpeta `site/` | La web: presentación, capturas y el botón de descarga |
| **update.cuanto.neoweb.lat** | la carpeta `dist/` | El canal **público**: `version.json` + APK **sin Servicios** |
| **update.cuanto.neoweb.lat/personal** | la subcarpeta `dist/personal/` | El canal **personal**: con Servicios |

### Dos canales del mismo código

El módulo **Servicios** (las pantallas de streaming) es de uso personal: no va en
la app que se reparte. `js/lib/build.js` lo prende o lo apaga, y se reescribe en
cada compilación.

```bash
node tools/apk.mjs             # público: sin Servicios → dist/
node tools/apk.mjs --personal  # personal: con Servicios → dist/personal/
```

Cada canal tiene su propio `version.json`, así que se actualizan por separado y
nunca se pisan: el público no recibe la versión personal ni al revés.

El botón de la web apunta a `update.cuanto.neoweb.lat/Cuanto.apk` (el alias de
nombre fijo), así siempre descarga la última sin tocar el HTML.

La app consulta `update.cuanto.neoweb.lat/version.json` **una vez al día**, al
arrancar. Si hay una versión más nueva, aparece una tarjeta en Hoy; al tocarla se
abre el navegador y se instala encima. Android **siempre** pide confirmar: no
existe instalación silenciosa.

El APK se firma con **v2 + v3**, porque algunos instaladores (MIUI) rechazan un
APK firmado solo con v2 y muestran "problema al analizar el paquete".

### Publicar una versión nueva

1. `node tools/apk.mjs` → sale el APK nuevo y `dist/version.json` actualizado.
2. Subir `dist/` completa a `update.cuanto.neoweb.lat`.
3. Listo: quien tenga la app ve el aviso.

Las capturas de la web (`site/img/`) se generan con `tools/shot.mjs` sobre
`_site.html`, que siembra datos de ejemplo para que las pantallas no salgan vacías.

## El APK y el actualizador

Dos lanzadores en la raíz, sin comandos que recordar:
| Archivo | Qué hace |
|---|---|
| `Iniciar Cuanto.cmd` | Levanta la app web en http://localhost:5173 y abre el navegador |
| `Actualizar APK.cmd` | Sube la versión, regenera `www/`, compila, firma y deja el APK en `dist/`. Si hay un teléfono conectado por USB, lo instala |

### Compilar el APK

```bash
node tools/apk.mjs                 # release firmado, 1.0.1 -> 1.0.2
node tools/apk.mjs --bump minor    # salto de versión explícito (minor | major)
node tools/apk.mjs --no-bump       # reconstruye sin tocar la versión
node tools/apk.mjs --install       # además lo instala por USB (adb)
node tools/apk.mjs --debug         # APK de depuración, sin tu keystore
```

Cada compilación deja en `dist/`:

- `Cuanto-<versión>.apk` — el APK firmado, listo para pasar al teléfono.
- `Cuanto.apk` — lo mismo con nombre fijo, cómodo para un enlace de descarga que nunca cambie.
- `version.json` — versión, `versionCode`, tamaño y `sha256`. Es el manifiesto que leerá el actualizador por internet.

El `versionCode` lo deriva Cordova de la versión (`major*10000 + minor*100 + patch`), así que cada build sube el número y Android acepta la instalación encima de la anterior.

### La firma

La primera vez hay que crear la keystore:

```bash
node tools/make-keystore.mjs
```

Queda en `native/keystore/` (`cuanto-release.jks` y `signing.json` con las credenciales), **ignorada por git**.

> ⚠️ **Guardá una copia de `native/keystore/` fuera del proyecto.** Android exige la misma firma para actualizar una app ya instalada: si perdés esos dos archivos no vas a poder actualizar el APK, solo desinstalar y empezar de cero.

Un APK firmado con otra keystore no se instala encima del anterior. Si tenías el APK de depuración viejo instalado, desinstalalo una vez:

```bash
adb uninstall app.cuanto.movil
```

### El build no depende de cómo esté la PC

`tools/apk.mjs` resuelve todo solo:

- Usa el JDK 21 de `.tools/` (Gradle 8.14.2 no soporta Java 25, que es lo que trae Android Studio).
- Usa un `gradle-home` y un `TMP` **dentro del proyecto**, porque el `~/.gradle` de algunos equipos tiene la librería nativa corrupta y Gradle ni arranca.
- Toma `ANDROID_HOME` de `%LOCALAPPDATA%\Android\sdk`.
- No pasa por PowerShell, así que la política de ejecución de scripts no lo bloquea.

### Actualizador por internet (preparado, falta activarlo)

La base ya está: la app muestra su versión real en **Ajustes → Sistema** (se inyecta desde `config.xml` en cada build) y cada compilación publica `dist/version.json`.

Para activarlo falta:

1. Subir `dist/` a un hosting con URL estable (Cloudflare Pages sirve).
2. En `js/screens/settings.js`, un botón *Buscar actualización* que haga `fetch` de `version.json`, lo compare con `APP_VERSION` y, si hay una más nueva, abra el enlace de descarga del APK.
3. En `config.xml`, el permiso `REQUEST_INSTALL_PACKAGES` para que Android ofrezca instalarlo.

Android **siempre** pide confirmación para instalar: el actualizador puede bajar el APK y abrir el instalador, pero el toque final en *Instalar* es del usuario.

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
