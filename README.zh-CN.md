<div align="center">

# ACL27-Harness-Learning

**面向 [pi](https://github.com/earendil-works/pi) coding agent 的模块化 Harness 进化框架。**

Harness 由一组 pi package 组合而成——shared plugin、domain plugin 与 meta plugin。进化过程跨 coding、robot、3D（Blender）、math 四个 domain 搜索插件组合，并由可插拔的 PPO 风格 / GRPO 风格外层策略驱动。

![Node](https://img.shields.io/badge/node-%E2%89%A522.19-339933?logo=node.js&logoColor=white)
![pi packages](https://img.shields.io/badge/pi%20packages-meta%20%2B%20strategies-8b5cf6)
![runtime deps](https://img.shields.io/badge/runtime%20deps-0-0ea5e9)
![tests](https://img.shields.io/badge/tests-15%20passing-22c55e)
![license](https://img.shields.io/badge/license-MIT-blue)

[English](README.md) | 简体中文

</div>

---

## 为什么做 Harness Learning？

以往 agent 工作通常固定模型、手工调 prompt。这里**冻结模型权重 θ**，学习的是 **harness H**：安装哪些 pi 插件、用哪个版本、如何组合。插件是细粒度、可复用的 pi 第三方包；harness 则是路由到某个任务上的插件集合。

- **模块化插件 = pi package** — 每个候选插件 `s_i = (z_i, c_i)` 都是可安装的 pi 包，带 `pi.harness` 元数据（角色、适用 domain、能力、版本）。
- **Harness = shared + domain + meta** — shared 插件服务所有 domain，domain 插件只对匹配 domain 生效，meta 插件负责除进化策略之外的全部编排。
- **策略插件独立安装** — meta 插件与一个策略插件（Plugin-PPO 或 Plugin-GRPO）缺一不可；策略参数 φ 作为 JSON artifact 存放于策略插件包内部。
- **跨 domain 联合演化** — 每轮采样一个联合插件动作（对插件真子集执行 CREATE / DELETE / UPGRADE），并在所有四个 domain 的固定轮换 dev batch 上评测。
- **两套自研外层策略** — 借鉴 PPO / GRPO 的叙事（clip、critic / baseline、group 相对优势），但作用于插件组合动作，不是 LLM token 或真实 LLM RL。
- **Benchmark 自带奖励优先** — 任务优先使用自带评分；若任务缺少评分机制，meta 插件会现场合成并校验一个 reward scoring 插件。
- **真实 pi 或离线 mock** — 确定性 mock backend 用于快速冒烟；真实 `pi --mode rpc` backend 会加载所选插件扩展执行任务。

## 架构

```text
┌────────────────────────────── pi workspace ──────────────────────────────┐
│  task prompt + task workspace                                            │
│       │                                                                  │
│       ▼                                                                  │
│  meta plugin  @acl27/pi-harness-meta          （单独安装）                │
│   ├─ catalog / 能力注册表                                                 │
│   ├─ harness profile + 联合动作执行器（CREATE/DELETE/UPGRADE）            │
│   ├─ domain router → shared 插件 + 匹配的 domain 插件                     │
│   ├─ 评测器（mock | pi RPC）+ 轮换 dev batch                              │
│   ├─ 任务、原生评分、reward 插件合成与校验                                │
│   ├─ trace/state 存储、final-harness 导出、CLI、TUI、pi tools             │
│   └─ strategy registry 查找 ────────────────┐                            │
│                                              │ 必须加载其中一个           │
│  strategy plugin（二选一）                    ▼                           │
│   ├─ @acl27/pi-harness-strategy-ppo   （Plugin-PPO：critic + clip）       │
│   └─ @acl27/pi-harness-strategy-grpo  （Plugin-GRPO：group 相对优势）     │
│        └─ φ = artifacts/policy.json（位于策略包内部）                     │
└──────────────────────────────────────────────────────────────────────────┘
```

meta 插件不含任何进化算法，策略插件也不含注册表、评测或路由逻辑。若未加载策略插件，`harness_evolve` 会明确报错。

## 环境要求

- **Node.js ≥ 22.19**（`.nvmrc` 锁定 Node 22）
- **pi CLI**（`@earendil-works/pi-coding-agent`；`scripts/setup.sh` 会在缺失时自动安装）
- 可选：真实 pi 评测所需的 DeepSeek / OpenAI 兼容 API key

## 安装

### 一键安装（可 clone 到任意目录）

```bash
git clone <this repo> harness-learning
cd harness-learning
bash scripts/setup.sh
```

`scripts/setup.sh` 会自动安装 nvm（如缺失）、启用 Node 22、安装 workspace 依赖、安装 `pi` CLI（如缺失），并通过 `pi install` 注册 meta 插件。

策略插件需要单独安装：

```bash
pi install "$PWD/packages/strategy-ppo"     # 或
pi install "$PWD/packages/strategy-grpo"
```

也可以让 setup 一并注册：`bash scripts/setup.sh --with-strategies`；加 `--no-register` 则跳过 pi 注册。

### 手动安装

```bash
nvm use                          # Node >= 22.19
npm install --ignore-scripts
pi install packages/meta-plugin
pi install packages/strategy-ppo # 必须配对安装
```

### 环境变量

将 `.env.example` 复制为仓库根目录或 pi workspace 根目录下的 `.env`：

```bash
cp .env.example .env
```

优先级：真实进程环境变量 > workspace `.env` > 仓库根 `.env` > package 根 `.env`。`.env` 已被 gitignore，请勿提交密钥。

## 快速开始

### 1. 查看插件与策略

```bash
npm run harness -- status
npm run harness -- plugins
npm run harness -- strategies
```

### 2. 跑一次离线 mock 进化

```bash
npm run harness -- evolve --strategy ppo  --backend mock --rounds 20
npm run harness -- evolve --strategy grpo --backend mock --rounds 20
```

mock backend 确定、无需 API key，能完整跑通：裸 pi baseline、四 domain 轮换 dev batch、联合插件动作、策略更新、锁定 test 集评测与最终 harness 导出。

### 3. 用真实 pi 执行进化

```bash
# 先在 .env 中配置 DEEPSEEK_API_KEY / OPENAI_API_KEY
npm run harness -- evolve --strategy ppo --backend pi \
  --rounds 100 --hours 10 --batch-size 4 --model deepseek/deepseek-flash
```

每个任务都会启动全新的 `pi --mode rpc` 会话，并加载候选 profile 路由到的插件扩展（`-e <plugin extension>`）。内置 fixture 插件通过 pi 的 `before_agent_start` 注入 domain 提示，因此不同插件组合会实际改变 agent 行为与 token 开销。

### 4. 显式评测某个 harness

```bash
npm run harness -- evaluate --split test --backend mock
npm run harness -- evaluate --split dev  --backend pi --profile .pi/harness/final-harness.json
```

### 5. TUI 仪表盘

```bash
npm run tui -- --workspace .          # 交互模式
npm run tui -- --workspace . --once   # 人类可读快照
npm run tui -- --workspace . --json   # JSON 快照
```

零依赖 TUI 展示预算/轮次状态、当前 profile 与能力目录、分 domain 历史，并在 `state.json` 变化时自动刷新。按键：`r` 刷新，`q` / `Ctrl+C` / `Ctrl+D` 退出。参数：`--workspace`、`--state-dir`、`--catalog`、`--poll <ms>`、`--once`、`--json`；支持 `NO_COLOR`。

### 6. 在 pi 中使用

安装 meta 插件与一个策略插件后（或显式加载）：

```bash
pi -e packages/meta-plugin/src/index.ts -e packages/strategy-ppo/src/index.ts
```

| Tool / 命令 | 作用 |
|---|---|
| `harness_status` | 查看 workspace、catalog、已加载策略、最近 run 分数与最终 profile |
| `harness_plugins` | 列出候选插件的角色、domain、能力、版本与激活版本 |
| `harness_evolve` | 使用单独安装的策略插件运行进化（`strategy`、`rounds`、`budget_hours`、`backend`、`batch_size`、`group_size`、`seed`、`reset_policy`） |
| `harness_evaluate` | 评测当前最终 profile 或裸 pi baseline（`split`、`backend`、`empty`） |
| `/harness` | 在 pi UI 中打印状态摘要 |
| `/harness-ppo`、`/harness-grpo` | 策略插件命令：显示 policy artifact 状态与更新次数 |

未加载策略插件时，`harness_status` 会显示 `(none — install a strategy plugin separately)`，`harness_evolve` 会返回明确错误。

## 单轮演化流程

```text
                     ┌─ baseline：空 profile（裸 pi）在第 0 轮 dev batch 上评测
开始 ──► 评测 ───────┤
                     └─ 策略插件采样的候选 profile
                               │
                               ▼
         联合动作：在子集 S 上执行 CREATE / DELETE / UPGRADE
         （1 ≤ |S| < n，跨全部 domain 生效）
                               │
                               ▼
         在所有 domain 的固定轮换 dev batch 上评测
         reward = overall score − costPenalty × |operations|
                               │
                               ▼
         策略插件更新 φ，并持久化 artifacts/policy.json
                               │
                               ▼
         重复直到轮次上限或 10h 墙钟预算耗尽
                               │
                               ▼
   锁定 test split 评测 → final-harness.json + summary.json
```

- **每轮覆盖全部 domain**：coding、robot、3d、math。
- **轮换 dev batch**：按 domain 与轮次确定性选取，固定小批量随时间轮换。
- **动作约束**：修改子集非空；当候选插件数大于 1 时必须是真子集（`1 ≤ m < n`）；重复操作和非法版本迁移会被拒绝。
- **最终导出**：`<stateDir>/final-harness.json` 与 `<runDir>/final-harness.json` 包含最终 profile、分 domain test 分数和 run 元数据。

### 两个策略插件

| | Plugin-PPO | Plugin-GRPO |
|---|---|---|
| 策略 | 因子化 categorical：子集选择、逐插件操作、版本选择 | 同样的因子化策略 |
| 学习信号 | 带 critic baseline 与 GAE 风格 return 的 clipped surrogate | group 相对优势，无 critic |
| 采样 | 每轮一个 rollout，缓冲满后更新 | 同一 dev batch 上采 G 个候选，最优候选推进 profile |
| Artifact | `{ algorithm: "ppo", featureDim: 8, sel, op, m, critic, updates, ... }` | `{ algorithm: "grpo", featureDim: 8, sel, op, m, updates, ... }` |
| Provider 接口 | `sampleActions`、`updateBatch`、`loadPolicy`、`savePolicy` | `sampleActions`、`updateGroup`、`loadPolicy`、`savePolicy` |

两者都是对 profile / 动作 / 状态手工特征做线性-softmax 的外层策略，不训练 LLM。Policy artifact 位于策略插件包内（`packages/strategy-<id>/artifacts/policy.json`），可用 `--policy-dir` 或 `PI_HARNESS_POLICY_DIR` 覆盖；`--reset-policy` 从零开始。

## 插件与 Catalog

候选插件由 catalog JSON 描述（默认 `packages/meta-plugin/fixtures/catalog.json`），指向真实的 pi package 目录。每个包带有 `pi.harness` 元数据：

```json
{
  "name": "@fixture/shared-verifier-v1",
  "version": "1.0.0",
  "pi": {
    "extensions": ["./src/index.ts"],
    "harness": {
      "id": "shared-verifier",
      "role": "shared",
      "domains": ["coding", "robot", "3d", "math"],
      "capabilities": ["verification", "self-check"],
      "description": "Cross-domain answer verification and self-check"
    }
  }
}
```

内置 fixture catalog 包含 **11 个插件 id / 16 个 pi package**，覆盖 `shared`、`coding`、`robot`、`3d`、`math`，并含 `1.0.0` → `1.1.0` 的升级路径。meta 插件维护所有插件的能力视图，供任务路由与策略特征使用。

完整 catalog / profile / 动作 / 策略 / reward 插件 schema 见 [docs/PLUGIN_PROTOCOL.md](docs/PLUGIN_PROTOCOL.md)。

### Reward 插件

任务可声明原生 `scoring`（`exact`、`contains`、`regex`、`numeric`、`command`）或引用 `reward-plugin`。若任务没有可用评分器（缺少 `scoring`，或 `reward-plugin` 对应包尚不存在），meta 插件会在 `<stateDir>/reward-plugins/<pluginId>/` 现场合成一个 pi package：

```text
reward-plugins/reward-<domain>-<hash>/
├── package.json        # pi.harness role: "scorer"
└── src/index.ts        # export function score(task, output): number
```

合成后的评分器会先对任务的 `validation` 示例（`shouldPass` / `expectedScore`）校验，失败则报错。

## Benchmarks

仓库在 `benchmarks/<domain>/{dev,test}.json` 内置了 coding、robot、3d、math 四域的轻量冒烟任务（每域 6 dev + 4 test，带原生 exact/contains/numeric 评分），保证完整流程开箱即跑。

真实研究实验建议按 [docs/BENCHMARKS.md](docs/BENCHMARKS.md) 替换为推荐基准（coding: SWE-bench Verified / Aider；robot: ALFWorld / ManiSkill；3d: BlenderWorld；math: MATH-500 / AIME），或通过 `--benchmarks` 指向你自己的同 schema 任务目录。

## CLI 参考

```bash
npm run harness -- <command> [options]
```

| 命令 | 说明 |
|---|---|
| `evolve` | 使用策略插件运行进化（`ppo`、`grpo` 或路径） |
| `evaluate` | 在 dev 或 test 任务上评测最终/指定 harness |
| `plugins` | 列出 catalog 插件、版本与能力 |
| `strategies` | 查看可用策略插件包 |
| `status` | 查看 workspace 中保存的状态 |
| `help` | 打印帮助 |

通用参数：`--workspace <dir>`、`--catalog <file>`、`--benchmarks <dir>`、`--state-dir <dir>`、`--backend <mock|pi>`、`--model <pattern>`、`--policy-dir <dir>`、`--domains <a,b,c>`、`--parallel <n>`、`--task-timeout-ms <n>`、`--pi-bin <path>`。

`evolve` 参数：`--strategy <ppo|grpo|path>`、`--rounds <n>`、`--hours <n>`、`--batch-size <n>`、`--group-size <n>`、`--ppo-batch <n>`、`--seed <n>`、`--cost-penalty <n>`、`--reset-policy`、`--no-test`。

`evaluate` 参数：`--split <dev|test>`、`--profile <file>`。

## 配置项

| 环境变量 | 默认值 | 含义 |
|---|---|---|
| `PI_HARNESS_DIR` | `<workspace>/.pi/harness` | 状态、trace、reward 插件、最终 harness |
| `PI_HARNESS_BACKEND` | `mock` | `mock` 或 `pi` |
| `PI_HARNESS_BUDGET_HOURS` | `10` | 训练墙钟预算 |
| `PI_HARNESS_STRATEGY` | `ppo` | 默认策略 id |
| `PI_HARNESS_CATALOG` | 内置 fixtures | 候选插件 catalog 路径 |
| `PI_HARNESS_BENCHMARKS_DIR` | `<workspace>/benchmarks` 或内置 | 含 `<domain>/dev.json`、`test.json` 的基准根目录 |
| `PI_HARNESS_BATCH_SIZE` | `4` | 每 domain 每轮 dev batch 大小 |
| `PI_HARNESS_GROUP_SIZE` | `4` | GRPO group 大小 |
| `PI_HARNESS_PPO_BATCH` | `4` | PPO 更新前 rollout 缓冲大小 |
| `PI_HARNESS_MAX_ROUNDS` | `20` | 最大轮次 |
| `PI_HARNESS_SEED` | `42` | 选择/采样随机种子 |
| `PI_HARNESS_COST_PENALTY` | `0.002` | 每个插件操作的 reward 惩罚 |
| `PI_HARNESS_PARALLEL` | `4` | 并行评测 worker 数 |
| `PI_HARNESS_POLICY_DIR` | 策略 `artifacts/` | 覆盖 policy artifact 目录 |
| `PI_HARNESS_MODEL` | 配置了 `DEEPSEEK_API_KEY` 时默认 `deepseek/deepseek-flash` | 真实 backend 传给 pi 的模型 |
| `PI_HARNESS_PI_BIN` | `pi` | pi 可执行文件 |
| `PI_HARNESS_TASK_TIMEOUT_MS` | `180000` | 单任务 pi 超时 |

## 数据目录

```text
<workspace>/.pi/harness/
├── state.json                   # 最近 run 状态/profile/历史，供 TUI 与 status 使用
├── final-harness.json           # 导出的最终 harness profile + test 摘要
├── reward-plugins/              # 合成出的 reward pi package
├── runs/<timestamp>-<strategy>/
│   ├── manifest.json
│   ├── events.jsonl             # run_start、baseline、round、policy_update、run_end...
│   ├── summary.json
│   ├── policy-snapshots/        # 每次策略更新后的 policy artifact 快照
│   └── final-harness.json
└── ...
```

策略 policy artifact 归策略插件自身所有：

```text
packages/strategy-ppo/artifacts/policy.json
packages/strategy-grpo/artifacts/policy.json
```

## 测试与开发

```bash
npm test            # 15 个测试：环境变量、catalog/profile、任务/reward、策略、进化、TUI
npm run typecheck   # tsc --noEmit
```

项目仅使用 Node 内置测试运行器与 TypeScript 开发工具，无需构建步骤；pi 通过 jiti 直接加载 TypeScript 源码。

## 文档

- [docs/UNDERSTANDING.md](docs/UNDERSTANDING.md) — Harness Learning 理论、贡献、架构与设计决策
- [docs/PLUGIN_PROTOCOL.md](docs/PLUGIN_PROTOCOL.md) — 插件元数据、catalog、profile、联合动作、评分/reward 插件、策略契约
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md) — 推荐真实基准、任务 schema、mock backend 说明
- [docs/ROADMAP.md](docs/ROADMAP.md) — 里程碑与后续研究实验
- [docs/RELATED_WORK.md](docs/RELATED_WORK.md) — HarnessTTT 与美团 PluginRSI 的方法、结果及对本项目的设计启示
- [docs/BENCHMARK_STUDY.md](docs/BENCHMARK_STUDY.md) — HarnessTTT 与 PluginRSI 的 benchmark 任务集、切分、评分与预算

`.env` 优先级、setup 脚本、交互式 TUI 约定与双语文档版式参考了同目录下的 `ACL27-Block-Context` 与 `ACL27-Hierarchy-Session`。

## License

MIT
