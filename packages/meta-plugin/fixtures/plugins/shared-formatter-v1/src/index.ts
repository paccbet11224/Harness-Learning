// Fixture pi package for shared-formatter (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin shared-formatter@1.0.0 active: Follow the requested output format strictly and keep the answer concise.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("shared_formatter_1_0_0", {
      description: "Structured output formatting plugin",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin shared-formatter@1.0.0", "info");
      },
    });
  }
}
