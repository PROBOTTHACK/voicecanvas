import { AgentError, type AgentClient, type ClarificationTurn } from "../../services/agent/agentClient";
import { echoAgentClient } from "../../services/agent/echoAgentClient";
import { silentSpeechOutput, type SpeechOutput } from "../../services/speech/speechOutput";
import type { SpeechEvent, SpeechService } from "../../services/speech/speechService";
import { unsupportedSpeechService } from "../../services/speech/speechService";
import { useEditorStore } from "../../store/editorStore";
import { useVoiceStore } from "../../store/voiceStore";
import { buildEditorContext, fitRequest } from "./editorContext";
import { runAgentOperations } from "./runAgentOperations";
import { IDLE, VOICE_MESSAGES, voiceReducer, type ClarificationOption, type VoiceEvent, type VoiceState } from "./voiceState";

/*
 * Runs the voice state machine: feeds it speech and agent events and performs the side
 * effects. The services are injected at startup (`main.tsx`), like the draft storage, so
 * tests use fakes. The agent's operations are dispatched through the command engine with
 * origin "voice" (`runAgentOperations`), like any other edit. Replies are also spoken
 * aloud (`SpeechOutput`) unless the person turned that off; speaking stops before the mic
 * opens, so the recognizer never hears the app.
 */

let speech: SpeechService = unsupportedSpeechService;
let agent: AgentClient = echoAgentClient;
let output: SpeechOutput = silentSpeechOutput;
let preferences: Pick<Storage, "getItem" | "setItem"> | null = null;

/** Where the speaker on/off choice is remembered. */
export const SPEAK_REPLIES_KEY = "vc.speakReplies";
/** Bumped on every new listening session or cancel; events from older sessions are dropped. */
let session = 0;
/** Bumped on every agent request or cancel; late answers to older requests are dropped. */
let request = 0;

export function configureVoice(options: { speech?: SpeechService; agent?: AgentClient; output?: SpeechOutput; preferences?: Pick<Storage, "getItem" | "setItem"> | null }): void {
  cancelVoice();
  if (options.speech) speech = options.speech;
  if (options.agent) agent = options.agent;
  if (options.output) output = options.output;
  if (options.preferences !== undefined) preferences = options.preferences;
  useVoiceStore.setState({ supported: speech.supported, canSpeak: output.supported, speakReplies: preferences?.getItem(SPEAK_REPLIES_KEY) !== "off" });
}

/** The speaker toggle: speak replies aloud or not (remembered). */
export function setSpeakReplies(on: boolean): void {
  useVoiceStore.setState({ speakReplies: on });
  preferences?.setItem(SPEAK_REPLIES_KEY, on ? "on" : "off");
  if (!on) output.cancel();
}

/** What the voice bar says aloud when it reaches `state` (null: nothing). */
export function replyFor(state: VoiceState): string | null {
  switch (state.status) {
    case "completed":
    case "failed":
      return state.message;
    case "clarifying": {
      const labels = state.options.map((option) => option.label);
      if (labels.length === 0) return state.question;
      const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
      return `${state.question} ${list}?`;
    }
    default:
      return null;
  }
}

function speakFor(previous: VoiceState, next: VoiceState): void {
  if (next.status === "listening" || next.status === "idle") {
    if (previous.status !== next.status) output.cancel();
    return;
  }
  if (!useVoiceStore.getState().speakReplies) return;
  const reply = replyFor(next);
  if (reply) output.speak(reply);
}

function send(event: VoiceEvent): void {
  const previous = useVoiceStore.getState().voice;
  const next = voiceReducer(previous, event);
  if (next === previous) return;
  useVoiceStore.setState({ voice: next });
  speakFor(previous, next);
  if (next.status === "processing" && previous.status !== "processing") void interpret(next.transcript, next.conversation);
}

async function interpret(transcript: string, conversation: ClarificationTurn[] | undefined): Promise<void> {
  request += 1;
  const mine = request;
  let event: VoiceEvent;
  if (isOffline()) {
    send({ type: "agent-error", message: VOICE_MESSAGES.offline });
    return;
  }
  try {
    const context = buildEditorContext(useEditorStore.getState());
    const response = await agent.interpret(fitRequest(conversation ? { transcript, context, conversation } : { transcript, context }));
    // A cancelled or superseded request must never edit the document.
    if (mine !== request) return;
    event =
      response.status === "ready"
        ? { type: "executed", outcome: runAgentOperations(response.operations) }
        : { type: "agent-response", response };
  } catch (error) {
    event = { type: "agent-error", message: error instanceof AgentError ? error.message : undefined };
  }
  if (mine === request) send(event);
}

/** The browser says there's no network (unknown = assume online). */
function isOffline(): boolean {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return nav?.onLine === false;
}

function fromSpeech(event: SpeechEvent): VoiceEvent {
  switch (event.type) {
    case "partial":
      return { type: "partial", text: event.text };
    case "final":
      return { type: "final", text: event.text };
    case "error":
      return { type: "speech-error", code: event.code };
    case "end":
      return { type: "speech-end" };
  }
}

/** Opens the mic (hold M or the mic button). No-op while busy; explains when unsupported. */
export function startListening(): void {
  send({ type: "start", supported: speech.supported });
  if (useVoiceStore.getState().voice.status !== "listening") return;
  session += 1;
  const mine = session;
  speech.start((event) => {
    if (mine === session) send(fromSpeech(event));
  });
}

/** Closes the mic; what was heard goes to the agent once the recognizer settles it. */
export function stopListening(): void {
  if (useVoiceStore.getState().voice.status !== "listening") return;
  send({ type: "stop" });
  speech.stop();
}

export function toggleListening(): void {
  if (useVoiceStore.getState().voice.status === "listening") stopListening();
  else startListening();
}

/** Answers the agent's question with one of its options (a button). */
export function chooseClarificationOption(option: ClarificationOption): void {
  send({ type: "choose-option", option });
}

/** The typed fallback (a command, or the answer while a question is open). Returns false when nothing was sent (empty text, or busy). */
export function submitText(text: string): boolean {
  const before = useVoiceStore.getState().voice;
  send({ type: "submit-text", text });
  return useVoiceStore.getState().voice !== before;
}

/** Hides a finished result or error, or drops an open question. */
export function dismissVoiceResult(): void {
  send({ type: "dismiss" });
}

/** Drops everything in flight (leaving the editor, swapping services): back to idle. */
export function cancelVoice(): void {
  const { status } = useVoiceStore.getState().voice;
  const micOpen = status === "listening" || status === "transcribing";
  session += 1;
  request += 1;
  if (micOpen) speech.abort();
  output.cancel();
  useVoiceStore.setState({ voice: IDLE });
}
