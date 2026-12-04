/* Núcleo de tasas: BCV (oficial) + paralelo (promedio).
   La fuente principal es https://ve.dolarapi.com/v1/dolares, la misma que usa
   la app directamente. El P2P de Binance queda como respaldo del paralelo.
   Compartido por la Pages Function y el servidor local.
   Regla de oro: nunca lanzar. Siempre devolver algo usable y decir qué tan
   confiable es. */

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT = 7000;

function withTimeout(promise, ms = TIMEOUT) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
  ]);
}

async function getJSON(url, opts = {}) {
  const res = await withTimeout(fetch(url, {
    headers: {
      'user-agent': UA,
      accept: 'application/json, text/plain, */*',
      ...(opts.headers || {})
    },
    ...opts
  }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getText(url) {
  const res = await withTimeout(fetch(url, {
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' }
  }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** "36.584,20" / "36.5842" / "36,5842" -> 36584.20 / 36.5842 */
export function parseRate(raw) {
  if (raw == null) return 0;
  let s = String(raw).replace(/[^\d.,-]/g, '').trim();
  if (!s) return 0;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    s = s.replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 100_000_000 ? n : 0;
}

function median(nums) {
  const arr = nums.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

/* ---------------- BCV ---------------- */

async function bcvFromDolarApi() {
  const data = await getJSON('https://ve.dolarapi.com/v1/dolares/oficial');
  const rate = parseRate(data?.promedio ?? data?.promedio);
  if (!rate) throw new Error('sin promedio');
  return { rate, source: 'dolarapi' };
}

async function bcvFromPydolarve() {
  const data = await getJSON('https://pydolarve.org/api/v1/dollar?page=bcv');
  const rate = parseRate(data?.monitors?.bcv?.price);
  if (!rate) throw new Error('sin price');
  return { rate, source: 'pydolarve' };
}

async function bcvFromScrape() {
  const html = await getText('https://www.bcv.org.ve/');
  const m = html.match(/id="dolar"[\s\S]{0,600}?<strong[^>]*>\s*([\d.,]+)\s*<\/strong>/i);
  const rate = m ? parseRate(m[1]) : 0;
  if (!rate) throw new Error('sin patrón');
  return { rate, source: 'bcv.org.ve' };
}

export async function fetchBCV() {
  const attempts = await Promise.allSettled([bcvFromDolarApi(), bcvFromPydolarve(), bcvFromScrape()]);
  const ok = attempts
    .filter((a) => a.status === 'fulfilled')
    .map((a) => a.value);

  const diag = attempts.map((a, i) => ({
    source: ['dolarapi', 'pydolarve', 'scrape'][i],
    ok: a.status === 'fulfilled',
    error: a.status === 'rejected' ? String(a.reason?.message || a.reason) : null
  }));

  if (!ok.length) return { rate: 0, sources: [], confidence: 'none', diag };

  const values = ok.map((o) => o.rate);
  const consensus = median(values);
  // Si las fuentes discrepan más del 1%, baja la confianza.
  const spread = Math.max(...values) / Math.min(...values) - 1;
  const confidence = ok.length >= 2 && spread < 0.01 ? 'high' : ok.length >= 2 ? 'medium' : 'low';

  const usable = ok.filter((o) => Math.abs(o.rate / consensus - 1) < 0.01);
  return {
    rate: Number(median(usable.map((o) => o.rate)).toFixed(4)),
    sources: usable.map((o) => o.source),
    confidence,
    diag
  };
}

/* ---------------- Paralelo (promedio) ---------------- */

async function paraleloFromDolarApi() {
  const data = await getJSON('https://ve.dolarapi.com/v1/dolares/paralelo');
  const rate = parseRate(data?.promedio);
  if (!rate) throw new Error('sin promedio');
  return { rate, source: 'dolarapi' };
}

/** El paralelo manda desde dolarapi; si falla, se cae al P2P de Binance. */
export async function fetchParalelo() {
  try {
    const d = await paraleloFromDolarApi();
    const rate = Number(d.rate.toFixed(4));
    return { rate, buy: rate, sell: rate, samples: 0, spreadPct: 0, source: 'dolarapi' };
  } catch (err) {
    const b = await fetchBinance();
    return { ...b, source: 'binance_p2p', fallback: String(err?.message || err) };
  }
}

/* ---------------- Binance P2P (respaldo) ---------------- */

async function binanceSide(tradeType) {
  const res = await withTimeout(fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': UA
    },
    body: JSON.stringify({
      page: 1,
      rows: 15,
      payTypes: [],
      countries: [],
      publisherType: null,
      asset: 'USDT',
      fiat: 'VES',
      tradeType
    })
  }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json?.data) ? json.data : [];
  const prices = list
    .map((row) => parseRate(row?.adv?.price))
    .filter((p) => p > 0);
  if (!prices.length) throw new Error('sin anuncios');
  return { median: median(prices), count: prices.length };
}

export async function fetchBinance() {
  const [buy, sell] = await Promise.allSettled([binanceSide('BUY'), binanceSide('SELL')]);
  const buyOk = buy.status === 'fulfilled' ? buy.value : null;
  const sellOk = sell.status === 'fulfilled' ? sell.value : null;

  if (!buyOk && !sellOk) {
    return { rate: 0, buy: 0, sell: 0, samples: 0, spreadPct: 0, diag: 'sin datos' };
  }

  // El precio que se paga por USDT (BUY) es la referencia para gastar.
  const rate = buyOk?.median || sellOk?.median || 0;
  const s = sellOk?.median || rate;
  const spreadPct = rate && s ? ((rate - s) / s) * 100 : 0;

  return {
    rate: Number(rate.toFixed(4)),
    buy: Number((buyOk?.median || rate).toFixed(4)),
    sell: Number((sellOk?.median || s).toFixed(4)),
    samples: (buyOk?.count || 0) + (sellOk?.count || 0),
    spreadPct: Number(spreadPct.toFixed(2))
  };
}

/* ---------------- Orquestador ---------------- */

/**
 * @param {{date?:string, previous?: object, debug?: boolean}} opts
 * `previous` es la última respuesta buena cacheada; se usa como respaldo.
 */
export async function collectRates({ date, previous = null, debug = false } = {}) {
  const [bcv, paralelo] = await Promise.all([
    fetchBCV().catch((e) => ({ rate: 0, sources: [], confidence: 'none', error: String(e) })),
    fetchParalelo().catch((e) => ({ rate: 0, buy: 0, sell: 0, samples: 0, spreadPct: 0, error: String(e) }))
  ]);

  const bcvRate = bcv.rate || previous?.bcv?.rate || 0;
  const paraleloRate = paralelo.rate || previous?.binance?.rate || 0;

  const payload = {
    date,
    ts: new Date().toISOString(),
    bcv: {
      rate: bcvRate,
      source: bcv.sources?.[0] || (previous ? 'cache' : 'none'),
      stale: !bcv.rate,
      confidence: bcv.confidence || 'none',
      sources: bcv.sources || []
    },
    // Se mantiene la clave `binance` por compatibilidad con las versiones ya
    // instaladas; el valor es el paralelo (promedio).
    binance: {
      rate: paraleloRate,
      buy: paralelo.buy || paraleloRate,
      sell: paralelo.sell || paraleloRate,
      spread_pct: paralelo.spreadPct || 0,
      samples: paralelo.samples || 0,
      stale: !paralelo.rate
    },
    sources: [...(bcv.sources || []), paralelo.rate ? (paralelo.source || 'dolarapi') : null].filter(Boolean),
    degraded: !bcv.rate || !paralelo.rate
  };

  if (debug) payload.diagnostics = { bcv, paralelo };
  return payload;
}
