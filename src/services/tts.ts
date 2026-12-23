let cachedGermanVoice: SpeechSynthesisVoice | null = null;

function pickBestGermanVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const germanVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith('de')
  );
  if (!germanVoices.length) return null;

  // Prefer natural macOS German de-DE voices such as Anna, Petra, Yannick, Martin
  const preferredNames = ['petra', 'anna', 'yannick', 'martin', 'markus', 'helena'];
  for (const pref of preferredNames) {
    const match = germanVoices.find(
      (v) =>
        v.lang.toLowerCase().startsWith('de-de') &&
        v.name.toLowerCase().includes(pref)
    );
    if (match) return match;
  }

  const deDE = germanVoices.find((v) =>
    v.lang.toLowerCase().startsWith('de-de')
  );
  return deDE ?? germanVoices[0];
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    cachedGermanVoice = pickBestGermanVoice();
  };
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function stopSpeaking(): void {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}

export function speakGerman(text: string, rate = 0.95): void {
  if (!isTtsSupported() || !text.trim()) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = 'de-DE';
    utterance.rate = rate;
    if (!cachedGermanVoice) {
      cachedGermanVoice = pickBestGermanVoice();
    }
    if (cachedGermanVoice) {
      utterance.voice = cachedGermanVoice;
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech errors on unsupported environments
  }
}
