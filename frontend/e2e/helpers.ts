/**
 * Shared E2E harness. Tests drive the editor with the real mouse and keyboard
 * and inspect it READ-ONLY: the Zustand store and the dev-only adapter debug
 * hook (`window.__voicecanvasDebug__`). Scenes are set up through the app's own
 * command dispatcher, never by writing the document directly.
 */
import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { RenderedGeometry } from "../src/services/canvas/FabricCanvasAdapter.ts";
import type {} from "../src/services/canvas/devHooks.ts"; // declares window.__voicecanvasDebug__

export type ClientPoint = [number, number];
export interface Pt {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/**
 * One named check. Soft, so every check in a scenario is evaluated and
 * reported, as in the original scratch suites.
 */
export function check(name: string, pass: boolean, detail = ""): void {
  checksRun += 1;
  expect.soft(pass, detail ? `${name} — ${detail}` : name).toBe(true);
}
let checksRun = 0;

/**
 * Chrome's performance hint for repeated `getImageData` calls. It is caused by
 * the tests' own pixel reads of the canvas (see `pixel`), not by the app.
 */
const TEST_INDUCED_WARNING = /^Canvas2D: Multiple readback operations using getImageData/;

/** Collects console errors and warnings and uncaught page errors. */
export function trackConsole(page: Page): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
    if (message.type() === "warning" && !TEST_INDUCED_WARNING.test(message.text())) warnings.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  return { errors, warnings };
}

/** Final checks of every test; also reports how many checks the test ran. */
export function checkConsoleClean(log: { errors: string[]; warnings: string[] }): void {
  check("no console errors", log.errors.length === 0, log.errors.join(" | "));
  check("no console warnings", log.warnings.length === 0, log.warnings.join(" | "));
  test.info().annotations.push({ type: "checks", description: String(checksRun) });
  console.log(`${checksRun} checks`);
  checksRun = 0;
}

// ---------------------------------------------------------------------------
// Math
// ---------------------------------------------------------------------------

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;
export const f2 = (n: number) => n.toFixed(2);

export const rotateVec = (x: number, y: number, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) };
};
/** World point of a model box at unit coords (-0.5..0.5), rotated about its center. */
export const worldPoint = (o: Box, ux: number, uy: number): Pt => {
  const v = rotateVec(ux * o.w, uy * o.h, o.r);
  return { x: o.x + o.w / 2 + v.x, y: o.y + o.h / 2 + v.y };
};
export const center = (o: Box): [number, number] => [o.x + o.w / 2, o.y + o.h / 2];
export const nearPt = (a: Pt, b: Pt, tolerance: number) => near(a.x, b.x, tolerance) && near(a.y, b.y, tolerance);
export const ptStr = (p: Pt) => `(${f2(p.x)}, ${f2(p.y)})`;

// ---------------------------------------------------------------------------
// Snapshot (read-only)
// ---------------------------------------------------------------------------

/** Model box of one object (document px / degrees). */
export interface Box {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  /** Rectangle corner radius (undefined for other types). */
  cr?: number;
  /** Model flips (present only when set). */
  fx?: true;
  fy?: true;
}

export interface Snap {
  revision: number;
  past: number;
  future: number;
  head: string | null;
  headOp: string | null;
  selected: string[];
  active: string[];
  activeControls: string[];
  order: string[];
  objects: Record<string, Box>;
  geometry: Record<string, RenderedGeometry>;
  /** CSS px per document px (the view's zoom). */
  scale: number;
  /** Client position of the canvas element (Fabric's handle coordinates are relative to it). */
  canvasLeft: number;
  canvasTop: number;
  /** Client position of the document origin (page top-left): canvas element + pan. */
  pageLeft: number;
  pageTop: number;
}

/** READ-ONLY snapshot: store state + adapter diagnostics. */
export async function snap(page: Page): Promise<Snap> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { flattenLeaves } = await import("/src/features/document/tree.ts");
    const s = useEditorStore.getState();
    const hook = window.__voicecanvasDebug__!;
    const upper = document.querySelector("canvas.upper-canvas")!.getBoundingClientRect();
    const view = hook.view();
    return {
      revision: s.documentRevision,
      past: s.history.past.length,
      future: s.history.future.length,
      head: s.history.past.at(-1)?.operationId ?? null,
      headOp: s.history.past.at(-1)?.operation ?? null,
      selected: [...s.selectedObjectIds],
      active: hook.activeObjectIds(),
      activeControls: hook.activeControls(),
      order: s.document.objects.map((o) => o.id),
      objects: Object.fromEntries(
        flattenLeaves(s.document).map((o) => [
          o.id,
          {
            type: o.type,
            x: o.x,
            y: o.y,
            w: o.width,
            h: o.height,
            r: o.rotation,
            cr: o.type === "rectangle" ? o.cornerRadius : undefined,
            fx: o.flipX ? (true as const) : undefined,
            fy: o.flipY ? (true as const) : undefined,
          },
        ]),
      ),
      geometry: Object.fromEntries(hook.renderedGeometry().map((g) => [g.id, g])),
      scale: view.zoom,
      canvasLeft: upper.left,
      canvasTop: upper.top,
      pageLeft: upper.left + view.panX,
      pageTop: upper.top + view.panY,
    };
  });
}

