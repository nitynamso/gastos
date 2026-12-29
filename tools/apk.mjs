#!/usr/bin/env node
/* Compila el APK de Cuánto —firmado para release con tu keystore— y lo deja en dist/
   con un manifiesto version.json listo para el actualizador por internet.

   Uso:
     node tools/apk.mjs                # release firmado, sube el parche (1.0.0 -> 1.0.1)
     node tools/apk.mjs --bump minor   # 1.0.1 -> 1.1.0
     node tools/apk.mjs --bump major   # 1.1.0 -> 2.0.0
     node tools/apk.mjs --no-bump      # reconstruye la misma versión
     node tools/apk.mjs --install      # además lo instala en el teléfono por USB
     node tools/apk.mjs --debug        # APK de depuración, sin tu keystore

   La primera vez hace falta la keystore:  node tools/make-keystore.mjs
*/

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NATIVE = path.join(ROOT, 'native');
const CONFIG = path.join(NATIVE, 'config.xml');
const NATIVE_PKG = path.join(NATIVE, 'package.json');
const DIST = path.join(ROOT, 'dist');
const KEYDIR = path.join(NATIVE, 'keystore');
const CREDS = path.join(KEYDIR, 'signing.json');

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
function flagValue(flag) {
  const i = argv.indexOf(flag);
  return i > -1 ? argv[i + 1] : null;
}

const DEBUG = has('--debug');
const INSTALL = has('--install');
const NO_BUMP = has('--no-bump');
const BUMP = flagValue('--bump') || (NO_BUMP ? null : 'patch');

/**
 * Dos canales del mismo código:
 *   sin flag  → público  (sin el módulo Servicios)  → dist/
 *   --personal→ personal (con Servicios)            → dist/personal/
 * Cada uno se actualiza desde su propia carpeta en update.cuanto.neoweb.lat.
 */
const PERSONAL = has('--personal');
const OUT = PERSONAL ? path.join(DIST, 'personal') : DIST;

function die (msg) {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

function step (msg) {
  console.log(`\n  → ${msg}`);
}

/* ---------- entorno de compilación ---------- */

function buildEnv () {
  const env = { ...process.env };

  const localJdk = path.join(ROOT, '.tools', 'jdk-21');
  const jbr = 'C:\\Program Files\\Android\\Android Studio\\jbr';
  if (existsSync(path.join(localJdk, 'bin', 'javac.exe'))) {
    env.JAVA_HOME = localJdk;
  } else if (existsSync(jbr)) {
    env.JAVA_HOME = jbr;
  } else if (!env.JAVA_HOME) {
    die('No encuentro un JDK. Corré:  node tools/get-jdk.mjs');
  }

  const sdk = path.join(env.LOCALAPPDATA || '', 'Android', 'sdk');
  if (existsSync(sdk)) {
    env.ANDROID_HOME = sdk;
    env.ANDROID_SDK_ROOT = sdk;
  } else if (!env.ANDROID_HOME) {
    die('No encuentro el SDK de Android (Android Studio → SDK Manager).');
  }

  const gradleBin = path.join(ROOT, '.tools', 'gradle-8.14.2', 'bin');
  if (!existsSync(gradleBin)) {
    die('Falta Gradle. Corré:  node tools/get-gradle.mjs');
  }
  env.PATH = gradleBin + path.delimiter + env.PATH;

  // Home propio de Gradle dentro del proyecto. Así el build no depende del
  // ~/.gradle de cada PC (aquí puede tener la librería nativa corrupta) y las
  // dependencias ya descargadas viajan con el proyecto.
  const gradleHome = path.join(ROOT, '.tools', 'gradle-home');
  mkdirSync(gradleHome, { recursive: true });
  env.GRADLE_USER_HOME = gradleHome;

  // Algunos equipos tienen %TEMP% o ~/.android sin permiso de escritura para
  // procesos hijos. Un temp y un home de Android dentro del proyecto evita que
  // Gradle muera con AccessDenied a mitad de la compilación.
  const tmp = path.join(ROOT, '.tools', 'tmp');
  mkdirSync(tmp, { recursive: true });
  env.TMP = tmp;
  env.TEMP = tmp;
  env.TMPDIR = tmp;

  const androidHome = path.join(ROOT, '.tools', 'android-home');
  mkdirSync(androidHome, { recursive: true });
  env.ANDROID_USER_HOME = androidHome;

  writeFileSync(path.join(gradleHome, 'gradle.properties'),
    `org.gradle.jvmargs=-Xmx2048m -Djava.io.tmpdir=${tmp.replace(/\\/g, '/')}\n`, 'utf8');

  return env;
}

function run (label, args, opts = {}) {
  step(label);
  const res = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    cwd: opts.cwd || ROOT,
    env: opts.env
  });
  if (res.error) die(`${label}: ${res.error.message}`);
  if (res.status !== 0) die(`${label} falló (código ${res.status})`);
}

