package io.github.kire321.thairpg2;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private ThaiTtsBridge ttsBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // OTA: serve downloaded web bundles from app-private storage under
        // /_ota/ (see OtaWebViewClient). Everything else falls through to the
        // stock Capacitor asset loader.
        bridge.setWebViewClient(new OtaWebViewClient(bridge));

        // Native Thai TTS: Android WebView speechSynthesis is silent in the
        // APK (2026-12-26 quiz audio report). Interface persists across page
        // navigations / OTA bundle loads in this WebView.
        ttsBridge = new ThaiTtsBridge(this);
        WebView wv = bridge.getWebView();
        if (wv != null) {
            wv.addJavascriptInterface(ttsBridge, "AndroidThaiTTS");
        }

        // Enable Chrome DevTools inspection only on debuggable builds (was
        // unconditionally true since v1.0.5).
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);
    }

    @Override
    protected void onDestroy() {
        if (ttsBridge != null) ttsBridge.shutdown();
        super.onDestroy();
    }
}
