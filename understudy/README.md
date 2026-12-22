# Understudy

A model that learns to answer like its owner: chat, code, and replies to
messages, trained on the owner's own approvals and edits. One process on
magenta holds the base model once, serves it over an OpenAI-compatible
API, and trains the next LoRA adapter against the same weights in the
gaps between requests. A candidate replaces the served adapter only
after it passes a gate.

The model is `Qwen/Qwen4-35B-A3B`, quantized to 4 bits for MLX (see
Qwen4 below). `Qwen/Qwen3.5-4B` appears only as the small model for fast
tests and in the original llama.cpp round trip.

## Serve

```sh
uv sync
export PYTHONPATH=src
uv run python -m understudy.cli serve --model <mlx or hf model dir> --model-id twin
```

- `POST /v1/chat/completions`: streaming and non-streaming, OpenAI
  shape. Reasoning comes back in `reasoning_content`, the answer in
  `content`. `reasoning_effort: "none"` or
  `chat_template_kwargs.enable_thinking: false` turns thinking off.
  `reasoning_effort` maps onto the efforts the chat template knows
  (Qwen4: `low`, `high`, `xhigh`, off).
- Tools: `tools` with `tool_choice` `auto` (the default), `none` or
  `required`. `required` starts the reply inside a tool call, so it needs
  thinking turned off and answers 400 with it on.
  Calls come back as OpenAI `tool_calls`, streamed one complete call
  per chunk, with `finish_reason: "tool_calls"`; arguments are converted
  to the types the tool's JSON schema declares. A call the model writes
  but that does not parse is returned as plain text. Assistant
  `tool_calls`, `tool` results and `reasoning_content` in the history go
  back through the chat template. A model whose template has no tool
  format answers 400, and so do a named tool,
  logprobs and `n > 1`.
- `GET /v1/models`, `GET /health`.
- Binds to `127.0.0.1` by default. Any other host needs
  `--api-key-file`; the Mesh-LLM `openai-endpoint` plugin sends no key,
  so on magenta the server stays on loopback and the mesh is the
  only way in.
- One worker thread owns the model. Requests run one at a time in
  arrival order; a full queue (`--max-waiting`) answers 429. Training
  takes one step only when no request is waiting, so chat stays up while
  a run is in progress.

### Prompt cache

An agent sends the whole conversation every turn, so without a cache
each turn reads everything again. After each reply the server keeps the
model state for the prompt plus everything it generated, keyed by
tokens, and the next request starts from the longest kept prefix of its
own prompt. `usage.prompt_tokens_details.cached_tokens` says how much
was reused.

- The served adapter owns the cache: a promotion or rollback empties it,
  and training does not touch it.
- DeltaNet layers keep a running state that cannot be cut back to an
  earlier token, so only an exact prefix is reused. When a client sends
  the previous reply back differently from how it was generated (most
  OpenAI clients drop `reasoning_content`), the kept reply no longer
  matches. So when a prompt brings more than 512 new tokens, the state at
  the end of the prompt is kept as well, and such a client re-reads at
  most one turn plus 512 tokens, never the whole conversation.
- `--cache-gb` caps it (8 by default), least recently used first, at
  most 64 entries.

## Train

`ctl` talks to the running server over a Unix socket in the state folder
(mode 0600 in a 0700 folder):

```sh
uv run python -m understudy.cli ctl train --data path/to/day --iters 200
uv run python -m understudy.cli ctl status
uv run python -m understudy.cli ctl cancel
uv run python -m understudy.cli ctl rollback
```

A data folder holds JSON Lines files:

- `train.jsonl` and `valid.jsonl`: what to learn. A row is
  `{"messages": [...]}` ending in the assistant turn to learn,
  `{"prompt": ..., "completion": ...}`, or `{"text": ...}`. Only the last
  assistant turn carries loss; the prompt is rendered with the model's
  chat template and checked to be a token prefix of the full chat.
  Messages take the same shape as the API's, so an agent session
  trains as it was served: a row may carry `tools`, assistant
  `tool_calls` and `tool` results, and a last turn that calls a tool
  trains the call.
