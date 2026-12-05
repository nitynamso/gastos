/* Versión de la app.
 *
 * Este archivo lo reescribe tools/build-www.mjs desde native/config.xml en cada
 * compilación: es la única fuente de verdad de la versión que corre el APK.
 * El actualizador compara esta versión contra la de version.json.
 */
export const APP_VERSION = '1.0.25';
