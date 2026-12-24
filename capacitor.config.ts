import type { CapacitorConfig } from '@capacitor/cli';

// Thai RPG 2 native container (Capacitor migration, 2026-12-24).
// webDir points at the Vite build output — one source tree feeds both the
// PWA (GitHub Pages) and the APK. The native shell adds app-private storage
// (see src/model/persistence.ts) and replaces the service-worker tier with
// bundled assets + the OTA file layer (see src/ota/client.ts).
const config: CapacitorConfig = {
  appId: 'io.github.kire321.thairpg2',
  appName: 'Thai RPG 2',
  webDir: 'dist',
  android: {
    // Owner's daily driver is Android 10 (API 29).
    minSdkVersion: 29,
  },
};

export default config;
