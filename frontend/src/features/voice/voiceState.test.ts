import { describe, expect, it } from "vitest";
import { IDLE, VOICE_MESSAGES, isVoiceBusy, voiceReducer, type VoiceEvent, type VoiceState } from "./voiceState";

const run = (events: VoiceEvent[], from: VoiceState = IDLE): VoiceState => events.reduce(voiceReducer, from);
const listening: VoiceState = { status: "listening", transcript: "", interim: "" };
const processing: VoiceState = { status: "processing", transcript: "make it blue" };

describe("voiceReducer", () => {
  it("start opens the mic, or explains when speech is unsupported", () => {
    expect(voiceReducer(IDLE, { type: "start", supported: true })).toEqual(listening);
    expect(voiceReducer(IDLE, { type: "start", supported: false })).toEqual({
      status: "failed",
      message: VOICE_MESSAGES.unsupported,
    });
  });

  it("starts again after a result or an error", () => {
    const done: VoiceState = { status: "completed", transcript: "a", tone: "info", message: "m" };
    expect(voiceReducer(done, { type: "start", supported: true })).toEqual(listening);
    expect(voiceReducer({ status: "failed", message: "x" }, { type: "start", supported: true })).toEqual(listening);
  });

  it("ignores start while busy (same object back)", () => {
    for (const state of [listening, { status: "transcribing", transcript: "a" } as const, processing]) {
      expect(voiceReducer(state, { type: "start", supported: true })).toBe(state);
    }
  });

  it("builds the transcript from finals and shows interim words", () => {
    const state = run([
      { type: "start", supported: true },
      { type: "partial", text: "create a" },
      { type: "final", text: "Create a red rectangle" },
      { type: "partial", text: "350 by" },
    ]);
    expect(state).toEqual({ status: "listening", transcript: "Create a red rectangle", interim: "350 by" });
  });

  it("release -> transcribing; a late final is kept; end -> processing", () => {
    const state = run([
      { type: "start", supported: true },
      { type: "final", text: "create a circle" },
      { type: "partial", text: "200" },
      { type: "stop" },
    ]);
    expect(state).toEqual({ status: "transcribing", transcript: "create a circle" });
    expect(run([{ type: "final", text: " 200 pixels " }, { type: "speech-end" }], state)).toEqual({
      status: "processing",
      transcript: "create a circle 200 pixels",
    });
  });

  it("recognizer ending on its own while listening also sends", () => {
    expect(run([{ type: "start", supported: true }, { type: "final", text: "hi" }, { type: "speech-end" }])).toEqual({
      status: "processing",
      transcript: "hi",
    });
  });

  it("nothing heard -> Didn't catch that", () => {
    expect(run([{ type: "start", supported: true }, { type: "partial", text: "uh" }, { type: "stop" }, { type: "speech-end" }])).toEqual({
      status: "failed",
      message: VOICE_MESSAGES.notHeard,
    });
  });

  it.each([
    ["not-allowed", /Microphone access is blocked/],
    ["audio-capture", /No microphone/],
    ["network", /internet connection/],
    ["no-speech", /Didn't catch that/],
    ["unknown", /stopped unexpectedly/],
  ] as const)("speech error %s -> plain message", (code, message) => {
    const state = run([{ type: "start", supported: true }, { type: "speech-error", code }]);
    expect(state.status).toBe("failed");
    expect(state.status === "failed" && state.message).toMatch(message);
  });

  it("aborted -> idle; the end that follows changes nothing", () => {
    const state = run([{ type: "start", supported: true }, { type: "speech-error", code: "aborted" }]);
    expect(state).toBe(IDLE);
    expect(voiceReducer(state, { type: "speech-end" })).toBe(IDLE);
  });

  it("typed text goes straight to processing (trimmed); empty or busy is ignored", () => {
    expect(voiceReducer(IDLE, { type: "submit-text", text: "  make it blue " })).toEqual(processing);
    expect(voiceReducer(IDLE, { type: "submit-text", text: "   " })).toBe(IDLE);
    expect(voiceReducer(listening, { type: "submit-text", text: "x" })).toBe(listening);
    expect(voiceReducer(processing, { type: "submit-text", text: "x" })).toBe(processing);
  });

  it("agent answers -> completed with a message for every status", () => {
    expect(voiceReducer(processing, { type: "agent-response", response: { status: "unsupported", message: "Not yet." } })).toEqual({
      status: "completed",
      transcript: "make it blue",
      tone: "info",
      message: "Not yet.",
    });
    const ready = voiceReducer(processing, { type: "agent-response", response: { status: "ready", operations: [] } });
    expect(ready.status === "completed" && ready.message).toBe(VOICE_MESSAGES.done);
    const ask = voiceReducer(processing, {
      type: "agent-response",
      response: { status: "clarification_required", clarificationQuestion: "Which one?" },
    });
    // A question opens the clarifying state (clarification.test.ts covers it).
    expect(ask).toMatchObject({ status: "clarifying", question: "Which one?" });
  });

  it("agent failure -> failed, keeping the transcript (the client's plain message when given)", () => {
    expect(voiceReducer(processing, { type: "agent-error" })).toEqual({
      status: "failed",
      message: VOICE_MESSAGES.agentUnreachable,
      transcript: "make it blue",
    });
    expect(voiceReducer(processing, { type: "agent-error", message: "That took too long. Try again." })).toMatchObject({
      status: "failed",
      message: "That took too long. Try again.",
    });
  });

  it("executed -> completed with the engine's message, or failed when the engine refused", () => {
    expect(voiceReducer(processing, { type: "executed", outcome: { ok: true, tone: "success", message: "Created a rectangle." } })).toEqual({
      status: "completed",
      transcript: "make it blue",
      tone: "success",
      message: "Created a rectangle.",
    });
    expect(voiceReducer(processing, { type: "executed", outcome: { ok: false, message: "The fill color is invalid." } })).toEqual({
      status: "failed",
      message: "The fill color is invalid.",
      transcript: "make it blue",
    });
    expect(voiceReducer(IDLE, { type: "executed", outcome: { ok: true, tone: "success", message: "x" } })).toBe(IDLE);
  });

  it("agent events outside processing are ignored", () => {
    expect(voiceReducer(IDLE, { type: "agent-error" })).toBe(IDLE);
    expect(voiceReducer(listening, { type: "agent-response", response: { status: "unsupported", message: "x" } })).toBe(listening);
  });

  it("dismiss clears only finished states", () => {
    expect(voiceReducer({ status: "failed", message: "x" }, { type: "dismiss" })).toBe(IDLE);
    expect(voiceReducer(listening, { type: "dismiss" })).toBe(listening);
    expect(voiceReducer(processing, { type: "dismiss" })).toBe(processing);
  });

  it("isVoiceBusy", () => {
    expect(isVoiceBusy(IDLE)).toBe(false);
    expect(isVoiceBusy(listening)).toBe(true);
    expect(isVoiceBusy(processing)).toBe(true);
    expect(isVoiceBusy({ status: "failed", message: "x" })).toBe(false);
  });
});
