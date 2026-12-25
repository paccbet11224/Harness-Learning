# Harness Learning — Project Understanding

This document records the complete understanding of the project: the theoretical report originally kept in `refer.md`, the agreed research idea, the engineering design, and the planning decisions. `refer.md` was removed after folding its content here.

## 1. Research idea

**Harness Learning** optimizes an agent whose base LLM is frozen:

$$
\text{Agent} = (M_{\theta_0}, H), \qquad \theta_t = \theta_0\ \forall t
$$

The only thing that changes is the **Harness** $H$, which is a set of modular **plugins**. In this project, a plugin is a **pi third-party package** (installable via `pi install`).

### Contributions

1. **Plugin modularization**
   - Decompose the harness into fine-grained, domain-related plugins.
   - Reduce the cost of a single evolution operation compared with whole-harness rewriting.
   - Enable plugin-level evaluation, rollback and attribution.
2. **Cross-domain unified harness**
   - Existing work usually evolves one harness inside one domain.
   - Here the harness is composed of:
     - **shared plugins**: cross-domain capabilities;
     - **domain plugins**: domain-specific capabilities selected per task domain;
     - **meta plugin**: the outer-policy host + capability router + evolution infrastructure.
   - Different domains activate different plugin groups, while the same unified harness is evaluated across four domains: coding, robot, 3D, math.

### Domains and evaluation stance

- coding (owner: Junxin)
- robot (owner: Shenlin)
- 3D (owner: Xiaotong, BlenderWorld)
- math (owner: junior student / placeholder)

For the first experiment cycle:

- evaluate only in the **pi** environment;
- baseline is **bare pi** (pi with no harness plugins);
- training budget is **10 hours** (wall-clock by default; arbitrary parallelism allowed, all token/call/eval costs logged).

## 2. Theoretical model (from refer.md)

### 2.1 Plugin state and operations

Plugin identity universe $\mathcal I = \{1,2,\dots\}$. Each plugin state:

$$
s_i = (z_i, c_i), \quad z_i \in \{0,1\}
$$

$z_i=0$ means absent; $z_i=1$ means present with implementation $c_i$. Harness $H=\{s_i : i\in\mathcal I\}$ with finitely many present plugins at any time.

Three basic operations:

