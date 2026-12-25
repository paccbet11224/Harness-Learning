// Fixture pi package for shared-verifier (1.1.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin shared-verifier@1.1.0 active: Before giving the final answer, re-check the result for correctness and consistency. Apply the check twice for high reliability.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("shared_verifier_1_1_0", {
      description: "Cross-domain answer verification and self-check",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin shared-verifier@1.1.0", "info");
      },
    });
  }
}
