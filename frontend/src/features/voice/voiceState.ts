import type { AgentResponse } from "../../services/agent/agentClient";
import type { SpeechErrorCode } from "../../services/speech/speechService";

/**
 * The voice bar's state machine (docs/PRODUCT_SPEC.md, "Push-to-talk states"). Pure: the
 * controller (`voiceController.ts`) feeds it events and performs the side effects.
 * `executing` and `clarifying` join when commands run (V-3) and references are resolved (V-4).
 */
export type VoiceState =
  | { status: "idle" }
  /** `transcript`: settled text so far; `interim`: words that may still change. */
  | { status: "listening"; transcript: string; interim: string }
  /** Released: waiting for the recognizer's last words. */
  | { status: "transcribing"; transcript: string }
  /** Waiting for the agent. */
  | { status: "processing"; transcript: string }
  | { status: "completed"; transcript: string; outcome: AgentResponse["status"]; message: string }
  | { status: "failed"; message: string; transcript?: string };

export type VoiceEvent =
  | { type: "start"; supported: boolean }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "stop" }
  | { type: "speech-end" }
  | { type: "speech-error"; code: SpeechErrorCode }
  | { type: "submit-text"; text: string }
  | { type: "agent-response"; response: AgentResponse }
  | { type: "agent-error" }
  | { type: "dismiss" };

export const VOICE_MESSAGES = {
  unsupported: "Voice input isn't available in this browser. Use Chrome or Edge, or type your command.",
  notHeard: "Didn't catch that. Try again.",
  agentUnreachable: "Couldn't reach the voice assistant. Try again.",
  done: "Done.",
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

function responseMessage(response: AgentResponse): string {
  switch (response.status) {
    case "ready":
      return response.message?.trim() || VOICE_MESSAGES.done;
    case "clarification_required":
      return response.clarificationQuestion;
    case "unsupported":
      return response.message;
  }
}

/** Next state, or the same object when the event doesn't apply (so callers can skip a store write). */
export function voiceReducer(state: VoiceState, event: VoiceEvent): VoiceState {
  switch (event.type) {
    case "start":
      if (isVoiceBusy(state)) return state;
      if (!event.supported) return { status: "failed", message: VOICE_MESSAGES.unsupported };
      return { status: "listening", transcript: "", interim: "" };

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
      return { status: "transcribing", transcript: state.transcript };

    case "speech-end": {
      if (state.status !== "listening" && state.status !== "transcribing") return state;
      const transcript = state.transcript.trim();
      if (transcript === "") return { status: "failed", message: VOICE_MESSAGES.notHeard };
      return { status: "processing", transcript };
    }

    case "speech-error":
      if (state.status !== "listening" && state.status !== "transcribing") return state;
      if (event.code === "aborted") return IDLE;
      return { status: "failed", message: SPEECH_ERROR_MESSAGES[event.code] };

    case "submit-text": {
      const transcript = event.text.trim();
      if (isVoiceBusy(state) || transcript === "") return state;
      return { status: "processing", transcript };
    }

    case "agent-response":
      if (state.status !== "processing") return state;
      return {
        status: "completed",
        transcript: state.transcript,
        outcome: event.response.status,
        message: responseMessage(event.response),
      };

    case "agent-error":
      if (state.status !== "processing") return state;
      return { status: "failed", message: VOICE_MESSAGES.agentUnreachable, transcript: state.transcript };

    case "dismiss":
      return state.status === "completed" || state.status === "failed" ? IDLE : state;
  }
}
