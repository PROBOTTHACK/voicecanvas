/**
 * Renaming (EX-10). The project name in the header: click, type, Enter (one
 * `document.rename`); Escape cancels; an empty name is refused with a message.
 * Layer names: double-click a Layers row or press F2 (one `object.rename`);
 * the Layers row and the Properties title show the name; an empty name
 * restores the automatic label; Delete/Backspace typed in the field never
 * delete the object. Names survive grouping and ungrouping. Undo/redo.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, eq, oneEntry, openEditor, sleep, snap, trackConsole } from "./helpers.ts";

const projectButton = (page: Page) => page.locator('header button[title="Rename project"]');
const projectField = (page: Page) => page.getByRole("textbox", { name: "Project name" });
const row = (page: Page, id: string) => page.locator(`[aria-label='Layers'] li[data-object-id='${id}']`);
const rowButton = (page: Page, id: string) => row(page, id).locator("button").first();
const rowLabel = async (page: Page, id: string) => (await row(page, id).locator("span.truncate").first().textContent()) ?? "";
const propertiesTitle = (page: Page) => page.evaluate(() => document.querySelector('aside[aria-label="Properties"] h2')?.textContent ?? null);

const model = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const tree = await import("/src/features/document/tree.ts");
    const d = useEditorStore.getState().document;
    return { name: d.name, names: Object.fromEntries(tree.allObjects(d).map((o) => [o.id, o.name ?? null])), count: tree.allObjects(d).length };
  });

async function renameSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  const { R, C } = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      R: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 } }),
      C: run({ operation: "shape.create", parameters: { shape: "circle", x: 500, y: 300, width: 120, height: 120 } }),
    };
  });
  await sleep(200);
  const initial = await snap(page);
  const initialModel = await model(page);
  let before = initial;

  // --- Project name: click, type, Enter
  await projectButton(page).click();
  await projectField(page).fill("  Spring poster  ");
  await projectField(page).press("Enter");
  await sleep(100);
  let s = await snap(page);
  oneEntry(`${tag}: rename project`, before, s, "document.rename");
  check(`${tag}: header shows the trimmed name`, (await projectButton(page).textContent()) === "Spring poster" && (await model(page)).name === "Spring poster");

  // --- Escape cancels; an empty name is refused (field stays open with a message)
  before = s;
  await projectButton(page).click();
  await projectField(page).fill("Other");
  await projectField(page).press("Escape");
  await sleep(100);
  s = await snap(page);
  check(`${tag}: Escape cancels the project rename`, s.past === before.past && (await projectButton(page).textContent()) === "Spring poster");
  await projectButton(page).click();
  await projectField(page).fill("   ");
  await projectField(page).press("Enter");
  await sleep(100);
  check(
    `${tag}: empty project name refused, message shown, field still open`,
    (await page.getByRole("alert").textContent()) === "The project name can't be empty." && (await projectField(page).isVisible()) && (await snap(page)).past === before.past,
  );
  await projectField(page).press("Escape");

  // --- Layer rename by double-click; Layers row and Properties title follow
  before = await snap(page);
  await rowButton(page, R).dblclick();
  const rField = page.getByRole("textbox", { name: "Rename Rectangle" });
  await rField.fill("Logo box");
  await rField.press("Enter");
  await sleep(100);
  s = await snap(page);
  oneEntry(`${tag}: rename a layer`, before, s, "object.rename");
  await rowButton(page, R).click();
  await sleep(100);
  check(`${tag}: Layers row and Properties title show "Logo box"`, (await rowLabel(page, R)) === "Logo box" && (await propertiesTitle(page)) === "Logo box", `${await rowLabel(page, R)} / ${await propertiesTitle(page)}`);

  // --- Delete/Backspace typed in the field don't delete the (selected) object
  await rowButton(page, C).click();
  await rowButton(page, C).dblclick();
  const cField = page.getByRole("textbox", { name: "Rename Circle" });
  await cField.press("Backspace");
  await cField.press("Delete");
  await cField.fill("Badge");
  await cField.press("Enter");
  await sleep(100);
  check(`${tag}: typing Delete/Backspace in the name field deleted nothing`, (await model(page)).count === 2 && (await rowLabel(page, C)) === "Badge");

  // --- Group both, rename the group with F2
  await rowButton(page, R).click();
  await rowButton(page, C).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  await sleep(150);
  s = await snap(page);
  const G = s.selected[0];
  await rowButton(page, G).focus();
  before = await snap(page);
  await page.keyboard.press("F2");
  const gField = page.getByRole("textbox", { name: "Rename Group" });
  await gField.fill("Header");
  await gField.press("Enter");
  await sleep(100);
  s = await snap(page);
  oneEntry(`${tag}: F2 renames the group`, before, s, "object.rename");
  check(`${tag}: group row and Properties title show "Header"`, (await rowLabel(page, G)) === "Header" && (await propertiesTitle(page)) === "Header", `${await rowLabel(page, G)} / ${await propertiesTitle(page)}`);
  check(`${tag}: the group's collapse button uses its name`, (await page.getByRole("button", { name: "Collapse Header", exact: true }).count()) === 1);

  // --- An empty name restores the automatic label
  await rowButton(page, R).dblclick();
  const rField2 = page.getByRole("textbox", { name: "Rename Logo box" });
  await rField2.fill("");
  await rField2.press("Enter");
  await sleep(100);
  check(`${tag}: empty layer name restores "Rectangle"`, (await rowLabel(page, R)) === "Rectangle" && (await model(page)).names[R] === null);

  // --- Names survive ungrouping
  await rowButton(page, G).click();
  await page.keyboard.press("Control+Shift+g");
  await sleep(150);
  check(`${tag}: after ungroup the circle is still "Badge"`, (await rowLabel(page, C)) === "Badge" && (await row(page, G).count()) === 0);

  // --- Undo all, redo all
  const finalModel = await model(page);
  while ((await snap(page)).past > initial.past) await page.keyboard.press("Control+z");
  await sleep(150);
  check(`${tag}: undo back to the original names`, eq(await model(page), initialModel) && (await projectButton(page).textContent()) === initialModel.name);
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(150);
  check(`${tag}: redo restores every name`, eq(await model(page), finalModel) && (await projectButton(page).textContent()) === "Spring poster");
}

test("renaming: project name in the header, layer names in Layers", async ({ page }) => {
  const log = trackConsole(page);
  await renameSuite(page, "1440x900", { width: 1440, height: 900 });
  await renameSuite(page, "1100x700", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
