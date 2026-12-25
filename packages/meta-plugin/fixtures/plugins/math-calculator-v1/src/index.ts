// Fixture pi package for math-calculator (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin math-calculator@1.0.0 active: Compute intermediate arithmetic carefully and verify the final number.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("math_calculator_1_0_0", {
      description: "Calculator and numeric computation tool",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin math-calculator@1.0.0", "info");
      },
    });
  }
}
