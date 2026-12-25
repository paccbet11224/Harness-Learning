# Roadmap & Milestones

| Milestone | Goal | Status in this repo |
|---|---|---|
| M0 | Freeze plugin metadata, harness profile, action/reward/strategy contracts | Implemented in `docs/PLUGIN_PROTOCOL.md` + core types |
| M1 | Meta plugin infrastructure: catalog/capability registry, CREATE/DELETE/UPGRADE, isolated runner, tasks/scorer, reward plugin synthesis, trace store, budget | Implemented in `packages/meta-plugin` |
| M2 | Strategy plugin protocol + missing-strategy handling + policy artifact ownership | Implemented via global registry + CLI discovery |
| M3 | Plugin-PPO strategy | Implemented in `packages/strategy-ppo` |
| M4 | Plugin-GRPO strategy | Implemented in `packages/strategy-grpo` |
| M5 | Four-domain task/eval protocol, rotating batches, 10h budget, locked test evaluation | Implemented with sample tasks + mock/pi backends |
| M6 | TUI dashboard, bilingual README, setup script, tests, final harness export | Implemented |

## Next research experiments

1. Connect domain owners' real benchmark adapters and pi-package plugin libraries.
2. Run bare pi baseline vs Plugin-PPO vs Plugin-GRPO under identical 10h wall-clock budgets.
3. Add ablations: shared-only, domain-only, fixed plugin sets, random/greedy evolution, additivity/interaction checks.
4. Extend the theory notes with plugin granularity, cross-domain sharing and interaction terms.
