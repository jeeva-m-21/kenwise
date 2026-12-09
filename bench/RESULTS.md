# Benchmark results

## Round 3 (current): 2026-12-10

135 agent runs, $0.59, same setup as round 2 below (model, fixture, agent loop, grading), 3 runs per task instead of 4, and without the two sessions. Two changes since round 2, both in the version measured here:

- **The map shows what is inside folders without a note.** Where `get_map` used to print `team/ [not described]`, it now prints the file count and the first few file names (`team/ [not described] 25 files: assert-team-manager, create-team-email-verification, create-team, …`).
- **Better file ranking in `find_for_task`.** A file has to match several of the task's words, not one rare word; `implement` matches `implementation`; `tRPC` stays one word; words in a file's body break ties. On the 7 file questions plus 8 held-out questions written before tuning, the right file is ranked first in 8 of 15 cases (5 before) and is in the top 5 in 10 (9 before). The remaining misses are wording gaps ("finished signing" for `document-completed`) that a name-based index can't close.

Conditions: `baseline` and `kenwise-routed` as in round 2, plus `kenwise-files`, whose instruction sends agents to `find_for_task` first for specific files.

| Condition | Runs | Correct | Uncached input | All input | Output | Turns |
|---|---:|---:|---:|---:|---:|---:|
| baseline | 51 | 50 | 10,925 | 65,216 | 2,300 | 7.4 |
| kenwise-routed | 51 | 51 | 7,129 | 37,308 | 1,068 | 5.5 |
| kenwise-files | 33 | 32 | 5,072 | 25,383 | 686 | 4.7 |

`kenwise-files` ran only the 11 lookups, so its row is not comparable with the others.

Cost relative to baseline, with a 95% bootstrap interval resampling tasks (the same method as round 2):

| | kenwise-routed (default) | kenwise-files |
|---|---|---|
| 11 lookups | 0.67 (0.50 to 1.12) | 0.58 (0.35 to 1.21) |
| 6 orientation questions | **0.49 (0.39 to 0.74)** | – |
| All 17 tasks | **0.57 (0.46 to 0.78)** | – |

Tool calls per orientation question: baseline 53.2 (`list_dir` 36.6, `read_file` 12.6, `glob`+`grep` 4.1); kenwise-routed 15.3 (`list_dir` 6.6, `read_file` 4.9, `glob`+`grep` 1.8, Kenwise 1.9). Median wall time per orientation question: 13.6 s without Kenwise, 12.1 s with it; per lookup 4.6 s and 4.8 s.

| Task | Kind | baseline | kenwise-routed | kenwise-files |
|---|---|---:|---:|---:|
| `gcloud-signing` | lookup | $0.0024 (3/3) | $0.0021 (3/3) | $0.0030 (3/3) |
| `webhook-call` | lookup | $0.0191 (2/3) | $0.0096 (3/3) | $0.0051 (3/3) |
| `completed-email` | lookup | $0.0024 (3/3) | $0.0023 (3/3) | $0.0011 (3/3) |
| `api-v1-impl` | lookup | $0.0014 (3/3) | $0.0013 (3/3) | $0.0005 (3/3) |
| `create-team-trpc` | lookup | $0.0013 (3/3) | $0.0012 (3/3) | $0.0005 (3/3) |
| `rate-limit-mw` | lookup | $0.0091 (3/3) | $0.0029 (3/3) | $0.0027 (2/3) |
| `translations-folder` | lookup | $0.0006 (3/3) | $0.0007 (3/3) | $0.0007 (3/3) |
| `job-providers` | lookup | $0.0032 (3/3) | $0.0013 (3/3) | $0.0011 (3/3) |
| `audit-pdf-page` | lookup | $0.0042 (3/3) | $0.0064 (3/3) | $0.0075 (3/3) |
| `signer-pages` | lookup | $0.0009 (3/3) | $0.0017 (3/3) | $0.0021 (3/3) |
| `e2e-editor` | lookup | $0.0022 (3/3) | $0.0019 (3/3) | $0.0026 (3/3) |
| `where-things-live` | orientation | $0.0048 (3/3) | $0.0020 (3/3) | – |
| `overview-packages` | orientation | $0.0217 (3/3) | $0.0084 (3/3) | – |
| `auth-areas` | orientation | $0.0053 (3/3) | $0.0043 (3/3) | – |
| `trpc-routers` | orientation | $0.0028 (3/3) | $0.0019 (3/3) | – |
| `lib-layout` | orientation | $0.0190 (3/3) | $0.0069 (3/3) | – |
| `request-path` | orientation | $0.0078 (3/3) | $0.0063 (3/3) | – |

Reading it:

