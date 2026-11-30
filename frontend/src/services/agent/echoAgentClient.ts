import type { AgentClient } from "./agentClient";

/** V-2 stand-in for the backend: repeats what it heard and changes nothing. */
export const echoAgentClient: AgentClient = {
  interpret: ({ transcript }) =>
    Promise.resolve({
      status: "unsupported",
      message: `Heard: "${transcript}". Voice editing arrives in the next update.`,
    }),
};
