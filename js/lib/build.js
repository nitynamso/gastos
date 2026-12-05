/* Cómo se compiló esta copia de la app.
 *
 * tools/build-www.mjs reescribe este archivo en cada compilación. Sirve para
 * tener dos canales desde el mismo código:
 *
 *   personal → incluye Servicios (las pantallas que vendo)
 *   público  → no incluye Servicios; es la app que se reparte
 */

export const BUILD = {
  services: true,
  channel: 'personal',
  updateUrl: 'https://update.cuanto.neoweb.lat/personal'
};