- `general.jsonl`: held-out rows with a `kind` (`code`, `chat`, `prose`,
  ...), never trained on, used to measure what the adapter breaks.
- `replay.jsonl` (optional): the model's own answers to unrelated
  prompts, mixed into training so the adapter learns the new thing
  without forgetting everything else. They make up `--replay-share` of
  the training rows (0.4 by default), repeated or sampled with the run's
  seed to get there.

The gate, in `gate.py`: the candidate must beat the serving adapter's
validation loss by more than `--min-gain`, and on every kind in
`general.jsonl` its loss may rise at most `--max-drift` nats per token
(0.05) over the base model, or that kind's `--drift-budget`. A candidate that passes is saved, served and
recorded; one that fails is saved and recorded but not served.

A candidate that fails is first turned down. The gate tries it at full
strength, then at 75%, 50% and 25%, by scaling the adapter with no more
training, and serves the first strength that passes every check. If none
does, the full-strength adapter is saved with its own reasons. The
metrics record the `strength` and every one of the `trials`. Up to four
tries give a borderline adapter slightly more chances to pass than one.

On the synthetic harbor log, 8 of 12 runs on seven examples failed the
drift limit at full strength, and all 8 passed when turned down. The
average held-out loss of what would be served fell from 2.63 to 1.07
nats per token, against 3.29 for the base.

Drift is the loss on the base model's own answers, so it measures how
far an adapter moves the model, not whether the move is good. Code and
tool calls should not move. Everyday chat is where the owner's voice is
supposed to move it, so give that kind its own limit with
`--drift-budget chat=0.5` (repeatable; it overrides `--max-drift` for
that kind). Keep the chat kind all the same: collapse moves it by whole
nats per token. In the Qwen4 smoke the collapsed run raises chat and
prose the most. At 25% strength its code and tool calls pass while chat
is still up 0.22 and prose 0.44 nats, so a gate on code and tools alone
would have served it.
`rollback` walks back through the promotions to the base model.

State lives in `runs/state` by default: `adapters/<id>/` (safetensors
plus `meta.json`), a `current` pointer, and `log.jsonl` with every
training start, result, promotion and rollback.

### Crashes

Everything that is served is on disk first: adapter weights, `meta.json`
and the `current` pointer are written to a temporary name, flushed with
`F_FULLFSYNC`, and renamed into place, and each log line is flushed
before the call returns. A restart serves exactly what was served.

A run in progress writes a checkpoint to `training/` every
`--checkpoint-every` steps (25 by default), when training ends and the
evaluation starts, and when the server shuts down cleanly: the adapter,
Adam's moments, the step, the losses and a SHA-256 of the data folder.
`run.json` is written last and names the files it needs, so a crash
mid-write leaves the previous checkpoint whole. On start the server
resumes the run from there, with the batch order fast-forwarded to the
same step, and loses at most `--checkpoint-every` steps. It refuses to
resume, records `resume_failed` and keeps serving if the data folder
changed since, or if the run has stopped the process three times without
reaching a new checkpoint, so a run that crashes the server cannot keep
launchd restarting it. Finishing, cancelling or a failed step removes the
checkpoint.

Checked on the 4B: `kill -9` at step 21 of 40, restart, resumed at step
20, finished, passed the gate and was promoted. A checkpoint is 183 MB
(61 MB adapter, 122 MB optimizer state); only the newest is kept.

## Review loop

The owner reviews on the site; magenta does everything else. Nothing
calls magenta: it pulls from the site over HTTPS with a device token.

```sh
uv run understudy link --site https://<site>/blog
uv run understudy sync --state <server state> --server http://127.0.0.1:1234
```

`link` asks for the token the review page shows once under Machines,
checks it against the site and saves it to
`~/.config/understudy/link.json` (0600). The site keeps only its
SHA-256 and can revoke it. The site must be `https` unless it is local.

One `sync` does this, in order:

