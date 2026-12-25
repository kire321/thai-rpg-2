package io.github.kire321.thairpg2;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // OTA: serve downloaded web bundles from app-private storage under
        // /_ota/ (see OtaWebViewClient). Everything else falls through to the
        // stock Capacitor asset loader.
        bridge.setWebViewClient(new OtaWebViewClient(bridge));
        // 2026-12-25: enables Chrome DevTools inspection on device builds so
        // OTA/persistence behaviour can be verified directly (JS console,
        // localStorage, files) instead of blind UI probing. Remove or gate
        // behind a debug flag before wide distribution.
        android.webkit.WebView.setWebContentsDebuggingEnabled(true);
    }
}
