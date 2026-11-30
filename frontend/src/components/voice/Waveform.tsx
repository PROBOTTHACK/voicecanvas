const BAR_DELAYS_MS = [0, 150, 300, 150, 0];

/**
 * Pulsing bars while the mic listens. Decorative: Web Speech exposes no audio level, so it
 * shows "listening", not loudness.
 */
export function Waveform() {
  return (
    <span className="flex h-4 items-center gap-0.5" aria-hidden="true" data-testid="voice-waveform">
      {BAR_DELAYS_MS.map((delay, index) => (
        <span
          key={index}
          className="h-full w-0.5 origin-center rounded-full bg-accent animate-[voice-wave_0.9s_ease-in-out_infinite] motion-reduce:animate-none"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}