- CREATE: $(0,\varnothing) \to (1, c_i')$
- DELETE: $(1, c_i) \to (0,\varnothing)$
- UPGRADE: $(1, c_i) \to (1, c_i')$

### 2.2 Multi-plugin joint optimization

At round $t$, candidate plugins are $C_t \subset \mathcal I$, $n_t=|C_t|$. Select a subset $S_t \subset C_t$ with:

$$
1 \le |S_t| = m_t < n_t
$$

Legal per-plugin actions:

$$
\mathcal A_i(s_i) = \begin{cases}
\{\text{KEEP}, \text{CREATE}\} & z_i=0 \\
\{\text{KEEP}, \text{DELETE}\} \cup \{\text{UPGRADE}(c'): c'\in \mathcal C_i\} & z_i=1
\end{cases}
$$

Joint action:

$$
a_t = \{(i, a_{i,t}) : i \in S_t\}
$$

Unselected plugins remain unchanged. Multiple plugins may be created/deleted/upgraded simultaneously (including mixed operations).

### 2.3 Objective

Task distribution $\mathcal D$, task $x\sim\mathcal D$, trajectory $\tau\sim\pi_{\theta_0,H}(\cdot\mid x)$, reward $R(x,\tau)$. Agent capability:

$$
J_{\mathcal D}(H;\theta_0) = \mathbb E_{x\sim\mathcal D,\tau\sim\pi_{\theta_0,H}(\cdot\mid x)}[R(x,\tau)], \qquad H^*=\arg\max_{H\in\mathcal H} J(H)
$$

### 2.4 Outer policy and finite-horizon objective

Outer policy $\mu_\phi(a_t\mid X_t)$ with state $X_t=(H_t,\mathcal M_t)$ where $\mathcal M_t$ is the evolution history (plugin versions, operations, evaluation results).

Factorized policy:

$$
\mu_\phi(a_t\mid X_t) = q_\phi(S_t\mid X_t)\prod_{i\in S_t} p_\phi(a_{i,t}\mid X_t, S_t)
$$

A probability decomposition, not an independence assumption over subset selection.

Evolution trajectory $\zeta=(X_0,a_0,X_1,a_1,\dots,X_B)$ with finite horizon $B$; objective:

$$
\mathcal J_B(\phi)=\mathbb E_{\zeta\sim\mu_\phi}[J(H_B)], \qquad \max_\phi \mathcal J_B(\phi)
$$

One transition includes executing operations, updating the harness, validating plugin code, running agent tasks, computing performance and updating history.

### 2.5 Conclusions and proof outline

1. **Frozen LLM can change effective policy through harness changes**:
   $\pi_{\theta_0,H}(y\mid x)=\operatorname{Softmax}(g_{\theta_0}(x,C(H)))$;
   if $C(H)\neq C(H')$ changes effective output distribution, then $\pi_{\theta_0,H}\neq\pi_{\theta_0,H'}$ while $\theta$ stays fixed. Existence only, not every edit changes behavior.
2. **Multi-plugin discrete joint operations admit policy gradient**:
   under differentiable $\mu_\phi$, initial/transition distributions independent of $\phi$, finite reward and exchange of derivatives/integration:
   $$
   \nabla_\phi \mathcal J_B(\phi) = \mathbb E\left[J(H_B)\sum_{t=0}^{B-1}\nabla_\phi\log\mu_\phi(a_t\mid X_t)\right]
   $$
   Factorized log-gradient:
   $$
   \nabla_\phi\log\mu_\phi(a_t\mid X_t)=\nabla_\phi\log q_\phi(S_t\mid X_t)+\sum_{i\in S_t}\nabla_\phi\log p_\phi(a_{i,t}\mid X_t,S_t)
   $$
   A state-dependent baseline $b(X_t)$ does not change the expected gradient and reduces variance.
3. **Convergence to first-order stationary point**:
   with $L$-smooth $F=\mathcal J_B$, bounded above, unbiased gradient, bounded variance and second moment, step $\eta\le 1/L$:
   $$
   \frac1K\sum_{k=0}^{K-1}\mathbb E\|\nabla F(\phi_k)\|^2 \le \frac{2(F_{\max}-F(\phi_0))}{\eta K}+L\eta\sigma^2
   $$
   and with $\eta=O(K^{-1/2})$ the bound is $O(K^{-1/2})$. This is **first-order stationary**, not global/local optimality, and does not guarantee monotone improvement every round.
4. **Positive-advantage updates improve expected evolution return**:
   discounted MDP with outer policy $\mu$; Performance Difference Lemma:
   $$
   J(\mu')-J(\mu)=\frac{1}{1-\gamma}\mathbb E_{x\sim d_{\rho_0}^{\mu'},\,a\sim\mu'(\cdot\mid x)}[A^\mu(x,a)]
   $$
   Expectation relation between policies, not a guarantee for every single harness pair.
5. **Additivity is an extra strong assumption** (non-core corollary):
   if $J(H)=J_0+\sum_i f_i(s_i)$, then $\Delta J=\sum_{i\in S}\Delta f_i$. Plugin implementation independence does NOT imply contribution additivity; interactions require interaction terms, but the joint-action PG proof does not depend on additivity.

### 2.6 Theoretical limits to respect

- No update to LLM parameters $\theta$.
- A frozen LLM without trainable outer parameters is LLM-driven evolutionary search, **not** Policy Gradient; $\phi$ must be explicit trainable parameters.
- Convergence is to a stationary point; no per-round improvement guarantee.
- Additivity must be verified, not assumed.

## 3. Engineering design

### 3.1 Three pi packages

```
packages/meta-plugin        -> @acl27/pi-harness-meta (all harness-learning infrastructure except strategy)
packages/strategy-ppo       -> @acl27/pi-harness-strategy-ppo (Plugin-PPO)
packages/strategy-grpo      -> @acl27/pi-harness-strategy-grpo (Plugin-GRPO)
```

- `meta-plugin` contains: plugin catalog & capability registry, harness profile, CREATE/DELETE/UPGRADE executor, isolated evaluation runner, task/scorer adapters, reward-plugin synthesis, trace/run store, budget control, router/domain plugin selection, tools/commands.
- Each `strategy plugin` is installed **separately** and is required for evolution. Without it, meta plugin can evaluate/status but cannot evolve.
- Strategy plugins register themselves into a process-global registry (`Symbol.for("acl27.harness.strategyRegistry")`) when loaded by pi; meta plugin calls the registered provider. CLI can also import a strategy plugin module explicitly.
- **φ is an artifact inside the strategy plugin**: each strategy package owns `artifacts/policy.json` (overridable via `PI_HARNESS_POLICY_DIR` / `--policy-dir` for tests). Training updates the artifact; meta plugin snapshots it into run traces.

### 3.2 Meta plugin capability registry

Meta plugin knows every candidate plugin's metadata (from catalog/package manifests):

- `id`, `role` (`shared` | `domain`), `domains`, `capabilities`, versions, description, source package path.
- Domain router activation: shared plugins always apply; domain plugins apply when task domain matches.
- A harness profile is a map `pluginId -> active version`; plugin absence = inactive.

### 3.3 Evolution action semantics

Each round performs a joint action over **all domains** simultaneously:

- select subset $S_t$ of candidate plugins with $1\le |S_t|<n$;
- per selected plugin choose a real operation: CREATE (inactive → active version), DELETE (active → absent), UPGRADE (active version → another version);
- operations across shared and domain plugins can be mixed in one action.

The strategy plugin's policy factorizes as $q_\phi(S_t\mid X_t)\prod p_\phi(\text{op}_{i,t}\mid X_t,S_t)$: subset size $m$ sampled from categorical over $1..n-1$, subset sampled without replacement via Plackett-Luce, operation sampled per selected plugin from linear softmax logits over state features.

### 3.4 Two self-developed algorithms (PPO/GRPO narrative)

These are **Plugin-PPO** and **Plugin-GRPO** — custom algorithms following the PPO/GRPO narrative under the `refer.md` outer MDP, not LLM RL.

- **Plugin-PPO**:
  - linear-factorized stochastic policy over joint plugin operations;
  - old-policy log-prob snapshot; clipped ratio surrogate;
  - critic linear value function over state features;
  - rollout batch of transitions (state, action, old logProb, value, reward);
  - returns-to-go / advantage; clipped PPO objective; multiple epochs; L2/entropy control.
- **Plugin-GRPO**:
  - at each state sample $G$ candidate joint actions (default 4) from the policy;
  - evaluate each candidate harness on the same rotated small batch;
  - group-relative advantage $\hat A_i=(r_i-\text{mean})/(\text{std}+\epsilon)$;
  - no critic; update policy with group-relative clipped policy objective.

### 3.5 Evaluation protocol

- **Rounds operate on all 4 domains**.
- Each round evaluates candidates on a **fixed small batch per domain**, rotating over the dev tasks.
- Benchmark native reward is preferred. If no native scorer exists, meta plugin synthesizes a reward/scoring plugin package from task spec/templates (and validates it if validation pairs exist) before evaluation; reward plugins run outside the solver agent.
- Reward = task score (0..1 avg) minus small operation cost penalty.
- 10h wall-clock budget; all costs logged (eval calls, tokens if reported, install/validation time, round time).
- Final harness is evaluated on locked test tasks across all 4 domains.

### 3.6 Backends

- `mock`: deterministic local backend using fixture catalog `mock` effects (base + plugin/version weights + domain/synergy terms + deterministic task noise). Used for smoke tests, algorithm debugging, and end-to-end TUI/CLI demos without model cost.
- `pi`: real evaluation backend. Spawns `pi --mode rpc --no-extensions` with selected plugin package extensions loaded via `-e` in an isolated workspace, sends the task prompt, collects the final assistant text and usage, then scores it with the task scorer/command/reward plugin. The user's pi model configuration is inherited; `PI_HARNESS_MODEL` can override.

## 4. Recommended real benchmarks

- **Coding**: SWE-bench Verified stratified subset (50 tasks, FAIL_TO_PASS tests) or Aider Polyglot / local repo tasks.
- **Robot**: ALFWorld (text embodied, deterministic success); later LIBERO/ManiSkill for more robotics realism.
- **3D**: BlenderWorld (Xiaotong); automated Blender scene validation / reward plugin if no native scorer.
- **Math**: MATH-500 + AIME 2024/2025 held-out (exact/numeric/symbolic verification).

The repository ships a small four-domain `benchmarks/` sample with dev/test tasks and scoring specs so the full loop runs offline; real benchmark adapters plug into the same task/scorer contract.

## 5. Repository layout

```
packages/meta-plugin/
  src/                    # core engine, catalog, profile, backends, scorer, evolution, CLI, pi extension
  fixtures/catalog.json   # default fixture plugin catalog
  fixtures/plugins/...    # fixture pi packages (shared/domain, multiple versions)
packages/strategy-ppo/    # Plugin-PPO strategy pi package + artifacts/
packages/strategy-grpo/   # Plugin-GRPO strategy pi package + artifacts/
benchmarks/{coding,robot,3d,math}/{dev,test}.json
tui/tui.mjs               # zero-dependency live terminal dashboard + --once/--json
docs/                     # understanding, protocol, benchmarks, roadmap
test/                     # light node:test suite
scripts/setup.sh          # nvm + Node + workspace deps + pi CLI + meta plugin registration
```

## 6. Milestones and current implementation mapping

- **M0 protocol freeze** → `docs/PLUGIN_PROTOCOL.md`, plugin metadata conventions, profile/action/reward schema.
- **M1 meta core** → catalog/capability registry, profile manager, create/delete/upgrade, mock/pi backends, task/scorer/reward-plugin synthesis, trace store, budget, CLI, pi tools/commands.
- **M2 strategy protocol** → global strategy registry, provider interface, missing-strategy errors, policy artifact persistence.
- **M3 Plugin-PPO** → `packages/strategy-ppo`.
- **M4 Plugin-GRPO** → `packages/strategy-grpo`.
- **M5 four-domain eval + 10h protocol** → benchmark tasks/scorers, batched rotation, locked test evaluation, run summaries.
- **M6 final harness / TUI / docs** → final harness profile export, live TUI dashboard, bilingual README, setup script, tests.

## 7. Quick operational notes

- Users install `meta-plugin` + **one** strategy plugin (both are required).
- `npm run harness -- evolve --strategy ppo --backend mock --rounds 20` runs offline evolution.
- `npm run harness -- evolve --strategy grpo --backend pi --hours 10` targets the real pi environment.
- `npm run tui -- --workspace .` shows the live harness/evolution dashboard.
- `.env` is loaded with precedence: real env > workspace `.env` > repo `.env`; never commit `.env`.