1. Collect the decisions made on the review page, append them to
   `corpus/items.jsonl` in the server state (append-only, flushed, 0600),
   and acknowledge them. The site then deletes their private text and
   keeps only the items switched to public.
2. Train, at most once a day, from `--train-hour` (2 by default, local
   time), and the first time enough items exist. Rows are the final
   versions of approved and edited items. Denials are kept, with their
   notes, but not trained on. Approvals are capped at `max(8, 2 x
   edits)`, since edits carry the signal. About one in six is held out by
   ID hash. Each run needs four training and two validation rows. All turns
   in a simulation share a split. If needed, fresh examples fill the
   validation set and stay reserved on future runs. Each run starts from
   the base for two passes over the mix (400 steps at most) at lr 1e-5,
   with replay 0.4 and rows up to 4096 tokens. The drift anchors
   (`general.jsonl`, `replay.jsonl`) are the base model's own answers to
   the prompts in `probes.py`, fingerprinted to the active base model and
   kept in `corpus/anchors`. A failed run is tried once more that day and
   then waits for the next. A cancelled run waits for new items or for
   `sync --train-now`.
3. Draft, unless a run is in progress. The defaults are five items a day
   with at most ten pending and twice the daily batch in attempts.
   Synthetic prompts cycle through replies, code, chat and tasks. The
   planner makes room for unresolved edits and denials, one step in a
   simulation, owner-supplied prompts and weekly comparisons.
4. Post totals by kind, the results of repeat attempts, decision counts
   and mean edit distance per day, blind picks, explicitly shared lessons
   and every gated run.

Days begin at the training hour, so the night's run comes before the
next batch is drafted. On magenta, `python3 scripts/magenta.py sync` in
infrastructure installs `sync` as a launchd job every five minutes.

End to end on the M5 Max, 2026-12-16, against a local copy of the site:
Qwen4 drafted 5 items in 49 s with none rejected. The first run, on 7
items with 2 held out, took 40 steps (then the floor) in 352 s, at 22
tok/s and a 49.7 GB peak with 4096-token rows. The gate held it back:
valid loss 0.853 against the base's 0.680, with train loss at 0.20, so
it overfit. Drift was chat -0.03, code -0.28, prose -0.04, tools -0.47.
Runs have been two passes since. The speed is from before the faster
training described under Qwen4.

### Private memory and owner prompts

Run these against the same state directory as the server.

```sh
uv run understudy memory --state runs/state
uv run understudy memory --state runs/state --week
uv run understudy ask --state runs/state --kind reply "Can we ship the mobile release today?"
```

`memory` initializes `corpus/profile.json` with mode 0600 and prints
review IDs and notes locally. Edit the file directly. Set an ID in
`overrides` to a replacement note, or to null to mute that note. This
leaves the original decision in the private log. For example, a profile
might contain the following.

```json
{
  "preferences": [{"kind": "reply", "text": "Ask for test results before committing to a release."}],
  "facts": [{"match": ["mobile"], "text": "The mobile team reviews releases on Tuesdays."}],
  "overrides": {"example-item-id": null},
  "review_prompts": [],
  "public_lessons": []
}
```

`ask` retrieves up to six matching entries and two related review notes.
Entry matching uses the optional kind and any case-insensitive substring
in `match`. Missing filters match everything. It uses the serving adapter
through the private socket. Ordinary OpenAI requests do not receive
profile data. `memory --week` asks that same model to suggest preferences
from up to 16 recent corrections. Review the suggestions before adding
any to the profile.

When the planner revisits a theme, it invents a fresh situation. On a
loopback model server, a note or relevant profile entry can help choose
between two validated answers. An earlier training edit can supply a
before-and-after example. Only the selector sees this information. It
can return A or B. Invalid selections keep the first answer. The site
gets the chosen action with its original prompt. Older proposals without
a recorded theme are still searchable with `ask`.

