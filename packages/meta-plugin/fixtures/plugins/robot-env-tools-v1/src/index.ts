// Fixture pi package for robot-env-tools (1.0.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin robot-env-tools@1.0.0 active: Break embodied tasks into concrete state observations and actions.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("robot_env_tools_1_0_0", {
      description: "Embodied/robot environment action tools",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin robot-env-tools@1.0.0", "info");
      },
    });
  }
}
