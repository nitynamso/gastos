# Plan — App de Gastos e Ingresos (VES + USD)

> Web app mobile-first, local-first, gratis de operar.
> Nombre de trabajo: **Cuánto** (se puede cambiar en 1 min).

---

## 1. Qué resuelve

Registrar en segundos cuánto entra y cuánto sale, en bolívares, sabiendo siempre el
equivalente en dólares a la tasa real (BCV y Binance P2P), y ver con claridad
**por dónde se fuga la plata**: por día, por semana, por mes y por año.

**Requisitos confirmados**

| # | Requisito | Cómo se cumple |
|---|---|---|
| 1 | Se adapta perfecto al teléfono | PWA instalable, diseño 100% móvil, uso con una mano |
| 2 | Gastos **e** ingresos | Un solo flujo de registro con toggle Gasto/Ingreso |
| 3 | Montos en **Bs** con equivalente en **$** | Doble moneda congelada por transacción |
| 4 | Tasa **BCV** + **Binance** | Worker en Cloudflare con multi-fuente, caché y fallback |
| 5 | Gráficas día / mes / año | Vistas Día, Semana, Mes, Año + heatmap |
| 6 | Qué días gasto más | Ranking de días + patrón por día de semana |
| 7 | Registro sencillo | 3 toques, teclado numérico propio, offline |
| 8 | Captura de pago opcional | Cámara/archivo → Storage, comprimida a WebP |
| 9 | Funciona local | IndexedDB como fuente de verdad, sin red |
| 10 | Supabase + Cloudflare gratis | Free tiers, sin tarjeta |

---

## 2. Stack

**Frontend**
- Vite + React 19 + TypeScript
- Tailwind CSS v4 + shadcn/ui (Radix) — accesible, targets táctiles ≥ 44px
- **Dexie.js** (IndexedDB) + `useLiveQuery` → la UI es reactiva y funciona sin red
- Zustand (estado de UI) · TanStack Query (tasas) · Zod (validación compartida)
- Recharts (gráficas) · date-fns con locale `es`
- `vite-plugin-pwa` (Workbox) → instalable, shell offline, actualización silenciosa

**Backend / Infra**
- **Supabase** (free): Postgres + Auth + Storage + RLS
- **Cloudflare Pages** (free): hosting, bandwidth ilimitado, `*.pages.dev`
- **Cloudflare Workers + KV + Cron** (free): proxy de tasas, caché y keep-alive

**Por qué así:** el frontend no depende del backend para funcionar. Supabase y
Cloudflare son *aceleradores*, no requisitos. Si mañana se cae todo, la app sigue
registrando gastos en el teléfono.

---

## 3. Local-first: cómo funciona de verdad

```
UI  ──escribe──►  IndexedDB  ──outbox──►  Supabase
     ◄─lee──────  (verdad)      (retry)      (respaldo/multi-device)
```

- Toda escritura va **primero** a IndexedDB. La UI responde en < 16 ms, con o sin red.
- Se encola en un `outbox` y se empuja a Supabase cuando hay conexión (con reintentos
  exponenciales y bandejas de error visibles).
- IDs generados en el cliente (**UUIDv7**, ordenable por tiempo) → no hay colisiones
  ni necesidad de esperar al servidor.
- Borrados = `deleted_at` (soft delete), nunca `DELETE`, para poder propagarlos.
- Conflictos: last-write-wins por `updated_at` + `device_id` como desempate.
- Al abrir: pull incremental desde `last_pulled_at`, merge local, push del outbox.
- Indicador de estado discreto en el header: `✓ Sincronizado` / `⏳ 3 pendientes` / `Offline`.

---

## 4. El detalle que casi todos hacen mal: la tasa

En Venezuela el monto en dólares de un gasto de hace 3 meses **no se recalcula con la
tasa de hoy**. Cada transacción **congela** la tasa que se usó:

```
transactions
  amount_original   bigint   -- en centavos, moneda original
  currency_original text    -- 'VES' | 'USD'
  rate_used         numeric  -- tasa congelada
  rate_source       text     -- 'bcv' | 'binance' | 'manual'
  rate_date         date
  amount_ves_cents  bigint   -- derivado y congelado
  amount_usd_cents  bigint   -- derivado y congelado
```

Además hay un interruptor **"ver a tasa de hoy"**: compara lo que gastaste en marzo a
la tasa de marzo vs. lo que valdría hoy. Eso convierte la app en una herramienta real
de inflación personal, no solo un cuaderno.

Reglas de redondeo: **enteros de centavos** (`bigint`) en vez de `float`. Nunca `numeric`
con coma flotante en JS. Se redondea una sola vez, al calcular el derivado.

