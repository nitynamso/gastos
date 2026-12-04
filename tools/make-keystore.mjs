#!/usr/bin/env node
/* Crea la keystore de release de Cuánto y deja las credenciales en
   native/keystore/signing.json.

   IMPORTANTE: si perdés esta carpeta, no podrás volver a actualizar el APK
   instalado (Android exige la misma firma). Guardá una copia fuera del proyecto.

   Uso:  node tools/make-keystore.mjs [--force]
*/

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'native', 'keystore');
const STORE = path.join(DIR, 'cuanto-release.jks');
const CREDS = path.join(DIR, 'signing.json');

const ALIAS = 'cuanto';
const DNAME = 'CN=Cuanto, OU=Cuanto, O=Cuanto, L=Caracas, ST=Distrito Capital, C=VE';

function keytool() {
  const local = path.join(ROOT, '.tools', 'jdk-21', 'bin', 'keytool.exe');
  if (existsSync(local)) return local;

  const fromJdk = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin', 'keytool.exe')
    : null;
  if (fromJdk && existsSync(fromJdk)) return fromJdk;

  return 'keytool';
}

/** Contraseña base64url: sin caracteres que rompan el shell ni el JSON. */
function newPassword() {
  return randomBytes(24).toString('base64url');
}

function main() {
  const force = process.argv.includes('--force');

  if (existsSync(STORE) && !force) {
    console.log('\n  Ya existe native/keystore/cuanto-release.jks');
    console.log('  No lo toco. Si de verdad querés regenerarlo:  --force');
    console.log('  (Ojo: el APK ya instalado dejaría de poder actualizarse.)\n');
    process.exit(0);
  }

  mkdirSync(DIR, { recursive: true });

  const password = newPassword();
  const kt = keytool();

  console.log(`\n  keytool: ${kt}`);
  console.log('  Generando keystore RSA 2048, validez 10000 días…\n');

  const args = [
    '-genkeypair',
    '-keystore', STORE,
    '-storetype', 'JKS',
    '-alias', ALIAS,
    '-keyalg', 'RSA',
    '-keysize', '2048',
    '-validity', '10000',
    '-dname', DNAME,
    '-storepass', password,
    '-keypass', password
  ];

  const res = spawnSync(kt, args, { stdio: 'inherit' });
  if (res.error) {
    console.error(`\n  No pude ejecutar keytool: ${res.error.message}`);
    console.error('  Corré primero:  node tools/get-jdk.mjs\n');
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error('\n  keytool falló.\n');
    process.exit(res.status || 1);
  }

  writeFileSync(CREDS, JSON.stringify({
    keystore: 'cuanto-release.jks',
    storeType: 'JKS',
    alias: ALIAS,
    storePassword: password,
    keyPassword: password
  }, null, 2) + '\n', 'utf8');

  console.log('\n  Listo.');
  console.log(`  keystore   ${STORE}`);
  console.log(`  credenciales ${CREDS}`);
  console.log('\n  Guardá una copia de native/keystore/ en otro lado. Sin esos dos');
  console.log('  archivos el APK queda huérfano: no se puede actualizar.\n');
}

main();
