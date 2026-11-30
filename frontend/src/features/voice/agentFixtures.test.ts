import { beforeEach, describe, expect, it } from "vitest";
import { isAgentResponse, type AgentRequest } from "../../services/agent/agentClient";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { buildEditorContext } from "./editorContext";
import { runAgentOperations } from "./runAgentOperations";

/**
 * The agent contract from the frontend side: the same files pytest validates with the
 * backend's Pydantic models (`backend/tests/test_schemas.py`). Every "ready" fixture must
 * run through the real engine as voice; a schema change only one side knows about fails.
 */
interface Fixture {
  name: string;
  request: AgentRequest;
  response: unknown;
}

const fixtures = Object.values(
  import.meta.glob<Fixture>("../../../../shared/fixtures/agent/*.json", { eager: true, import: "default" }),
);

beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

describe("shared agent fixtures", () => {
  it("are found", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(6);
  });

  it.each(fixtures.map((f) => [f.name, f] as const))("%s: request matches buildEditorContext, response is well formed", (_name, fixture) => {
    expect(Object.keys(fixture.request).sort()).toEqual(["context", "transcript"]);
    expect(fixture.request.context).toEqual(buildEditorContext(useEditorStore.getState()));
    expect(isAgentResponse(fixture.response)).toBe(true);
  });

  const ready = fixtures.filter((f) => isAgentResponse(f.response) && f.response.status === "ready");

  it("include ready answers for every allowlisted operation", () => {
    const operations = new Set(
      ready.flatMap((f) => (f.response as { operations: { operation: string }[] }).operations.map((op) => op.operation)),
    );
    expect([...operations].sort()).toEqual(["document.set_background", "shape.create", "text.create"]);
  });

  it.each(ready.map((f) => [f.name, f] as const))("%s: runs through the engine as voice in one undo step", (_name, fixture) => {
    const response = fixture.response as { operations: readonly unknown[] };
    const outcome = runAgentOperations(response.operations);
    expect(outcome).toMatchObject({ ok: true, tone: "success" });
    const { history } = useEditorStore.getState();
    expect(history.past).toHaveLength(1);
    expect(history.past[0]).toMatchObject({ origin: "voice" });
  });
});
