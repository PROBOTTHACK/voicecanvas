import type { SpeechEvent, SpeechListener, SpeechService } from "./speechService";

/**
 * A scripted recognizer for unit and e2e tests (real speech can't be automated).
 * `emit` plays recognizer events; `stop` ends the session like a browser does
 * (pending text is up to the test, then `end`); `abort` ends it with `aborted`.
 */
export interface FakeSpeechService extends SpeechService {
  readonly calls: { start: number; stop: number; abort: number };
  readonly listening: boolean;
  emit(event: SpeechEvent): void;
}

export function createFakeSpeechService({ supported = true }: { supported?: boolean } = {}): FakeSpeechService {
  let listener: SpeechListener | null = null;
  const calls = { start: 0, stop: 0, abort: 0 };

  const finish = (events: SpeechEvent[]) => {
    const target = listener;
    listener = null;
    for (const event of events) target?.(event);
  };

  return {
    supported,
    calls,
    get listening() {
      return listener !== null;
    },
    start(next) {
      calls.start += 1;
      listener = next;
    },
    stop() {
      calls.stop += 1;
      finish([{ type: "end" }]);
    },
    abort() {
      calls.abort += 1;
      finish([{ type: "error", code: "aborted" }, { type: "end" }]);
    },
    emit(event) {
      if (event.type === "end") finish([event]);
      else listener?.(event);
    },
  };
}
