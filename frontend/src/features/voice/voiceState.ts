import type { AgentResponse, ClarificationTurn } from "../../services/agent/agentClient";
import type { SpeechErrorCode } from "../../services/speech/speechService";
import type { ExecutionOutcome } from "./runAgentOperations";

export interface ClarificationOption {
  id: string;
  label: string;
}

/** The agent asked which object (or what) the user means; the original command waits. */
export interface Clarification {
  /** The original command. */
  transcript: string;
  question: string;
  options: ClarificationOption[];
  /** Earlier questions and answers about the same command. */
  conversation: ClarificationTurn[];
}

/**
 * The voice bar's state machine (docs/PRODUCT_SPEC.md, "Push-to-talk states"). Pure: the
 * controller (`voiceController.ts`) feeds it events and performs the side effects.
 * Operations run synchronously in the engine, so there is no separate `executing` state.
 * While `clarifying`, the next thing the user says, types or clicks is the answer.
 */
export type VoiceState =
  | { status: "idle" }
  /** `transcript`: settled text so far; `interim`: words that may still change; `answering`: the question this speech answers. */
  | { status: "listening"; transcript: string; interim: string; answering?: Clarification }
  /** Released: waiting for the recognizer's last words. */
  | { status: "transcribing"; transcript: string; answering?: Clarification }
  /** Waiting for the agent. `transcript` is the command; `conversation` any answers to its questions. */
  | { status: "processing"; transcript: string; conversation?: ClarificationTurn[] }
  | ({ status: "clarifying" } & Clarification)
  /** `tone`: "success" when the design changed; "info" for an answer that changed nothing. */
  | { status: "completed"; transcript: string; tone: "success" | "info"; message: string }
  | { status: "failed"; message: string; transcript?: string };

export type VoiceEvent =
  | { type: "start"; supported: boolean }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "stop" }
  | { type: "speech-end" }
  | { type: "speech-error"; code: SpeechErrorCode }
  /** Typed text: a new command, or the answer while clarifying. */
  | { type: "submit-text"; text: string }
  /** A clicked answer button. */
  | { type: "choose-option"; option: ClarificationOption }
  /** An answer that runs nothing (unsupported, or a question). */
  | { type: "agent-response"; response: AgentResponse }
  /** The engine ran the agent's operation (or refused it); its own message is shown. */
  | { type: "executed"; outcome: ExecutionOutcome }
  | { type: "agent-error"; message?: string }
  | { type: "dismiss" };

/** The longest command sent to the agent (the backend accepts the same). */
export const MAX_TRANSCRIPT_LENGTH = 500;

/** Questions about one command before giving up (the backend accepts the same number). */
export const MAX_CLARIFICATIONS = 3;

export const VOICE_MESSAGES = {
  unsupported: "Voice input isn't available in this browser. Use Chrome or Edge, or type your command.",
  notHeard: "Didn't catch that. Try again.",
  agentUnreachable: "Couldn't reach the voice assistant. Try again.",
  done: "Done.",
  stillUnclear: "I still couldn't tell which one you mean. Select it and try again.",
  tooLong: "That was too long. Try a shorter command.",
  offline: "You're offline. Voice needs an internet connection.",
} as const;

const SPEECH_ERROR_MESSAGES: Record<Exclude<SpeechErrorCode, "aborted">, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in the browser's address bar, or type your command.",
  "audio-capture": "No microphone was found. Connect one, or type your command.",
  network: "Speech recognition needs an internet connection. Check it, or type your command.",
  "no-speech": VOICE_MESSAGES.notHeard,
  unknown: "Voice input stopped unexpectedly. Try again, or type your command.",
};

export const IDLE: VoiceState = { status: "idle" };

/** True while a request is in flight or the mic is open: a new one can't start. */
export function isVoiceBusy(state: VoiceState): boolean {
  return state.status === "listening" || state.status === "transcribing" || state.status === "processing";
}

function joinText(a: string, b: string): string {
  return [a, b].map((part) => part.trim()).filter((part) => part !== "").join(" ");
}

function clarificationOf(state: Extract<VoiceState, { status: "clarifying" }>): Clarification {
  const { transcript, question, options, conversation } = state;
  return { transcript, question, options, conversation };
}

