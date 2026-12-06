/**
 * Text-to-speech behind a swappable interface, the counterpart of `SpeechService`: the
 * voice bar speaks its replies ("Added a red rectangle.", "Which circle?"). The app uses
 * the browser's speech synthesis (`createBrowserSpeechOutput`); tests use
 * `createFakeSpeechOutput`. Speaking is a side effect of the voice controller only.
 */
export interface SpeechOutput {
  /** False when the browser can't speak: the speaker toggle is hidden. */
  readonly supported: boolean;
  /** Speaks `text`, replacing anything still being spoken. */
  speak(text: string): void;
  /** Stops speaking at once (before the mic opens, so it doesn't hear the app). */
  cancel(): void;
}

export const silentSpeechOutput: SpeechOutput = { supported: false, speak: () => {}, cancel: () => {} };

/** The browser's speech synthesis, or silence where there is none. */
export function createBrowserSpeechOutput({ lang = "en-US", rate = 1.05 }: { lang?: string; rate?: number } = {}): SpeechOutput {
  const synth = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined" ? window.speechSynthesis : null;
  if (!synth) return silentSpeechOutput;
  return {
    supported: true,
    speak(text) {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = rate;
      synth.speak(utterance);
    },
    cancel() {
      synth.cancel();
    },
  };
}

export interface FakeSpeechOutput extends SpeechOutput {
  /** Everything spoken, in order. */
  readonly spoken: string[];
  readonly cancels: number;
}

/** Records what would have been spoken (unit and e2e tests). */
export function createFakeSpeechOutput({ supported = true }: { supported?: boolean } = {}): FakeSpeechOutput {
  const spoken: string[] = [];
  let cancels = 0;
  return {
    supported,
    spoken,
    get cancels() {
      return cancels;
    },
    speak(text) {
      spoken.push(text);
    },
    cancel() {
      cancels += 1;
    },
  };
}
