/**
 * Sync with the account (P-4), with /api/auth/* and /api/designs mocked by `route` (no
 * backend). One fake account is shared by two browser contexts, which stand for two
 * browsers: a draft made signed out is offered once and uploaded; a design made signed in
 * uploads by itself, and a photo added to it is uploaded once, apart from the design (P-5);
 * the other browser downloads both and shows the photo; offline edits wait and upload when
 * the network is back.
 */
import { test, type BrowserContext, type Page } from "@playwright/test";
import { check, checkConsoleClean, createFakeDesigns, fakeDesignsApi, openEditor, trackConsole, type FakeDesigns } from "./helpers.ts";

const KIM = { id: "u-1", email: "kim@example.com" };
const PASSWORD = "correct horse battery";

/** The account API: `signedIn` decides what /me answers; login with the known password signs in. */
async function fakeAuth(target: Page | BrowserContext, signedIn: { value: boolean }) {
  await target.route("**/api/auth/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/me")) return route.fulfill({ json: { account: signedIn.value ? KIM : null } });
    if (path.endsWith("/login")) {
      signedIn.value = true;
      return route.fulfill({ json: KIM });
    }
    if (path.endsWith("/logout")) {
      signedIn.value = false;
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ status: 404, json: { detail: "Not Found" } });
  });
}

async function waitFor(condition: () => boolean, timeout = 10_000): Promise<boolean> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return condition();
}

const cardState = (page: Page, name: string) => page.locator("article[data-draft-id]", { hasText: name }).locator("[data-sync-state]").getAttribute("data-sync-state");

