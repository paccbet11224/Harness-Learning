// Fixture pi package for coding-debugger (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin coding-debugger@1.0.0 active: Trace the execution step by step to avoid off-by-one or logic errors.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("coding_debugger_1_0_0", {
      description: "Debugging helper plugin for coding",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin coding-debugger@1.0.0", "info");
      },
    });
  }
}
