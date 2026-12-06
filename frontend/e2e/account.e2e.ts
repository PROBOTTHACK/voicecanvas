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

test("accounts: continue with Google (Google's side mocked)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  let signedIn = false;
  let outcome: "cancelled" | "signed-in" = "cancelled";
  const returns: string[] = [];
  await page.route("**/api/auth/**", async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/me")) {
      const account = signedIn ? { id: "u-1", email: "kim@example.com" } : null;
      return route.fulfill({ json: { account, providers: { google: true } } });
    }
    if (url.pathname.endsWith("/google/start")) {
      // The real backend goes to Google and back; here it answers like the callback does.
      returns.push(url.searchParams.get("return") ?? "");
      if (outcome === "signed-in") signedIn = true;
      const location = outcome === "signed-in" ? `${url.origin}/#/` : `${url.origin}/?signin=cancelled#/`;
      return route.fulfill({ status: 302, headers: { location } });
    }
    return route.fulfill({ status: 404, json: { detail: "Not Found" } });
  });
  await fakeDesignsApi(page);
  await openEditor(page, { account: "own" });

  const header = page.locator("header");
  await header.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in" });
  const google = dialog.getByRole("button", { name: "Continue with Google" });
  check("the dialog offers Google when the server has it", await google.isVisible());

  // Cancelled on Google's page: back in the app with a plain message, still signed out.
  const designRoute = await page.evaluate(() => window.location.hash);
  await google.click();
  await page.getByText("Google sign-in was cancelled.").waitFor();
  check("it asked to come back to the open design", returns[0] === designRoute, JSON.stringify(returns));
  check("the message's marker is gone from the address", !(await page.evaluate(() => window.location.search)).includes("signin"));
  check("still signed out", (await page.locator("header").getByRole("button", { name: "Sign in", exact: true }).count()) === 1);

  // Signed in with Google: the normal account menu.
  outcome = "signed-in";
  await page.locator("header").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("dialog", { name: "Sign in" }).getByRole("button", { name: "Continue with Google" }).click();
  await page.getByRole("button", { name: "Account: kim@example.com" }).waitFor();
  check("signed in after Google", true);
  checkConsoleClean(log);
});

test("accounts: delete account (password checked, then signed out; drafts stay)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  let signedIn = true;
  const deletions: unknown[] = [];
  await page.route("**/api/auth/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/me")) {
      const account = signedIn ? { id: "u-1", email: "kim@example.com", hasPassword: true } : null;
      return route.fulfill({ json: { account, providers: { google: false } } });
    }
    if (path.endsWith("/account") && request.method() === "DELETE") {
      const body = request.postDataJSON() as { password?: string };
      deletions.push(body);
      if (body.password !== "correct horse battery") return route.fulfill({ status: 401, json: { detail: "That password isn't right." } });
      signedIn = false;
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ status: 404, json: { detail: "Not Found" } });
  });
  await fakeDesignsApi(page);
  await openEditor(page, { account: "own" });
  const designId = await page.evaluate(() => window.location.hash);

  await page.getByRole("button", { name: "Account: kim@example.com" }).click();
  await page.getByRole("menuitem", { name: "Delete account…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete account" });
  check("the dialog says what goes and what stays", ((await dialog.textContent()) ?? "").includes("The designs in this browser stay here."));
  await dialog.getByLabel("Password").fill("wrong");
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await dialog.getByText("That password isn't right.").waitFor();
  check("a wrong password keeps the account", signedIn);

  await dialog.getByLabel("Password").fill("correct horse battery");
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await page.getByText("Your account was deleted. Your designs are still in this browser.").waitFor();
  check("signed out after deleting", (await page.locator("header").getByRole("button", { name: "Sign in", exact: true }).count()) === 1);
  check("the open design is still here", (await page.evaluate(() => window.location.hash)) === designId);
  check("two requests: wrong then right", deletions.length === 2, JSON.stringify(deletions));

  // The wrong password's 401 is induced: Chrome logs it. Drop exactly that entry.
  const induced = log.errors.findIndex((error) => error.includes("status of 401"));
  if (induced !== -1) log.errors.splice(induced, 1);
  checkConsoleClean(log);
});
