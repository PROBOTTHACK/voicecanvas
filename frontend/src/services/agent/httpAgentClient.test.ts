import { describe, expect, it } from "vitest";
import { AgentError, isAgentResponse, type AgentRequest } from "./agentClient";
import { AGENT_MESSAGES, createHttpAgentClient } from "./httpAgentClient";

const REQUEST: AgentRequest = {
  transcript: "make the background black",
  context: {
    canvas: { width: 1080, height: 1080, background: "#FFFFFF" },
    selectedObjectIds: [],
    enteredGroupId: null,
    lastCreatedObjectId: null,
    pronounTargets: [],
    objects: [],
  },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function failure(promise: Promise<unknown>): Promise<AgentError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentError);
    return error as AgentError;
  }
  throw new Error("expected a failure");
}

describe("createHttpAgentClient", () => {
  it("POSTs the request as JSON and returns the answer", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answer = { status: "unsupported", message: "Not yet." };
    const client = createHttpAgentClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return json(200, answer);
      },
    });
    await expect(client.interpret(REQUEST)).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/agent/interpret");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0].init.body))).toEqual(REQUEST);
  });

  it("shows the backend's plain message on an error status", async () => {
    const client = createHttpAgentClient({ fetch: async () => json(503, { detail: "The voice assistant isn't set up yet." }) });
    expect((await failure(client.interpret(REQUEST))).message).toBe("The voice assistant isn't set up yet.");
  });

  it("an error without a backend message (proxy, backend down) -> unreachable", async () => {
    const client = createHttpAgentClient({ fetch: async () => new Response("Bad gateway", { status: 502 }) });
    expect((await failure(client.interpret(REQUEST))).message).toBe(AGENT_MESSAGES.unreachable);
  });

  it("a network failure -> unreachable", async () => {
    const client = createHttpAgentClient({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect((await failure(client.interpret(REQUEST))).message).toBe(AGENT_MESSAGES.unreachable);
  });

  it("gives up after the timeout", async () => {
    const client = createHttpAgentClient({
      timeoutMs: 10,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    });
    expect((await failure(client.interpret(REQUEST))).message).toBe(AGENT_MESSAGES.timeout);
  });

  it("an answer of the wrong shape is refused", async () => {
    for (const body of [null, { status: "done" }, { status: "ready" }, { status: "unsupported" }]) {
      const client = createHttpAgentClient({ fetch: async () => json(200, body) });
      expect((await failure(client.interpret(REQUEST))).message).toBe(AGENT_MESSAGES.unreadable);
    }
  });
});

describe("isAgentResponse", () => {
  it.each([
    [{ status: "ready", operations: [] }, true],
    [{ status: "ready", operations: [{}], message: "ok" }, true],
    [{ status: "ready", operations: "x" }, false],
    [{ status: "ready", operations: [], message: 3 }, false],
    [{ status: "clarification_required", clarificationQuestion: "Which?" }, true],
    [{ status: "clarification_required", clarificationQuestion: "Which?", options: [{ id: "a", label: "A" }] }, true],
    [{ status: "clarification_required", clarificationQuestion: "Which?", options: [{ id: 1 }] }, false],
    [{ status: "unsupported", message: "No." }, true],
    [{ status: "unsupported" }, false],
    ["ready", false],
  ])("%j -> %s", (value, expected) => {
    expect(isAgentResponse(value)).toBe(expected);
  });
});
