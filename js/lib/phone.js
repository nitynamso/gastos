/* Teléfonos para WhatsApp.
 *
 * wa.me quiere el número completo, solo dígitos y con código de país. En
 * Venezuela se escribe 0414-1234567 pero el enlace necesita 584141234567.
 */

/** Deja solo los dígitos. */
export function onlyDigits(text) {
  return String(text || '').replace(/\D/g, '');
}

/**
 * Número listo para wa.me, o '' si no se puede usar.
 * Acepta 04141234567, 4141234567, +58 414-1234567, 584141234567.
 */
export function waPhone(raw, country = '58') {
  let d = onlyDigits(raw);
  if (!d) return '';

  // 0 al principio (formato local): se cambia por el código de país.
  if (d.startsWith('0')) d = country + d.slice(1);

  // 10 dígitos sin código (4141234567): se le pone el país.
  if (d.length === 10 && !d.startsWith(country)) d = country + d;

  // Sin código y corto: no sirve.
  if (d.length < 11 || d.length > 15) return '';

  return d;
}

/** Cómo se muestra: 0414-1234567 si es venezolano, si no tal cual. */
export function prettyPhone(raw) {
  const d = onlyDigits(raw);
  if (!d) return '';

  // Guardado como internacional: 584141234567
  if (d.startsWith('58') && d.length === 12) {
    const local = `0${d.slice(2)}`;
    return `${local.slice(0, 4)}-${local.slice(4)}`;
  }

  // Guardado como local: 04141234567
  if (d.startsWith('0') && d.length === 11) {
    return `${d.slice(0, 4)}-${d.slice(4)}`;
  }

  return d;
}