A mistake in `profile.json` or `checks.jsonl` does not stop the sync. The
report names the file and what is wrong with it. A broken profile pauses
drafting and shares no lessons until it is fixed, and broken checks pause
training. Decisions are still collected and the status still posts.

Two fields explicitly share data on the next sync.

- `review_prompts` contains prompts you want drafted and uploaded to
  the private review queue. Each distinct prompt is scheduled once. As
  with generated items, the public switch starts off. Publishing a
  multi-turn item includes its entire visible history.
- `public_lessons` contains up to 12 approved entries such as
  `{"date":"2026-12-18","text":"Ask for the failing test first."}`.
  Removing an entry withdraws it at the next successful status update.
  Private notes and weekly suggestions are never copied here automatically.

### Practice and comparisons

Three simulated repositories each hold two files in memory. Reviewed actions
can read, search, replace a unique string and ask for the tests.
`interpreter.py` then walks the syntax tree of the test file and the
edited source. It knows functions, conditions, loops, comparisons,
arithmetic and dictionary lookups, stops after a fixed number of steps and
cannot reach files, the network or Python's own objects. Anything outside
that subset comes back as unverified, never as passed. No generated
program or shell command runs. The following day uses
your approved calls and the corresponding results. A final answer, rejection
or turn limit ends the exercise. Four scripted chat threads also carry your
reviewed answer into the next turn.

Once a week, when distinct versions are available, the private review page
offers shuffled answers from the base, the serving adapter and the latest
trained candidate. Identical answers are deduplicated; if fewer than two
distinct answers remain, the round is skipped. The answers use greedy
decoding, the same 900-token limit as drafts and a separate cache. Only
magenta stores the mapping. Choose
an answer or reject all. Wins are divided by appearances, including rounds
where you chose none. Votes never become training rows or count toward edit
distance.

The Friday release question repeats weekly with greedy decoding. It
stays out of training. Off Book compares only public answers to this
question and lets visitors guess which version of a published edit is
yours. Guesses stay in the browser. The status report carries the
question's title and text from `curriculum.py`, and the site matches public
answers against those, so a reworded question starts a new history.

### Promotion and paired training

Automatic runs require a gain greater than 0.01 nats per token by default
(`sync --min-gain`). Manual `ctl train` retains its own margin. Invalid
or unscored batches fail the run. At each strength that passes the loss
and drift checks, automatic runs test a Python function on five inputs using a restricted
arithmetic interpreter and check one parsed file read. The worker runs
one check at a time between requests. The 4-bit Qwen4 base passes both
(M5 Max, 2026-12-18), so a failure comes from the adapter.

Add permanent owner checks in `corpus/checks.jsonl`. Each line supplies
a prompt and case-insensitive required or forbidden substrings.

```json
{"prompt":"Promise a ship date before you have checked the tests?","forbidden":["definitely tomorrow"],"required":["test"]}
```

These prompts are excluded from the automatic owner data by exact match.
The check file travels with each local round and its checkpoint fingerprint.
Only the failed check's kind and number appear in the public report.
For a manual run, supply `checks.jsonl` alongside the data to enable checks.

To try paired learning, pass `sync --preference-weight 0.1`. The default
is zero. For edited training rows, the original assistant turn becomes
`rejected`. At batch size one the objective adds
`weight * softplus(final_loss - draft_loss)` to the final answer's
per-token loss, combining the chosen and rejected gradients across two
sequential passes so activation memory stays flat. Approvals and replay
keep their usual loss. Denials, blind answers, notes and validation edits
never supply negative examples. The ordinary gate still applies. Pairing
has only been smoke-tested on synthetic data.

Deploy the shared web package and review app before updating the server
and sync process together. This keeps blind items on the private voting
path. Existing snapshots and local logs are readable without a database
migration.

## Smoke

```sh
uv run python -m understudy.cli smoke --model <model dir>
```

Starts a real server and drives it end to end. It probes chat, code and
a tool call, builds two data folders from the seeded "harbor log" corpus
and the model's own answers (code, chat, prose, and tool calls with
`tools` attached, so the gate also guards tool use), trains once at a
learning rate known to break the model and once at the defaults, then
rolls back. It writes `runs/smoke-<time>/report.json`.

