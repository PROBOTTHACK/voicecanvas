import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { continueWithGoogle } from "../../features/account/googleSignIn";
import { createAccount, signIn } from "../../features/account/session";
import { useSignInProviders } from "../../store/accountStore";

type Mode = "sign-in" | "create";

const INPUT =
  "h-9 w-full rounded-md border border-line bg-app px-3 text-sm text-fg outline-none placeholder:text-subtle focus:border-accent";

/**
 * Sign in or create an account: with Google when the server has it set up, or with email
 * and password. Modal like the Page size dialog: Escape or a click outside closes it; the
 * server's message is shown inline.
 */
export function SignInDialog({ initialMode = "sign-in", onClose }: { initialMode?: Mode; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const google = useSignInProviders((state) => state.google);
  const emailInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailInput.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setProblem(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = mode === "sign-in" ? await signIn(email, password) : await createAccount(email, password);
    setBusy(false);
    if (result.ok) onClose();
    else setProblem(result.message);
  };

  const title = mode === "sign-in" ? "Sign in" : "Create an account";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-[min(380px,94vw)] rounded-lg border border-line bg-panel text-sm shadow-lg shadow-black/40">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-subtle hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(event) => void onSubmit(event)} className="space-y-3 p-4" noValidate>
          <p className="text-xs text-muted">
            {mode === "sign-in"
              ? "Sign in to save your designs to your account and open them on any device. Everything works without an account too."
              : "Your designs stay in this browser too. Use at least 8 characters for the password."}
          </p>
          {google && (
            <>
              <button
                type="button"
                onClick={continueWithGoogle}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line bg-panel-raised text-[13px] font-medium text-fg transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <GoogleMark />
                Continue with Google
              </button>
              <div className="flex items-center gap-3 text-[11px] text-subtle" aria-hidden="true">
                <span className="h-px flex-1 bg-line" />
                or
                <span className="h-px flex-1 bg-line" />
              </div>
            </>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-muted">Email</span>
            <input ref={emailInput} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} required />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted">Password</span>
            <span className="relative block">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                maxLength={200}
                className={`${INPUT} pr-9`}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((shown) => !shown)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-subtle hover:text-fg"
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </span>
          </label>

          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || email.trim() === "" || password === ""}
            className="h-9 w-full rounded-md bg-fg text-[13px] font-medium text-app transition-colors hover:bg-fg/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
          </button>

          <p className="text-center text-xs text-muted">
            {mode === "sign-in" ? "New to VoiceCanvas? " : "Already have an account? "}
            <button type="button" onClick={() => switchMode(mode === "sign-in" ? "create" : "sign-in")} className="text-accent hover:underline">
              {mode === "sign-in" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </form>
      </div>
    </div>
  );
}

/** Google's "G" mark, as its sign-in branding guidelines ask for. */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
