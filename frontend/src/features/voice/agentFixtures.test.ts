import { beforeEach, describe, expect, it } from "vitest";
import { isAgentResponse, type AgentRequest, type ContextObject } from "../../services/agent/agentClient";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { CanvasObject } from "../../types/document";
import { createEmptyDocument } from "../document/createDocument";
import { DEFAULT_OBJECT_STATE, DEFAULT_TEXT } from "../document/defaults";
import { buildEditorContext } from "./editorContext";
import { runAgentOperations } from "./runAgentOperations";

/**
 * The agent contract from the frontend side: the same files pytest validates with the
 * backend's Pydantic models (`backend/tests/test_schemas.py`). For every fixture the test
 * rebuilds the scene its context describes, checks that `buildEditorContext` produces
 * exactly that context, and runs every "ready" operation through the real engine as voice.
 * A contract change only one side knows about fails a test.
 */
interface Fixture {
  name: string;
  request: AgentRequest;
  response: unknown;
}

const fixtures = Object.values(
  import.meta.glob<Fixture>("../../../../shared/fixtures/agent/*.json", { eager: true, import: "default" }),
);

/** A document object matching one context line (fixtures use plain, unrotated leaves). */
function objectFrom(entry: ContextObject): CanvasObject {
  const box = { id: entry.id, x: entry.x, y: entry.y, width: entry.width, height: entry.height, ...DEFAULT_OBJECT_STATE };
  const fill = entry.color ?? "#000000";
  switch (entry.type) {
    case "rectangle":
      return { ...box, type: "rectangle", fill, cornerRadius: 0 };
    case "circle":
      return { ...box, type: "circle", fill };
    case "text": {
      const { width: _width, ...text } = DEFAULT_TEXT;
      return { ...box, ...text, type: "text", text: entry.label, fill };
    }
    default:
      throw new Error(`fixture scene: unsupported type ${entry.type}`);
  }
}

function loadScene(request: AgentRequest): void {
  const { context } = request;
  const document = { ...createEmptyDocument(), ...context.canvas, objects: context.objects.map(objectFrom) };
  useEditorStore.setState({
    ...createInitialEditorState(),
    document,
    selectedObjectIds: [...context.selectedObjectIds],
    lastCreatedObjectId: context.lastCreatedObjectId,
  });
}

beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

describe("shared agent fixtures", () => {
  it("are found", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(12);
  });

  it.each(fixtures.map((f) => [f.name, f] as const))("%s: buildEditorContext reproduces the request's context; the response is well formed", (_name, fixture) => {
    expect(Object.keys(fixture.request).sort()).toEqual(fixture.request.conversation ? ["context", "conversation", "transcript"] : ["context", "transcript"]);
    loadScene(fixture.request);
    expect(buildEditorContext(useEditorStore.getState())).toEqual(fixture.request.context);
    expect(isAgentResponse(fixture.response)).toBe(true);
  });

  const ready = fixtures.filter((f) => isAgentResponse(f.response) && f.response.status === "ready");

  it("include ready answers for every allowlisted operation", () => {
    const operations = new Set(
      ready.flatMap((f) => (f.response as { operations: { operation: string }[] }).operations.map((op) => op.operation)),
    );
    expect([...operations].sort()).toEqual(["document.set_background", "object.change_fill", "shape.create", "text.create"]);
  });

  it.each(ready.map((f) => [f.name, f] as const))("%s: runs through the engine as voice in one undo step", (_name, fixture) => {
    loadScene(fixture.request);
    const response = fixture.response as { operations: readonly unknown[] };
    const outcome = runAgentOperations(response.operations);
    expect(outcome).toMatchObject({ ok: true, tone: "success" });
    const { history } = useEditorStore.getState();
    expect(history.past).toHaveLength(1);
    expect(history.past[0]).toMatchObject({ origin: "voice" });
  });
});
