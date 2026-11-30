import type { SpeechErrorCode, SpeechListener, SpeechService } from "./speechService";

/*
 * The Web Speech API isn't in TypeScript's DOM library, so only the parts used here are
 * typed. Chrome and Edge ship it as `webkitSpeechRecognition`; Firefox has none.
 * Privacy: in Chrome the audio is sent to Google's servers for recognition.
 */
interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternative;
}
interface RecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [index: number]: RecognitionResult };
}
interface RecognitionErrorEvent {
  readonly error: string;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

/** Where the recognizer comes from (the window in the app; a stub in tests). */
export interface SpeechScope {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
  navigator?: { language?: string };
}

const ERROR_CODES: Record<string, SpeechErrorCode> = {
  "not-allowed": "not-allowed",
  "service-not-allowed": "not-allowed",
  "no-speech": "no-speech",
  "audio-capture": "audio-capture",
  network: "network",
  aborted: "aborted",
};

export function speechErrorCode(error: string): SpeechErrorCode {
  return ERROR_CODES[error] ?? "unknown";
}

export function createWebSpeechService(scope: SpeechScope = globalThis as SpeechScope): SpeechService {
  const Constructor = (scope.SpeechRecognition ?? scope.webkitSpeechRecognition) as
    | RecognitionConstructor
    | undefined;
  let current: Recognition | null = null;

  return {
    supported: typeof Constructor === "function",

    start(listener: SpeechListener) {
      if (typeof Constructor !== "function") {
        listener({ type: "error", code: "unknown" });
        listener({ type: "end" });
        return;
      }
      current?.abort();
      const recognition = new Constructor();
      current = recognition;
      recognition.continuous = true; // keep listening while the key or mic is held
      recognition.interimResults = true;
      recognition.lang = scope.navigator?.language || "en-US";

      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? "";
          if (result.isFinal) {
            if (text.trim() !== "") listener({ type: "final", text: text.trim() });
          } else {
            interim += text;
          }
        }
        listener({ type: "partial", text: interim.trim() });
      };
      recognition.onerror = (event) => listener({ type: "error", code: speechErrorCode(event.error) });
      recognition.onend = () => {
        if (current === recognition) current = null;
        listener({ type: "end" });
      };

      try {
        recognition.start();
      } catch {
        current = null;
        listener({ type: "error", code: "unknown" });
        listener({ type: "end" });
      }
    },

    stop() {
      current?.stop();
    },

    abort() {
      current?.abort();
    },
  };
}