Fechas: todo se agrupa por día en `America/Caracas` (UTC-4 fijo), nunca en UTC. Es el
bug clásico que hace que un gasto de las 9 pm caiga en el día siguiente.

---

## 5. Tasas: BCV + Binance

**Worker `GET /rates?date=YYYY-MM-DD`**

```json
{
  "date": "2026-12-03",
  "bcv":     { "rate": 0.0, "source": "bcv",          "fetched_at": "...", "stale": false },
  "binance": { "rate": 0.0, "source": "binance_p2p",  "fetched_at": "...", "stale": false,
               "buy": 0.0, "sell": 0.0, "spread_pct": 0.0, "samples": 12 },
  "sources": ["..."],
  "degraded": false
}
```

- **Cache KV doble**: `rates:YYYY-MM-DD` (inmutable, la tasa BCV publicada no cambia) y
  `rates:latest` con TTL 5 min. Cron cada 15 min precalienta.
- **BCV multi-fuente**: se consultan 3 fuentes públicas (API espejo tipo dolarapi /
  bcv.today + scraping de `bcv.org.ve`). Se toma la mediana de las que coincidan dentro
  de ±0.5%. Si solo responde una, se usa con `confidence: low`.
- **Binance P2P**: POST a `p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search`
  (`asset=USDT&fiat=VES`), se descartan anuncios de comerciantes no verificados o con
  límites fuera de rango, y se toma la **mediana de precio** de los 5–15 mejores
  anuncios (más robusto que el primer anuncio, que suele ser un outlier).
  Se calculan ambos lados (`BUY`/`SELL`) para mostrar el **spread**.
- **Binance necesita el Worker**: esa API no manda headers CORS, el navegador la
  bloquearía. El Worker resuelve CORS + caché + rate limiting.
- **Nunca falla la app**: si todas las fuentes fallan → última tasa conocida con
  `stale: true` y su edad visible ("tasa de hace 3 h"). Y siempre existe la opción
  **tasa manual** que queda guardada como override del día.

**Offline:** IndexedDB guarda las tasas de los últimos 90 días al sincronizar. Registrar
un gasto sin internet usa la tasa del día disponible más cercano y lo marca.

---

## 6. Modelo de datos

```
profiles        (id, display_name, default_currency, tz, created_at)
accounts        (id, user_id, name, type, currency, initial_balance_cents)
                -- efectivo, banco, pago móvil, Zelle, Binance, divisas
categories      (id, user_id, name, icon, color, kind, parent_id, sort, is_system)
transactions    (id, user_id, kind, amount_original, currency_original,
                 rate_used, rate_source, rate_date, amount_ves_cents, amount_usd_cents,
                 category_id, account_id, note, occurred_at,   -- fecha local
                 created_at, updated_at, deleted_at, device_id)
attachments     (id, transaction_id, storage_path, mime, width, height,
                 bytes, sha256, upload_status)
rates           (rate_date PK, bcv, binance_buy, binance_sell, fetched_at, sources jsonb)
budgets         (id, user_id, category_id, period, amount_ves_cents, start_month)  -- fase 5
sync_state      (device_id, last_pulled_at, last_pushed_at)
```

- **RLS activado en todas las tablas**: `user_id = auth.uid()`.
- Storage: bucket privado, ruta `{user_id}/{yyyy}/{mm}/{transaction_id}.webp`,
  políticas por carpeta. Captura comprimida en cliente (máx. 1600px, WebP q=0.75, ~150 KB).
- Índices: `(user_id, occurred_at desc)`, `(user_id, kind, occurred_at)`,
  `(user_id, category_id, occurred_at)`.

---

## 7. Pantallas

**1. Hoy** (home)
Header compacto con tasa BCV y Binance + variación vs. ayer. Tarjeta grande: gasto del
mes en Bs y su equivalente en $, ingreso del mes, **neto**. Barra de "cuánto llevas del
mes". Lista del día con subtotal. Botón flotante enorme **+ Registrar**.

**2. Registrar** (bottom sheet, 3 toques)
- Teclado numérico propio, enorme, con teclas táctiles — no el del sistema.
- Toggle `Gasto | Ingreso` a la izquierda del monto.
- Switch `Bs / $` en el monto; la conversión se muestra en vivo abajo.
- Chips de categoría con icono y color, scroll horizontal, recuerda las 4 más usadas.
- Fecha: `Hoy` por defecto, atajos `Ayer · Anteayer`, o calendario.
- Cuenta (efectivo / banco / Zelle…) y nota breve opcionales.
- 📎 **Captura opcional**: `capture="environment"` abre la cámara directo en móvil.
- Botón **Guardar** de ancho completo y pulgar-friendly. *Guardar y otro* para cargar varios.

