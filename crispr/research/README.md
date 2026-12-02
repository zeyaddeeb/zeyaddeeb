# CRISPR research agent

Run `uv run pytest`, `uv run ruff check .`, and
`uvx pyright --pythonpath .venv/bin/python src` from this directory.
The service starts with `uv run uvicorn crispr_research.app:app --port 3007`.

## Evidence and deployment

The image contains the method and measurement inventory, not research datasets.
The deployment keeps the ledger at `/data/research.duckdb`. Populate the existing
PVC's `evidence/` directory with:

- `pack.duckdb`: the dependency pack, prepared from the pinned DepMap 24Q4
  sources in `src/crispr_research/data/pack.py` (CRISPR gene effects, control
  lists, somatic hotspot/damaging mutations, MSI signatures, and top-1,000
  colorectal baseline gene expression rankings). The Kubernetes `prepare` init
  container (`crispr-research pack --optional`) skips up-to-date packs and
  automatically upgrades older packs missing the new tables via an atomic swap
  (keeping the prior pack intact if downloads fail). Pass `--rebuild` to force
  a full rebuild manually.
- `kg_sentences.json`: CellGemma's gene descriptions (Apache 2.0), about 30 MB.
  The same `pack` command downloads the pinned copy when it is missing.
- `bedside.duckdb`: the existing patient analysis database.
- `chord/data_clinical_patient.txt`: the cohort metadata used by the patient gate.

The corresponding settings are `RESEARCH_DATA`, `RESEARCH_BEDSIDE`, and
`RESEARCH_CHORD`. An existing evidence PVC can instead be mounted read-only by
setting Helm `evidence.existingClaim`; its root must contain those same files.
Do not replace open database files in place: provision a new snapshot and restart
the service. No data download or cluster change happens automatically.

### CellGemma perturbation referee (`shift`)

`shift` calls `google/cellgemma-e4b` (Apache 2.0) over an OpenAI-compatible
`/v1/chat/completions` gateway (`RESEARCH_CELLGEMMA_URL`, defaulting to
`RESEARCH_AGENT_LLM_URL`, and `RESEARCH_CELLGEMMA_MODEL`, defaulting to
`google/cellgemma-e4b`; the deployment uses `cellgemma`, its name on
`llm-router`). The prompt goes out as one user message without turn tags, so the
server must apply exactly `<bos><|turn>user\n{prompt}<turn|>\n<|turn>model\n`.
Answers are streamed, and one that reports another model is refused. No GPU is
required on this service: you can serve a quantized GGUF via CPU `llama.cpp`
behind `llm-router` while keeping `Qwen/Qwen3.5-4B` as the proposer. Optional
settings are `RESEARCH_CELLGEMMA_MAX_TOKENS` (default `512`),
`RESEARCH_CELLGEMMA_TIMEOUT` (default `180`, total seconds for one answer; the
deployment uses `600`), `RESEARCH_CELLGEMMA_TEMPERATURE` (default `0.0`), and
`RESEARCH_CELLGEMMA_KG` (path to `kg_sentences.json`, default
`RESEARCH_DATA/kg_sentences.json`). A gene without a description there gets a
plain CRISPR knockdown sentence. `shift` degrades cleanly when unserved or
missing baseline expression, and runs the 16-row `shifts.toml` perturbation
benchmark (4 answers, one run at a time, cached per pack/gene
description/model/benchmark snapshot) to decide whether the hosted checkpoint is
calibrated enough to score.

This service and `bedside` require DuckDB 2. Upgrade both before sharing newly
created database files: DuckDB 1.x cannot read the default 2.0 storage format.
Existing 1.x files remain readable without conversion; see the
[DuckDB migration guide](https://duckdb.org/docs/2.0/operations_manual/migration).

The agent reports capability checks in `/agent`. Missing datasets or an
unreachable registry disable that work; the model-based reach exploration remains
available without earning an evidence score. Policy revisions wait for a
calibrated dependency pack. Readiness checks are cached for at most five minutes.

## Research and evaluation

`inspect` describes sources and available inputs or explores a case without
scoring it. `search_trials` retrieves registry identifiers. `probe` persists the
complete prediction and reference forecast before executing a referee. Source
hashes and observations are stored alongside it. Repeating an observed case with
new wording, thresholds or confidence does not earn a new score. Gene ranks are
not p-values, and no current probe produces a statistical discovery claim.

Memory retrieves relevant records before applying a limit, preserves unresolved
and pending states, and includes the previous episode's unfinished next step.
Revisers receive actual action inputs, outcomes and failed attempts.

A stable hash reserves one fifth of genes for evaluation. Exploration cannot
inspect those genes. Each proposed playbook is compared with the champion on
unused, fixed statements stratified across essential and non-essential genes,
using frozen data, memory, model and token limits. Automatic revisions run on a
configured cadence (`RESEARCH_AGENT_REVISE_EVERY`, default `4` episodes), and
the revision method layer is reviewed and revised after every three recorded
trial gains. Each half runs in a fresh in-memory ledger; only cost accounting
is shared. Order is randomized. Negative Brier loss, not agent-selected
prediction reward, decides the comparison. Results are released to the reviser
only after the full trial. Cases are never reused within a data snapshot, even
after restart.

Trial j uses a predeclared threshold of `0.05 / (j * (j + 1))`. Eight pairs are
requested by default; this grows up to twelve if needed to make the threshold
attainable. Further automatic revisions pause when twelve pairs cannot reach it.
Invalid challenger forecasts cannot promote a policy. Changed inputs retire an
unfinished trial. These evaluations measure prediction on withheld cases in the
same release; independent biological confirmation is not implemented.

The ledger migration adds tables and preserves historical rows. Old rank-based
p-values and discovery flags remain in the raw history but are withdrawn from API
claims. Legacy unfinished policy trials are retired rather than mixed with the
new evaluation protocol.
