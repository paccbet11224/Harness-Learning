// Fixture pi package for math-verifier (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin math-verifier@1.0.0 active: Substitute the answer back into the original equation or expression to verify it.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("math_verifier_1_0_0", {
      description: "Math answer verification plugin",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin math-verifier@1.0.0", "info");
      },
    });
  }
}
