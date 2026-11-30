import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentError, type AgentClient, type AgentRequest, type AgentResponse } from "../../services/agent/agentClient";
import { echoAgentClient } from "../../services/agent/echoAgentClient";
import { createFakeSpeechService, type FakeSpeechService } from "../../services/speech/fakeSpeechService";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialVoiceState, useVoiceStore } from "../../store/voiceStore";
import { undo } from "../commands/dispatch";
import {
  cancelVoice,
  configureVoice,
  dismissVoiceResult,
  startListening,
  stopListening,
  submitText,
  toggleListening,
} from "./voiceController";
import { VOICE_MESSAGES } from "./voiceState";

/** An agent whose answers the test releases by hand. */
function manualAgent() {
  const pending: { request: AgentRequest; resolve: (r: AgentResponse) => void; reject: (e: Error) => void }[] = [];
  const client: AgentClient = {
    interpret: (request) => new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
  };
  return { client, pending };
}

const voice = () => useVoiceStore.getState().voice;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let speech: FakeSpeechService;

beforeEach(() => {
  useVoiceStore.setState(createInitialVoiceState(), true);
  useEditorStore.setState(createInitialEditorState(), true);
  speech = createFakeSpeechService();
  configureVoice({ speech, agent: echoAgentClient });
});

afterEach(() => cancelVoice());

