import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentClient, AgentRequest, ContextObject } from "../../services/agent/agentClient";
import { createHttpAgentClient } from "../../services/agent/httpAgentClient";
import { createFakeSpeechService, type FakeSpeechService } from "../../services/speech/fakeSpeechService";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialVoiceState, useVoiceStore } from "../../store/voiceStore";
import { fitRequest, MAX_REQUEST_BYTES } from "./editorContext";
import { cancelVoice, configureVoice, startListening, stopListening, submitText } from "./voiceController";
import { MAX_TRANSCRIPT_LENGTH, VOICE_MESSAGES } from "./voiceState";

const requests: AgentRequest[] = [];
const agent: AgentClient = {
  interpret: (request) => {
    requests.push(request);
    return Promise.resolve({ status: "unsupported", message: "ok" });
  },
};
const voice = () => useVoiceStore.getState().voice;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let speech: FakeSpeechService;

beforeEach(() => {
  requests.length = 0;
  useVoiceStore.setState(createInitialVoiceState(), true);
  useEditorStore.setState(createInitialEditorState(), true);
  speech = createFakeSpeechService();
  configureVoice({ speech, agent });
});
afterEach(() => {
  cancelVoice();
  vi.unstubAllGlobals();
});

describe("voice hardening (V-7)", () => {
  it("a spoken command over the limit is refused without a request", async () => {
    startListening();
    speech.emit({ type: "final", text: "word ".repeat(MAX_TRANSCRIPT_LENGTH / 4) });
    stopListening();
    await flush();
    expect(voice()).toEqual({ status: "failed", message: VOICE_MESSAGES.tooLong });
    expect(requests).toHaveLength(0);
  });

  it("a typed command over the limit too (the input caps it, but programmatic input doesn't)", async () => {
    submitText("x".repeat(MAX_TRANSCRIPT_LENGTH + 1));
    await flush();
    expect(voice()).toMatchObject({ status: "failed", message: VOICE_MESSAGES.tooLong });
    expect(requests).toHaveLength(0);
  });

  it("offline: a plain message, no request", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    submitText("make it blue");
    await flush();
    expect(voice()).toMatchObject({ status: "failed", message: VOICE_MESSAGES.offline });
    expect(requests).toHaveLength(0);
  });

  it("online (or unknown): the request goes out", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    submitText("make it blue");
    await flush();
    expect(requests).toHaveLength(1);
  });
});

describe("fitRequest", () => {
  const object = (id: string): ContextObject => ({ id, type: "text", label: "x".repeat(60), x: 0, y: 0, width: 600, height: 80, color: "#111111", fontFamily: "Inter Variable", fontSize: 64, fontWeight: "700" });
  const request = (count: number, keep: string[] = []): AgentRequest => ({
    transcript: "make it blue",
    context: {
      canvas: { width: 1080, height: 1080, background: "#FFFFFF" },
      selectedObjectIds: keep,
      enteredGroupId: null,
      lastCreatedObjectId: null,
      pronounTargets: keep,
      objects: Array.from({ length: count }, (_, i) => object(`obj-${i}`)),
    },
  });
  const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

  it("leaves a request under the limit untouched", () => {
    const small = request(10);
    expect(fitRequest(small)).toBe(small);
  });

  it("drops the lowest objects until it fits, keeping the selection", () => {
    const big = request(150, ["obj-0"]);
    expect(size(big)).toBeGreaterThan(20_000);
    const fitted = fitRequest(big, 20_000);
    expect(size(fitted)).toBeLessThanOrEqual(20_000);
    const ids = fitted.context.objects.map((o) => o.id);
    expect(ids).toContain("obj-0");
    expect(ids.at(-1)).toBe("obj-149");
    expect(ids).not.toContain("obj-1");
    expect(fitted.transcript).toBe("make it blue");
  });

  it("the default limit leaves room under the backend's 64 000 bytes", () => {
    expect(MAX_REQUEST_BYTES).toBeLessThan(64_000);
  });
});

describe("every backend failure reaches the bar as its own plain message", () => {
  it.each([
    [413, "That command is too long."],
    [422, "The request was malformed."],
    [429, "Too many commands in a short time. Wait a moment and try again."],
    [429, "The voice assistant's daily limit was reached. Try again tomorrow."],
    [502, "The voice assistant rejected the API key. Check VOICECANVAS_LLM_API_KEY in backend/.env."],
    [503, "The voice assistant isn't set up yet. Add an API key to backend/.env (see backend/README.md)."],
    [504, "That took too long. Try again."],
  ])("%i: %s", async (status, detail) => {
    configureVoice({
      speech,
      agent: createHttpAgentClient({ fetch: async () => new Response(JSON.stringify({ detail }), { status }) }),
    });
    submitText("make it blue");
    await flush();
    await flush();
    expect(voice()).toMatchObject({ status: "failed", message: detail });
  });
});