export const toClient = (s: Snap, x: number, y: number): ClientPoint => [Math.round(s.pageLeft + x * s.scale), Math.round(s.pageTop + y * s.scale)];
export const toDoc = (s: Snap, cx: number, cy: number): Pt => ({ x: (cx - s.pageLeft) / s.scale, y: (cy - s.pageTop) / s.scale });
/** The page's rectangle on screen (client CSS px). */
export const pageBox = (s: Snap, doc = { width: 1080, height: 1080 }) => ({ x: s.pageLeft, y: s.pageTop, width: doc.width * s.scale, height: doc.height * s.scale });
/** Client coords of a handle (Fabric oCoords are canvas-element CSS px). */
export const handleClient = (s: Snap, id: string, key: string): ClientPoint => {
  const p = s.geometry[id].controlPoints[key];
  return [Math.round(s.canvasLeft + p.x), Math.round(s.canvasTop + p.y)];
};

/** Client coords of a handle of the active object or multi-selection. */
export async function activeHandleClient(page: Page, key: string): Promise<ClientPoint> {
  return page.evaluate((key) => {
    const p = window.__voicecanvasDebug__!.activeControlPoints()[key];
    const canvas = document.querySelector("canvas.upper-canvas")!.getBoundingClientRect();
    return [Math.round(canvas.left + p.x), Math.round(canvas.top + p.y)] as [number, number];
  }, key);
}

/** RGBA of the lower (render) canvas at a document point. */
export async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ([dx, dy]) => {
      const c = document.querySelector<HTMLCanvasElement>("canvas.lower-canvas")!;
      const { zoom, panX, panY } = window.__voicecanvasDebug__!.view();
      const dpr = window.devicePixelRatio;
      return [...c.getContext("2d")!.getImageData(Math.round((panX + dx * zoom) * dpr), Math.round((panY + dy * zoom) * dpr), 1, 1).data];
    },
    [x, y] as const,
  );
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface DragOptions {
  /** Runs once, half-way through the path. */
  midAction?: () => Promise<void>;
  /** Waypoints before `to`. */
  path?: ClientPoint[];
}

/** Real mouse drag between client points, through `path` waypoints; optional action mid-way. */
export async function mouseDrag(page: Page, from: ClientPoint, to: ClientPoint, { midAction, path = [] }: DragOptions = {}): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  const points = [...path, to];
  const half = Math.max(1, Math.floor(points.length / 2));
  for (let i = 0; i < points.length; i++) {
    await page.mouse.move(points[i][0], points[i][1], { steps: 6 });
    if (midAction && i === half - 1) await midAction();
  }
  await page.mouse.up();
  await sleep(150);
}

export type Modifier = "Shift" | "Control" | "Alt" | "Meta";

