import { ArrowUp, CircleAlert, CircleCheck, CircleHelp, Info, LoaderCircle, Mic, MicOff, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  cancelVoice,
  chooseClarificationOption,
  dismissVoiceResult,
  setSpeakReplies,
  submitText,
  toggleListening,
} from "../../features/voice/voiceController";
import { isVoiceBusy, VOICE_MESSAGES, type ClarificationOption, type VoiceState } from "../../features/voice/voiceState";
import { selectCanSpeak, selectSpeakReplies, selectSpeechSupported, selectVoice, useVoiceStore } from "../../store/voiceStore";
import { IconButton } from "../ui/IconButton";
import { Waveform } from "./Waveform";

const PRIVACY_NOTE =
  "Voice uses your browser's speech recognition. In Chrome and Edge, the audio is sent to Google or Microsoft to be turned into text.";

/**
 * Floating voice bar over the canvas: mic (click, or hold M), live transcript, result line
 * (also spoken aloud unless muted with the speaker button) and a typed fallback. UI only: state and actions live in `features/voice`.
 */
export function VoiceBar() {
  const voice = useVoiceStore(selectVoice);
  const supported = useVoiceStore(selectSpeechSupported);
  const canSpeak = useVoiceStore(selectCanSpeak);
  const speakReplies = useVoiceStore(selectSpeakReplies);
  const [text, setText] = useState("");
  const listening = voice.status === "listening";
  const busy = isVoiceBusy(voice);

  // Leaving the editor closes the mic and drops any pending answer.
  useEffect(() => cancelVoice, []);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (submitText(text)) setText("");
  };

  const clarifying = voice.status === "clarifying";
  const placeholder = clarifying
    ? "Or type your answer"
    : supported
      ? "Type a command, or hold M to talk"
      : "Type a command";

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
        {voice.status === "clarifying" ? <ClarificationPanel question={voice.question} options={voice.options} /> : <VoiceStatus voice={voice} />}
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
            placeholder={placeholder}
            maxLength={500}
            autoComplete="off"
            className="h-9 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-sm text-fg placeholder:text-subtle focus:outline-none"
          />
          <IconButton icon={ArrowUp} label="Send command" type="submit" size="sm" disabled={busy || text.trim() === ""} />
          {canSpeak && (
            <IconButton
              icon={speakReplies ? Volume2 : VolumeX}
              label={speakReplies ? "Mute spoken replies" : "Speak replies aloud"}
              size="sm"
              aria-pressed={speakReplies}
              onClick={() => setSpeakReplies(!speakReplies)}
            />
          )}
          <span className="inline-flex h-8 w-8 items-center justify-center text-subtle" title={PRIVACY_NOTE} aria-label={PRIVACY_NOTE} role="img">
            <Info size={14} strokeWidth={1.75} />
          </span>
        </form>
      </section>
    </div>
  );
}

/** The agent's question and one button per answer; the user can also say or type the answer. */
function ClarificationPanel({ question, options }: { question: string; options: readonly ClarificationOption[] }) {
  return (
    <div className="border-b border-line px-3 py-2" data-voice-status="clarifying">
      <div className="flex items-center gap-2">
        <CircleHelp size={14} className="shrink-0 text-accent" aria-hidden="true" />
        <p role="status" className="min-w-0 flex-1 text-xs text-fg">
          {question}
        </p>
        <button
          type="button"
          onClick={dismissVoiceResult}
          aria-label="Cancel question"
          title="Cancel"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-subtle hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
      {options.length > 0 && (
        <div role="group" aria-label="Answers" className="mt-2 flex flex-wrap gap-1.5">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => chooseClarificationOption(option)}
              className="max-w-full truncate rounded-md border border-line bg-panel-raised px-2.5 py-1 text-xs text-fg transition-colors hover:border-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function VoiceStatus({ voice }: { voice: Exclude<VoiceState, { status: "clarifying" }> }) {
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
        voice.tone === "success" ? (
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
