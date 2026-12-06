/*
 * "Continue with Google" (backend: app/api/google_auth.py). It is a full-page round trip:
 * the app goes to /api/auth/google/start, Google asks the person, and the backend sends
 * them back to where they were, signed in with the normal session cookie. When it didn't
 * work, the address carries `?signin=cancelled|failed|unavailable`; the app shows a plain
 * message once and removes it from the address.
 */

export const GOOGLE_SIGN_IN_MESSAGES = {
  cancelled: "Google sign-in was cancelled.",
  failed: "Couldn't sign in with Google. Try again.",
  unavailable: "Google sign-in isn't available right now.",
} as const;

/** Where the round trip starts; `hash` is where to come back to (a route of the app). */
export function googleStartUrl(hash: string): string {
  const route = hash.startsWith("#/") ? hash : "#/";
  return `/api/auth/google/start?return=${encodeURIComponent(route)}`;
}

/** Leaves the app for Google's sign-in page. */
export function continueWithGoogle(): void {
  window.location.assign(googleStartUrl(window.location.hash));
}

/**
 * The message for a sign-in that came back without success, or null; removes the marker
 * from the address so a reload doesn't show it again.
 */
export function takeSignInOutcome(location: Pick<Location, "search" | "pathname" | "hash">, history: Pick<History, "replaceState">): string | null {
  const params = new URLSearchParams(location.search);
  const outcome = params.get("signin");
  if (outcome === null) return null;
  params.delete("signin");
  const search = params.toString();
  history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`);
  return outcome in GOOGLE_SIGN_IN_MESSAGES ? GOOGLE_SIGN_IN_MESSAGES[outcome as keyof typeof GOOGLE_SIGN_IN_MESSAGES] : GOOGLE_SIGN_IN_MESSAGES.failed;
}