describe("voiceController", () => {
  it("configure reports whether speech is supported", () => {
    expect(useVoiceStore.getState().supported).toBe(true);
    configureVoice({ speech: createFakeSpeechService({ supported: false }) });
    expect(useVoiceStore.getState().supported).toBe(false);
  });

  it("hold -> words -> release -> echo; nothing else happens", async () => {
    startListening();
    expect(speech.calls.start).toBe(1);
    speech.emit({ type: "partial", text: "create a red" });
    expect(voice()).toEqual({ status: "listening", transcript: "", interim: "create a red" });
    speech.emit({ type: "final", text: "Create a red rectangle" });
    stopListening();
    expect(speech.calls.stop).toBe(1);
    expect(voice()).toEqual({ status: "processing", transcript: "Create a red rectangle" });
    await flush();
    expect(voice()).toMatchObject({
      status: "completed",
      tone: "info",
      message: `Heard: "Create a red rectangle". Voice editing isn't connected.`,
    });
  });

  it("release with nothing heard -> Didn't catch that (agent not called)", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    startListening();
    stopListening();
    await flush();
    expect(voice()).toEqual({ status: "failed", message: VOICE_MESSAGES.notHeard });
    expect(agent.pending).toHaveLength(0);
  });

  it("microphone blocked -> plain message", () => {
    startListening();
    speech.emit({ type: "error", code: "not-allowed" });
    speech.emit({ type: "end" });
    expect(voice()).toMatchObject({ status: "failed", message: expect.stringMatching(/Microphone access is blocked/) });
  });

  it("unsupported browser: start explains and never calls the recognizer", () => {
    const none = createFakeSpeechService({ supported: false });
    configureVoice({ speech: none });
    startListening();
    expect(none.calls.start).toBe(0);
    expect(voice()).toEqual({ status: "failed", message: VOICE_MESSAGES.unsupported });
  });

  it("toggle opens and closes the mic", () => {
    toggleListening();
    expect(voice().status).toBe("listening");
    toggleListening();
    expect(speech.calls.stop).toBe(1);
  });

  it("stop only acts while listening", () => {
    stopListening();
    expect(speech.calls.stop).toBe(0);
  });

  it("typed text: trimmed, sent, empty refused, busy refused", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    expect(submitText("   ")).toBe(false);
    expect(submitText("  make it blue ")).toBe(true);
    expect(agent.pending[0].request).toEqual({
      transcript: "make it blue",
      context: {
        canvas: { width: 1080, height: 1080, background: "#FFFFFF" },
        selectedObjectIds: [],
        enteredGroupId: null,
        lastCreatedObjectId: null,
        pronounTargets: [],
        objects: [],
      },
    });
    expect(submitText("another")).toBe(false);
    agent.pending[0].resolve({ status: "unsupported", message: "Not yet." });
    await flush();
    expect(voice()).toMatchObject({ status: "completed", message: "Not yet." });
    dismissVoiceResult();
    expect(voice()).toEqual({ status: "idle" });
  });

  it("a ready answer runs through the engine as voice: one undo step, the engine's message", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("red rectangle 350 by 400");
    agent.pending[0].resolve({
      status: "ready",
      operations: [{ operation: "shape.create", parameters: { shape: "rectangle", width: 350, height: 400, fill: "#FF0000" } }],
      message: "I made a lovely rectangle!",
    });
    await flush();
    const doc = useEditorStore.getState().document;
    expect(doc.objects).toHaveLength(1);
    expect(doc.objects[0]).toMatchObject({ type: "rectangle", x: 365, y: 340, width: 350, height: 400, fill: "#FF0000" });
    expect(useEditorStore.getState().history.past.at(-1)).toMatchObject({ origin: "voice", operation: "shape.create" });
    expect(voice()).toMatchObject({ status: "completed", tone: "success", message: "Created a rectangle." });
    undo();
    expect(useEditorStore.getState().document.objects).toHaveLength(0);
  });

  it("an operation the engine refuses changes nothing and shows the engine's reason", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("unlock everything");
    agent.pending[0].resolve({ status: "ready", operations: [{ operation: "object.set_locked", parameters: { objectIds: ["x"], locked: false } }] });
    await flush();
    expect(useEditorStore.getState().history.past).toHaveLength(0);
    expect(voice()).toMatchObject({ status: "failed", message: "That action isn't available from voice commands yet." });
  });

  it("a cancelled request never edits the document, even if its answer arrives", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("black background");
    cancelVoice();
    agent.pending[0].resolve({ status: "ready", operations: [{ operation: "document.set_background", parameters: { color: "#000000" } }] });
    await flush();
    expect(useEditorStore.getState().document.background).toBe("#FFFFFF");
  });

  it("an AgentError's plain message is shown", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("hello");
    agent.pending[0].reject(new AgentError("Couldn't reach the voice assistant. Is the backend running?"));
    await flush();
    expect(voice()).toMatchObject({ status: "failed", message: "Couldn't reach the voice assistant. Is the backend running?" });
  });

  it("an agent failure becomes a friendly error", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("hello");
    agent.pending[0].reject(new Error("socket hang up"));
    await flush();
    expect(voice()).toEqual({ status: "failed", message: VOICE_MESSAGES.agentUnreachable, transcript: "hello" });
  });

  it("cancel drops a pending answer and closes an open mic", async () => {
    const agent = manualAgent();
    configureVoice({ speech, agent: agent.client });
    submitText("hello");
    cancelVoice();
    agent.pending[0].resolve({ status: "unsupported", message: "late" });
    await flush();
    expect(voice()).toEqual({ status: "idle" });

    startListening();
    cancelVoice();
    expect(speech.calls.abort).toBe(1);
    expect(speech.listening).toBe(false);
    expect(voice()).toEqual({ status: "idle" });
  });

  it("events from an older listening session are ignored", () => {
    let oldListener: Parameters<FakeSpeechService["start"]>[0] | null = null;
    const recorder = createFakeSpeechService();
    const spy: FakeSpeechService = Object.assign(Object.create(recorder) as FakeSpeechService, {
      start: (listener: Parameters<FakeSpeechService["start"]>[0]) => {
        oldListener ??= listener;
        recorder.start(listener);
      },
    });
    configureVoice({ speech: spy });
    startListening();
    cancelVoice();
    startListening();
    oldListener!({ type: "final", text: "stale" });
    expect(voice()).toEqual({ status: "listening", transcript: "", interim: "" });
  });
});
