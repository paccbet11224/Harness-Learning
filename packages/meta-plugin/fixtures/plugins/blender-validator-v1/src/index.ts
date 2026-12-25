// Fixture pi package for blender-validator (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin blender-validator@1.0.0 active: Validate the resulting scene constraints before finalizing.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("blender_validator_1_0_0", {
      description: "Validate Blender scenes and renders",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin blender-validator@1.0.0", "info");
      },
    });
  }
}