/** Ejecuta un binario del sistema (los .bat necesitan cmd). */
function runExe (label, file, args, env) {
  step(label);
  const esBat = /\.(bat|cmd)$/i.test(file);
  // El entorno de compilación tiene un PATH propio: cmd.exe va por ruta absoluta.
  const shell = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
  const res = esBat
    ? spawnSync(shell, ['/c', file, ...args], { stdio: 'inherit', cwd: ROOT, env })
    : spawnSync(file, args, { stdio: 'inherit', cwd: ROOT, env });

  if (res.error) die(`${label}: ${res.error.message}`);
  if (res.status !== 0) die(`${label} falló (código ${res.status})`);
}

/* ---------- versión ---------- */

function readVersion () {
  const xml = readFileSync(CONFIG, 'utf8');
  const m = xml.match(/<widget[\s\S]*?\sversion="(\d+)\.(\d+)\.(\d+)"/);
  if (!m) die('No pude leer la versión de native/config.xml');
  return { major: +m[1], minor: +m[2], patch: +m[3] };
}

function bumpVersion (v, kind) {
  if (kind === 'major') return { major: v.major + 1, minor: 0, patch: 0 };
  if (kind === 'minor') return { major: v.major, minor: v.minor + 1, patch: 0 };
  if (kind === 'patch') return { major: v.major, minor: v.minor, patch: v.patch + 1 };
  die(`--bump desconocido: ${kind} (usá patch, minor o major)`);
}

/** Cordova lo deriva así cuando config.xml no trae android-versionCode. */
function versionCode (v) {
  return v.major * 10000 + v.minor * 100 + v.patch;
}

