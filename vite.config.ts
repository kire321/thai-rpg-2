import path from "path"
import fs from "fs"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'

// OTA bundle version: bumped by scripts/ota-release.mjs on every web-layer
// release. Baked into the bundle as __OTA_VERSION__ and written into the
// published manifest; the app compares the two to decide whether to download.
const OTA_VERSION = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "ota-version.json"), "utf8")
).version

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react(), {
    // The OTA bootloader in index.html is an INLINE script (precached by the
    // SW — no external chunks allowed), so it cannot import __OTA_VERSION__.
    // Inject the same value the JS bundle gets so the bootloader can compare
    // a staged update bundle against the APK's own web layer.
    name: 'thairpg2-ota-version-in-html',
    transformIndexHtml(html) {
      // The token appears in a comment BEFORE the code line — a single
      // String.replace would substitute the comment and leave the code
      // unreplaced (latent freeder bug: its APK_VERSION stayed the literal
      // string, comparing as 0.0.0, so APK-precedence never fired).
      return html.split('__OTA_VERSION__').join(JSON.stringify(OTA_VERSION))
    },
  }],
  define: {
    __APP_VERSION__: JSON.stringify(new Date().toISOString()),
    __OTA_VERSION__: JSON.stringify(OTA_VERSION),
  },
  build: {
    // FLAT output, no assets/ subdir: GitHub release assets cannot contain
    // '/' in their names (the API silently rewrites `assets/app-X.js` to
    // `assets.app-X.js`, 404ing every OTA download — freeder burned this
    // 2026-12-17). The OTA client downloads by manifest path == asset name ==
    // disk path, so the whole bundle must live in one flat directory.
    assetsDir: '',
    rollupOptions: {
      input: {
        // index.html is the tiny OTA bootloader (native) / redirect (PWA);
        // app.html is the real app entry.
        main: path.resolve(__dirname, "index.html"),
        app: path.resolve(__dirname, "app.html"),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
