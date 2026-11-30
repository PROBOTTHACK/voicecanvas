import type { AgentClient } from "./agentClient";

/** Stand-in for the backend (the default before `configureVoice`): repeats what it heard and changes nothing. */
export const echoAgentClient: AgentClient = {
  interpret: ({ transcript }) =>
    Promise.resolve({
      status: "unsupported",
      message: `Heard: "${transcript}". Voice editing isn't connected.`,
    }),
};
