/**
 * Home and drafts (EX-16). A browser with the first storage version (one
 * autosaved project) opens on Home with that project as a draft. Create → A4
 * opens the editor at its own address; a green rectangle, then Home: the card
 * shows the name, size, preset and a thumbnail with the rectangle's pixels.
 * Opening a card and reloading stays in the design; Back returns Home. Rename
 * (kept after a reload), duplicate (same objects, new address), delete (after
 * the confirm). More sizes → custom 1200 × 500. An unknown address goes Home
 * with a message. New in the editor doesn't ask and keeps the previous design
 * on Home. At two window sizes.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, eq, mockSignedOut, near, trackConsole } from "./helpers.ts";

const NOT_FOUND = "That design couldn't be found.";

const cards = (page: Page) => page.locator("[data-draft-id]");
const card = (page: Page, name: string) => page.locator("[data-draft-id]").filter({ has: page.locator("[data-draft-name]", { hasText: new RegExp(`^${name.replace(/[()]/g, "\\$&")}$`) }) });
const onHome = (page: Page) => page.getByRole("heading", { name: "Your drafts" }).waitFor();
const inEditor = (page: Page) => page.waitForFunction(() => window.__voicecanvasDebug__ !== undefined && window.location.hash.startsWith("#/design/") && document.querySelector("canvas.lower-canvas") !== null);

const editorDoc = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { document } = useEditorStore.getState();
    return { id: document.id, name: document.name, width: document.width, height: document.height, objects: document.objects.map((o) => ({ id: o.id, type: o.type, fill: "fill" in o ? o.fill : null })), hash: window.location.hash };
  });

/** Replaces this browser's storage with the first version's: one autosaved project. */
async function legacyBrowser(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { createEmptyDocument } = await import("/src/features/document/createDocument.ts");
    const { serializeProject } = await import("/src/features/persistence/projectFile.ts");
    const doc = { ...createEmptyDocument(), name: "Legacy poster" };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("voicecanvas");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("voicecanvas", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("autosave");
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction("autosave", "readwrite");
        transaction.objectStore("autosave").put(serializeProject(doc), "current");
        transaction.oncomplete = () => (db.close(), resolve());
        transaction.onerror = () => reject(transaction.error);
      };
      open.onerror = () => reject(open.error);
    });
    return doc.id;
  });
}

/** RGBA of a card's thumbnail at document points (scaled to the thumbnail). */
async function thumbnailPixels(page: Page, id: string, docWidth: number, points: [number, number][]) {
  const img = page.locator(`[data-draft-id="${id}"] img[data-draft-thumbnail]`);
  await img.waitFor();
  return img.evaluate(async (element: HTMLImageElement, { docWidth, points }) => {
    await element.decode();
    const canvas = document.createElement("canvas");
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(element, 0, 0);
    const k = element.naturalWidth / docWidth;
    return { width: element.naturalWidth, height: element.naturalHeight, samples: points.map(([x, y]) => [...ctx.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data]) };
  }, { docWidth, points });
}