/** Answering a question sends the original command again with the conversation so far. */
function answer(clarification: Clarification, text: string): VoiceState {
  return {
    status: "processing",
    transcript: clarification.transcript,
    conversation: [...clarification.conversation, { question: clarification.question, answer: text }],
  };
}

/** Next state, or the same object when the event doesn't apply (so callers can skip a store write). */
export function voiceReducer(state: VoiceState, event: VoiceEvent): VoiceState {
  switch (event.type) {
    case "start": {
      if (isVoiceBusy(state)) return state;
      if (!event.supported) return { status: "failed", message: VOICE_MESSAGES.unsupported };
      const listening: VoiceState = { status: "listening", transcript: "", interim: "" };
      return state.status === "clarifying" ? { ...listening, answering: clarificationOf(state) } : listening;
    }

    case "partial":
      if (state.status !== "listening") return state;
      return { ...state, interim: event.text };

    case "final":
      if (state.status === "listening") return { ...state, transcript: joinText(state.transcript, event.text), interim: "" };
      if (state.status === "transcribing") return { ...state, transcript: joinText(state.transcript, event.text) };
      return state;

    case "stop":
      if (state.status !== "listening") return state;
      // Interim words are kept only until the recognizer settles them; a final may still come.
      return state.answering
        ? { status: "transcribing", transcript: state.transcript, answering: state.answering }
        : { status: "transcribing", transcript: state.transcript };

    case "speech-end": {
      if (state.status !== "listening" && state.status !== "transcribing") return state;
      const transcript = state.transcript.trim();
      if (transcript === "") {
        // Nothing heard while answering: keep the question open.
        return state.answering ? { status: "clarifying", ...state.answering } : { status: "failed", message: VOICE_MESSAGES.notHeard };
      }
      if (transcript.length > MAX_TRANSCRIPT_LENGTH) return { status: "failed", message: VOICE_MESSAGES.tooLong };
      return state.answering ? answer(state.answering, transcript) : { status: "processing", transcript };
    }

    case "speech-error":
      if (state.status !== "listening" && state.status !== "transcribing") return state;
      if (event.code === "aborted") return state.answering ? { status: "clarifying", ...state.answering } : IDLE;
      return { status: "failed", message: SPEECH_ERROR_MESSAGES[event.code] };

    case "submit-text": {
      const text = event.text.trim();
      if (isVoiceBusy(state) || text === "") return state;
      if (text.length > MAX_TRANSCRIPT_LENGTH) return { status: "failed", message: VOICE_MESSAGES.tooLong };
      if (state.status === "clarifying") return answer(clarificationOf(state), text);
      return { status: "processing", transcript: text };
    }

    case "choose-option":
      if (state.status !== "clarifying") return state;
      // The label for the model to read, the ID so it can't pick a different object.
      return answer(clarificationOf(state), `${event.option.label} (id ${event.option.id})`);

    case "agent-response": {
      if (state.status !== "processing") return state;
      const { response } = event;
      if (response.status === "clarification_required") {
        const conversation = state.conversation ?? [];
        if (conversation.length >= MAX_CLARIFICATIONS) {
          return { status: "failed", message: VOICE_MESSAGES.stillUnclear, transcript: state.transcript };
        }
        return {
          status: "clarifying",
          transcript: state.transcript,
          question: response.clarificationQuestion,
          options: response.options ?? [],
          conversation,
        };
      }
      const message = response.status === "ready" ? response.message?.trim() || VOICE_MESSAGES.done : response.message;
      return { status: "completed", transcript: state.transcript, tone: "info", message };
    }

    case "executed":
      if (state.status !== "processing") return state;
      return event.outcome.ok
        ? { status: "completed", transcript: state.transcript, tone: event.outcome.tone, message: event.outcome.message }
        : { status: "failed", message: event.outcome.message, transcript: state.transcript };

    case "agent-error":
      if (state.status !== "processing") return state;
      return { status: "failed", message: event.message ?? VOICE_MESSAGES.agentUnreachable, transcript: state.transcript };

    case "dismiss":
      return state.status === "completed" || state.status === "failed" || state.status === "clarifying" ? IDLE : state;
  }
}
