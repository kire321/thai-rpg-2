// Shared Thai pronunciation helper.
//
// Why a bridge on native (2026-12-26 user report): Android System WebView does
// NOT wire Web Speech speechSynthesis to Android TextToSpeech — in the
// Capacitor APK 'speechSynthesis' calls silently produce no sound while the
// Chrome PWA speaks fine. MainActivity injects window.AndroidThaiTTS backed by
// android.speech.tts.TextToSpeech. Browser PWA keeps the existing
// speechSynthesis path unchanged.

declare global {
  interface Window {
    AndroidThaiTTS?: {
      speak: (text: string) => void;
      stop?: () => void;
      status?: () => string;
    };
  }
}

let lastNativeText = '';
let lastNativeAt = 0;

export function speakThai(text: string): void {
  if (!text) return;
  try {
    const bridge = typeof window !== 'undefined' ? window.AndroidThaiTTS : undefined;
    if (bridge && typeof bridge.speak === 'function') {
      // Guard against double-speak of the same card text from both handler and
      // effect within a few hundred ms (native QUEUE_FLUSH would restart it).
      const now = Date.now();
      if (text === lastNativeText && now - lastNativeAt < 400) return;
      lastNativeText = text;
      lastNativeAt = now;
      bridge.speak(text);
      return;
    }
  } catch (e) {
    // Fall through to speechSynthesis if bridge throws.
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'th-TH';
    utterance.rate = 0.8;
    window.speechSynthesis.speak(utterance);
  }
}
