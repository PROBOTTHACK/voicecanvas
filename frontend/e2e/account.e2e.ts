/**
 * Accounts (P-2), with /api/auth/* mocked by page.route (no backend): sign in from the
 * header, a wrong password's message, create an account, the account menu, sign out.
 * Signed-out use of the editor is unchanged.
 */
import { test, type Page, type Route } from "@playwright/test";
import { check, checkConsoleClean, fakeDesignsApi, openEditor, trackConsole } from "./helpers.ts";

/** A tiny fake of the account API: one known account; the session is a flag. */
async function fakeAccounts(page: Page) {
  const known = { email: "kim@example.com", password: "correct horse battery" };
  let signedIn: string | null = null;
  const calls: { path: string; headers: Record<string, string> }[] = [];
  await page.route("**/api/auth/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push({ path, headers: request.headers() });
    const body = request.postDataJSON() as { email?: string; password?: string } | null;
    const account = (email: string) => ({ id: "u-1", email });
    if (path.endsWith("/me")) return route.fulfill({ json: { account: signedIn ? account(signedIn) : null } });
    if (path.endsWith("/login")) {
      if (body?.email === known.email && body.password === known.password) {
        signedIn = known.email;
        return route.fulfill({ json: account(known.email) });
      }
      return route.fulfill({ status: 401, json: { detail: "That email and password don't match." } });
    }
    if (path.endsWith("/register")) {
      if (body?.email === known.email) return route.fulfill({ status: 409, json: { detail: "An account with this email already exists. Sign in instead." } });
      signedIn = body?.email ?? null;
      return route.fulfill({ status: 201, json: account(signedIn ?? "") });
    }
    if (path.endsWith("/logout")) {
      signedIn = null;
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ status: 404, json: { detail: "Not Found" } });
  });
  return { calls, known };
}

test("accounts: sign in, wrong password, create account, sign out", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const { calls, known } = await fakeAccounts(page);
  // Signed in, designs sync to the account (P-4): a fake designs API keeps this spec backend-free.
  await fakeDesignsApi(page);
  await openEditor(page, { account: "own" });

  const header = page.locator("header");
  const signInButton = header.getByRole("button", { name: "Sign in", exact: true });
  await signInButton.waitFor();
  check("signed out: a Sign in button in the editor header", await signInButton.isVisible());

  // Wrong password: the server's message, still signed out.
  await signInButton.click();
  const dialog = page.getByRole("dialog", { name: "Sign in" });
  await dialog.getByLabel("Email").fill(known.email);
  await dialog.getByLabel("Password", { exact: true }).fill("wrong password");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await dialog.getByRole("alert").getByText("That email and password don't match.").waitFor();
  check("wrong password: plain message in the dialog", true);

  // Right password: signed in, the dialog closes, the menu shows the initial.
  await dialog.getByLabel("Password", { exact: true }).fill(known.password);
  await dialog.getByLabel("Password", { exact: true }).press("Enter");
  const accountButton = header.getByRole("button", { name: `Account: ${known.email}` });
  await accountButton.waitFor();
  check("signed in: the dialog closed", (await page.getByRole("dialog").count()) === 0);
  check("the account button shows the initial", (await accountButton.textContent())?.trim().toLowerCase() === "k");
  check("every request carried X-VoiceCanvas", calls.every((c) => c.headers["x-voicecanvas"] === "1"));

  // Account menu → Sign out.
  await accountButton.click();
  const menu = page.getByRole("menu", { name: "Account" });
  check("the menu shows the email", (await menu.textContent())?.includes(known.email) ?? false);
  await menu.getByRole("menuitem", { name: "Sign out" }).click();
  await signInButton.waitFor();
  check("signed out again", await signInButton.isVisible());

  // Create an account: a taken email is refused, a new one signs in.
  await signInButton.click();
  await page.getByRole("dialog", { name: "Sign in" }).getByRole("button", { name: "Create an account" }).click();
  const create = page.getByRole("dialog", { name: "Create an account" });
  await create.getByLabel("Email").fill(known.email);
  await create.getByLabel("Password", { exact: true }).fill("another password");
  await create.getByRole("button", { name: "Create account" }).click();
  await create.getByText("An account with this email already exists. Sign in instead.").waitFor();
  check("a taken email is refused with the server's message", true);
  await create.getByLabel("Email").fill("new@example.com");
  await create.getByRole("button", { name: "Create account" }).click();
  await header.getByRole("button", { name: "Account: new@example.com" }).waitFor();
  check("a new account is signed in", true);

  // Escape closes the dialog without signing in.
  await page.getByRole("button", { name: "Account: new@example.com" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await signInButton.click();
  await page.keyboard.press("Escape");
  check("Escape closes the dialog", (await page.getByRole("dialog").count()) === 0);

  // The wrong password (401) and the taken email (409) are test-induced: Chrome logs any
  // failed request. Drop exactly those; any other error still fails the spec.
  for (const status of ["status of 401", "status of 409"]) {
    const induced = log.errors.findIndex((e) => e.includes(status));
    check(`the induced ${status} was logged`, induced !== -1);
    if (induced !== -1) log.errors.splice(induced, 1);
  }
  checkConsoleClean(log);
});

test("accounts unavailable: no account control, the editor works", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 503, json: { detail: "Accounts are unavailable right now." } }));
  await openEditor(page, { account: "own" });
  await page.waitForTimeout(300);
  check("no Sign in button when accounts are unavailable", (await page.getByRole("button", { name: "Sign in", exact: true }).count()) === 0);
  check("the editor is there", (await page.getByRole("region", { name: "Voice" }).count()) === 1);
  // The 503 is test-induced (Chrome logs failed requests).
  const induced = log.errors.findIndex((e) => e.includes("status of 503"));
  if (induced !== -1) log.errors.splice(induced, 1);
  checkConsoleClean(log);
});
