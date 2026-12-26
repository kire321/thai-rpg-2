package io.github.kire321.thairpg2;

import android.content.Context;
import android.media.AudioAttributes;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.util.Log;
import android.webkit.JavascriptInterface;

import java.util.Locale;
import java.util.UUID;

/**
 * Native Thai TextToSpeech bridge exposed to JS as window.AndroidThaiTTS.
 *
 * Android System WebView does not wire Web Speech speechSynthesis to Android
 * TTS, which left quiz pronunciation silent in the Capacitor APK while working
 * in Chrome. All TTS calls are marshalled onto the main thread because
 * JavascriptInterface methods are invoked on a background JavaBridge thread.
 */
public class ThaiTtsBridge {
    private static final String TAG = "ThaiTTS";
    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private TextToSpeech tts;
    private volatile boolean initialized = false;
    private volatile String lastStatus = "initializing";
    private String pendingText = null;

    public ThaiTtsBridge(Context context) {
        this.appContext = context.getApplicationContext();
        mainHandler.post(this::initTts);
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(appContext, status -> {
                if (status == TextToSpeech.SUCCESS) {
                    try {
                        tts.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build());
                        Locale th = new Locale("th", "TH");
                        int avail = tts.isLanguageAvailable(th);
                        int setRes = tts.setLanguage(th);
                        tts.setSpeechRate(0.8f);
                        tts.setPitch(1.0f);
                        initialized = true;
                        lastStatus = "ready langSet=" + setRes + " langAvail=" + avail;
                        Log.i(TAG, "Thai TTS initialized: " + lastStatus);
                        if (pendingText != null) {
                            String t = pendingText;
                            pendingText = null;
                            speakInternal(t);
                        }
                    } catch (Exception e) {
                        lastStatus = "config error: " + e.getMessage();
                        Log.e(TAG, lastStatus, e);
                    }
                } else {
                    lastStatus = "init failed status=" + status;
                    Log.e(TAG, lastStatus);
                }
            });
        } catch (Exception e) {
            lastStatus = "ctor error: " + e.getMessage();
            Log.e(TAG, lastStatus, e);
        }
    }

    private void speakInternal(String text) {
        if (text == null || text.isEmpty()) return;
        if (!initialized || tts == null) {
            // Queue the most recent utterance until the async TTS engine connects.
            pendingText = text;
            return;
        }
        try {
            int r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), UUID.randomUUID().toString());
            if (r != TextToSpeech.SUCCESS) {
                lastStatus = "speak returned error code " + r;
                Log.e(TAG, lastStatus);
            }
        } catch (Exception e) {
            lastStatus = "speak error: " + e.getMessage();
            Log.e(TAG, lastStatus, e);
        }
    }

    @JavascriptInterface
    public void speak(String text) {
        mainHandler.post(() -> speakInternal(text));
    }

    @JavascriptInterface
    public void stop() {
        mainHandler.post(() -> {
            try { if (tts != null) tts.stop(); } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public String status() {
        return lastStatus;
    }

    public void shutdown() {
        mainHandler.post(() -> {
            try {
                if (tts != null) { tts.stop(); tts.shutdown(); tts = null; }
            } catch (Exception ignored) {}
            initialized = false;
        });
    }
}
