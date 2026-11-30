import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentClient, AgentRequest, AgentResponse } from "../../services/agent/agentClient";
import { createFakeSpeechService, type FakeSpeechService } from "../../services/speech/fakeSpeechService";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialVoiceState, useVoiceStore } from "../../store/voiceStore";
import { dispatchCommand } from "../commands/dispatch";
import {
  cancelVoice,
  chooseClarificationOption,
  configureVoice,
  dismissVoiceResult,
  startListening,
  stopListening,
  submitText,
} from "./voiceController";
import { MAX_CLARIFICATIONS, VOICE_MESSAGES, voiceReducer, type VoiceState } from "./voiceState";

const QUESTION: AgentResponse = {
  status: "clarification_required",
  clarificationQuestion: "Which circle do you mean?",
  options: [
    { id: "circle-a", label: "Left circle" },
    { id: "circle-b", label: "Right circle" },
  ],
};

const clarifying: VoiceState = {
  status: "clarifying",
  transcript: "make the circle red",
  question: "Which circle do you mean?",
  options: [{ id: "circle-a", label: "Left circle" }],
  conversation: [],
};

describe("voiceReducer: clarification", () => {
  it("a question opens the clarifying state, keeping the command", () => {
    const next = voiceReducer({ status: "processing", transcript: "make the circle red" }, { type: "agent-response", response: QUESTION });
    expect(next).toEqual({
      status: "clarifying",
      transcript: "make the circle red",
      question: "Which circle do you mean?",
      options: QUESTION.status === "clarification_required" ? QUESTION.options : [],
      conversation: [],
    });
  });

  it("a question without options still opens (the user says or types the answer)", () => {
    const next = voiceReducer({ status: "processing", transcript: "x" }, { type: "agent-response", response: { status: "clarification_required", clarificationQuestion: "Which?" } });
    expect(next).toMatchObject({ status: "clarifying", options: [] });
  });

  it("an option click resends the command with the answer (label and id)", () => {
    expect(voiceReducer(clarifying, { type: "choose-option", option: { id: "circle-a", label: "Left circle" } })).toEqual({
      status: "processing",
      transcript: "make the circle red",
      conversation: [{ question: "Which circle do you mean?", answer: "Left circle (id circle-a)" }],
    });
  });

  it("typed text while clarifying is the answer", () => {
    expect(voiceReducer(clarifying, { type: "submit-text", text: " the left one " })).toEqual({
      status: "processing",
      transcript: "make the circle red",
      conversation: [{ question: "Which circle do you mean?", answer: "the left one" }],
    });
  });

  it("speech while clarifying is the answer; silence keeps the question open", () => {
    const listening = voiceReducer(clarifying, { type: "start", supported: true });
    expect(listening).toMatchObject({ status: "listening", answering: { question: "Which circle do you mean?" } });
    const heard = [{ type: "final", text: "the left one" } as const, { type: "stop" } as const, { type: "speech-end" } as const].reduce(voiceReducer, listening);
    expect(heard).toEqual({
      status: "processing",
      transcript: "make the circle red",
      conversation: [{ question: "Which circle do you mean?", answer: "the left one" }],
    });
    const silent = [{ type: "stop" } as const, { type: "speech-end" } as const].reduce(voiceReducer, listening);
    expect(silent).toEqual(clarifying);
    expect(voiceReducer(listening, { type: "speech-error", code: "aborted" })).toEqual(clarifying);
  });

  it("dismiss cancels the question; options only apply while clarifying", () => {
    expect(voiceReducer(clarifying, { type: "dismiss" })).toEqual({ status: "idle" });
    const idle: VoiceState = { status: "idle" };
    expect(voiceReducer(idle, { type: "choose-option", option: { id: "x", label: "X" } })).toBe(idle);
  });

  it(`gives up after ${MAX_CLARIFICATIONS} questions about one command`, () => {
    const turns = Array.from({ length: MAX_CLARIFICATIONS }, () => ({ question: "Which?", answer: "that one" }));
    const next = voiceReducer({ status: "processing", transcript: "x", conversation: turns }, { type: "agent-response", response: QUESTION });
    expect(next).toEqual({ status: "failed", message: VOICE_MESSAGES.stillUnclear, transcript: "x" });
  });
});

describe("voiceController: clarification round trip", () => {
  const requests: AgentRequest[] = [];
  let replies: AgentResponse[] = [];
  const agent: AgentClient = {
    interpret: (request) => {
      requests.push(request);
      return Promise.resolve(replies.shift() ?? { status: "unsupported", message: "no more replies" });
    },
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const voice = () => useVoiceStore.getState().voice;
  let speech: FakeSpeechService;
  let circles: string[];

  beforeEach(() => {
    requests.length = 0;
    useVoiceStore.setState(createInitialVoiceState(), true);
    useEditorStore.setState(createInitialEditorState(), true);
    speech = createFakeSpeechService();
    configureVoice({ speech, agent });
    circles = [100, 700].map((x) => {
      const result = dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "circle", x, y: 400 } }, origin: "ui" });
      return result.targetIds[0];
    });
  });
  afterEach(() => cancelVoice());

  it("question -> option click -> the chosen circle changes, in one voice step", async () => {
    const [left, right] = circles;
    replies = [
      { status: "clarification_required", clarificationQuestion: "Which circle?", options: [{ id: left, label: "Left circle" }, { id: right, label: "Right circle" }] },
      { status: "ready", operations: [{ operation: "object.change_fill", parameters: { objectIds: [right], fill: "#FF0000" } }] },
    ];
    submitText("make the circle red");
    await flush();
    expect(voice()).toMatchObject({ status: "clarifying", question: "Which circle?" });
    expect(requests[0].conversation).toBeUndefined();
    expect(requests[0].context.objects.map((o) => o.id)).toEqual(circles);

    chooseClarificationOption({ id: right, label: "Right circle" });
    await flush();
    expect(requests[1].transcript).toBe("make the circle red");
    expect(requests[1].conversation).toEqual([{ question: "Which circle?", answer: `Right circle (id ${right})` }]);
    const fills = useEditorStore.getState().document.objects.map((o) => ("fill" in o ? o.fill : null));
    expect(fills[1]).toBe("#FF0000");
    expect(fills[0]).not.toBe("#FF0000");
    expect(useEditorStore.getState().history.past.at(-1)).toMatchObject({ origin: "voice", operation: "object.change_fill" });
    expect(voice()).toMatchObject({ status: "completed", tone: "success" });
  });

  it("question -> spoken answer", async () => {
    replies = [QUESTION, { status: "unsupported", message: "ok" }];
    submitText("make the circle red");
    await flush();
    startListening();
    speech.emit({ type: "final", text: "the right one" });
    stopListening();
    await flush();
    expect(requests[1].conversation).toEqual([{ question: "Which circle do you mean?", answer: "the right one" }]);
  });

  it("cancelling the question sends nothing more", async () => {
    replies = [QUESTION];
    submitText("make the circle red");
    await flush();
    dismissVoiceResult();
    expect(voice()).toEqual({ status: "idle" });
    expect(requests).toHaveLength(1);
  });
});