export async function clickDoc(page: Page, x: number, y: number, modifiers: Modifier[] = []): Promise<void> {
  const s = await snap(page);
  const [cx, cy] = toClient(s, x, y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(cx, cy);
  for (const m of modifiers) await page.keyboard.up(m);
  await sleep(80);
}

/**
 * Clicks an empty spot of the page (its top-right corner): clears the
 * selection and blurs any focused field. Never under an overlay, at any zoom
 * (the zoom controls sit at the workspace's bottom-right).
 */
export async function clickEmpty(page: Page): Promise<void> {
  await clickDoc(page, 1070, 10);
}

/** Clears the selection (empty corner), then clicks the object's center. */
export async function select(page: Page, id: string): Promise<void> {
  await clickEmpty(page);
  const s = await snap(page);
  await clickDoc(page, ...center(s.objects[id]));
}

/** Drags the rotation handle of `id` by `degrees` (clockwise) along an arc; returns the expected rotation. */
export async function rotateBy(page: Page, id: string, degrees: number, opts: DragOptions = {}): Promise<number> {
  const s = await snap(page);
  const o = s.objects[id];
  const [cx, cy] = center(o);
  const cClient = { x: s.pageLeft + cx * s.scale, y: s.pageTop + cy * s.scale };
  const from = handleClient(s, id, "mtr");
  const v = { x: from[0] - cClient.x, y: from[1] - cClient.y };
  const path: ClientPoint[] = [];
  const n = 8;
  for (let i = 1; i < n; i++) {
    const p = rotateVec(v.x, v.y, (degrees * i) / n);
    path.push([Math.round(cClient.x + p.x), Math.round(cClient.y + p.y)]);
  }
  const end = rotateVec(v.x, v.y, degrees);
  const to: ClientPoint = [Math.round(cClient.x + end.x), Math.round(cClient.y + end.y)];
  await mouseDrag(page, from, to, { ...opts, path });
  const a0 = Math.atan2(from[1] - cClient.y, from[0] - cClient.x);
  const a1 = Math.atan2(to[1] - cClient.y, to[0] - cClient.x);
  return (((((a1 - a0) * 180) / Math.PI + o.r) % 360) + 360) % 360;
}

// ---------------------------------------------------------------------------
// Assertions on rendered state
// ---------------------------------------------------------------------------

/** Fabric's transform is the identity except for the model's own flip (scale 1, no skew). */
const transformOk = (s: Snap, id: string) => {
  const g = s.geometry[id];
  const o = s.objects[id];
  return g.scaleX === 1 && g.scaleY === 1 && g.skewX === 0 && g.skewY === 0 && g.flipX === (o?.fx === true) && g.flipY === (o?.fy === true);
};

/** Rendered state equals the model: center, size, angle, flip, identity scale/skew. */
export function renderedOk(s: Snap, id: string): boolean {
  const o = s.objects[id];
  const g = s.geometry[id];
  const [cx, cy] = center(o);
  const identity = transformOk(s, id);
  const angleOk = near(((g.angle % 360) + 360) % 360, o.r, 1e-6);
  if (o.type === "text") {
    // Text renders from its rendered size at the model's top-left.
    return (
      identity &&
      angleOk &&
      near(g.width, o.w, 0.5) &&
      near(g.height, o.h, 0.5) &&
      near(g.centerX - g.width / 2, o.x, 0.01) &&
      near(g.centerY - g.height / 2, o.y, 0.01)
    );
  }
  return identity && angleOk && near(g.centerX, cx, 0.01) && near(g.centerY, cy, 0.01) && near(g.width, o.w, 0.01) && near(g.height, o.h, 0.01);
}

/** No gesture scale/skew/flip left on any object (model flips are expected). */
export const allIdentity = (s: Snap) => Object.keys(s.geometry).every((id) => transformOk(s, id));

export function oneEntry(tag: string, before: Snap, s: Snap, op: string): void {
  check(`${tag}: exactly one history entry (${op})`, s.past === before.past + 1 && s.headOp === op, `past ${before.past}->${s.past}, head ${s.headOp}`);
}
export function noEntry(tag: string, before: Snap, s: Snap): void {
  check(
    `${tag}: no entry, document unchanged`,
    s.past === before.past && s.revision === before.revision && eq(s.objects, before.objects),
    `past ${before.past}->${s.past}, rev ${before.revision}->${s.revision}`,
  );
}

export const RECT_FILL = [99, 102, 241, 255];

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

/**
 * Opens the editor on a new empty project and waits for the canvas adapter
 * and fonts. Snapping
 * (EX-9) is turned off through the app's own action unless `snapping` is
 * true: the gesture specs measure exact pointer deltas, which a nearby snap
 * line would change. `snapping.e2e.ts` keeps the default (on).
 */
/**
 * The specs run without a backend: answer "nobody is signed in" for the startup account
 * check, so no failed request is logged (the account spec mocks its own answers).
 */
/** What the fake designs API holds; share one between browser contexts to act as one account. */
export interface FakeProject {
  version?: number;
  document: { id: string; name: string; width: number; height: number; updatedAt: string; assets?: Record<string, { image?: string; dataUrl?: string }> };
}
export interface FakeDesigns {
  designs: Map<string, { project: FakeProject; revision: number; thumbnail: Buffer | null; contentType: string }>;
  /** Images by SHA-256 (P-5): `uploaded` holds bytes PUT to the fake storage, `images` the confirmed ones. */
  images: Map<string, { data: Buffer; contentType: string }>;
  uploaded: Map<string, { data: Buffer; contentType: string }>;
  calls: string[];
  /** While true, every request fails as if the network were down. */
  offline: boolean;
}
export const createFakeDesigns = (): FakeDesigns => ({ designs: new Map(), images: new Map(), uploaded: new Map(), calls: [], offline: false });

/** The image hashes a packed design (version 4) refers to. */
export const fakeImageRefs = (project: FakeProject): string[] =>
  Object.values(project.document.assets ?? {}).flatMap((asset) => (asset.image?.startsWith("sha256:") ? [asset.image.slice(7)] : []));

/**
 * A fake of `/api/designs` (P-3's rules: revisions, If-Match, 409 when stale, 404 when
 * missing) and `/api/images` (P-5: missing, upload to a same-origin fake storage, confirm
 * with the hash checked, download served directly instead of redirected; a packed design
 * is refused until its images are confirmed) through `route`, so sync specs never need a
 * backend.
 */
export async function fakeDesignsApi(target: Page | BrowserContext, state: FakeDesigns = createFakeDesigns()): Promise<FakeDesigns> {
  const summary = (id: string) => {
    const stored = state.designs.get(id)!;
    const { name, width, height, updatedAt } = stored.project.document;
    return { id, name, width, height, updatedAt, revision: stored.revision, hasThumbnail: stored.thumbnail !== null };
  };
  await target.route("**/fake-storage/**", async (route) => {
    const request = route.request();
    state.calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
    if (state.offline) return route.abort("internetdisconnected");
    const hash = new URL(request.url()).pathname.split("/").pop()!;
    state.uploaded.set(hash, { data: request.postDataBuffer() ?? Buffer.alloc(0), contentType: request.headers()["content-type"] ?? "" });
    return route.fulfill({ status: 200, body: "" });
  });
  await target.route("**/api/images/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    state.calls.push(`${request.method()} ${path}`);
    if (state.offline) return route.abort("internetdisconnected");
    const [hash, action] = path.slice("/api/images/".length).split("/");
    if (hash === "missing") {
      const { hashes } = request.postDataJSON() as { hashes: string[] };
      return route.fulfill({ json: { missing: hashes.filter((item) => !state.images.has(item)) } });
    }
    if (action === "upload") {
      const { mime } = request.postDataJSON() as { mime: string };
      if (state.images.has(hash)) return route.fulfill({ json: { exists: true } });
      return route.fulfill({ json: { exists: false, url: `/fake-storage/${hash}`, headers: { "Content-Type": mime, "x-amz-checksum-sha256": "fake" } } });
    }
    if (action === "confirm") {
      const uploaded = state.uploaded.get(hash);
      if (!uploaded || createHash("sha256").update(uploaded.data).digest("hex") !== hash) return route.fulfill({ status: 422, json: { detail: "The image wasn't uploaded." } });
      state.images.set(hash, uploaded);
      return route.fulfill({ status: 204, body: "" });
    }
    const stored = state.images.get(hash);
    return stored ? route.fulfill({ status: 200, body: stored.data, contentType: stored.contentType }) : route.fulfill({ status: 404, json: { detail: "This image wasn't found." } });
  });
  await target.route("**/api/designs**", async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    state.calls.push(`${method} ${path}`);
    if (state.offline) return route.abort("internetdisconnected");
    const [id, sub] = path.replace(/^\/api\/designs\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    const notFound = () => route.fulfill({ status: 404, json: { detail: "This design wasn't found." } });
    if (id === undefined) {
      const designs = [...state.designs.keys()].map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return route.fulfill({ json: { designs } });
    }
    const stored = state.designs.get(id);
    if (sub === "thumbnail") {
      if (method === "PUT") {
        if (!stored) return notFound();
        stored.thumbnail = request.postDataBuffer();
        stored.contentType = request.headers()["content-type"] ?? "image/png";
        return route.fulfill({ status: 204, body: "" });
      }
      if (!stored?.thumbnail) return notFound();
      return route.fulfill({ status: 200, body: stored.thumbnail, contentType: stored.contentType });
    }
    if (method === "GET") return stored ? route.fulfill({ json: { summary: summary(id), project: stored.project }, headers: { ETag: `"${stored.revision}"` } }) : notFound();
    if (method === "DELETE") {
      if (!stored) return notFound();
      state.designs.delete(id);
      return route.fulfill({ status: 204, body: "" });
    }
    const { project } = request.postDataJSON() as { project: FakeProject };
    if (fakeImageRefs(project).some((hash) => !state.images.has(hash))) return route.fulfill({ status: 422, json: { detail: "Some of this design's images haven't been uploaded yet." } });
    const ifMatch = request.headers()["if-match"];
    if (ifMatch === undefined) {
      if (stored) return route.fulfill({ status: 409, json: { detail: "A design with this id is already saved.", revision: stored.revision } });
      state.designs.set(id, { project, revision: 1, thumbnail: null, contentType: "image/png" });
      return route.fulfill({ status: 201, json: { summary: summary(id) }, headers: { ETag: '"1"' } });
    }
    if (!stored) return notFound();
    if (`"${stored.revision}"` !== ifMatch) return route.fulfill({ status: 409, json: { detail: "This design was changed somewhere else.", revision: stored.revision } });
    stored.project = project;
    stored.revision += 1;
    return route.fulfill({ json: { summary: summary(id) }, headers: { ETag: `"${stored.revision}"` } });
  });
  return state;
}

