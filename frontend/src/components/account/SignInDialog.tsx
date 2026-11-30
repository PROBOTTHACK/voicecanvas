import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createAccount, signIn } from "../../features/account/session";

type Mode = "sign-in" | "create";

const INPUT =
  "h-9 w-full rounded-md border border-line bg-app px-3 text-sm text-fg outline-none placeholder:text-subtle focus:border-accent";

/**
 * Sign in or create an account (email + password). Modal like the Page size dialog:
 * Escape or a click outside closes it; the server's message is shown inline.
 */
export function SignInDialog({ initialMode = "sign-in", onClose }: { initialMode?: Mode; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
      <div role="dialog" aria-modal="true" aria-label={title} className="w-[min(380px,94vw)] rounded-xl border border-line bg-panel text-sm shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-subtle hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(event) => void onSubmit(event)} className="space-y-3 p-4" noValidate>
          <p className="text-xs text-muted">
            {mode === "sign-in"
              ? "Sign in to keep your designs in your account (coming next). Everything still works without one."
              : "Your designs stay in this browser too. Use at least 8 characters for the password."}
          </p>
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
            className="h-9 w-full rounded-lg bg-accent text-sm font-medium transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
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
