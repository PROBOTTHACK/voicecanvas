import { X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { deleteAccount } from "../../features/account/session";
import { useProjectMessage } from "../../features/persistence/projectActions";

export const ACCOUNT_DELETED = "Your account was deleted. Your designs are still in this browser.";

/**
 * Deleting the account, with a plain account of what goes (everything kept in the account)
 * and what stays (the drafts in this browser). Asks for the password when the account has
 * one. Escape or a click outside closes it.
 */
export function DeleteAccountDialog({ email, hasPassword, onClose }: { email: string; hasPassword: boolean; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (hasPassword && password === "") {
      setProblem("Enter your password to confirm.");
      return;
    }
    setBusy(true);
    const result = await deleteAccount(hasPassword ? password : null);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return;
    }
    useProjectMessage.setState({ message: ACCOUNT_DELETED });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Delete account" className="w-[min(400px,94vw)] rounded-lg border border-line bg-panel text-sm shadow-lg shadow-black/40">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Delete account</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-subtle hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-3 p-4" noValidate>
          <p className="text-xs text-muted">
            This permanently deletes <span className="text-fg">{email}</span> and everything saved in it: its designs, their images and thumbnails. It can't be undone.
          </p>
          <p className="text-xs text-muted">The designs in this browser stay here.</p>
          {hasPassword && (
            <label className="block space-y-1">
              <span className="text-xs text-muted">Password</span>
              <input
                ref={field}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-9 w-full rounded-md border border-line bg-app px-3 text-sm text-fg outline-none focus:border-accent"
              />
            </label>
          )}
          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-xs text-muted hover:bg-hover hover:text-fg">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="h-8 rounded-md bg-danger/90 px-3 text-xs font-medium text-white transition-colors hover:bg-danger disabled:opacity-50">
              Delete account
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