export async function mockSignedOut(page: Page): Promise<void> {
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { account: null } }));
}

export async function openEditor(page: Page, { snapping = false, account = "signed-out" }: { snapping?: boolean; account?: "signed-out" | "own" } = {}): Promise<void> {
  if (account === "signed-out") await mockSignedOut(page);
  // A full page load (not a same-document hash change) on a new empty design
  // (`#/new`, EX-16); every other draft in this browser is deleted, so each
  // spec starts alone.
  await page.goto("about:blank");
  await page.goto("/#/new");
  await page.waitForFunction(() => window.__voicecanvasDebug__ !== undefined && window.location.hash.startsWith("#/design/"));
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { indexedDbStorage } = await import("/src/features/persistence/storage.ts");
    const current = useEditorStore.getState().document.id;
    for (const draft of await indexedDbStorage.list()) if (draft.id !== current) await indexedDbStorage.remove(draft.id);
  });
  if (!snapping) {
    await page.evaluate(async () => (await import("/src/features/tools/tools.ts")).setSnapping(false));
  }
}

/**
 * Sets a manual view through the app's own navigation actions: `zoom` about
 * the workspace center, then a pan by (dx, dy) CSS px. View only: the document
 * and history are untouched.
 */
export async function applyView(page: Page, zoom: number, dx = 0, dy = 0): Promise<void> {
  await page.evaluate(
    async ([zoom, dx, dy]) => {
      const nav = await import("/src/features/viewport/navigation.ts");
      const { useViewportStore } = await import("/src/store/viewportStore.ts");
      const { container, view } = useViewportStore.getState();
      nav.zoomAtPoint(zoom / view!.zoom, { x: container.width / 2, y: container.height / 2 });
      nav.panView(dx, dy);
    },
    [zoom, dx, dy] as const,
  );
  await sleep(200);
}

