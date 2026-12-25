// Fixture pi package for blender-scene-tools (1.1.0).
export default function fixturePlugin(pi: any): void {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", async (event: any) => {
      const hint = "Harness plugin blender-scene-tools@1.1.0 active: Reason about scene objects, transforms, and Blender operations explicitly. Apply the check twice for high reliability.";
      return { systemPrompt: `${event?.systemPrompt ?? ""}\n\n${hint}` };
    });
  }
  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("blender_scene_tools_1_1_0", {
      description: "Blender scene creation and manipulation tools",
      handler: async (_args: string, ctx: any) => {
        ctx?.ui?.notify?.("fixture plugin blender-scene-tools@1.1.0", "info");
      },
    });
  }
}
