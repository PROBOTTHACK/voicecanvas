import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentError, type AgentClient, type AgentResponse } from "../../services/agent/agentClient";
import { createFakeSpeechService, type FakeSpeechService } from "../../services/speech/fakeSpeechService";
import { createFakeSpeechOutput, silentSpeechOutput, type FakeSpeechOutput } from "../../services/speech/speechOutput";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialVoiceState, useVoiceStore } from "../../store/voiceStore";
import { cancelVoice, chooseClarificationOption, configureVoice, dismissVoiceResult, replyFor, setSpeakReplies, SPEAK_REPLIES_KEY, startListening, stopListening, submitText } from "./voiceController";
import { VOICE_MESSAGES } from "./voiceState";

/** An agent that answers each request with the next queued response (or error). */
function scriptedAgent(...answers: (AgentResponse | Error)[]): AgentClient {
  return {
    interpret: async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const RECTANGLE: AgentResponse = { status: "ready", operations: [{ operation: "shape.create", parameters: { shape: "rectangle", fill: "#FF0000" } }] };
const WHICH: AgentResponse = {
  status: "clarification_required",
  clarificationQuestion: "Which circle do you mean?",
  options: [
    { id: "a", label: "Left circle" },
    { id: "b", label: "Middle circle" },
    { id: "c", label: "Right circle" },
  ],
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const memoryPreferences = () => {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
};

let speech: FakeSpeechService;
let output: FakeSpeechOutput;

beforeEach(() => {
  useVoiceStore.setState(createInitialVoiceState(), true);
  useEditorStore.setState(createInitialEditorState(), true);
  speech = createFakeSpeechService();
  output = createFakeSpeechOutput();
});

afterEach(() => {
  cancelVoice();
  configureVoice({ output: silentSpeechOutput, preferences: null });
});

describe("spoken replies", () => {
  it("speaks the engine's message after a command", async () => {
    configureVoice({ speech, agent: scriptedAgent(RECTANGLE), output, preferences: null });
    expect(useVoiceStore.getState()).toMatchObject({ canSpeak: true, speakReplies: true });
    submitText("add a red rectangle");
    await flush();
    const state = useVoiceStore.getState().voice;
    expect(state.status).toBe("completed");
    expect(output.spoken).toEqual([state.status === "completed" ? state.message : ""]);
  });

  it("asks the question aloud with its answers, then speaks the result of the answer", async () => {
    configureVoice({ speech, agent: scriptedAgent(WHICH, RECTANGLE), output, preferences: null });
    submitText("make the circle red");
    await flush();
    expect(output.spoken).toEqual(["Which circle do you mean? Left circle, Middle circle or Right circle?"]);
    chooseClarificationOption({ id: "c", label: "Right circle" });
    await flush();
    expect(output.spoken).toHaveLength(2);
    expect(useVoiceStore.getState().voice.status).toBe("completed");
  });

  it("speaks a failure's plain message", async () => {
    configureVoice({ speech, agent: scriptedAgent(new AgentError("The voice assistant is busy. Try again in a moment.")), output, preferences: null });
    submitText("add a circle");
    await flush();
    expect(output.spoken).toEqual(["The voice assistant is busy. Try again in a moment."]);
  });

  it("stops speaking when the mic opens, so the app isn't heard as a command", async () => {
    configureVoice({ speech, agent: scriptedAgent(RECTANGLE), output, preferences: null });
    submitText("add a red rectangle");
    await flush();
    const before = output.cancels;
    startListening();
    expect(output.cancels).toBe(before + 1);
    // Nothing heard: the "didn't catch that" message is spoken after the mic closes.
    stopListening();
    expect(output.spoken.at(-1)).toBe(VOICE_MESSAGES.notHeard);
    dismissVoiceResult();
    expect(output.cancels).toBe(before + 2);
  });

  it("muted: nothing is spoken, the choice is remembered, and turning it back on speaks again", async () => {
    const preferences = memoryPreferences();
    configureVoice({ speech, agent: scriptedAgent(RECTANGLE, RECTANGLE), output, preferences });
    setSpeakReplies(false);
    expect(preferences.values.get(SPEAK_REPLIES_KEY)).toBe("off");
    submitText("add a red rectangle");
    await flush();
    expect(output.spoken).toEqual([]);

    // A new start of the app reads the remembered choice.
    configureVoice({ output, preferences });
    expect(useVoiceStore.getState().speakReplies).toBe(false);
    setSpeakReplies(true);
    submitText("add a red rectangle");
    await flush();
    expect(output.spoken).toHaveLength(1);
  });

  it("a browser that can't speak hides the toggle", () => {
    configureVoice({ output: createFakeSpeechOutput({ supported: false }), preferences: null });
    expect(useVoiceStore.getState().canSpeak).toBe(false);
  });

  it("replyFor: only results, errors and questions are spoken", () => {
    expect(replyFor({ status: "idle" })).toBeNull();
    expect(replyFor({ status: "processing", transcript: "x" })).toBeNull();
    expect(replyFor({ status: "failed", message: "No." })).toBe("No.");
    expect(replyFor({ status: "clarifying", transcript: "x", question: "Which one?", options: [{ id: "a", label: "The heading" }], conversation: [] })).toBe("Which one? The heading?");
  });
});
