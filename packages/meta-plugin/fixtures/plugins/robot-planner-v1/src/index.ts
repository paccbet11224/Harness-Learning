// Fixture pi package for robot-planner (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin robot-planner@1.0.0 active: Order actions carefully and verify preconditions and effects.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("robot_planner_1_0_0", {
      description: "Robot task planner",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin robot-planner@1.0.0", "info");
      },
    });
  }
}
