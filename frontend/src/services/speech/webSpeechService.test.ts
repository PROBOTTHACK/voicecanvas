import { describe, expect, it } from "vitest";
import type { SpeechEvent } from "./speechService";
import { createWebSpeechService, speechErrorCode } from "./webSpeechService";

/** Stands in for the browser's recognizer; the last instance is kept for the test to drive. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = "";
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started += 1;
  }
  stop() {
    this.stopped += 1;
  }
  abort() {
    this.aborted += 1;
  }
}

function result(transcript: string, isFinal: boolean) {
  return Object.assign([{ transcript }], { isFinal });
}

function setup() {
  const events: SpeechEvent[] = [];
  const service = createWebSpeechService({ webkitSpeechRecognition: FakeRecognition, navigator: { language: "en-GB" } });
  service.start((event) => events.push(event));
  return { service, events, recognition: FakeRecognition.last! };
}

describe("createWebSpeechService", () => {
  it("is unsupported without a recognizer, and says so on start", () => {
    const service = createWebSpeechService({});
    expect(service.supported).toBe(false);
    const events: SpeechEvent[] = [];
    service.start((event) => events.push(event));
    expect(events).toEqual([{ type: "error", code: "unknown" }, { type: "end" }]);
  });

  it("prefers the standard constructor and configures continuous interim recognition", () => {
    const { service, recognition } = setup();
    expect(service.supported).toBe(true);
    expect(recognition.started).toBe(1);
    expect(recognition.continuous).toBe(true);
    expect(recognition.interimResults).toBe(true);
    expect(recognition.lang).toBe("en-GB");
  });

  it("emits finals and the interim tail", () => {
    const { events, recognition } = setup();
    recognition.onresult!({ resultIndex: 0, results: [result(" Create a red ", true), result("rect", false), result("angle", false)] });
    expect(events).toEqual([
      { type: "final", text: "Create a red" },
      { type: "partial", text: "rectangle" },
    ]);
  });

  it("only reads results from resultIndex on", () => {
    const { events, recognition } = setup();
    recognition.onresult!({ resultIndex: 1, results: [result("old", true), result("new", true)] });
    expect(events).toEqual([
      { type: "final", text: "new" },
      { type: "partial", text: "" },
    ]);
  });

  it("maps errors and forwards end; stop/abort reach the recognizer", () => {
    const { service, events, recognition } = setup();
    recognition.onerror!({ error: "not-allowed" });
    service.stop();
    service.abort();
    recognition.onend!();
    expect(events).toEqual([{ type: "error", code: "not-allowed" }, { type: "end" }]);
    expect(recognition.stopped).toBe(1);
    expect(recognition.aborted).toBe(1);
  });

  it("a recognizer that throws on start reports an error and ends", () => {
    class Throwing extends FakeRecognition {
      start(): void {
        throw new Error("InvalidStateError");
      }
    }
    const events: SpeechEvent[] = [];
    createWebSpeechService({ SpeechRecognition: Throwing }).start((event) => events.push(event));
    expect(events).toEqual([{ type: "error", code: "unknown" }, { type: "end" }]);
  });

  it.each([
    ["not-allowed", "not-allowed"],
    ["service-not-allowed", "not-allowed"],
    ["no-speech", "no-speech"],
    ["audio-capture", "audio-capture"],
    ["network", "network"],
    ["aborted", "aborted"],
    ["language-not-supported", "unknown"],
  ])("error %s -> %s", (error, code) => {
    expect(speechErrorCode(error)).toBe(code);
  });
});
