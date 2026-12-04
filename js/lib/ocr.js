/* OCR del recibo.
 *
 * Usa el plugin propio (ML Kit) que solo existe dentro del APK. En la web no
 * hay plugin y todo devuelve "no soportado", sin romper nada.
 */

function plugin() {
  return globalThis.cuantoOcr || null;
}

export function ocrAvailable() {
  const p = plugin();
  return !!(p && typeof p.recognize === 'function');
}

/** Blob -> base64 sin el prefijo `data:...;base64,` */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const comma = raw.indexOf(',');
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(reader.error || new Error('no pude leer la imagen'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Reconoce el texto de una imagen.
 * @returns {Promise<{supported: boolean, text: string, error?: string}>}
 */
export async function recognizeText(blob) {
  if (!ocrAvailable()) return { supported: false, text: '' };
  if (!blob) return { supported: true, text: '', error: 'imagen vacía' };

  try {
    const base64 = await blobToBase64(blob);
    const text = await new Promise((resolve, reject) => {
      plugin().recognize(base64, resolve, reject);
    });
    return { supported: true, text: String(text || '') };
  } catch (err) {
    return { supported: true, text: '', error: String(err?.message || err) };
  }
}
