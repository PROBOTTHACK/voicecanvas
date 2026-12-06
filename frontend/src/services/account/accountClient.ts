/**
 * The account API (`/api/auth/*`, backend/app/api/auth.py). The session lives in an
 * httpOnly cookie the page can't read; requests send it (`credentials: "same-origin"`)
 * and carry `X-VoiceCanvas: 1`, which the backend requires on requests without an Origin.
 */

export interface Account {
  id: string;
  email: string;
  /** False for an account made with Google without a password (absent: assume it has one). */
  hasPassword?: boolean;
}

/** A failure with a plain message for the sign-in dialog; `status` 0 = network. */
export class AccountError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AccountError";
    this.status = status;
  }
}

export const ACCOUNT_MESSAGES = {
  unreachable: "Couldn't reach VoiceCanvas. Check your connection and try again.",
  unexpected: "Something went wrong. Please try again.",
} as const;

/** Sign-in methods besides email and password that this server has set up. */
export interface SignInProviders {
  google: boolean;
}

export interface Me {
  /** The signed-in account, or null when signed out. */
  account: Account | null;
  providers: SignInProviders;
}

export interface AccountClient {
  /** Who is signed in and how one can sign in. Throws when accounts can't be reached. */
  me(): Promise<Me>;
  register(email: string, password: string): Promise<Account>;
  login(email: string, password: string): Promise<Account>;
  logout(): Promise<void>;
  /** Deletes the signed-in account and everything kept in it (the password if it has one). */
  deleteAccount(password: string | null): Promise<void>;
}

function isAccount(value: unknown): value is Account {
  return typeof value === "object" && value !== null && typeof (value as Account).id === "string" && typeof (value as Account).email === "string";
}

export function createAccountClient({ base = "/api/auth", fetch: fetchImpl = (...args) => globalThis.fetch(...args) }: { base?: string; fetch?: typeof fetch } = {}): AccountClient {
  async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        ...init,
        credentials: "same-origin",
        headers: { "X-VoiceCanvas": "1", ...(init.body ? { "Content-Type": "application/json" } : {}) },
      });
    } catch {
      throw new AccountError(ACCOUNT_MESSAGES.unreachable, 0);
    }
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    return { status: response.status, body };
  }

  const failure = ({ status, body }: { status: number; body: unknown }) => {
    const detail = typeof body === "object" && body !== null ? (body as { detail?: unknown }).detail : undefined;
    // The backend always answers {detail}; anything else (the dev proxy with the backend down) is "unreachable".
    return new AccountError(typeof detail === "string" ? detail : status >= 500 ? ACCOUNT_MESSAGES.unreachable : ACCOUNT_MESSAGES.unexpected, status);
  };

  const signIn = async (path: string, email: string, password: string) => {
    const result = await call(path, { method: "POST", body: JSON.stringify({ email, password }) });
    if ((result.status === 200 || result.status === 201) && isAccount(result.body)) return result.body;
    throw failure(result);
  };

  return {
    async me() {
      // {"account": {...} | null, "providers": {...}}: signed out isn't an error.
      const result = await call("/me");
      const body = typeof result.body === "object" && result.body !== null ? (result.body as { account?: unknown; providers?: unknown }) : {};
      const account = body.account;
      if (result.status !== 200 || !(account === null || isAccount(account))) throw failure(result);
      const providers = typeof body.providers === "object" && body.providers !== null ? (body.providers as { google?: unknown }) : {};
      return { account, providers: { google: providers.google === true } };
    },
    register: (email, password) => signIn("/register", email, password),
    login: (email, password) => signIn("/login", email, password),
    async logout() {
      const result = await call("/logout", { method: "POST" });
      if (result.status !== 204) throw failure(result);
    },
    async deleteAccount(password) {
      const result = await call("/account", { method: "DELETE", body: JSON.stringify(password === null ? {} : { password }) });
      if (result.status !== 204) throw failure(result);
    },
  };
}

export const accountClient = createAccountClient();
