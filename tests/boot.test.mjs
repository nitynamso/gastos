/* Prueba de arranque: importa `main.js` de verdad y verifica que la app
   complete el boot.

   Este es el test que faltaba. Un `import { x } from './y.js'` donde `x` no
   existe no da error de sintaxis: el navegador aborta el módulo entero y la
   pantalla se queda en el logo, sin ningún mensaje. Aquí se detecta.

   Ejecutar:  node tests/boot.test.mjs */

import test from 'node:test';
import assert from 'node:assert/strict';
import { installIndexedDB, installDOM } from './fakes.mjs';

installIndexedDB();
installDOM();

let importError = null;
try {
  await import('../js/main.js');
} catch (err) {
  importError = err;
}

// Deja correr el boot (IndexedDB falso resuelve en ~1 ms).
await new Promise((r) => setTimeout(r, 500));

test('el grafo de módulos carga sin errores', () => {
  assert.equal(
    importError,
    null,
    importError ? `falló el import: ${importError.message}` : ''
  );
});

test('la app termina de arrancar (no se queda en el logo)', () => {
  assert.equal(
    globalThis.window.__cuantoReady,
    true,
    'nunca se marcó __cuantoReady: el arranque no terminó'
  );
});

test('el shell quedó montado con barra inferior y FAB', () => {
  const app = globalThis.document.getElementById('app');
  assert.match(app.innerHTML, /class="tabbar"/);
  assert.match(app.innerHTML, /data-tab="home"/);
  assert.match(app.innerHTML, /class="fab"/);
  assert.match(app.innerHTML, /class="tab-ind"/);
});

test('la pantalla de inicio se renderizó dentro de #view', () => {
  const view = globalThis.document.getElementById('view');
  assert.ok(view.innerHTML.length > 200, 'la vista quedó vacía');
  assert.match(view.innerHTML, /hero-amount/);
  assert.ok(!view.innerHTML.includes('undefined'));
});

test('no quedó ninguna promesa rechazada sin manejar', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e.reason);
  process.on('unhandledRejection', onRej);
  await new Promise((r) => setTimeout(r, 300));
  process.off('unhandledRejection', onRej);
  assert.equal(rejections.length, 0, rejections.map((r) => r?.message).join(' · '));
});
