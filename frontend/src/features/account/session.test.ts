import { beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_MESSAGES, AccountError, createAccountClient, type AccountClient } from "../../services/account/accountClient";
import { createInitialAccountState, useAccountStore } from "../../store/accountStore";
import { configureAccount, createAccount, deleteAccount, loadSession, signIn, signOut } from "./session";

const ME = { id: "u-1", email: "kim@example.com" };
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });

describe("accountClient", () => {
  it("sends the cookie and the X-VoiceCanvas header; me → account or null", async () => {
    const seen: RequestInit[] = [];
    const replies = [json(200, { account: ME, providers: { google: true } }), json(200, { account: null })];
    const client = createAccountClient({
      fetch: async (_url, init) => {
        seen.push(init!);
        return replies.shift()!;
      },
    });
    expect(await client.me()).toEqual({ account: ME, providers: { google: true } });
    // An older server without providers: no Google.
    expect(await client.me()).toEqual({ account: null, providers: { google: false } });
    expect(seen[0].credentials).toBe("same-origin");
    expect(seen[0].headers).toEqual({ "X-VoiceCanvas": "1" });
  });

  it("login and register POST JSON and return the account", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createAccountClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return json(String(url).endsWith("/register") ? 201 : 200, ME);
      },
    });
    expect(await client.login("kim@example.com", "pw")).toEqual(ME);
    expect(await client.register("kim@example.com", "pw")).toEqual(ME);
    expect(calls.map((c) => c.url)).toEqual(["/api/auth/login", "/api/auth/register"]);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toEqual({ "X-VoiceCanvas": "1", "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: "kim@example.com", password: "pw" });
  });

  it("errors carry the server's plain message, or a calm fallback", async () => {
    const respond = (response: Response | Error) =>
      createAccountClient({
        fetch: async () => {
          if (response instanceof Error) throw response;
          return response;
        },
      });
    await expect(respond(json(401, { detail: "That email and password don't match." })).login("a@b.co", "x")).rejects.toMatchObject({ message: "That email and password don't match.", status: 401 });
    await expect(respond(new Response("Bad gateway", { status: 502 })).me()).rejects.toMatchObject({ message: ACCOUNT_MESSAGES.unreachable });
    await expect(respond(new TypeError("Failed to fetch")).me()).rejects.toMatchObject({ message: ACCOUNT_MESSAGES.unreachable, status: 0 });
    await expect(respond(json(200, { account: "weird" })).me()).rejects.toBeInstanceOf(AccountError);
  });
});

describe("session", () => {
  let fake: AccountClient & { failNext?: Error };
  beforeEach(() => {
    useAccountStore.setState(createInitialAccountState(), true);
    fake = {
      me: async () => ({ account: null, providers: { google: false } }),
      login: async (email) => ({ id: "u-1", email }),
      register: async (email) => ({ id: "u-2", email }),
      logout: async () => {},
      deleteAccount: async () => {},
    };
    configureAccount(fake);
  });

  it("starts unknown; loadSession → signed out or signed in", async () => {
    expect(useAccountStore.getState()).toEqual({ status: "unknown" });
    await loadSession();
    expect(useAccountStore.getState()).toEqual({ status: "signed-out" });
    fake.me = async () => ({ account: ME, providers: { google: true } });
    await loadSession();
    expect(useAccountStore.getState()).toEqual({ status: "signed-in", account: ME });
  });

  it("accounts unreachable → unavailable (the editor still works)", async () => {
    fake.me = async () => {
      throw new AccountError(ACCOUNT_MESSAGES.unreachable, 0);
    };
    await loadSession();
    expect(useAccountStore.getState()).toEqual({ status: "unavailable" });
  });

  it("sign in / create account: trimmed email; failures return the message and change nothing", async () => {
    expect(await signIn("  kim@example.com ", "pw")).toEqual({ ok: true });
    expect(useAccountStore.getState()).toMatchObject({ status: "signed-in", account: { email: "kim@example.com" } });
    useAccountStore.setState({ status: "signed-out" }, true);
    fake.register = async () => {
      throw new AccountError("An account with this email already exists. Sign in instead.", 409);
    };
    expect(await createAccount("kim@example.com", "longpassword")).toEqual({ ok: false, message: "An account with this email already exists. Sign in instead." });
    expect(useAccountStore.getState()).toEqual({ status: "signed-out" });
  });

  it("delete account: signed out on success; a refusal keeps the account and says why", async () => {
    useAccountStore.setState({ status: "signed-in", account: ME }, true);
    const passwords: (string | null)[] = [];
    fake.deleteAccount = async (password) => {
      passwords.push(password);
      if (password !== "right") throw new AccountError("That password isn't right.", 401);
    };
    expect(await deleteAccount("wrong")).toEqual({ ok: false, message: "That password isn't right." });
    expect(useAccountStore.getState().status).toBe("signed-in");
    expect(await deleteAccount("right")).toEqual({ ok: true });
    expect(useAccountStore.getState()).toEqual({ status: "signed-out" });
    expect(passwords).toEqual(["wrong", "right"]);
  });

  it("sign out always ends signed out, even if the server can't be reached", async () => {
    await signIn("kim@example.com", "pw");
    fake.logout = async () => {
      throw new AccountError(ACCOUNT_MESSAGES.unreachable, 0);
    };
    await signOut();
    expect(useAccountStore.getState()).toEqual({ status: "signed-out" });
  });
});