function writeVersion (v) {
  const str = `${v.major}.${v.minor}.${v.patch}`;

  const xml = readFileSync(CONFIG, 'utf8');
  const updated = xml.replace(/(<widget[\s\S]*?\sversion=")\d+\.\d+\.\d+(")/, `$1${str}$2`);
  if (updated === xml && !xml.includes(`version="${str}"`)) {
    die('No pude escribir la versión en native/config.xml');
  }
  writeFileSync(CONFIG, updated, 'utf8');

  if (existsSync(NATIVE_PKG)) {
    const pkg = JSON.parse(readFileSync(NATIVE_PKG, 'utf8'));
    pkg.version = str;
    writeFileSync(NATIVE_PKG, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }
  return str;
}

/* ---------- firma ---------- */

function readCreds () {
  if (!existsSync(CREDS)) {
    die('No hay keystore de release. Creala una vez con:  node tools/make-keystore.mjs');
  }
  const creds = JSON.parse(readFileSync(CREDS, 'utf8'));
  const store = path.join(KEYDIR, creds.keystore || 'cuanto-release.jks');
  if (!existsSync(store)) die(`Falta el archivo de keystore: ${store}`);
  if (!creds.alias || !creds.storePassword) die('signing.json está incompleto (alias / storePassword).');
  return { ...creds, store };
}

/* ---------- APK resultante ---------- */

function findApk (release) {
  const dir = path.join(NATIVE, 'platforms', 'android', 'app', 'build', 'outputs', 'apk',
    release ? 'release' : 'debug');
  const preferred = path.join(dir, release ? 'app-release.apk' : 'app-debug.apk');

  if (existsSync(preferred)) return preferred;
  if (!existsSync(dir)) die(`No hay carpeta de salida: ${dir}`);

  // A veces Gradle deja app-release-unsigned.apk o variantes por arquitectura.
  const found = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.apk'))
    .map((f) => path.join(dir, f))
    .sort((a, b) => statSync(b).size - statSync(a).size);

  if (!found.length) die('La compilación no dejó ningún APK.');
  if (release && /unsigned/i.test(found[0])) {
    die('El APK salió sin firmar: revisá las credenciales de native/keystore/.');
  }
  return found[0];
}

function sha256 (file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/**
 * Vuelve a firmar el APK con los tres esquemas (v1, v2 y v3).
 *
 * Gradle deja el APK firmado únicamente con v2, que es válido para Android 7+
 * pero no para todos los instaladores: los de MIUI (Xiaomi) y algunos ROMs
 * chinos lo rechazan con "problema al analizar el paquete". Con v1 y v3
 * también, el archivo lo acepta cualquier instalador.
 */
function resignWithAllSchemes (apk, env) {
  const sdk = env.ANDROID_HOME || path.join(env.LOCALAPPDATA || '', 'Android', 'sdk');
  const builds = path.join(sdk, 'build-tools');

  let signer = null;
  if (existsSync(builds)) {
    const versiones = readdirSync(builds)
      .filter((d) => /^\d+\.\d+\.\d+$/.test(d))
      .sort((a, b) => Number(a.split('.')[0]) - Number(b.split('.')[0]) || Number(a.split('.')[1]) - Number(b.split('.')[1]));
    for (const v of versiones.reverse()) {
      const cand = path.join(builds, v, 'apksigner.bat');
      if (existsSync(cand)) { signer = cand; break; }
    }
  }

  if (!signer) {
    console.log('\n  ! No encontré apksigner: el APK queda firmado solo con v2.');
    console.log('    Algunos instaladores (MIUI) pueden rechazarlo.');
    return;
  }

  const creds = readCreds();
  const alias = creds.alias;
  const pass = creds.keyPassword || creds.storePassword;

  step('firmando con v1 + v2 + v3 (para que lo acepte cualquier instalador)');
  runExe('apksigner', signer, [
    'sign',
    '--ks', creds.store,
    '--ks-key-alias', alias,
    '--ks-pass', `pass:${creds.storePassword}`,
    '--key-pass', `pass:${pass}`,
    '--v1-signing-enabled', 'true',
    '--v2-signing-enabled', 'true',
    '--v3-signing-enabled', 'true',
    '--v4-signing-enabled', 'false',
    apk
  ], env);
}

/* ---------- página de descarga ---------- */

/**
 * Se genera en dist/index.html y se publica junto al APK. Sirve para dos cosas:
 * que alguien instale con un toque y que la app encuentre version.json al lado.
 */
function landingPage (m) {
  const mb = (m.size / 1024 / 1024).toFixed(1);
  const fecha = String(m.releasedAt || '').slice(0, 10);
  const esPersonal = m.channel === 'personal';

  // El icono real de la app, embebido: la pagina no depende de otros archivos.
  const iconPath = path.join(ROOT, 'icons', 'icon-192.png');
  const icono = existsSync(iconPath)
    ? 'data:image/png;base64,' + readFileSync(iconPath).toString('base64')
    : '';
  const lead = esPersonal
    ? 'Tus gastos, tus deudas y las pantallas que vendés.<br>Funciona sin internet.'
    : 'Tus gastos y tus deudas, en bolívares y dólares.<br>Funciona sin internet.';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cuánto · descargar</title>
<meta name="theme-color" content="#0A0C10">
<style>
  :root { color-scheme: dark }
  * { box-sizing: border-box }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 28px;
    background: radial-gradient(120% 80% at 50% 0%, #14222a 0%, #0A0C10 60%);
    color: #F3F6FB;
    font-family: ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main { width: 100%; max-width: 380px; text-align: center }
  .logo {
    width: 78px; height: 78px; margin: 0 auto 18px; border-radius: 22px;
    display: block;
    box-shadow: 0 14px 40px -14px rgba(34,211,238,.7);
  }
  h1 { font-size: 27px; margin: 0 0 6px; letter-spacing: -.03em }
  p { margin: 0; color: #A4B1C3; font-size: 14px; line-height: 1.55 }
  .btn {
    display: block; margin: 26px 0 10px; padding: 17px; border-radius: 16px;
    background: linear-gradient(150deg, #7DEBFA, #22D3EE); color: #04212A;
    font-size: 16px; font-weight: 720; text-decoration: none;
  }
  .btn:active { transform: scale(.98) }
  .meta { font-size: 12px; color: #6C7A8E; margin-top: 10px }
  .pasos { text-align: left; margin-top: 26px; padding: 16px 18px;
    background: #131821; border: 1px solid #242D3A; border-radius: 18px }
  .pasos h2 { font-size: 12px; letter-spacing: .06em; text-transform: uppercase;
    color: #6C7A8E; margin: 0 0 10px }
  .pasos ol { margin: 0; padding-left: 20px; color: #A4B1C3; font-size: 13.5px; line-height: 1.7 }
  .pasos b { color: #F3F6FB }
  .ayuda { margin-top: 14px; text-align: left; background: #131821;
    border: 1px solid #242D3A; border-radius: 18px; padding: 0 18px }
  .ayuda summary { padding: 14px 0; cursor: pointer; font-size: 13px;
    font-weight: 620; color: #A4B1C3; list-style: none }
  .ayuda summary::-webkit-details-marker { display: none }
  .ayuda summary::after { content: " +"; color: #6C7A8E }
  .ayuda[open] summary::after { content: " –" }
  .ayuda dl { margin: 0 0 16px; font-size: 13px; line-height: 1.6 }
  .ayuda dt { color: #F3F6FB; font-weight: 620; margin-top: 12px }
  .ayuda dd { margin: 3px 0 0; color: #8d99a8 }
  .ayuda b { color: #A4B1C3 }
  footer { margin-top: 22px; font-size: 11.5px; color: #4d5866 }
</style>
</head>
<body>
<main>
  ${icono ? `<img class="logo" src="${icono}" alt="Cuánto">` : '<div class="logo"></div>'}
  <h1>Cuánto</h1>
  <p>${lead}</p>

  <a class="btn" href="${m.apk}">Descargar e instalar</a>
  <div class="meta">Versión ${m.version} · ${mb} MB · ${fecha} · Android 7.0 o más</div>

  <div class="pasos">
    <h2>Primera vez</h2>
    <ol>
      <li>Tocá <b>Descargar</b>.</li>
      <li>Si Android avisa, permití <b>instalar apps desconocidas</b> para el navegador.</li>
      <li>Abrí el archivo y tocá <b>Instalar</b>.</li>
    </ol>
  </div>

  <details class="ayuda">
    <summary>¿No se instala? Las 4 causas</summary>
    <dl>
      <dt>«Problema al analizar el paquete»</dt>
      <dd>La descarga quedó incompleta. Volvé a descargarlo con <b>Wi-Fi</b> y
      abrí el archivo desde <b>Descargas</b>, no desde el aviso.</dd>

      <dt>«La app no está instalada» / conflicto</dt>
      <dd>Ya hay una versión con otra firma. Entrá a Ajustes → Aplicaciones,
      buscá <b>Cuánto</b>, desinstalala y volvé a instalar.</dd>

      <dt>Xiaomi / MIUI</dt>
      <dd>Ajustes → Contraseñas y seguridad → <b>Instalación de apps</b>:
      habilitá tu navegador y <b>desactivá «Análisis de MIUI»</b> para esa
      instalación.</dd>

      <dt>«La app no es compatible»</dt>
      <dd>Necesita <b>Android 7.0 o superior</b>. En equipos de 32 bits también
      funciona.</dd>
    </dl>
  </details>

  <footer>Las siguientes versiones se actualizan desde la misma app.</footer>
</main>
</body>
</html>
`;
}

/* ---------- instalación por USB ---------- */

function install (apk, env) {
  const sdk = env.ANDROID_HOME || path.join(env.LOCALAPPDATA || '', 'Android', 'sdk');
  const adb = path.join(sdk, 'platform-tools', 'adb.exe');
  if (!existsSync(adb)) {
    console.log('\n  ! No encontré adb; no instalo. El APK está en dist/.');
    console.log('    (Android Studio → SDK Manager → Android SDK Platform-Tools)');
    return;
  }

  const res = spawnSync(adb, ['devices'], { encoding: 'utf8' });
  const lines = (res.stdout || '').split(/\r?\n/).filter((l) => /\tdevice$/.test(l));

  if (!lines.length) {
    console.log('\n  ! No hay ningún teléfono conectado por USB con depuración activada.');
    console.log('    No pasa nada: el APK ya está en dist/, pasalo a mano cuando quieras.');
    return;
  }

  step(`instalando en ${lines.length} dispositivo(s)`);
  const ins = spawnSync(adb, ['install', '-r', apk], { stdio: 'inherit' });

  if (ins.status !== 0) {
    console.log('\n  ! Android rechazó la instalación. Lo más común:');
    console.log('    tenías instalado el APK de depuración y la firma es distinta.');
    console.log('    Desinstalá el viejo una vez y volvé a intentar:');
    console.log('      adb uninstall app.cuanto.movil');
    return;
  }
  console.log('\n  ✓ instalado y actualizado en el teléfono.');
}

/* ---------- main ---------- */

function main () {
  if (!existsSync(CONFIG)) die('No encuentro native/config.xml');
  if (!existsSync(path.join(NATIVE, 'platforms', 'android'))) {
    die('Falta la plataforma Android. Una vez:\n    cd native\n    npx cordova platform add android');
  }

  const env = buildEnv();
  env.CUANTO_SERVICES = PERSONAL ? '1' : '0';
  env.CUANTO_UPDATE_URL = PERSONAL
    ? 'https://update.cuanto.neoweb.lat/personal'
    : 'https://update.cuanto.neoweb.lat';
  const release = !DEBUG;

  let v = readVersion();
  if (BUMP) v = bumpVersion(v, BUMP);
  const version = writeVersion(v);

  console.log('\n  Cuánto · APK');
  console.log(`  versión      ${version}  (versionCode ${versionCode(v)})`);
  console.log(`  tipo         ${release ? 'release firmado' : 'depuración'}`);
  console.log(`  JAVA_HOME    ${env.JAVA_HOME}`);
  console.log(`  ANDROID_HOME ${env.ANDROID_HOME}`);

  if (release) {
    const creds = readCreds();
    console.log(`  keystore     ${creds.store}  (alias ${creds.alias})`);
  }

  // 1. La app web -> native/www
  run('regenerando native/www (la app web tal cual está ahora)',
    [path.join(ROOT, 'tools', 'build-www.mjs')], { env });

  // 2. Cordova + Gradle
  const cordovaCli = path.join(NATIVE, 'node_modules', 'cordova', 'bin', 'cordova');
  if (!existsSync(cordovaCli)) {
    die('Falta el CLI de Cordova. Una vez:\n    cd native\n    npm install');
  }

  // ML Kit trae una librería de ~11 MB por arquitectura. En un teléfono solo
  // hacen falta las ARM; sin este filtro el APK pasa de ~4 MB a 45 MB.
  // Cordova aplica app/build-extras.gradle automáticamente.
  const appDir = path.join(NATIVE, 'platforms', 'android', 'app');
  if (existsSync(appDir)) {
    writeFileSync(path.join(appDir, 'build-extras.gradle'),
      "android {\n" +
      "  defaultConfig {\n" +
      "    ndk { abiFilters 'armeabi-v7a', 'arm64-v8a' }\n" +
      "  }\n" +
      "}\n", 'utf8');
  }

  const args = ['build', 'android'];
  if (release) {
    const creds = readCreds();
    args.push('--release', '--',
      `--keystore=${creds.store}`,
      `--alias=${creds.alias}`,
      `--storePassword=${creds.storePassword}`,
      `--password=${creds.keyPassword || creds.storePassword}`,
      `--keystoreType=${creds.storeType || 'JKS'}`,
      // Sin esto, Cordova 15 saca un .aab (para Play Store) y no un APK
      // instalable a mano.
      '--packageType=apk');
  } else {
    args.push('--debug');
  }

  const shown = args
    .join(' ')
    .replace(/(--\w*password=)\S+/gi, '$1••••');
  run(`cordova ${shown}`, [cordovaCli, ...args], { cwd: NATIVE, env });

  // 3. Copiar a dist/
  const apk = findApk(release);
  mkdirSync(OUT, { recursive: true });

  const finalName = `Cuanto-${version}.apk`;
  const finalPath = path.join(OUT, finalName);
  copyFileSync(apk, finalPath);

  // Gradle firma solo con v2. Algunos instaladores (MIUI, entre otros) rechazan
  // un APK sin v1/v3 y el usuario ve "problema al analizar el paquete".
  resignWithAllSchemes(finalPath, env);

  // Copia con nombre estable, cómoda para un enlace de descarga fijo.
  copyFileSync(finalPath, path.join(OUT, 'Cuanto.apk'));

  const size = statSync(finalPath).size;
  const hash = sha256(finalPath);

  const manifest = {
    app: 'app.cuanto.movil',
    channel: PERSONAL ? 'personal' : 'publico',
    version,
    versionCode: versionCode(v),
    // El alias estable: el version.json apunta a Cuanto.apk y así nunca queda
  // un enlace 404 cuando el nombre con versión no se subió.
  apk: 'Cuanto.apk',
    size,
    sha256: hash,
    minSdk: Number((readFileSync(CONFIG, 'utf8').match(/android-minSdkVersion"\s+value="(\d+)"/) || [])[1]) || null,
    releasedAt: new Date().toISOString()
  };
  writeFileSync(path.join(OUT, 'version.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Página de descarga: se sube junto con el APK y el version.json a cualquier
  // hosting estático. Es la que se comparte para instalar.
  writeFileSync(path.join(OUT, 'index.html'), landingPage(manifest), 'utf8');

  console.log(`\n  ✓ APK listo · canal ${PERSONAL ? 'PERSONAL (con Servicios)' : 'PUBLICO (sin Servicios)'}`);
  console.log(`    ${finalPath}`);
  console.log(`    ${(size / 1024 / 1024).toFixed(1)} MB · sha256 ${hash.slice(0, 16)}…`);
  console.log(`    ${path.relative(ROOT, path.join(OUT, 'version.json'))} actualizado`);

  if (INSTALL) install(finalPath, env);
}

main();
