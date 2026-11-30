import { AgentError, type AgentClient, type ClarificationTurn } from "../../services/agent/agentClient";
import { echoAgentClient } from "../../services/agent/echoAgentClient";
import type { SpeechEvent, SpeechService } from "../../services/speech/speechService";
import { unsupportedSpeechService } from "../../services/speech/speechService";
import { useEditorStore } from "../../store/editorStore";
import { useVoiceStore } from "../../store/voiceStore";
import { buildEditorContext, fitRequest } from "./editorContext";
import { runAgentOperations } from "./runAgentOperations";
import { IDLE, VOICE_MESSAGES, voiceReducer, type ClarificationOption, type VoiceEvent } from "./voiceState";

/*
 * Runs the voice state machine: feeds it speech and agent events and performs the side
 * effects. The services are injected at startup (`main.tsx`), like the draft storage, so
 * tests use fakes. The agent's operations are dispatched through the command engine with
 * origin "voice" (`runAgentOperations`), like any other edit.
 */

let speech: SpeechService = unsupportedSpeechService;
let agent: AgentClient = echoAgentClient;
/** Bumped on every new listening session or cancel; events from older sessions are dropped. */
let session = 0;
/** Bumped on every agent request or cancel; late answers to older requests are dropped. */
let request = 0;

export function configureVoice(options: { speech?: SpeechService; agent?: AgentClient }): void {
  cancelVoice();
  if (options.speech) speech = options.speech;
  if (options.agent) agent = options.agent;
  useVoiceStore.setState({ supported: speech.supported });
}

function send(event: VoiceEvent): void {
  const previous = useVoiceStore.getState().voice;
  const next = voiceReducer(previous, event);
  if (next === previous) return;
  useVoiceStore.setState({ voice: next });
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
  useVoiceStore.setState({ voice: IDLE });
}
