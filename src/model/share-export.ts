// Export helper — ONE entry point for "give this text file to the user".
//
// Why (Capacitor migration, 2026-12-24): anchor downloads are unreliable in
// Android WebViews (the download manager often never fires). The Capacitor
// Share plugin hands the file to the system share sheet → Save to Downloads /
// Drive / anywhere. On the browser (PWA) the anchor path is unchanged.
//
// Existing export/import buttons MUST survive migration — owner: an APK
// without working import/export "qualifies as buggy, not MVP".

import { Capacitor } from '@capacitor/core';
import { Directory } from '@capacitor/filesystem';

// Save a text payload as a file the user can keep. Never throws: a failed
// export logs and returns false so callers can toast instead of crashing.
export async function exportTextFile(filename: string, content: string, mime = 'application/json'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    // Browser path — unchanged from the pre-migration anchor download.
    try {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    } catch (e) {
      console.error('[export] anchor download failed:', e);
      return false;
    }
  }

  try {
    const { Filesystem } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    // CACHE dir: exports are disposable; CACHE is excluded from backups and
    // cleared by cleaners without touching Directory.Data state.
    await Filesystem.writeFile({
      path: filename,
      data: content,
      directory: Directory.Cache,
      encoding: (await import('@capacitor/filesystem')).Encoding.UTF8,
      recursive: true,
    });
    const uri = await Filesystem.getUri({ path: filename, directory: Directory.Cache });
    await Share.share({
      title: filename,
      url: uri.uri,
      dialogTitle: `Export ${filename}`,
    });
    return true;
  } catch (e) {
    console.error('[export] native share failed:', e);
    return false;
  }
}
