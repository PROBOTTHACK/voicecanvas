/**
 * Voice bar (V-2): the typed fallback, hold-M push-to-talk with a scripted recognizer (real
 * speech can't be automated), and M staying a letter while typing. Nothing is executed yet:
 * the echo agent answers and the document and history stay untouched.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, openEditor, trackConsole } from "./helpers.ts";

const ECHO = (text: string) => `Heard: "${text}". Voice editing arrives in the next update.`;

async function documentState(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const s = useEditorStore.getState();
    return { objects: s.document.objects.length, past: s.history.past.length };
  });
}

const voiceStatus = (page: Page) =>
  page.evaluate(async () => {
    const { useVoiceStore } = await import("/src/store/voiceStore.ts");
    return useVoiceStore.getState().voice.status;
  });

test("voice bar: typed fallback, hold M with a scripted recognizer, M while typing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  await openEditor(page);

  const bar = page.getByRole("region", { name: "Voice" });
  const input = bar.getByRole("textbox", { name: "Voice command" });
  check("voice bar is shown over the canvas", await bar.isVisible());
  const before = await documentState(page);

  // 1. Typed fallback -> echo; the document and history are unchanged.
  await input.fill("create a red rectangle");
  await input.press("Enter");
  await bar.getByText(ECHO("create a red rectangle")).waitFor();
  check("typed command is echoed", true);
  check("input cleared after sending", (await input.inputValue()) === "");
  const afterTyped = await documentState(page);
  check("typed command changes nothing", afterTyped.objects === before.objects && afterTyped.past === before.past, JSON.stringify(afterTyped));
  await bar.getByRole("button", { name: "Dismiss" }).click();
  check("dismiss returns to idle", (await voiceStatus(page)) === "idle");

  // 2. M typed inside the voice input is just a letter.
  await input.fill("");
  await input.press("m");
  check("M in the input is typed", (await input.inputValue()) === "m");
  check("M in the input doesn't open the mic", (await voiceStatus(page)) === "idle");
  await input.fill("");

  // 3. Hold M with a scripted recognizer.
  await page.evaluate(async () => {
    const { createFakeSpeechService } = await import("/src/services/speech/fakeSpeechService.ts");
    const { configureVoice } = await import("/src/features/voice/voiceController.ts");
    const fake = createFakeSpeechService();
    (globalThis as unknown as { __voiceFake: typeof fake }).__voiceFake = fake;
    configureVoice({ speech: fake });
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down("m");
  check("holding M opens the mic", (await voiceStatus(page)) === "listening");
  await page.getByTestId("voice-waveform").waitFor();
  check("waveform shows while listening", true);
  check("mic button shows it is on", (await bar.getByRole("button", { name: "Stop listening" }).getAttribute("aria-pressed")) === "true");

  await page.evaluate(() => {
    const fake = (globalThis as unknown as { __voiceFake: { emit(e: { type: "partial" | "final"; text: string }): void } }).__voiceFake;
    fake.emit({ type: "partial", text: "make it" });
    fake.emit({ type: "final", text: "make it blue" });
  });
  await bar.getByText("make it blue").waitFor();
  check("live transcript is shown", true);

  await page.keyboard.up("m");
  await bar.getByText(ECHO("make it blue")).waitFor();
  check("release sends the transcript and shows the echo", true);
  const afterVoice = await documentState(page);
  check("voice changes nothing yet", afterVoice.objects === before.objects && afterVoice.past === before.past, JSON.stringify(afterVoice));

  // 4. Releasing with nothing heard explains it.
  await page.keyboard.down("m");
  await page.keyboard.up("m");
  await bar.getByText("Didn't catch that. Try again.").waitFor();
  check("empty utterance -> Didn't catch that", true);

  checkConsoleClean(log);
});