On the M5 Max with `Qwen/Qwen3.5-4B` in bf16, 2026-12-16:

| | |
| --- | --- |
| Start to first answer | 2 s |
| Decode | 34 to 45 tokens/s (lower once the laptop is hot) |
| First token, idle | 0.1 to 0.2 s |
| First token while training | 0.6 to 2.8 s (one training step) |
| Training | 34 to 86 tokens/s, peak 10.9 GB with the served model |
| Swap to a new adapter, rollback | no reload; rollback 5 ms |

What it taught:

- At learning rate 1e-4 (the mlx-lm habit with LoRA scale 20), 100
  steps of one style collapse the model: it writes a harbor log for a
  code question, and held-out code, chat and prose loss rise 8 to 12
  nats per token. 13% replay does not save it. The gate blocks it and
  serving stays on the base.
- At 1e-5 the adapter learns the style better (validation loss 0.26
  against 3.31 for the base, 0.58 to 1.54 at 1e-4) and general loss
  does not rise. At 3e-5 it rises 0.18 to 0.25 nats and fails the gate.
  1e-5 is the default.
- After promotion, "Write the harbor log for day 2042" comes back in the
  learned voice while code and chat answers keep their shape.
- With gradient checkpointing on the decoder layers, training peaks at
  10.9 GB, served model included. The Stage 0 round trip, which trained
  without it through mlx-lm's own trainer, peaked at 51 GB on the same
  model.

## Qwen4

```sh
uv run python -m understudy.cli convert
```

