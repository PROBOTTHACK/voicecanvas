/** The VoiceCanvas mark (a page with three voice bars) and wordmark. Monochrome on purpose. */
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
        <rect x="1" y="1" width="18" height="18" rx="4" fill="currentColor" />
        <rect x="5.5" y="7" width="2" height="6" rx="1" className="fill-app" />
        <rect x="9" y="4.5" width="2" height="11" rx="1" className="fill-app" />
        <rect x="12.5" y="8" width="2" height="4" rx="1" className="fill-app" />
      </svg>
      <span className="text-[13px] font-semibold tracking-tight">VoiceCanvas</span>
    </span>
  );
}
