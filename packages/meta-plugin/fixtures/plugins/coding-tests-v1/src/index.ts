// Fixture pi package for coding-tests (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin coding-tests@1.0.0 active: Mentally test the code on edge cases before answering.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("coding_tests_1_0_0", {
      description: "Generate and run tests for coding tasks",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin coding-tests@1.0.0", "info");
      },
    });
  }
}