**3. Análisis**
Tabs `Día · Semana · Mes · Año`.
- Barras del periodo con el día más alto resaltado y línea de promedio.
- **Heatmap de calendario** (estilo GitHub): de un vistazo, los días que se te fue la mano.
- Donut por categoría + ranking con % y Δ vs. periodo anterior.
- Top 5 días más caros del periodo.
- Patrón por día de semana: "los viernes gastas 42% más".
- Toggle **Bs / $** en toda la vista (crudo vs. real).

**4. Movimientos**
Lista virtualizada agrupada por fecha con subtotal diario. Búsqueda, filtros (rango,
categoría, cuenta, tipo, monto), swipe para editar/borrar, edición en un toque.

**5. Ajustes**
Tasa manual del día, tema claro/oscuro/auto, exportar CSV/JSON, backup completo,
gestión de categorías y cuentas, cuenta/sync.

---

## 8. "En qué se fuga el dinero"

Además de las gráficas, un bloque de **insights** calculados localmente:
- "Tus 3 categorías top son el 61% de tus gastos."
- "Delivery subió 2.1× vs. el mes pasado."
- "Gastaste en 12 días distintos; tu día más caro fue el sábado 14 (Bs 4.320)."
- "En Bs gastaste 18% más que el mes pasado, pero en dólares **3% menos** → es
  inflación, no estilo de vida." ← el insight que ninguna app venezolana da bien.
- "Llevas 4 días sin registrar. ¿Se te escapó algo?"
- Proyección de cierre de mes según el ritmo actual.

Categorías de fuga sugeridas de fábrica: Delivery, Antojos, Salidas, Transporte app,
Suscripciones, Cigarrillos, Apuestas, "Sin categoría" (y aviso si crece).

---

## 9. Costos reales (todo gratis)

| Servicio | Free tier | Te alcanza para |
|---|---|---|
| Supabase DB | 500 MB | ~500.000 transacciones |
| Supabase Storage | 1 GB | ~6.000 capturas comprimidas |
| Supabase Auth | 50.000 MAU | de sobra |
| Cloudflare Pages | bandwidth ilimitado | hosting para siempre |
| Cloudflare Workers | 100k req/día | ~1 req cada 15 min = 96/día |
| Cloudflare KV | 100k reads/día | de sobra |

**Riesgos del free tier (con mitigación):**
- Supabase pausa proyectos con 7 días de inactividad → el Cron del Worker hace un ping
  semanal. Y como la app es local-first, una pausa no te bloquea.
- Límite de escritura de Storage → compresión agresiva + opción "no subir capturas".
- Si algún día crece: Supabase Pro $25/mes. Nada más cambiaría.

---

## 10. Fases

| Fase | Qué incluye | Estado |
|---|---|---|
| **F0** | Scaffold, PWA, diseño base, navegación, tema | por hacer |
| **F1** | Registrar gastos/ingresos offline, IndexedDB, tasas manuales, lista, totales Bs/$, gráfica simple | por hacer |
| **F2** | Worker de tasas (BCV + Binance), histórico, caché, fallback | por hacer |
| **F3** | Supabase: auth, sync bidireccional, capturas en Storage | por hacer |
| **F4** | Análisis completo: heatmap, top días, año, insights, proyección | por hacer |
| **F5** | Presupuestos, recurrentes, export/backup, pulido | por hacer |

Al terminar **F2** ya tienes una app que usas a diario en el teléfono. F3–F5 la
vuelven a prueba de balas.

---

## 11. Decisiones abiertas

1. ¿Login obligatorio o **empezar local y activar sync cuando quieras**? (recomiendo lo segundo)
2. ¿Capturas en **Supabase Storage** (1 GB, sin tarjeta) o Cloudflare R2 (10 GB, pide tarjeta)?
3. ¿Un solo usuario o varios (pareja/familia) desde el inicio?
4. ¿Nombre definitivo de la app?

---

## 12. Riesgos técnicos y cómo se atacan

| Riesgo | Mitigación |
|---|---|
| Fuentes BCV se caen o cambian de formato | 3 fuentes + mediana + override manual + tasa congelada |
| Binance bloquea por IP o cambia el endpoint | caché KV agresivo + fallback a última conocida + `/rates?debug=1` |
| CORS bloquea llamadas desde el navegador | todo pasa por el Worker |
| Conflictos de sync | UUIDv7 cliente + LWW + soft delete + outbox idempotente |
| Gasto que cae en el día equivocado | agrupación en `America/Caracas`, nunca UTC |
| Pérdida de datos en iOS (eviction de PWA) | sync activo + export/backup manual + aviso si >30 días sin respaldo |
| Muchos datos y gráficas lentas | agregados diarios precalculados en IndexedDB |
