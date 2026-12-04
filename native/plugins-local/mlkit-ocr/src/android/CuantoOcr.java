package app.cuanto.ocr;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;
import org.json.JSONArray;

import android.util.Base64;

/**
 * OCR con ML Kit. El modelo viene incluido en el APK, así que no necesita red ni
 * Google Play Services.
 *
 * Entrada:  base64 (con o sin "data:...;base64,") o una uri file://
 * Salida:   el texto reconocido como string, o un mensaje de error.
 */
public class CuantoOcr extends CordovaPlugin {

    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callback) {
        if (!"recognize".equals(action)) return false;

        final String data = args.optString(0, "");
        if (data == null || data.trim().isEmpty()) {
            callback.error("imagen vacía");
            return true;
        }

        // El reconocimiento puede tardar: se hace fuera del hilo de la UI.
        cordova.getThreadPool().execute(new Runnable() {
            @Override
            public void run() {
                Bitmap bitmap;
                try {
                    bitmap = decode(data);
                } catch (Exception e) {
                    callback.error("no pude leer la imagen: " + e.getMessage());
                    return;
                }
                if (bitmap == null) {
                    callback.error("no pude leer la imagen");
                    return;
                }

                final TextRecognizer recognizer =
                    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                InputImage image = InputImage.fromBitmap(bitmap, 0);

                recognizer.process(image)
                    .addOnSuccessListener(result -> {
                        callback.success(result.getText());
                        recognizer.close();
                    })
                    .addOnFailureListener(e -> {
                        String msg = e.getMessage();
                        callback.error(msg == null ? "no se pudo reconocer texto" : msg);
                        recognizer.close();
                    });
            }
        });

        return true;
    }

    /** Acepta base64 (opcionalmente data URL) o una uri file://. */
    private Bitmap decode(String data) throws Exception {
        String s = data.trim();

        if (s.startsWith("file://")) {
            return BitmapFactory.decodeStream(
                cordova.getActivity().getContentResolver().openInputStream(Uri.parse(s)));
        }

        int comma = s.indexOf(',');
        if (s.startsWith("data:") && comma > 0) s = s.substring(comma + 1);

        byte[] bytes = Base64.decode(s, Base64.DEFAULT);
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
    }
}
