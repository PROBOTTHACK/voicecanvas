import { accountClient, AccountError, type AccountClient } from "../../services/account/accountClient";
import { useAccountStore, useSignInProviders } from "../../store/accountStore";

/*
 * Signing in and out. Nothing else in the editor depends on it yet: drafts, autosave and
 * voice work the same signed in or out (saving to the account arrives with P-3/P-4).
 */

let client: AccountClient = accountClient;

/** Tests inject a fake client. */
export function configureAccount(next: AccountClient): void {
  client = next;
}

/** Checks who is signed in (at startup). Never throws: unreachable = `unavailable`. */
export async function loadSession(): Promise<void> {
  try {
    const { account, providers } = await client.me();
    useSignInProviders.setState(providers, true);
    useAccountStore.setState(account ? { status: "signed-in", account } : { status: "signed-out" }, true);
  } catch {
    useAccountStore.setState({ status: "unavailable" }, true);
  }
}

export type AccountActionResult = { ok: true } | { ok: false; message: string };

async function run(action: () => Promise<{ email: string; id: string }>): Promise<AccountActionResult> {
  try {
    const account = await action();
    useAccountStore.setState({ status: "signed-in", account }, true);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof AccountError ? error.message : "Something went wrong. Please try again." };
  }
}

export const signIn = (email: string, password: string) => run(() => client.login(email.trim(), password));

export const createAccount = (email: string, password: string) => run(() => client.register(email.trim(), password));

/**
 * Deletes the account on the server (its designs, images and sessions); the drafts in this
 * browser stay. Signed out afterwards.
 */
export async function deleteAccount(password: string | null): Promise<AccountActionResult> {
  try {
    await client.deleteAccount(password);
  } catch (error) {
    return { ok: false, message: error instanceof AccountError ? error.message : "Something went wrong. Please try again." };
  }
  useAccountStore.setState({ status: "signed-out" }, true);
  return { ok: true };
}

/** Signs out; the local state is signed out even if the server can't be reached. */
export async function signOut(): Promise<void> {
  try {
    await client.logout();
  } catch {
    // The cookie may outlive this, but the server session expires on its own; the user
    // asked to be signed out here, so they are.
  }
  useAccountStore.setState({ status: "signed-out" }, true);
}