async function suite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const dialogs: string[] = [];
  const onDialog = (dialog: import("@playwright/test").Dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  };
  page.on("dialog", onDialog);

  // 1. Upgrade from the single autosave.
  await page.goto("about:blank");
  await page.goto("/");
  await onHome(page);
  const legacyId = await legacyBrowser(page);
  await page.reload();
  await onHome(page);
  check(`${tag}: the app opens on Home (no editor canvas)`, (await page.locator("canvas.lower-canvas").count()) === 0 && (await page.evaluate(() => window.location.hash)) === "");
  check(`${tag}: the old autosave is the first draft`, (await cards(page).count()) === 1 && (await page.locator(`[data-draft-id="${legacyId}"] [data-draft-name]`).textContent()) === "Legacy poster");

  // 2. Create an A4 design.
  await page.getByRole("button", { name: "Create A4 (794 × 1123 px)" }).click();
  await inEditor(page);
  let doc = await editorDoc(page);
  check(`${tag}: Create A4 opens the editor at the design's address`, doc.hash === `#/design/${doc.id}` && doc.width === 794 && doc.height === 1123 && doc.objects.length === 0, JSON.stringify(doc));
  const a4 = doc.id;

  // 3. Edit, then Home: name, size, preset, thumbnail.
  await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 300, height: 300 } }, origin: "ui" });
    const id = useEditorStore.getState().document.objects[0].id;
    dispatchCommand({ command: { operation: "object.change_fill", parameters: { objectIds: [id], fill: "#22C55E" } }, origin: "ui" });
    dispatchCommand({ command: { operation: "document.rename", parameters: { name: "Card test" } }, origin: "ui" });
  });
  await page.locator("header").getByRole("button", { name: "Home", exact: true }).click();
  await onHome(page);
  check(`${tag}: Home is at #/`, (await page.evaluate(() => window.location.hash)) === "#/");
  check(`${tag}: two drafts, the edited one first`, eq(await cards(page).evaluateAll((list) => list.map((el) => el.getAttribute("data-draft-id"))), [a4, legacyId]));
  const meta = (await page.locator(`[data-draft-id="${a4}"] [data-draft-meta]`).textContent()) ?? "";
  check(`${tag}: the card shows the name, size, preset and last edit`, (await page.locator(`[data-draft-id="${a4}"] [data-draft-name]`).textContent()) === "Card test" && meta.startsWith("794 × 1123 · A4 · Edited just now"), meta);
  const thumb = await thumbnailPixels(page, a4, 794, [[250, 250], [600, 900]]);
  check(`${tag}: the thumbnail is the page, long side 480 px`, thumb.height === 480 && near(thumb.width, (480 * 794) / 1123, 1), `${thumb.width}×${thumb.height}`);
  check(`${tag}: the thumbnail shows the green rectangle on the white page`, near(thumb.samples[0][0], 34, 6) && near(thumb.samples[0][1], 197, 6) && near(thumb.samples[0][2], 94, 6) && eq(thumb.samples[1], [255, 255, 255, 255]), JSON.stringify(thumb.samples));

  // 4. Open the card, reload: still in the design.
  await page.getByRole("button", { name: "Open Card test" }).click();
  await inEditor(page);
  const opened = await editorDoc(page);
  await page.reload();
  await inEditor(page);
  doc = await editorDoc(page);
  check(`${tag}: opening the card shows the design`, opened.id === a4 && opened.objects.length === 1 && opened.objects[0].fill === "#22C55E");
  check(`${tag}: a reload stays in the design`, eq(doc, opened), JSON.stringify(doc));

  // 5. Back goes Home.
  await page.goBack();
  await onHome(page);
  check(`${tag}: Back returns Home`, (await page.evaluate(() => window.location.hash)) === "#/");

  // 6. Rename, duplicate, delete.
  await page.getByRole("button", { name: "More actions for Card test" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Design name").fill("  Renamed card ");
  await page.getByLabel("Design name").press("Enter");
  await card(page, "Renamed card").waitFor();
  await page.reload();
  await onHome(page);
  check(`${tag}: rename is kept after a reload`, (await card(page, "Renamed card").count()) === 1 && (await card(page, "Card test").count()) === 0);
  await page.getByRole("button", { name: "More actions for Renamed card" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await card(page, "Renamed card (copy)").waitFor();
  check(`${tag}: duplicate adds a card`, (await cards(page).count()) === 3);
  await page.getByRole("button", { name: "Open Renamed card (copy)" }).click();
  await inEditor(page);
  const copy = await editorDoc(page);
  check(`${tag}: the copy is its own design with the same objects`, copy.id !== a4 && copy.hash === `#/design/${copy.id}` && eq(copy.objects, doc.objects) && copy.name === "Renamed card (copy)", JSON.stringify(copy));
  await page.locator("header").getByRole("button", { name: "Home", exact: true }).click();
  await onHome(page);
  await page.getByRole("button", { name: "More actions for Renamed card (copy)" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-draft-id]").length === 2);
  check(`${tag}: delete asks first, naming the design`, dialogs.at(-1) === `Delete "Renamed card (copy)"? This can't be undone.`, String(dialogs.at(-1)));
  check(`${tag}: the deleted card is gone`, (await card(page, "Renamed card (copy)").count()) === 0);
  await page.goto(`/#/design/${copy.id}`);
  await onHome(page);
  check(`${tag}: a deleted design's address goes Home with a message`, (await page.getByRole("alert").textContent()) === NOT_FOUND);
  await page.getByRole("button", { name: "Dismiss" }).click();

  // 7. More sizes → custom.
  await page.getByRole("button", { name: /More sizes/ }).click();
  const dialog = page.getByRole("dialog", { name: "Create a design" });
  await dialog.getByRole("tab", { name: "Custom" }).click();
  await dialog.getByLabel("Width", { exact: true }).fill("1200");
  await dialog.getByLabel("Height", { exact: true }).fill("500");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await inEditor(page);
  doc = await editorDoc(page);
  check(`${tag}: a custom 1200 × 500 design`, doc.width === 1200 && doc.height === 500 && doc.objects.length === 0);

  // 8. An unknown address.
  await page.goto("/#/design/nope");
  await onHome(page);
  check(`${tag}: an unknown design goes Home with a message`, (await page.getByRole("alert").textContent()) === NOT_FOUND && (await page.evaluate(() => window.location.hash)) === "#/");

  // 9. New in the editor doesn't ask and keeps the previous design.
  await page.getByRole("button", { name: "Open Renamed card" }).click();
  await inEditor(page);
  const asked = dialogs.length;
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.waitForFunction(async (previous) => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { document } = useEditorStore.getState();
    return document.id !== previous && window.location.hash === `#/design/${document.id}`;
  }, a4);
  check(`${tag}: New doesn't ask`, dialogs.length === asked);
  await page.locator("header").getByRole("button", { name: "Home", exact: true }).click();
  await onHome(page);
  check(`${tag}: the previous design is still on Home, next to the new one`, (await card(page, "Renamed card").count()) === 1 && (await card(page, "Untitled design").count()) === 2 && (await cards(page).count()) === 4);
  page.off("dialog", onDialog);
}

test("home: drafts, create, open, reload, rename, duplicate, delete, addresses", async ({ page }) => {
  const log = trackConsole(page);
  await mockSignedOut(page);
  await suite(page, "view A", { width: 1440, height: 900 });
  await suite(page, "view B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