test("sync: upload offer, automatic uploads, a second browser, offline", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const account: FakeDesigns = createFakeDesigns();
  const signedIn = { value: false };
  await fakeAuth(page, signedIn);
  await fakeDesignsApi(page, account);

  // Signed out: a design made in this browser only; Home says so and shows no badges.
  await openEditor(page, { account: "own" });
  const firstId = await page.evaluate(async () => (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.id);
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.locator(`article[data-draft-id="${firstId}"]`).waitFor();
  check("signed out: 'Kept in this browser'", (await page.locator("[data-drafts-place]").textContent()) === "Kept in this browser");
  check("signed out: no sync badges", (await page.locator("[data-sync-state]").count()) === 0);
  check("signed out: nothing sent to the account", account.calls.length === 0);

  // Sign in on Home: the draft is offered once.
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in" });
  await dialog.getByLabel("Email").fill(KIM.email);
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Password", { exact: true }).press("Enter");
  const offer = page.getByRole("region", { name: "Save designs to your account" });
  await offer.waitFor();
  check("the offer names the one design", (await offer.textContent())?.includes("Save the design in this browser to your account?") ?? false);
  check("before answering, the draft is only in this browser", (await page.locator(`article[data-draft-id="${firstId}"] [data-sync-state]`).getAttribute("data-sync-state")) === "local");
  check("signed in: the subtitle says the account", (await page.locator("[data-drafts-place]").textContent())?.startsWith("Saved to your account") ?? false);
  await offer.getByRole("button", { name: "Save to account" }).click();
  check("accepting uploads the draft", await waitFor(() => account.designs.has(firstId)));
  await page.locator(`article[data-draft-id="${firstId}"] [data-sync-state="synced"]`).waitFor();
  check("the card shows 'In your account'", true);
  check("the offer is gone", (await offer.count()) === 0);

  // A design made while signed in uploads by itself, and the header says so.
  await page.evaluate(() => (window.location.hash = "#/new"));
  await page.waitForFunction(() => window.location.hash.startsWith("#/design/"));
  const secondId = await page.evaluate(async () => (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.id);
  await page.locator('[data-sync-label="synced"]').waitFor({ timeout: 10_000 });
  check("a new design is in the account without asking", account.designs.has(secondId));
  check("the header says 'Saved to your account'", (await page.locator("[data-sync-label]").textContent())?.includes("Saved to your account") ?? false);

  // A photo: uploaded once by hash, and the design itself refers to it (P-5).
  const photo = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#3366FF";
    context.fillRect(0, 0, 300, 200);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByRole("tab", { name: "Uploads" }).click();
  await page.getByLabel("Choose images to upload").setInputFiles({ name: "blue.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
  check("the photo is uploaded to the account", await waitFor(() => account.images.size === 1));
  const photoHash = [...account.images.keys()][0];
  check("the design refers to the photo by hash", await waitFor(() => (account.designs.get(secondId)?.project.document.assets?.[Object.keys(account.designs.get(secondId)?.project.document.assets ?? {})[0]]?.image ?? "") === `sha256:${photoHash}`));
  check("the saved design carries no image data", !JSON.stringify(account.designs.get(secondId)?.project).includes("base64"));
  check("the photo went up once", account.calls.filter((call) => call.startsWith("PUT /fake-storage/")).length === 1);
  await page.locator('[data-sync-label="synced"]').waitFor({ timeout: 10_000 });

  // Offline: a rename waits, then uploads when the network is back.
  account.offline = true;
  await page.locator('header button[title="Rename project"]').click();
  const field = page.getByRole("textbox", { name: "Project name" });
  await field.fill("Offline poster");
  await field.press("Enter");
  await page.locator('[data-sync-label="offline"]').waitFor({ timeout: 10_000 });
  check("offline: the header says so", true);
  check("offline: the account still has the old name", account.designs.get(secondId)?.project.document.name !== "Offline poster");
  account.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.locator('[data-sync-label="synced"]').waitFor({ timeout: 10_000 });
  check("back online: the rename reached the account", account.designs.get(secondId)?.project.document.name === "Offline poster");

  // Another browser signed in to the same account downloads both designs.
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 1440, height: 900 } });
  await fakeAuth(other, { value: true });
  await fakeDesignsApi(other, account);
  const second = await other.newPage();
  const otherLog = trackConsole(second);
  await second.goto("/#/");
  await second.locator("article[data-draft-id]").nth(1).waitFor({ timeout: 10_000 });
  check("the other browser lists both designs", (await second.locator("article[data-draft-id]").count()) === 2);
  check("the renamed one shows its new name", (await second.locator("[data-draft-name]", { hasText: "Offline poster" }).count()) === 1);
  check("both are 'In your account' there", (await cardState(second, "Offline poster")) === "synced");
  check("no upload offer in a browser with nothing local", (await second.getByRole("region", { name: "Save designs to your account" }).count()) === 0);
  // Opening the design with the photo there: the image is downloaded and drawn.
  await second.evaluate((id) => (window.location.hash = `#/design/${id}`), secondId);
  const shown = await second.waitForFunction(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const assets = Object.values(useEditorStore.getState().document.assets);
    return assets.length === 1 && assets[0].dataUrl.length > 100 ? assets[0].dataUrl : null;
  });
  check("the other browser shows the photo", (await shown.jsonValue()) === `data:image/png;base64,${photo}`);
  check("it downloaded the photo from the account", account.calls.includes(`GET /api/images/${photoHash}`));
  await other.close();

  // The network failures were induced; Chrome logs each one. Any other error still fails.
  log.errors.splice(0, log.errors.length, ...log.errors.filter((error) => !error.includes("ERR_INTERNET_DISCONNECTED")));
  check("no errors in the other browser", otherLog.errors.length === 0, otherLog.errors.join(" | "));
  checkConsoleClean(log);
});

test("sync: signing out keeps every design in this browser", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const account = createFakeDesigns();
  const signedIn = { value: true };
  await fakeAuth(page, signedIn);
  await fakeDesignsApi(page, account);
  await openEditor(page, { account: "own" });
  const id = await page.evaluate(async () => (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.id);
  check("signed in at start: the new design uploads", await waitFor(() => account.designs.has(id)));

  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: `Account: ${KIM.email}` }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  check("signed out: the design is still listed", (await page.locator(`article[data-draft-id="${id}"]`).count()) === 1);
  check("signed out: no badges", (await page.locator("[data-sync-state]").count()) === 0);
  checkConsoleClean(log);
});
