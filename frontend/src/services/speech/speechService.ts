/**
 * Speech-to-text behind a swappable interface (docs/ARCHITECTURE.md: "Speech provider and
 * LLM provider are interfaces"). The app uses the browser's Web Speech API
 * (`webSpeechService.ts`); tests use `fakeSpeechService.ts`. A server-side recognizer could
 * replace it later without touching the voice state machine.
 */

/** Why recognition stopped early. `aborted` means we cancelled it ourselves. */
export type SpeechErrorCode =
  | "not-allowed"
  | "no-speech"
  | "audio-capture"
  | "network"
  | "aborted"
  | "unknown";

export type SpeechEvent =
  /** Words recognized so far that may still change (shown live, never sent). */
  | { type: "partial"; text: string }
  /** A settled piece of the transcript. Several may arrive in one session. */
  | { type: "final"; text: string }
  | { type: "error"; code: SpeechErrorCode }
  /** The session is over (always the last event, also after an error). */
  | { type: "end" };

export type SpeechListener = (event: SpeechEvent) => void;

export interface SpeechService {
  /** False when the browser has no speech recognition: the mic is disabled, typing still works. */
  readonly supported: boolean;
  /** Starts one listening session; events go to `listener` until `end`. */
  start(listener: SpeechListener): void;
  /** Stops listening and lets the recognizer deliver what it heard, then `end`. */
  stop(): void;
  /** Stops at once and drops anything not yet delivered. */
  abort(): void;
}

/** The default before the app configures a real service, and for browsers without speech. */
export const unsupportedSpeechService: SpeechService = {
  supported: false,
  start(listener) {
    listener({ type: "error", code: "unknown" });
    listener({ type: "end" });
  },
  stop() {},
  abort() {},
};
