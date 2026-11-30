/**
 * Voice (V-2 + V-3): the voice bar sends the transcript to POST /api/agent/interpret
 * (mocked here with page.route: no backend, no LLM), and a "ready" answer runs through
 * the command engine as voice. Covers the typed fallback, hold-M push-to-talk with a
 * scripted recognizer (real speech can't be automated), M while typing, one-step undo,
 * an unsupported answer and a backend error.
 */
import { test, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { check, checkConsoleClean, openEditor, trackConsole } from "./helpers.ts";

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
  check("the request carries the transcript and the page context", requests.length === 1 && requests[0].transcript === RECTANGLE.request.transcript && JSON.stringify(requests[0].context) === JSON.stringify({ canvas: { width: 1080, height: 1080, background: "#FFFFFF" } }), JSON.stringify(requests[0]));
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
    const fake = createFakeSpeechService();
    (globalThis as unknown as { __voiceFake: typeof fake }).__voiceFake = fake;
    configureVoice({ speech: fake });
  });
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

  // 7. Releasing with nothing heard explains it and sends nothing.
  const before = requests.length;
  await page.keyboard.down("m");
  await page.keyboard.up("m");
  await bar.getByText("Didn't catch that. Try again.").waitFor();
  check("empty utterance -> Didn't catch that, no request", requests.length === before);

  // Step 4's 503 is test-induced: Chrome logs any failed request. Drop exactly that entry;
  // every other error still fails the spec.
  const induced = log.errors.findIndex((e) => e.includes("status of 503"));
  check("the induced 503 was logged once", induced !== -1);
  if (induced !== -1) log.errors.splice(induced, 1);
  checkConsoleClean(log);
});
