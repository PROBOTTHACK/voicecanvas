import { ArrowUp, CircleAlert, CircleCheck, Info, LoaderCircle, Mic, MicOff, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  cancelVoice,
  dismissVoiceResult,
  submitText,
  toggleListening,
} from "../../features/voice/voiceController";
import { isVoiceBusy, VOICE_MESSAGES, type VoiceState } from "../../features/voice/voiceState";
import { selectSpeechSupported, selectVoice, useVoiceStore } from "../../store/voiceStore";
import { IconButton } from "../ui/IconButton";
import { Waveform } from "./Waveform";

const PRIVACY_NOTE =
  "Voice uses your browser's speech recognition. In Chrome and Edge, the audio is sent to Google or Microsoft to be turned into text.";

/**
 * Floating voice bar over the canvas: mic (click, or hold M), live transcript, result line
 * and a typed fallback. UI only: state and actions live in `features/voice`.
 */
export function VoiceBar() {
  const voice = useVoiceStore(selectVoice);
  const supported = useVoiceStore(selectSpeechSupported);
  const [text, setText] = useState("");
  const listening = voice.status === "listening";
  const busy = isVoiceBusy(voice);

  // Leaving the editor closes the mic and drops any pending answer.
  useEffect(() => cancelVoice, []);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (submitText(text)) setText("");
  };

  const micLabel = !supported
    ? VOICE_MESSAGES.unsupported
    : listening
      ? "Stop listening"
      : "Talk (click, or hold M)";

  return (
    <div className="pointer-events-none absolute right-[248px] bottom-4 left-4 flex justify-center">
      <section
        aria-label="Voice"
        className="pointer-events-auto w-full max-w-[520px] rounded-xl border border-line bg-panel/95 shadow-lg shadow-black/40 backdrop-blur"
      >
        <VoiceStatus voice={voice} />
        <form onSubmit={onSubmit} className="flex items-center gap-1.5 p-1.5">
          <IconButton
            icon={supported ? Mic : MicOff}
            label={micLabel}
            active={listening}
            disabled={!supported || (busy && !listening)}
            onClick={toggleListening}
            className={listening ? "bg-accent! text-white!" : ""}
          />
          <input
            type="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label="Voice command"
            placeholder={supported ? "Type a command, or hold M to talk" : "Type a command"}
            maxLength={500}
            autoComplete="off"
            className="h-9 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-sm text-fg placeholder:text-subtle focus:outline-none"
          />
          <IconButton icon={ArrowUp} label="Send command" type="submit" size="sm" disabled={busy || text.trim() === ""} />
          <span className="inline-flex h-8 w-8 items-center justify-center text-subtle" title={PRIVACY_NOTE} aria-label={PRIVACY_NOTE} role="img">
            <Info size={14} strokeWidth={1.75} />
          </span>
        </form>
      </section>
    </div>
  );
}

function VoiceStatus({ voice }: { voice: VoiceState }) {
  if (voice.status === "idle") return <p role="status" className="sr-only" />;

  let icon = null;
  let body: string;
  let tone = "text-muted";
  switch (voice.status) {
    case "listening":
      icon = <Waveform />;
      body = [voice.transcript, voice.interim].filter(Boolean).join(" ") || "Listening…";
      tone = "text-fg";
      break;
    case "transcribing":
      icon = <LoaderCircle size={14} className="animate-spin text-accent" />;
      body = voice.transcript || "Finishing…";
      break;
    case "processing":
      icon = <LoaderCircle size={14} className="animate-spin text-accent" />;
      body = `Thinking… “${voice.transcript}”`;
      break;
    case "completed":
      icon =
        voice.outcome === "ready" ? (
          <CircleCheck size={14} className="text-success" />
        ) : (
          <Info size={14} className="text-muted" />
        );
      body = voice.message;
      tone = "text-fg";
      break;
    case "failed":
      icon = <CircleAlert size={14} className="text-danger" />;
      body = voice.message;
      tone = "text-danger";
      break;
  }
  const finished = voice.status === "completed" || voice.status === "failed";

  return (
    <div className="flex items-center gap-2 border-b border-line px-3 py-2" data-voice-status={voice.status}>
      <span className="flex shrink-0 items-center">{icon}</span>
      <p role="status" className={`min-w-0 flex-1 truncate text-xs ${tone}`} title={body}>
        {body}
      </p>
      {finished && (
        <button
          type="button"
          onClick={dismissVoiceResult}
          aria-label="Dismiss"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-subtle hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}
