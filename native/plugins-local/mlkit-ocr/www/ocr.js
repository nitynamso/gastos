var exec = require('cordova/exec');

/**
 * OCR con ML Kit.
 *
 *   cuantoOcr.recognize(imagen, ok, error)
 *
 * `imagen` puede ser un base64 (con o sin prefijo `data:image/...;base64,`) o una
 * uri `file://`. El resultado es el texto reconocido, tal cual, o un error.
 */
module.exports = {
  recognize: function (image, onSuccess, onError) {
    exec(onSuccess, onError, 'CuantoOcr', 'recognize', [image]);
  }
};