/**
 * Clicks the header's New project button and waits until the new empty
 * design is open at its own address (New no longer asks since EX-16; a stray
 * dialog would still be accepted).
 */
export async function newProjectFromHeader(page: Page): Promise<void> {
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.waitForFunction(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const s = useEditorStore.getState();
    return s.document.objects.length === 0 && s.history.past.length === 0 && window.location.hash === `#/design/${s.document.id}`;
  });
  // Let the address change settle: Chrome ignores a file picker opened while
  // that navigation is still being committed (a Ctrl+O right after New).
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50)))));
}

/** Locks or unlocks an object through the real `object.set_locked` command (one history entry). */
export async function setLocked(page: Page, id: string, locked: boolean): Promise<void> {
  await page.evaluate(
    async ([id, locked]) => {
      const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
      dispatchCommand({ command: { operation: "object.set_locked", parameters: { objectIds: [id], locked } }, origin: "ui" });
    },
    [id, locked] as const,
  );
  await sleep(150);
}

export interface Scene {
  R: string;
  C: string;
  T: string;
  T2: string;
}

/** Rectangle, circle and two text boxes, created through the dispatcher. */
export async function setupScene(page: Page): Promise<Scene> {
  await openEditor(page);
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      R: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 120, y: 120, width: 300, height: 200, cornerRadius: 24 } }),
      C: run({ operation: "shape.create", parameters: { shape: "circle", x: 700, y: 140, width: 200, height: 200 } }),
      T: run({ operation: "text.create", parameters: { text: "Hello world from the canvas editor", x: 120, y: 520, width: 640, fontSize: 48 } }),
      T2: run({ operation: "text.create", parameters: { text: "Rotated text box sample", x: 560, y: 820, width: 420, fontSize: 40 } }),
    };
  });
  await sleep(900);
  return ids;
}
