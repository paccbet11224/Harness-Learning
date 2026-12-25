// Fixture pi package for shared-planner (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin shared-planner@1.0.0 active: Plan your approach briefly before solving the task.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("shared_planner_1_0_0", {
      description: "Cross-domain planning and task decomposition",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin shared-planner@1.0.0", "info");
      },
    });
  }
}
