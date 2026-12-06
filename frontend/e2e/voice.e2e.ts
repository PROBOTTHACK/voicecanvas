/**
 * Voice (V-2 + V-3): the voice bar sends the transcript to POST /api/agent/interpret
 * (mocked here with page.route: no backend, no LLM), and a "ready" answer runs through
 * the command engine as voice. Covers the typed fallback, hold-M push-to-talk with a
 * scripted recognizer (real speech can't be automated), M while typing, one-step undo,
 * an unsupported answer, a backend error, and spoken replies with the speaker toggle (D-3).
 */
import { test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { check, checkConsoleClean, openEditor, select, trackConsole } from "./helpers.ts";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../shared/fixtures/agent/${name}.json`, import.meta.url), "utf-8")) as {
    request: { transcript: string };
    response: unknown;
  };
const RECTANGLE = fixture("red-rectangle");
const BACKGROUND = fixture("background");
const UNSUPPORTED = fixture("unsupported");

/** The mocked backend: answers by transcript; records every request body. */
async function mockAgent(page: Page) {
  const requests: { transcript: string; context: unknown }[] = [];
  await page.route("**/api/agent/interpret", async (route: Route) => {
    const body = route.request().postDataJSON() as { transcript: string; context: unknown };
    requests.push(body);
    const t = body.transcript.toLowerCase();
    if (t.includes("rectangle")) return route.fulfill({ json: RECTANGLE.response });
    if (t.includes("background")) return route.fulfill({ json: BACKGROUND.response });
    if (t.includes("broken")) return route.fulfill({ status: 503, json: { detail: "The voice assistant isn't set up yet." } });
    return route.fulfill({ json: UNSUPPORTED.response });
  });
  return requests;
}

async function documentState(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const s = useEditorStore.getState();
    return {
      objects: s.document.objects.map((o) => ({ ...o })) as unknown as { type: string; x: number; y: number; width: number; height: number; fill: string }[],
      background: s.document.background,
      past: s.history.past.length,
      lastOrigin: s.history.past.at(-1)?.origin ?? null,
    };
  });
}

const voiceStatus = (page: Page) =>
  page.evaluate(async () => {
    const { useVoiceStore } = await import("/src/store/voiceStore.ts");
    return useVoiceStore.getState().voice.status;
  });

const blurAll = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test("voice: typed and spoken commands edit the design through the engine", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const requests = await mockAgent(page);
  await openEditor(page);

  const bar = page.getByRole("region", { name: "Voice" });
  const input = bar.getByRole("textbox", { name: "Voice command" });
  check("voice bar is shown over the canvas", await bar.isVisible());

  // 1. Typed: the target utterance creates a centered 350 x 400 red rectangle.
  await input.fill(RECTANGLE.request.transcript);
  await input.press("Enter");
  await bar.getByText("Created a rectangle.").waitFor();
  check("the request carries the transcript and the page context", requests.length === 1 && requests[0].transcript === RECTANGLE.request.transcript && JSON.stringify(requests[0].context) === JSON.stringify({ canvas: { width: 1080, height: 1080, background: "#FFFFFF" }, selectedObjectIds: [], enteredGroupId: null, lastCreatedObjectId: null, pronounTargets: [], objects: [] }), JSON.stringify(requests[0]));
  let doc = await documentState(page);
  const rect = doc.objects[0];
  check("one rectangle, 350 x 400, #FF0000", doc.objects.length === 1 && rect.type === "rectangle" && rect.width === 350 && rect.height === 400 && rect.fill === "#FF0000", JSON.stringify(rect));
  check("centered by the engine (x 365, y 340)", rect.x === 365 && rect.y === 340, `${rect.x}, ${rect.y}`);
  check("one history entry, origin voice", doc.past === 1 && doc.lastOrigin === "voice", JSON.stringify(doc));
  check("input cleared after sending", (await input.inputValue()) === "");

  // 2. One undo removes it.
  await blurAll(page);
  await page.keyboard.press("Control+z");
  doc = await documentState(page);
  check("Ctrl+Z removes the voice-created rectangle in one step", doc.objects.length === 0 && doc.past === 0, JSON.stringify(doc));

  // 3. Unsupported: a plain answer, nothing changes.
  await input.fill("make it look more professional");
  await input.press("Enter");
  await bar.getByText("I can't do that yet.", { exact: false }).waitFor();
  doc = await documentState(page);
  check("unsupported answer changes nothing", doc.objects.length === 0 && doc.past === 0);
  await bar.getByRole("button", { name: "Dismiss" }).click();
  check("dismiss returns to idle", (await voiceStatus(page)) === "idle");

  // 4. A backend error is shown as its plain message.
  await input.fill("broken please");
  await input.press("Enter");
  await bar.getByText("The voice assistant isn't set up yet.").waitFor();
  check("backend error shown plainly", (await voiceStatus(page)) === "failed");
  await bar.getByRole("button", { name: "Dismiss" }).click();

  // 5. M typed inside the voice input is just a letter.
  await input.fill("");
  await input.press("m");
  check("M in the input is typed", (await input.inputValue()) === "m");
  check("M in the input doesn't open the mic", (await voiceStatus(page)) === "idle");
  await input.fill("");

  // 6. Hold M with a scripted recognizer: speech -> background change.
  await page.evaluate(async () => {
    const { createFakeSpeechService } = await import("/src/services/speech/fakeSpeechService.ts");
    const { configureVoice } = await import("/src/features/voice/voiceController.ts");
    const { createFakeSpeechOutput } = await import("/src/services/speech/speechOutput.ts");
    const fake = createFakeSpeechService();
    const output = createFakeSpeechOutput();
    (globalThis as unknown as { __voiceFake: typeof fake }).__voiceFake = fake;
    (globalThis as unknown as { __voiceOut: typeof output }).__voiceOut = output;
    configureVoice({ speech: fake, output, preferences: null });
  });
  const spoken = () => page.evaluate(() => [...(globalThis as unknown as { __voiceOut: { spoken: string[] } }).__voiceOut.spoken]);
  await blurAll(page);
  await page.keyboard.down("m");
  check("holding M opens the mic", (await voiceStatus(page)) === "listening");
  await page.getByTestId("voice-waveform").waitFor();
  check("mic button shows it is on", (await bar.getByRole("button", { name: "Stop listening" }).getAttribute("aria-pressed")) === "true");
  await page.evaluate((text) => {
    const fake = (globalThis as unknown as { __voiceFake: { emit(e: { type: "partial" | "final"; text: string }): void } }).__voiceFake;
    fake.emit({ type: "partial", text: "make the" });
    fake.emit({ type: "final", text });
  }, BACKGROUND.request.transcript);
  await bar.getByText(BACKGROUND.request.transcript).waitFor();
  check("live transcript is shown", true);
  await page.keyboard.up("m");
  await bar.getByText("Changed the background to #000000.").waitFor();
  doc = await documentState(page);
  check("spoken command changed the background as voice", doc.background === "#000000" && doc.lastOrigin === "voice", JSON.stringify(doc));
  check("the reply is spoken aloud", JSON.stringify(await spoken()) === JSON.stringify(["Changed the background to #000000."]), JSON.stringify(await spoken()));

  // The speaker button mutes spoken replies (and says so).
  const speaker = bar.getByRole("button", { name: "Mute spoken replies" });
  check("speaker button on by default", (await speaker.getAttribute("aria-pressed")) === "true");
  await speaker.click();
  check("muted: the button flips", (await bar.getByRole("button", { name: "Speak replies aloud" }).getAttribute("aria-pressed")) === "false");

  // 7. Releasing with nothing heard explains it and sends nothing.
  const before = requests.length;
  await page.keyboard.down("m");
  await page.keyboard.up("m");
  await bar.getByText("Didn't catch that. Try again.").waitFor();
  check("empty utterance -> Didn't catch that, no request", requests.length === before);
  check("muted: nothing more is spoken", (await spoken()).length === 1, JSON.stringify(await spoken()));
  await bar.getByRole("button", { name: "Speak replies aloud" }).click();

  // Step 4's 503 is test-induced: Chrome logs any failed request. Drop exactly that entry;
  // every other error still fails the spec.
  const induced = log.errors.findIndex((e) => e.includes("status of 503"));
  check("the induced 503 was logged once", induced !== -1);
  if (induced !== -1) log.errors.splice(induced, 1);
  checkConsoleClean(log);
});

/** V-4: "it" follows the selection; an ambiguous description asks, and the answer buttons pick the object. */
test("voice: references and clarification buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  type Body = { transcript: string; context: { pronounTargets: string[]; objects: { id: string; type: string; x: number }[] }; conversation?: { question: string; answer: string }[] };
  const requests: Body[] = [];
  await page.route("**/api/agent/interpret", async (route: Route) => {
    const body = route.request().postDataJSON() as Body;
    requests.push(body);
    const fill = (objectIds: string[], color: string) => ({ status: "ready", operations: [{ operation: "object.change_fill", parameters: { objectIds, fill: color } }] });
    if (body.transcript === "make it blue") return route.fulfill({ json: fill(body.context.pronounTargets, "#0000FF") });
    if (body.transcript === "make the circle red") {
      const answered = body.conversation?.at(-1)?.answer.match(/\(id (.+)\)$/)?.[1];
      if (answered) return route.fulfill({ json: fill([answered], "#FF0000") });
      const circles = body.context.objects.filter((o) => o.type === "circle").sort((a, b) => a.x - b.x);
      return route.fulfill({
        json: {
          status: "clarification_required",
          clarificationQuestion: "Which circle do you mean?",
          options: circles.map((c, i) => ({ id: c.id, label: ["Left", "Middle", "Right"][i] + " circle" })),
        },
      });
    }
    return route.fulfill({ json: { status: "unsupported", message: "Not in this test." } });
  });
  await openEditor(page);

  // A rectangle and three circles, made through the engine like the UI does.
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const make = (parameters: Record<string, unknown>) =>
      dispatchCommand({ command: { operation: "shape.create", parameters } as never, origin: "ui" }).targetIds[0];
    return {
      rect: make({ shape: "rectangle", x: 100, y: 100, width: 300, height: 200, fill: "#6366F1" }),
      circles: [100, 440, 780].map((x) => make({ shape: "circle", x, y: 600, width: 200, height: 200, fill: "#22C55E" })),
    };
  });
  const fillOf = (id: string) =>
    page.evaluate(async (target) => {
      const { useEditorStore } = await import("/src/store/editorStore.ts");
      const { findObject } = await import("/src/features/document/tree.ts");
      const object = findObject(useEditorStore.getState().document, target);
      return object && "fill" in object ? object.fill : null;
    }, id);

  const bar = page.getByRole("region", { name: "Voice" });
  const input = bar.getByRole("textbox", { name: "Voice command" });

  // 1. "Make it blue" with the rectangle selected (a real click on the canvas).
  await select(page, ids.rect);
  await input.fill("make it blue");
  await input.press("Enter");
  await bar.getByText("Changed the fill to #0000FF.").waitFor();
  check("'it' was sent as the selected rectangle", JSON.stringify(requests[0].context.pronounTargets) === JSON.stringify([ids.rect]), JSON.stringify(requests[0].context.pronounTargets));
  check("the context lists all four objects", requests[0].context.objects.length === 4);
  check("the rectangle turned blue", (await fillOf(ids.rect)) === "#0000FF");
  check("no circle changed", (await Promise.all(ids.circles.map(fillOf))).every((f) => f === "#22C55E"));
  await blurAll(page);
  await page.keyboard.press("Control+z");
  check("one undo restores the rectangle's colour", (await fillOf(ids.rect)) === "#6366F1");

  // 2. "Make the circle red": three fit, so it asks; the Right button picks one.
  await input.fill("make the circle red");
  await input.press("Enter");
  await bar.getByText("Which circle do you mean?").waitFor();
  const answers = bar.getByRole("group", { name: "Answers" }).getByRole("button");
  check("three answer buttons", (await answers.count()) === 3);
  check("nothing changed while asking", (await Promise.all(ids.circles.map(fillOf))).every((f) => f === "#22C55E"));
  await bar.getByRole("button", { name: "Right circle" }).click();
  await bar.getByText("Changed the fill to #FF0000.").waitFor();
  const followUp = requests.at(-1)!;
  check("the follow-up repeats the command with the answer", followUp.transcript === "make the circle red" && followUp.conversation?.[0].answer === `Right circle (id ${ids.circles[2]})`, JSON.stringify(followUp.conversation));
  const fills = await Promise.all(ids.circles.map(fillOf));
  check("only the right circle turned red", fills[2] === "#FF0000" && fills[0] === "#22C55E" && fills[1] === "#22C55E", JSON.stringify(fills));

  // 3. Asked again, then cancelled: nothing changes, no further request.
  const sent = requests.length;
  await input.fill("make the circle red");
  await input.press("Enter");
  await bar.getByText("Which circle do you mean?").waitFor();
  await bar.getByRole("button", { name: "Cancel question" }).click();
  check("cancel closes the question without another request", requests.length === sent + 1 && !(await bar.getByText("Which circle do you mean?").isVisible()));

  checkConsoleClean(log);
});

/** V-5: transforms by intent (the engine computes the geometry), delete, voice undo, layer order. */
test("voice: rotate by, scale, delete, undo by voice, bring to front", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  type Body = { transcript: string; context: { pronounTargets: string[]; objects: { id: string; type: string }[] } };
  await page.route("**/api/agent/interpret", async (route: Route) => {
    const body = route.request().postDataJSON() as Body;
    const it = body.context.pronounTargets;
    const op = (operation: string, parameters: Record<string, unknown> = {}) => route.fulfill({ json: { status: "ready", operations: [{ operation, parameters }] } });
    switch (body.transcript) {
      case "rotate it by 45 degrees":
        return op("selection.rotate", { objectIds: it, angle: 45 });
      case "make it twice as big":
        return op("selection.scale", { objectIds: it, sx: 2 });
      case "delete it":
        return op("object.delete", { objectIds: it });
      case "undo":
        return op("history.undo");
      case "bring the circle to the front": {
        const circle = body.context.objects.find((o) => o.type === "circle")!;
        return op("layer.bring_to_front", { objectIds: [circle.id] });
      }
      default:
        return route.fulfill({ json: { status: "unsupported", message: "Not in this test." } });
    }
  });
  await openEditor(page);

  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const make = (parameters: Record<string, unknown>) =>
      dispatchCommand({ command: { operation: "shape.create", parameters } as never, origin: "ui" }).targetIds[0];
    return {
      circle: make({ shape: "circle", x: 600, y: 600, width: 200, height: 200 }),
      rect: make({ shape: "rectangle", x: 100, y: 100, width: 300, height: 200 }),
    };
  });
  const doc = () =>
    page.evaluate(async () => {
      const { useEditorStore } = await import("/src/store/editorStore.ts");
      const s = useEditorStore.getState();
      return { objects: s.document.objects.map((o) => ({ ...o })) as unknown as { id: string; x: number; y: number; width: number; height: number; rotation: number }[], past: s.history.past.length };
    });
  const bar = page.getByRole("region", { name: "Voice" });
  const input = bar.getByRole("textbox", { name: "Voice command" });
  const say = async (text: string, result: string) => {
    await input.fill(text);
    await input.press("Enter");
    await bar.getByText(result).waitFor();
  };

  await select(page, ids.rect);
  const before = await doc();

  await say("rotate it by 45 degrees", "Rotated the object.");
  let rect = (await doc()).objects.find((o) => o.id === ids.rect)!;
  check("rotated by 45 about its own centre", rect.rotation === 45 && rect.x === 100 && rect.y === 100, JSON.stringify(rect));

  await say("make it twice as big", "Resized the object.");
  rect = (await doc()).objects.find((o) => o.id === ids.rect)!;
  check("twice as big, centre kept (250, 200)", rect.width === 600 && rect.height === 400 && rect.x + rect.width / 2 === 250 && rect.y + rect.height / 2 === 200, JSON.stringify(rect));

  await say("delete it", "Deleted the object.");
  check("deleted", !(await doc()).objects.some((o) => o.id === ids.rect));

  await say("undo", "Undid");
  check("voice undo brings it back", (await doc()).objects.some((o) => o.id === ids.rect));

  await say("bring the circle to the front", "Brought to the front.");
  const order = (await doc()).objects.map((o) => o.id);
  check("the circle is on top", order.at(-1) === ids.circle, JSON.stringify(order));
  check("three voice entries remain after the undo (rotate, scale, bring to front)", (await doc()).past === before.past + 3);

  checkConsoleClean(log);
});

/** V-6: positions computed by the engine, and several steps in one utterance as one undo step. */
test("voice: positions and multi-step commands", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  type Body = { transcript: string; context: { pronounTargets: string[]; objects: { id: string; type: string }[] } };
  await page.route("**/api/agent/interpret", async (route: Route) => {
    const body = route.request().postDataJSON() as Body;
    const it = body.context.pronounTargets;
    const heading = body.context.objects.find((o) => o.type === "text");
    const ready = (operations: unknown[]) => route.fulfill({ json: { status: "ready", operations } });
    switch (body.transcript) {
      case "move it to the top-right corner":
        return ready([{ operation: "layout.position", parameters: { objectIds: it, anchor: "top_right" } }]);
      case "put it 30 pixels below the heading":
        return ready([{ operation: "layout.position", parameters: { objectIds: it, relativeTo: { objectId: heading!.id, side: "below", gap: 30 } } }]);
      case "add a red circle and put it in the top-left corner":
        return ready([
          { operation: "shape.create", parameters: { shape: "circle", width: 200, height: 200, fill: "#FF0000" } },
          { operation: "layout.position", parameters: { objectIds: ["$1"], anchor: "top_left" } },
        ]);
      default:
        return route.fulfill({ json: { status: "unsupported", message: "Not in this test." } });
    }
  });
  await openEditor(page);

  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const run = (command: Record<string, unknown>) => dispatchCommand({ command: command as never, origin: "ui" }).targetIds[0];
    return {
      heading: run({ operation: "text.create", parameters: { text: "Summer Sale", x: 240, y: 300, width: 600 } }),
      rect: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 700, width: 300, height: 200 } }),
    };
  });
  // Let the renderer measure the heading's height first.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 300)))));
  const state = () =>
    page.evaluate(async () => {
      const { useEditorStore } = await import("/src/store/editorStore.ts");
      const s = useEditorStore.getState();
      return {
        objects: s.document.objects.map((o) => ({ ...o })) as unknown as { id: string; type: string; x: number; y: number; width: number; height: number; fill: string }[],
        past: s.history.past.length,
      };
    });
  const bar = page.getByRole("region", { name: "Voice" });
  const input = bar.getByRole("textbox", { name: "Voice command" });
  const say = async (text: string, result: string) => {
    await input.fill(text);
    await input.press("Enter");
    await bar.getByText(result).waitFor();
  };

  await select(page, ids.rect);
  await say("move it to the top-right corner", "Moved the object to the top right.");
  let rect = (await state()).objects.find((o) => o.id === ids.rect)!;
  check("top-right corner: x 780, y 0", rect.x === 780 && rect.y === 0, JSON.stringify(rect));

  await say("put it 30 pixels below the heading", "Moved the object below Summer Sale.");
  const s1 = await state();
  rect = s1.objects.find((o) => o.id === ids.rect)!;
  const heading = s1.objects.find((o) => o.id === ids.heading)!;
  check("30 px below the heading (x unchanged)", rect.y === heading.y + heading.height + 30 && rect.x === 780, `${rect.y} vs ${heading.y}+${heading.height}+30`);

  const before = await state();
  await say("add a red circle and put it in the top-left corner", "Created a circle. Moved the object to the top left.");
  const after = await state();
  const circle = after.objects.find((o) => o.type === "circle");
  check("one new red circle at the top-left corner", !!circle && circle.x === 0 && circle.y === 0 && circle.fill === "#FF0000", JSON.stringify(circle));
  check("both steps are one history entry", after.past === before.past + 1);

  await blurAll(page);
  await page.keyboard.press("Control+z");
  check("one Ctrl+Z removes the whole multi-step change", !(await state()).objects.some((o) => o.type === "circle"));

  checkConsoleClean(log);
});