- **Orientation halves in cost.** Round 2 cut it by 31%; showing file names for folders without a note takes it to 51%. Agents no longer list each of those folders to see what is inside.
- **Lookups are probably cheaper, not proven.** The interval includes no change. Much of the average comes from `webhook-call` and `rate-limit-mw`, where the agent without Kenwise searched for a long time in some runs; the baseline's mean lookup cost was $0.0043 this round against $0.0026 in round 2. Without `webhook-call`, both Kenwise conditions are at 0.79.
- **Sending lookups to `find_for_task` first is not clearly better** than the default instruction (grep first, with `find_for_task` available), so the default stays.

## Round 2: 2026-12-09

The round 2 results are from a run on 2026-12-09 with [`fw.mjs`](fw.mjs): 228 agent runs, $1.27. The method is in [`README.md`](README.md). An earlier, smaller round (169 runs, $0.77) is kept under [History](#history); it measured `kenwise@0.1.0` and the first rework.

### Setup

- **Model:** DeepSeek V4.1 Flash on Fireworks, temperature 0. Prices per 1M tokens: $0.30 input, $0.006 cached input, $1.20 output.
- **Agent loop:** `fw.mjs`, at most 25 turns per question. Tools in every condition: `list_dir`, `glob`, `grep` and `read_file`, each result capped at 12,000 characters. The system prompt carries the fixture's own `AGENTS.md`.
- **Fixture:** documenso at `bcd8407` (3,269 files), with 105 folder notes written once by an agent and frozen. Every run gets a fresh copy.
- **Tasks:** 19 in total, 4 runs each per condition.
  - 11 lookups ("which file sends the webhook request?"), graded by the path on the `ANSWER:` line.
  - 6 orientation questions ("what is each package for?", "how is `packages/lib` organized?"), graded by required paths in the answer.
  - 2 sessions of 6 mixed questions asked one after another in the same conversation. A session is correct only when all 6 answers are.

| Condition | What the agent gets on top of the file tools |
|---|---|
| `baseline` | nothing |
| `kenwise-routed` | Kenwise's 4 tools. The appended instruction sends it to the map for orientation questions and to plain search for specific files. This is the default setup. |
| `kenwise-preload` | the same, plus the compact map in the MCP server instructions at session start (`kenwise mcp --preload-map`) |

### Summary

| Condition | Runs | Correct | Uncached input | All input | Output | Turns |
|---|---:|---:|---:|---:|---:|---:|
| baseline | 76 | 76 | 10,067 | 96,147 | 2,159 | 9.2 |
| kenwise-routed | 76 | 75 | 8,785 | 75,894 | 1,764 | 8.5 |
| kenwise-preload | 76 | 76 | 9,900 | 81,217 | 1,725 | 8.8 |

Token columns are means per run (a session counts as one run).

Cost relative to baseline: per-task mean costs summed over the tasks, with a 95% bootstrap interval resampling tasks.

| | kenwise-routed (default) | kenwise-preload |
|---|---|---|
| 11 lookups | 0.99 (0.86 to 1.18) | **1.30 (1.11 to 1.47)** |
| 6 orientation questions | **0.69 (0.60 to 0.77)** | 0.69 (0.44 to 1.00) |
| Session A (6 questions) | 1.01 | 0.96 |
| Session B (6 questions) | 0.81 | 0.68 |
| All 19 tasks | **0.84 (0.74 to 0.95)** | 0.89 (0.71 to 1.12) |

### Per task

Mean cost, with correct answers out of runs:

| Task | Kind | baseline | kenwise-routed | kenwise-preload |
|---|---|---:|---:|---:|
| `gcloud-signing` | lookup | $0.0022 (4/4) | $0.0024 (4/4) | $0.0019 (4/4) |
| `webhook-call` | lookup | $0.0083 (4/4) | $0.0064 (4/4) | $0.0123 (4/4) |
| `completed-email` | lookup | $0.0014 (4/4) | $0.0023 (4/4) | $0.0021 (4/4) |
| `api-v1-impl` | lookup | $0.0018 (4/4) | $0.0012 (4/4) | $0.0016 (4/4) |
| `rate-limit-mw` | lookup | $0.0024 (4/4) | $0.0028 (4/4) | $0.0038 (4/4) |
| `create-team-trpc` | lookup | $0.0006 (4/4) | $0.0008 (4/4) | $0.0017 (4/4) |
| `translations-folder` | lookup | $0.0006 (4/4) | $0.0007 (4/4) | $0.0012 (4/4) |
| `job-providers` | lookup | $0.0027 (4/4) | $0.0027 (4/4) | $0.0031 (4/4) |
| `signer-pages` | lookup | $0.0016 (4/4) | $0.0021 (4/4) | $0.0019 (4/4) |
| `audit-pdf-page` | lookup | $0.0055 (4/4) | $0.0056 (4/4) | $0.0064 (4/4) |
| `e2e-editor` | lookup | $0.0018 (4/4) | $0.0017 (4/4) | $0.0016 (4/4) |
| `overview-packages` | orientation | $0.0151 (4/4) | $0.0088 (3/4) | $0.0042 (4/4) |
| `where-things-live` | orientation | $0.0042 (4/4) | $0.0022 (4/4) | $0.0023 (4/4) |
| `auth-areas` | orientation | $0.0057 (4/4) | $0.0047 (4/4) | $0.0056 (4/4) |
| `trpc-routers` | orientation | $0.0026 (4/4) | $0.0018 (4/4) | $0.0033 (4/4) |
| `lib-layout` | orientation | $0.0148 (4/4) | $0.0113 (4/4) | $0.0115 (4/4) |
| `request-path` | orientation | $0.0069 (4/4) | $0.0051 (4/4) | $0.0073 (4/4) |
| `session-a` | session | $0.0225 (4/4) | $0.0227 (4/4) | $0.0215 (4/4) |
| `session-b` | session | $0.0156 (4/4) | $0.0127 (4/4) | $0.0106 (4/4) |

### Reading it

- **The default setup is 16% cheaper overall, and this time the interval excludes zero.** All of it comes from orientation: 31% cheaper. Agents list 19 folders instead of 30 and get through those questions in fewer turns. Lookups are at parity.
- **Preloading the map doesn't pay.** On lookups it costs 30% more: agents do the same greps and reads as without Kenwise, then call `get_map` again and reason over the map (68% more reasoning tokens). On orientation it saves no more than the tools alone. It's opt-in (`--preload-map`).
- **Sessions are mixed.** Session B (auth, API, tRPC, signing, request path, signer pages) was 19% cheaper by default and 32% with preload. Session A was even. Each session has only 4 runs per condition, so read these as hints.
- **File lists in `get_folder` and batching** are part of both Kenwise conditions here. The small tests before this run suggested `find_for_task`'s file search ranks the right file in its top 5 for only 3 of 7 file questions, so the default instruction still sends agents to grep for specific files.

### Limits

- One repository, one model. The notes were written in a single survey pass. Round 3 has the same limit, with 3 runs per task.
- 4 runs per task per condition; per-task numbers are noisy, sessions especially.
- Wall time is about the same: median 7.3 s per run for baseline and the default setup, 7.6 s with preload.

## History

The earlier round, with `kenwise@0.1.0`, before the file index, batching and preload:

### Setup

- **Model:** DeepSeek V4.1 Flash on Fireworks (`accounts/fireworks/models/deepseek-v4p1-flash`), temperature 0. Prices per 1M tokens: $0.30 input, $0.006 cached input, $1.20 output.
- **Agent loop:** `fw.mjs`, at most 25 turns. Tools in every condition: `list_dir`, `glob`, `grep` (ripgrep) and `read_file`. Every tool result is capped at 12,000 characters.
- **Project instructions:** the system prompt carries the fixture's own `AGENTS.md` in every condition. Kenwise conditions append one instruction and add the `kenwise mcp` tools, served by the real server over stdio.
- **Fixture:** documenso at `bcd8407`, with 105 folder notes written once by an agent and then frozen. Every run gets a fresh copy.
- **Grading:** 11 lookups are graded by the path on the `ANSWER:` line; 2 orientation questions by required paths in the answer.

| Condition | Kenwise build | Instruction appended to `AGENTS.md` |
|---|---|---|
| `baseline` | none | none |
| `kenwise-0.1.0` | npm `kenwise@0.1.0` (8 tools, JSON map) | "Before working in this repo, call the kenwise get_map tool." |
| `kenwise-new` | this commit (4 tools, compact map) | "Before searching files in this repo, always start by calling a kenwise tool…" |
| `kenwise-routed` | this commit | "For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first… To find a specific file or symbol, search directly." (now the recommended one) |

### Summary

| Condition | Runs | Correct | Mean cost | Uncached input | All input | Output | Turns | Kenwise calls |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | 52 | 52 | $0.00396 | 7,267 | 43,187 | 1,307 | 5.8 | 0 |
| kenwise-0.1.0 | 39 | 38 | $0.00576 | 11,473 | 76,394 | 1,606 | 7.1 | 3.0 |
| kenwise-new | 52 | 52 | $0.00345 | 6,638 | 41,488 | 1,043 | 6.8 | 3.3 |
| kenwise-routed | 26 | 26 | $0.00329 | 6,693 | 37,814 | 916 | 5.5 | 1.6 |

Token columns are means per run.

Cost relative to baseline: the ratio of the per-task mean costs summed over tasks, with a 95% bootstrap interval resampling tasks.

| Condition | All 13 tasks | 11 lookups | 2 orientation tasks |
|---|---|---|---|
| kenwise-0.1.0 | 1.45 (0.84 to 2.19) | 1.98 (1.59 to 2.36) | 0.60 |
| kenwise-new | 0.87 (0.65 to 1.25) | 1.12 (0.94 to 1.43) | 0.47 |
| kenwise-routed | 0.83 (0.63 to 1.23) | 1.05 (0.80 to 1.37) | 0.48 |

### Per task

Mean cost, with correct answers out of runs:

| Task | Kind | baseline | kenwise-0.1.0 | kenwise-new | kenwise-routed |
|---|---|---:|---:|---:|---:|
| `gcloud-signing` | lookup | $0.0022 (4/4) | $0.0040 (3/3) | $0.0015 (4/4) | $0.0031 (2/2) |
| `completed-email` | lookup | $0.0020 (4/4) | $0.0035 (3/3) | $0.0022 (4/4) | $0.0024 (2/2) |
| `api-v1-impl` | lookup | $0.0017 (4/4) | $0.0026 (3/3) | $0.0017 (4/4) | $0.0014 (2/2) |
| `rate-limit-mw` | lookup | $0.0025 (4/4) | $0.0045 (3/3) | $0.0038 (4/4) | $0.0032 (2/2) |
| `webhook-call` | lookup | $0.0098 (4/4) | $0.0238 (2/3) | $0.0078 (4/4) | $0.0060 (2/2) |
| `create-team-trpc` | lookup | $0.0008 (4/4) | $0.0024 (3/3) | $0.0015 (4/4) | $0.0014 (2/2) |
| `translations-folder` | lookup | $0.0005 (4/4) | $0.0019 (3/3) | $0.0016 (4/4) | $0.0008 (2/2) |
| `job-providers` | lookup | $0.0030 (4/4) | $0.0042 (3/3) | $0.0035 (4/4) | $0.0024 (2/2) |
| `signer-pages` | lookup | $0.0010 (4/4) | $0.0037 (3/3) | $0.0017 (4/4) | $0.0017 (2/2) |
| `audit-pdf-page` | lookup | $0.0064 (4/4) | $0.0088 (3/3) | $0.0078 (4/4) | $0.0091 (2/2) |
| `e2e-editor` | lookup | $0.0019 (4/4) | $0.0036 (3/3) | $0.0025 (4/4) | $0.0019 (2/2) |
| `where-things-live` | orientation | $0.0041 (4/4) | $0.0060 (3/3) | $0.0022 (4/4) | $0.0020 (2/2) |
| `overview-packages` | orientation | $0.0157 (4/4) | $0.0058 (3/3) | $0.0071 (4/4) | $0.0074 (2/2) |

### Reading it

- **0.1.0 really was a net cost.** It doubled the cost of lookups. Its 4,400-token map and 8 tool definitions rode along in every turn.
- **The current build pays for itself on orientation.** Answering "what is each package for?" without a map means listing folders and reading many `package.json` and README files: 11 turns on average. With the map it takes about 8 turns, with 45% fewer uncached input tokens and about half the cost.
- **Lookups are a wash.** Grep finds one file in a few calls. Telling the agent to always consult Kenwise first added turns (+12% cost). Routing it to the map only for orientation questions brought lookups back to roughly baseline (+5%, not significant) without losing the orientation savings.
- **Not shown:** savings across a whole working session. A map read once is reused for many later questions, while this benchmark starts every question in a fresh session.

### Limits

- One repository, one model, 13 tasks. The orientation result rests on 2 tasks.
- 2 to 4 runs per task per condition. None of the overall differences is statistically significant, and the lookup penalty of 0.1.0 is the only interval that excludes 1.
- The notes were written in one survey pass; real notes accumulate as agents work.

### Earlier runs that are not used

- **Claude Code (`run.mjs`), 2026-12-09:** baseline $0.028 vs `kenwise-0.1.0` $0.053 per task (3 repetitions). This agrees with the result above. The current build's 39 runs all hit the subscription's usage limit, so it has no Claude numbers.
- **`omp`/`pi` runs** previously quoted in the README (Documenso −4.9%, Focusly −55.6%): 1 run per task, no Kenwise tool calls recorded in the Kenwise condition, and `write` calls on read-only questions. The driver script isn't in the repo, so they can't be reproduced. Withdrawn.
