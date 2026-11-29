/**
 * Save and reopen (EX-11). The browser's File System Access API is removed
 * here, so Save is a download and Open a file input (Playwright can't drive
 * the native dialogs; that path is unit-tested with a fake handle).
 * Ctrl+S downloads a `.vcanvas` file that parses back to the same design and
 * marks the project saved; an edit makes it unsaved and undo saved again; a
 * reload brings the autosaved design back; New (confirmed) starts empty;
 * Open restores the saved file exactly with a fresh history; a broken file
 * is refused with a message and changes nothing.
 */
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, eq, openEditor, sleep, trackConsole } from "./helpers.ts";

const status = (page: Page) => page.locator("[data-save-status]").getAttribute("data-save-status");

const current = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const s = useEditorStore.getState();
    return { document: s.document, past: s.history.past.length, selected: s.selectedObjectIds.length };
  });

async function persistenceSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    const r = run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 200, height: 100, cornerRadius: 12 } });
    run({ operation: "text.create", parameters: { text: "Hello again", x: 120, y: 400, width: 400, fontSize: 48 } });
    run({ operation: "object.rename", parameters: { objectId: r, name: "Card" } });
    run({ operation: "document.rename", parameters: { name: "Persist test" } });
  });
  await sleep(300);
  check(`${tag}: a new project isn't saved to a file yet`, (await status(page)) === "never-saved");

  // --- Ctrl+S: a download that parses back to the same design; status Saved
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
  const savedPath = join(tmpdir(), `vc-${tag.replace(/\W/g, "")}-${Date.now()}.vcanvas`);
  await download.saveAs(savedPath);
  const file = JSON.parse(await readFile(savedPath, "utf8"));
  const saved = await current(page);
  check(`${tag}: file name follows the project name`, download.suggestedFilename() === "Persist test.vcanvas", download.suggestedFilename());
  check(`${tag}: the file holds the design (format, version, same document)`, file.format === "voicecanvas" && file.version === 2 && eq(file.document, saved.document));
  check(`${tag}: status Saved after saving`, (await status(page)) === "saved");

  // --- Edit -> Unsaved; undo -> Saved
  await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const id = useEditorStore.getState().document.objects[0].id;
    dispatchCommand({ command: { operation: "object.move", parameters: { objectIds: [id], dx: 30, dy: 0 } }, origin: "ui" });
  });
  await sleep(100);
  check(`${tag}: an edit makes it Unsaved`, (await status(page)) === "unsaved");
  await page.keyboard.press("Control+z");
  await sleep(100);
  check(`${tag}: undo back to the save point reads Saved`, (await status(page)) === "saved");

  // --- Reload: the autosaved design comes back
  await sleep(1200); // past the autosave delay
  await page.reload();
  await page.waitForFunction(() => window.__voicecanvasDebug__ !== undefined);
  const restored = await current(page);
  check(`${tag}: after a reload the design is back (autosave)`, eq(restored.document, saved.document) && restored.past === 0, `${restored.document.objects.length} objects`);
  check(`${tag}: the rendered canvas has the objects`, eq(await page.evaluate(() => window.__voicecanvasDebug__!.renderedObjectIds()), saved.document.objects.map((o) => o.id)));
  check(`${tag}: the header shows the restored project name`, (await page.locator('header button[title="Rename project"]').textContent()) === "Persist test");

  // --- New (confirm accepted): empty project
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await sleep(150);
  const fresh = await current(page);
  check(`${tag}: New starts an empty project`, fresh.document.objects.length === 0 && fresh.document.name === "Untitled design" && fresh.past === 0);

  // --- Open the saved file: exact design, fresh history, Saved
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Control+o")]);
  await chooser.setFiles(savedPath);
  await sleep(300);
  const opened = await current(page);
  check(`${tag}: Open restores the saved design exactly`, eq(opened.document, saved.document) && opened.past === 0 && opened.selected === 0);
  check(`${tag}: status Saved after opening`, (await status(page)) === "saved");
  check(`${tag}: rendered = the opened design`, eq(await page.evaluate(() => window.__voicecanvasDebug__!.renderedObjectIds()), saved.document.objects.map((o) => o.id)));

  // --- A broken file is refused with a message; the project is unchanged
  const brokenPath = join(tmpdir(), `vc-broken-${Date.now()}.vcanvas`);
  const broken = { ...file, document: { ...file.document, objects: [{ ...file.document.objects[0], width: -1 }] } };
  await writeFile(brokenPath, JSON.stringify(broken));
  const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open project", exact: true }).click()]);
  await chooser2.setFiles(brokenPath);
  await sleep(300);
  const alert = page.getByRole("alert");
  check(`${tag}: broken file: a clear message`, ((await alert.textContent()) ?? "").includes("isn't a valid VoiceCanvas project: object 1 (rectangle) has an invalid width"), (await alert.textContent()) ?? "");
  check(`${tag}: broken file: the project is unchanged`, eq((await current(page)).document, saved.document));
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  check(`${tag}: the message can be dismissed`, (await alert.count()) === 0);
}

test("save and reopen: download, status, autosave on reload, new, open, broken file", async ({ page }) => {
  // No File System Access API: exercise the download / file input path.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await persistenceSuite(page, "1440x900", { width: 1440, height: 900 });
  await persistenceSuite(page, "1100x700", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
