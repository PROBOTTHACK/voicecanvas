import { LogOut, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { signOut } from "../../features/account/session";
import { useAccountStore } from "../../store/accountStore";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { SignInDialog } from "./SignInDialog";

/**
 * The header's account control: "Sign in" when signed out, the account's initial with a
 * small menu (email, Sign out, Delete account) when signed in, nothing while unknown or
 * unavailable.
 */
export function AccountMenu() {
  const account = useAccountStore((state) => state);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  if (account.status === "unknown" || account.status === "unavailable") return null;

  if (account.status === "signed-out") {
    return (
      <>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="inline-flex h-9 items-center rounded-lg px-3 text-sm text-fg transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
        >
          Sign in
        </button>
        {dialogOpen && <SignInDialog onClose={() => setDialogOpen(false)} />}
      </>
    );
  }

  const { email, hasPassword = true } = account.account;
  return (
    <div ref={menu} className="relative">
      <button
        type="button"
        aria-label={`Account: ${email}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={email}
        onClick={() => setMenuOpen((open) => !open)}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-hover text-xs font-semibold text-fg uppercase transition-colors hover:bg-line focus-visible:outline-2 focus-visible:outline-accent"
      >
        {email.charAt(0)}
      </button>
      {menuOpen && (
        <div role="menu" aria-label="Account" className="absolute top-10 right-0 z-30 w-56 rounded-lg border border-line bg-panel-raised p-1 text-sm shadow-lg shadow-black/30">
          <p className="truncate px-2.5 py-2 text-xs text-muted" title={email}>
            Signed in as <span className="text-fg">{email}</span>
          </p>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void signOut();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg hover:bg-hover"
          >
            <LogOut size={14} strokeWidth={1.75} />
            Sign out
          </button>
          <div className="my-1 h-px bg-line" aria-hidden />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setDeleting(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-danger hover:bg-hover"
          >
            <Trash2 size={14} strokeWidth={1.75} />
            Delete account…
          </button>
        </div>
      )}
      {deleting && <DeleteAccountDialog email={email} hasPassword={hasPassword} onClose={() => setDeleting(false)} />}
    </div>
  );
}