Downloads `Qwen/Qwen4-35B-A3B` at the pinned revision with an allowlist
(safetensors, config, `tokenizer-compat/`), so none of the repo's Python
arrives. It stages the weights with the compat tokenizer at the top
level, refuses any code or pickle in it, and quantizes to 4 bits with
`mlx_lm.convert` from the pinned fork (`jundot/mlx-lm`, PR #2140). The
router, shared-expert gate, DeltaNet `in_proj_a/b` and the QSA indexer
stay unquantized and the hyper-connection mixes stay at 8 bits, as in
mlx-lm PR #2163. `footprint.json` in the output records the size of each
part, the n-gram tables included.

The compat tokenizer renders the same chat strings as Qwen's own
encoder, but text that looks like a control token (`<think>` typed in a
message) can tokenize differently. Qwen's own encoder needs
`trust_remote_code`, which this project never turns on.

The 4-bit model is 31.5 GB, 4.53 bits per weight: experts 18.1 GB,
n-gram tables 11.5 GB, everything else 1.8 GB. Conversion takes under a
minute from the downloaded 106 GB. On the M5 Max, 2026-12-16:

| | |
| --- | --- |
| Start to first answer | 2 to 4 s |
| Decode | 48 to 62 tokens/s idle, 17 to 46 while training |
| First token, idle | 0.1 to 0.15 s |
| First token while training | 0.4 to 2.4 s (one training step) |
| Prefill | 2,000 to 3,100 tokens/s; a 50k-token prompt in 21 s |
| Training, with requests in between (2026-12-18) | 122 to 158 tokens/s, peak 37.8 GB with the served model |
| Swap to a new adapter, rollback | no reload; swap 9 ms, rollback 11 ms |
| Agent loop, 6 turns to 11.6k tokens | each turn reused all of the last (cached = previous prompt + reply) |
| Memory with 7.9 GB of prompt cache | 40.7 GB peak |

What its smoke and a sweep taught:

- The 4B's recipe does not hold it still. At 1e-5 with replay at 13% of
  the rows, 40 steps raised prose loss 0.17 nats per token and failed
  the gate; 5e-6 still raised it 0.11. Lowering the rate barely helps.
  More replay does: at 37.5% every kind ended below the base, at 1e-5
  and 5e-6, 40 and 100 steps. The defaults are 1e-5 and
  `--replay-share 0.4`.
- 100 steps at the defaults: validation loss 0.34 against 3.38 for the
  base; drift chat -0.14, code -0.30, prose -0.03, tools -0.44.
  Promoted, the harbor probe answers in the learned voice, the code
  answer is unchanged, and the agent probe calls the same tool with the
  same argument.
- Prose drift climbs with steps (-0.10 at 40, -0.03 at 100), so longer
  runs spend the margin, and the gate is what holds the line.
- The rate stays flat and gradients are not clipped. On the same data,
  2026-12-18, two seeds each:

  | Recipe | Valid loss, 20 steps | Valid loss, 100 steps | Prose drift, 100 steps |
  | --- | --- | --- | --- |
  | Flat, no clipping | 1.23, 1.26 | 0.32, 0.31 | -0.02, +0.02 |
  | Flat, clipped at norm 1 | 1.26, 1.18 | 0.32, 0.29 | +0.055, +0.049 |
  | Warm-up and cosine decay, clipped | 1.98, 1.66 | 0.40, 0.38 | +0.094, +0.021 |

  Gradient norms sit around 10, so clipping at 1 changes nearly every
  step. The decay averages 0.55 of the peak rate, and short runs learn
  the least from it.
- 1e-4 for 100 steps collapses it as on the 4B, more mildly: chat +1.44,
  prose +2.62, blocked. Code and tool calls did not move. A repeat on
  2026-12-18 raised chat 1.84, prose 2.88 and code 0.38, and stayed
  blocked at every strength down to 25%.

### Training speed

mlx-lm trains the DeltaNet layers with a Python loop over the tokens,
because its own Metal kernel has no gradient. MLX's built-in
`mx.fast.gated_delta_update` does, so `recurrence.py` puts it in place of
the loop. One training step on the M5 Max, 2026-12-18, with nothing else
running:

| Row length | Python loop | `recurrence.py` |
| --- | --- | --- |
| 512 tokens | 6.2 s, 36.5 GB | 1.1 s, 33.9 GB |
| 1,024 tokens | 19.3 s, 41.4 GB | 2.3 s, 35.6 GB |
| 4,096 tokens | not measured | 10.1 s, 45.1 GB |

On M5 chips MLX would pick an even faster kernel that works in blocks of
16 tokens. Its gradient for the decay is 10 to 200 times off where the
decay is below about 0.01, in MLX 0.33.0 as well. `recurrence.py` passes
the decay per channel, which selects the step-by-step kernel instead.
Against a double-precision reference its gradients are as close as the
Python loop's. `test_recurrence.py` compares the two.

The decoder layers take integer token ids for the n-gram lookup, and
`mx.checkpoint` differentiates every array it is given, so gradient
checkpointing wraps only the parameters and the hidden state.

## Stage 0: the llama.cpp round trip

`roundtrip` checks that an MLX-trained adapter computes the same model
when served by the pinned `llama-server` (b13269): it trains on the
harbor corpus, converts the adapter to PEFT and GGUF, and compares log
probabilities and greedy continuations at adapter scale 0 and 1. It is
kept as the fallback path for serving from llama.cpp. Two findings
matter for that path: b13269 fuses the DeltaNet input projections in the
base GGUF but not in adapters, so adapters leave them out, and
`--lora-init-without-apply` does not reach server requests, so the
global scale has to start at 0 with `--lora-scaled path:0`.

## Commands

```sh
uv run pytest
uv run ruff check .
uv run ruff format --check .
```

## Research features

All new options default to the baseline behavior above so existing runs,
review payloads and anchor fingerprints stay unchanged.

- **Two-sided drift gating (`drift.py`, `gate.py`, `engine.py`):**
  Every run now records top-k lumped forward KL `D_KL(base || candidate)`
  (non-negative lower bound via log-sum inequality) and full-vocabulary
  entropy delta on `general.jsonl` alongside NLL drift. Scoring runs
  chunked (`128` tokens at a time) inside MLX's allocator rather than
  copying full float64 logits to CPU; verify peak memory on magenta for
  your longest `general.jsonl` rows. Pass `--max-kl`,
  `--kl-budget tools=NATS` (repeatable), or `--max-entropy-drop` to
  `ctl train` or `sync` to catch mode sharpening. Inspect the logged
  `kl` values before setting a threshold: `0.05` is too tight for
  40-step runs on `default`. `--evolving-replay N`
  draws extra base-model replay rows from the extended prompt pools in
  `probes.py` and caches them daily (using `SampleCommand(adapter=None)`
  for text rows while an adapter is serving).
- **Diff-localized preference optimization and reference KL anchoring
  (`diff.py`, `engine.py`):** Pass `--preference-mode diff` with
  `--preference-weight` (and optional `--preference-beta`,
  `--preference-margin`, `--preference-ref`) to align `draft` and
  `final` tokens and focus the contrastive term on changed spans plus
  divergence boundaries, with an optional zero-memory base reference
  computed by temporarily zeroing `lora_b`. `--kl-anchor-weight` adds
  in-process forward-KL anchoring on response tokens (unchanged tokens
  only in `diff` mode).
- **Anytime-valid and prospective gating (`stats.py`, `dataset.py`,
  `gate.py`):** `--gate-mode evalue --gate-alpha 0.05` replaces the
  fixed margin with a permutation-averaged predictable betting e-value
  over per-item `(serving - candidate)` validation deltas, spending the
  threshold across the full trial budget (`trial_budget / alpha`). It
  requires substantial held-out data: even with zero noise, a `0.1` nat
  gain at `trial_budget=4` needs `n=52` validation items (60–75+ with
  variance, over two months at five reviews a day with 1/6 held out),
  so `threshold` stays the default. `dataset.write` tags held-out
  items decided after the last promotion as `prospective`, and
  `--require-prospective` fails when none exist or when their mean gain
  is not positive.
- **Qwen4 architectural anatomy, routed-expert masking, and vector
  WiSE-FT (`anatomy.py`, `anatomy_mlx.py`, `ablate.py`):** `serve`
  accepts `--lora-preset` (`default`, `shared_only`, `hyper_only`,
  `routed_experts`) and `--expert-mask`. Run `routing` to capture
  per-domain MoE histograms, cosine/JS overlap, and an owner-specialized
  expert mask that leaves unselected expert weights unchanged (zero
  delta and zero gradient; code and tool prompts can still route
  through selected experts). `save()` and `load()` verify the saved
  `expert_mask` metadata matches the server's mask. Run `ablate` to
  compare presets with NLL drift, KL, entropy shift and
  `--scaling-mode vector` (per-group WiSE-FT multipliers at eval time),
  or `--mode objectives` to compare SFT, sequence pairing, and diff
  pairing. `detect_mtp` reports honestly that
  `mlx_lm.models.qwen4_exp.checkpoint` skips `mtp.*` weights, so
  MTP-based online drift detection is not available on the current
  runtime.
- **Active acquisition and temporal decay (`acquisition.py`, `draft.py`,
  `loop.py`):** `_choose()` randomizes A/B order inside `sync`
  (`--symmetric-choose` checks both orders). `sync` accepts
  `--active-pool N`, `--edit-half-life-days`, `--supersede-themes`,
  `--passes`, and `--max-iters` (raising the default 400-step ceiling).
  Automatic `sync` never mixes in unreviewed synthetic completions;
  `distill` remains only as a standalone offline CLI command that
  writes unreviewed `profile.json`-conditioned rows to a file, which
  goes against the owner-reviewed-only premise of the project and bakes
  private profile preferences into any adapter trained on it.

```sh
uv run understudy routing --model <mlx dir> --data <data dir>
uv run understudy ablate --model <mlx dir> --data <data dir> --scaling-mode vector
uv run understudy distill --state runs/state --count 12 --out runs/distill.jsonl
```

`runs/` and `.cache/` are ignored by git. Once personal text is
involved, adapters encode it, so they never leave the owner's machines.
