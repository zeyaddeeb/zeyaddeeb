use crate::{
    census::{census_by, verify_census_by, Census, Verified, KNUTH_FOUR},
    circuit::Circuit,
    families::{catalog_ref, Explicit},
    improve::{
        can_still_pass, loss_key, mean_log_gain, propose, verdict, MoveStats, Pair, Side, Trial,
        MINIMUM_PAIRS, PAIRS,
    },
    lemmas::{key, Lemmas, Source},
    method::Method,
    synth::{attempt_full, cuts, pair_cuts, side_cuts, Attempt, Budget, Outcome, PROOF_FAILED},
    table::Table,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex, RwLock,
    },
    time::{Duration, Instant},
};

pub const FIRST_LIMIT_SECONDS: u64 = 60;
pub const GROWTH: u64 = 4;
pub const MAX_LIMIT_SECONDS: u64 = 24 * 3600;
pub const TRIAL_EVERY_MILLIS: u64 = 20 * 60 * 1000;
pub const BENCHMARK_MILLIS: std::ops::RangeInclusive<u64> = 300..=60_000;
pub const EXTENDED_BENCHMARK_MILLIS: std::ops::RangeInclusive<u64> = 300..=300_000;
const MAX_FRONTIER_BENCH: usize = 2;
const MAX_STORED_TRIALS: usize = 256;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    pub id: &'static str,
    pub size: usize,
    pub source: &'static str,
}

pub const KNOWN: &[Known] = &[
    Known {
        id: "parity-3",
        size: 2,
        source: "n − 1 for parity of n inputs",
    },
    Known {
        id: "parity-4",
        size: 3,
        source: "n − 1 for parity of n inputs",
    },
    Known {
        id: "parity-5",
        size: 4,
        source: "n − 1 for parity of n inputs",
    },
    Known {
        id: "parity-6",
        size: 5,
        source: "n − 1 for parity of n inputs",
    },
    Known {
        id: "majority-3",
        size: 4,
        source: "Kulikov, DATE 2018",
    },
    Known {
        id: "mod3-3",
        size: 3,
        source: "Knuth, TAOCP 4 Fascicle 6",
    },
    Known {
        id: "mod3-4",
        size: 7,
        source: "Knuth, TAOCP 4 Fascicle 6",
    },
    Known {
        id: "mod3-5",
        size: 10,
        source: "Knuth, TAOCP 4 Fascicle 6",
    },
    Known {
        id: "mod3-6",
        size: 12,
        source: "Knuth, TAOCP 4 Fascicle 6",
    },
];

pub fn known(id: &str) -> Option<Known> {
    KNOWN.iter().copied().find(|known| known.id == id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Calibration {
    pub at: i64,
    pub census: Census,
    pub expected: Vec<u64>,
    pub matches: bool,
    #[serde(default)]
    pub method: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Study {
    pub id: String,
    pub table: Table,
    pub lower: usize,
    pub size: Option<usize>,
    pub circuit: Option<Circuit>,
    pub limit_seconds: u64,
    pub attempts: Vec<Stamped>,
    pub proof: Option<String>,
    #[serde(default)]
    pub purpose: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamped {
    pub at: i64,
    pub limit_seconds: u64,
    #[serde(flatten)]
    pub attempt: Attempt,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub started: i64,
    pub calibration: Option<Calibration>,
    pub studies: Vec<Study>,
    #[serde(default)]
    pub lemmas: Lemmas,
    #[serde(default)]
    pub methods: Vec<Method>,
    #[serde(default)]
    pub incumbent: u64,
    #[serde(default)]
    pub trials: Vec<Trial>,
    #[serde(default)]
    pub total_trials: u64,
    #[serde(default)]
    pub kept_trials: u64,
    #[serde(default)]
    pub moves: BTreeMap<String, MoveStats>,
    #[serde(default)]
    pub since_trial_millis: u64,
}

impl Record {
    pub fn method(&self) -> Method {
        self.methods
            .iter()
            .find(|m| m.version == self.incumbent)
            .cloned()
            .unwrap_or_default()
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Working {
    pub id: String,
    pub gates: usize,
    pub since: i64,
    pub limit_seconds: u64,
    pub lemmas: u64,
    pub note: Option<String>,
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

type Rung = (String, Table, usize, u64, bool);

struct RaceResult {
    lemmas: Option<u64>,
    millis: u64,
    found: Option<Attempt>,
}

struct PairRun {
    at: usize,
    pair: Pair,
    found: Option<Attempt>,
}

fn trial_cap(recorded: u64, proved_impossible: bool) -> Duration {
    if proved_impossible {
        Duration::from_millis((recorded * 4).clamp(10_000, 120_000))
    } else {
        Duration::from_secs(60)
    }
}

fn run_pairs(
    bench: &[Rung],
    workers: usize,
    stopped: impl Fn() -> bool + Sync,
    race: impl Fn(usize, &Rung) -> (RaceResult, RaceResult) + Sync,
) -> Vec<PairRun> {
    let next = AtomicUsize::new(0);
    let runs: Mutex<Vec<PairRun>> = Mutex::new(Vec::with_capacity(bench.len()));

    std::thread::scope(|scope| {
        for _ in 0..workers.clamp(1, bench.len().max(1)) {
            scope.spawn(|| loop {
                if stopped() {
                    break;
                }

                {
                    let runs = runs.lock().expect("trial runs");
                    let tally =
                        |side: Side| runs.iter().filter(|run| run.pair.side() == side).count();

                    if runs.len() >= 2
                        && !can_still_pass(
                            tally(Side::Win),
                            tally(Side::Loss),
                            bench.len() - runs.len(),
                        )
                    {
                        break;
                    }
                }

                let at = next.fetch_add(1, Ordering::Relaxed);

                let Some(rung) = bench.get(at) else {
                    break;
                };

                let (before, after) = race(at, rung);
                let pair = Pair {
                    id: rung.0.clone(),
                    gates: rung.2,
                    before: before.lemmas,
                    after: after.lemmas,
                    before_millis: before.millis,
                    after_millis: after.millis,
                    before_found: before.found.is_some(),
                    after_found: after.found.is_some(),
                };

                runs.lock().expect("trial runs").push(PairRun {
                    at,
                    pair,
                    found: after.found.or(before.found),
                });
            });
        }
    });

    let mut runs = runs.into_inner().expect("trial runs");

    runs.sort_by_key(|run| run.at);

    runs
}

pub struct Lab {
    pub data: PathBuf,
    pub workers: usize,
    pub trial_every: u64,
    record: RwLock<Record>,
    working: Mutex<Option<Working>>,
    progress: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
}

struct NextQuestion {
    id: String,
    table: Table,
    gates: usize,
    limit_seconds: u64,
    restricted: Vec<usize>,
    restricted_sides: Vec<(usize, usize)>,
    restricted_pairs: Vec<(usize, usize, usize)>,
}

fn cleanup_partials(data: &Path) {
    let _ = std::fs::remove_file(data.join("record.json.partial"));

    if let Ok(entries) = std::fs::read_dir(data.join("proofs")) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("partial") {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

impl Lab {
    pub fn open(data: impl AsRef<Path>, workers: usize) -> anyhow::Result<Arc<Self>> {
        let data = data.as_ref().to_path_buf();

        std::fs::create_dir_all(data.join("proofs"))?;
        cleanup_partials(&data);

        let mut record: Record = match std::fs::read(data.join("record.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Record {
                started: now(),
                ..Record::default()
            },
            Err(error) => return Err(error.into()),
        };

        let entries = catalog_ref();

        for explicit in entries {
            match record.studies.iter_mut().find(|s| s.id == explicit.id) {
                Some(study) if study.table != explicit.table => {
                    *study = Study::new(explicit);
                }
                Some(_) => {}
                None => record.studies.push(Study::new(explicit)),
            }
        }

        let ids: HashSet<&str> = entries.iter().map(|e| e.id.as_str()).collect();
        let covered: HashSet<String> = record
            .studies
            .iter()
            .filter(|s| s.purpose.is_none() && s.table.inputs <= 5)
            .map(|s| key(s.table))
            .collect();

        record.studies.retain(|study| {
            ids.contains(study.id.as_str())
                || (study.purpose.is_some() && !covered.contains(&key(study.table)))
        });

        for study in &mut record.studies {
            study.limit_seconds = study.limit_seconds.min(MAX_LIMIT_SECONDS);
        }

        if record.methods.is_empty() {
            record.methods.push(Method::default());
        } else {
            for method in &mut record.methods {
                method.sanitize();
            }
        }

        if record.incumbent == 0 {
            record.incumbent = 1;
        }

        if record.total_trials < record.trials.len() as u64 {
            record.total_trials = record.trials.len() as u64;
        }
        let stored_kept = record.trials.iter().filter(|t| t.kept).count() as u64;
        if record.kept_trials < stored_kept {
            record.kept_trials = stored_kept;
        }

        let synced: Vec<(Table, usize, bool, Source)> = record
            .studies
            .iter()
            .filter_map(|study| {
                let source = if study.purpose.is_some() {
                    Source::Auxiliary
                } else {
                    Source::Study
                };

                if let Some(size) = study.size {
                    Some((study.table, size, true, source))
                } else if study.lower > 1 {
                    Some((study.table, study.lower, false, source))
                } else {
                    None
                }
            })
            .collect();

        for (table, lower, exact, source) in synced {
            record.lemmas.learn(table, lower, exact, source);
        }

        let trial_every = std::env::var("GATES_TRIAL_EVERY_SECONDS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .map_or(TRIAL_EVERY_MILLIS, |seconds| seconds * 1000);

        Ok(Arc::new(Lab {
            data,
            workers: workers.max(1),
            trial_every,
            record: RwLock::new(record),
            working: Mutex::new(None),
            progress: Arc::new(AtomicU64::new(0)),
            cancel: Arc::new(AtomicBool::new(false)),
        }))
    }

    pub fn proofs(&self) -> PathBuf {
        self.data.join("proofs")
    }

    pub fn record(&self) -> Record {
        self.record.read().expect("record lock").clone()
    }

    pub fn with_record<R>(&self, f: impl FnOnce(&Record) -> R) -> R {
        let guard = self.record.read().expect("record lock");

        f(&guard)
    }

    pub fn working(&self) -> Option<Working> {
        self.working
            .lock()
            .expect("working lock")
            .clone()
            .map(|mut working| {
                working.lemmas = self.progress.load(Ordering::Relaxed);
                working
            })
    }

    pub fn stop(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    fn stopped(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    fn save(&self) -> anyhow::Result<()> {
        let bytes = {
            let record = self.record.read().expect("record lock");
            serde_json::to_vec(&*record)?
        };
        let partial = self.data.join("record.json.partial");

        {
            let mut file = std::fs::File::create(&partial)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
        }

        std::fs::rename(partial, self.data.join("record.json"))?;

        Ok(())
    }

    fn budget(&self, limit: Duration) -> Budget {
        self.progress.store(0, Ordering::Relaxed);

        Budget {
            limit,
            cancel: self.cancel.clone(),
            progress: self.progress.clone(),
            proofs: self.proofs(),
        }
    }

    pub fn method(&self) -> Method {
        self.record.read().expect("record lock").method()
    }

    fn calibrate(&self) -> anyhow::Result<()> {
        let method = self.method();

        *self.working.lock().expect("working lock") = Some(Working {
            id: "census-4".into(),
            gates: 0,
            since: now(),
            limit_seconds: 0,
            lemmas: 0,
            note: None,
        });

        let budget = self.budget(Duration::from_secs(3600));
        let mut smaller = Vec::new();

        for inputs in [2, 3] {
            smaller.push(census_by(inputs, &budget, self.workers, &method)?);
        }

        let found = census_by(4, &budget, self.workers, &method)?;

        *self.working.lock().expect("working lock") = None;

        if self.stopped() {
            return Ok(());
        }

        if (found.unresolved != 0 || found.by_size != KNUTH_FOUR) && method.version != 1 {
            tracing::error!(
                version = method.version,
                "the census disagrees under the current method; going back to the first one"
            );

            self.record.write().expect("record lock").incumbent = 1;

            return self.calibrate();
        }

        {
            let mut record = self.record.write().expect("record lock");

            for counted in smaller.iter().chain([&found]) {
                for &(table, size) in &counted.sizes {
                    record.lemmas.learn(table, size, true, Source::Census);
                }
            }
        }

        let matches = found.unresolved == 0 && found.by_size == KNUTH_FOUR;

        if matches {
            tracing::info!(millis = found.millis, "the census reproduces Knuth's table");
        } else {
            tracing::error!(by_size = ?found.by_size, "the census disagrees with Knuth's table");
        }

        self.record.write().expect("record lock").calibration = Some(Calibration {
            at: now(),
            census: found,
            expected: KNUTH_FOUR.to_vec(),
            matches,
            method: method.version,
        });

        self.save()
    }

    fn benchmark(&self) -> Vec<Rung> {
        let record = self.record.read().expect("record lock");
        let incumbent = record.method();
        let mut primary: Vec<(i64, String, Table, usize, u64)> = Vec::new();
        let mut extended: Vec<(i64, String, Table, usize, u64)> = Vec::new();
        let mut frontier: Vec<(i64, String, Table, usize, u64)> = Vec::new();

        for study in &record.studies {
            let restricted = record.lemmas.restricted(study.table);
            let restricted_pairs = if incumbent.breaks.pair_cuts {
                record.lemmas.restricted_pairs(study.table)
            } else {
                Vec::new()
            };

            for stamped in &study.attempts {
                let attempt = &stamped.attempt;

                if cuts(attempt.gates, &restricted)
                    .iter()
                    .any(|cut| cut.fanout == 0)
                {
                    continue;
                }

                if incumbent.breaks.pair_cuts
                    && pair_cuts(attempt.gates, &restricted, &restricted_pairs)
                        .iter()
                        .any(|cut| cut.fanout == 0)
                {
                    continue;
                }

                match &attempt.outcome {
                    Outcome::Impossible { .. } => {
                        if BENCHMARK_MILLIS.contains(&attempt.millis) {
                            primary.push((
                                stamped.at,
                                study.id.clone(),
                                study.table,
                                attempt.gates,
                                attempt.millis,
                            ));
                        } else if EXTENDED_BENCHMARK_MILLIS.contains(&attempt.millis) {
                            extended.push((
                                stamped.at,
                                study.id.clone(),
                                study.table,
                                attempt.gates,
                                attempt.millis,
                            ));
                        }
                    }
                    Outcome::Unknown { reason }
                        if study.size.is_none()
                            && study.lower == attempt.gates
                            && reason.starts_with("no answer within") =>
                    {
                        frontier.push((
                            stamped.at,
                            study.id.clone(),
                            study.table,
                            attempt.gates,
                            attempt.millis,
                        ));
                    }
                    _ => {}
                }
            }
        }

        primary.sort_by_key(|entry| std::cmp::Reverse(entry.0));
        extended.sort_by_key(|entry| std::cmp::Reverse(entry.0));
        frontier.sort_by_key(|entry| std::cmp::Reverse(entry.0));

        let mut solved: Vec<(String, Table, usize, u64, bool)> = Vec::new();

        for (_, id, table, gates, millis) in primary.into_iter().chain(extended) {
            if solved.len() == PAIRS {
                break;
            }

            if !solved.iter().any(|c| c.0 == id && c.2 == gates) {
                solved.push((id, table, gates, millis, true));
            }
        }

        let mut chosen = solved;
        let mut open_slots: Vec<(String, Table, usize, u64, bool)> = Vec::new();

        for (_, id, table, gates, millis) in frontier {
            if open_slots.len() == MAX_FRONTIER_BENCH {
                break;
            }

            if !chosen.iter().any(|c| c.0 == id && c.2 == gates)
                && !open_slots.iter().any(|c| c.0 == id && c.2 == gates)
            {
                open_slots.push((id, table, gates, millis, false));
            }
        }

        if !open_slots.is_empty() && chosen.len() >= MINIMUM_PAIRS {
            let keep_solved = PAIRS.saturating_sub(open_slots.len()).max(MINIMUM_PAIRS);

            chosen.truncate(keep_solved);

            for item in open_slots {
                if chosen.len() == PAIRS {
                    break;
                }

                chosen.push(item);
            }
        }

        chosen
    }

    fn trial_due(&self) -> bool {
        let record = self.record.read().expect("record lock");
        let last = record.trials.last().map_or(0, |t| t.millis);

        record.since_trial_millis >= self.trial_every.max(2 * last)
    }

    fn race(&self, table: Table, gates: usize, cap: Duration, method: &Method) -> RaceResult {
        let (cut, scut, pcut) = self.with_record(|record| record.lemmas.cuts(table, gates));
        let budget = self.budget(cap);

        match attempt_full(table, gates, &budget, false, &cut, &scut, &pcut, method) {
            Ok(tried) => RaceResult {
                lemmas: match &tried.outcome {
                    Outcome::Impossible { proof } => Some(proof.lemmas),
                    _ => None,
                },
                millis: tried.millis,
                found: matches!(tried.outcome, Outcome::Found { .. }).then_some(tried),
            },
            Err(error) => {
                tracing::warn!(%error, "a trial run failed");

                RaceResult {
                    lemmas: None,
                    millis: cap.as_millis() as u64,
                    found: None,
                }
            }
        }
    }

    fn keep_discovery(&self, id: &str, limit_seconds: u64, found: Attempt) {
        let open = self.with_record(|record| {
            record
                .studies
                .iter()
                .find(|study| study.id == id)
                .is_some_and(|study| study.size.is_none() && study.lower == found.gates)
        });

        if !open {
            return;
        }

        tracing::info!(%id, gates = found.gates, "keeping a circuit found during a trial");

        if let Err(error) = self.settle(id, limit_seconds, found) {
            tracing::error!(%id, %error, "could not record a circuit found during a trial");
        }
    }

    fn trial(&self) -> anyhow::Result<()> {
        let bench = self.benchmark();

        if bench.iter().filter(|entry| entry.4).count() < MINIMUM_PAIRS {
            self.record.write().expect("record lock").since_trial_millis = 0;

            return Ok(());
        }

        let signature = bench
            .iter()
            .map(|(id, _, gates, _, _)| format!("{id}:{gates}"))
            .collect::<Vec<_>>()
            .join(",");

        let incumbent = self.method();

        let (number, change, version) = {
            let record = self.record.read().expect("record lock");
            let mut avoid: BTreeSet<String> = BTreeSet::new();

            avoid.insert(incumbent.recipe_key());

            if let Some(parent_version) = incumbent.parent {
                if let Some(parent) = record.methods.iter().find(|m| m.version == parent_version) {
                    avoid.insert(parent.recipe_key());
                }
            }

            for past in &record.trials {
                if past.benchmark == signature && past.incumbent == incumbent.version {
                    avoid.insert(past.candidate.recipe_key());
                }

                if past.benchmark == signature && past.kept {
                    if let Some(older) = record.methods.iter().find(|m| m.version == past.incumbent)
                    {
                        avoid.insert(older.recipe_key());
                    }
                }
            }

            (
                record.total_trials.max(record.trials.len() as u64) + 1,
                propose(&incumbent, &record.moves, &signature, &avoid),
                record.methods.iter().map(|m| m.version).max().unwrap_or(1) + 1,
            )
        };

        let Some(change) = change else {
            self.record.write().expect("record lock").since_trial_millis = 0;

            return Ok(());
        };

        let mut candidate = change.apply(&incumbent);

        candidate.version = version;

        tracing::info!(number, change = %change.id(), "a trial begins");

        *self.working.lock().expect("working lock") = Some(Working {
            id: format!("trial-{number}"),
            gates: 0,
            since: now(),
            limit_seconds: 0,
            lemmas: 0,
            note: Some(change.label()),
        });

        let began = Instant::now();
        let runs = run_pairs(
            &bench,
            self.workers,
            || self.stopped(),
            |at, (_, table, gates, recorded, proved_impossible)| {
                let cap = trial_cap(*recorded, *proved_impossible);

                if at.is_multiple_of(2) {
                    let before = self.race(*table, *gates, cap, &incumbent);

                    (before, self.race(*table, *gates, cap, &candidate))
                } else {
                    let after = self.race(*table, *gates, cap, &candidate);

                    (self.race(*table, *gates, cap, &incumbent), after)
                }
            },
        );

        if self.stopped() {
            *self.working.lock().expect("working lock") = None;

            return Ok(());
        }

        if runs.len() < bench.len() {
            tracing::info!(
                number,
                ran = runs.len(),
                of = bench.len(),
                "stopping the trial early; the candidate can no longer pass"
            );
        }

        let mut pairs = Vec::with_capacity(runs.len());
        let mut conflict = false;

        for run in runs {
            let (id, _, gates, recorded, proved_impossible) = &bench[run.at];

            if let Some(found) = run.found {
                if *proved_impossible {
                    tracing::error!(
                        %id,
                        gates,
                        "a circuit appeared where one had been proved impossible"
                    );
                    conflict = true;
                } else {
                    self.keep_discovery(id, trial_cap(*recorded, false).as_secs(), found);
                }
            }

            pairs.push(run.pair);
        }

        let (wins, losses, ties, p, passes) = verdict(&pairs);
        let gain = mean_log_gain(&pairs);
        let mut census = None;

        if passes && !conflict && !self.stopped() {
            *self.working.lock().expect("working lock") = Some(Working {
                id: format!("trial-{number}-census"),
                gates: 0,
                since: now(),
                limit_seconds: 0,
                lemmas: 0,
                note: Some(change.label()),
            });

            let (reference, baseline_millis, lemmas) = self.with_record(|r| {
                let (sizes, millis) = r
                    .calibration
                    .as_ref()
                    .map(|c| (c.census.sizes.clone(), c.census.millis))
                    .unwrap_or_default();

                (sizes, millis, r.lemmas.clone())
            });

            let cap =
                Duration::from_millis(baseline_millis.saturating_mul(5).clamp(300_000, 3_600_000));
            let budget = self.budget(cap);

            if reference.is_empty() {
                match census_by(4, &budget, self.workers, &candidate) {
                    Ok(found) => {
                        census = Some(found.unresolved == 0 && found.by_size == KNUTH_FOUR);
                    }
                    Err(error) => {
                        tracing::error!(number, %error, "the candidate census failed");
                        census = Some(false);
                    }
                }
            } else {
                match verify_census_by(4, &reference, &lemmas, &budget, self.workers, &candidate) {
                    Ok(Verified::Agrees) => census = Some(true),
                    Ok(Verified::Disagrees) => census = Some(false),
                    Ok(Verified::Unfinished) => {
                        tracing::warn!(
                            number,
                            "the candidate census ran out of time; the change is not kept"
                        );
                    }
                    Err(error) => {
                        tracing::error!(number, %error, "the candidate census failed");
                        census = Some(false);
                    }
                }
            }
        }

        *self.working.lock().expect("working lock") = None;

        if self.stopped() {
            return Ok(());
        }

        let kept = census == Some(true);
        let lost_marker = loss_key(&incumbent, &signature);

        {
            let mut record = self.record.write().expect("record lock");
            let stats = record.moves.entry(change.id()).or_default();

            stats.tried += 1;
            stats.gain_sum += gain;
            stats.label = change.label();

            if kept {
                stats.kept += 1;
                stats.lost_on = None;
            } else {
                stats.lost_on = Some(lost_marker);
            }

            if kept {
                record.methods.push(candidate.clone());
                record.incumbent = candidate.version;
                record.kept_trials += 1;
            }

            record.total_trials = record.total_trials.max(record.trials.len() as u64) + 1;
            record.trials.push(Trial {
                number,
                at: now(),
                change: change.id(),
                label: change.label(),
                incumbent: incumbent.version,
                candidate,
                pairs,
                wins,
                losses,
                ties,
                p,
                census,
                kept,
                millis: began.elapsed().as_millis() as u64,
                benchmark: signature,
            });

            if record.trials.len() > MAX_STORED_TRIALS {
                let excess = record.trials.len() - MAX_STORED_TRIALS;
                record.trials.drain(..excess);
            }

            record.since_trial_millis = 0;
        }

        tracing::info!(number, wins, losses, p, kept, "a trial ends");

        self.save()
    }

    fn plan(&self) {
        let mut record = self.record.write().expect("record lock");
        let mut wanted: Vec<(String, Table, String)> = Vec::new();
        let covered: HashSet<String> = record
            .studies
            .iter()
            .filter(|s| s.purpose.is_none() && s.table.inputs <= 5)
            .map(|s| key(s.table))
            .collect();
        let existing_ids: HashSet<String> = record.studies.iter().map(|s| s.id.clone()).collect();
        let mut wanted_ids: HashSet<String> = HashSet::new();

        for study in record
            .studies
            .iter()
            .filter(|s| s.size.is_none() && s.purpose.is_none())
        {
            for restriction in record.lemmas.restrictions(study.table) {
                if restriction.exact {
                    continue;
                }

                let essential = restriction.table.essential();
                let canonical = key(essential);
                let id = format!("aux-{}", canonical.replace(':', "-"));

                if covered.contains(&canonical)
                    || existing_ids.contains(&id)
                    || !wanted_ids.insert(id.clone())
                {
                    continue;
                }

                wanted.push((id, essential, study.id.clone()));
            }
        }

        for (id, table, purpose) in wanted {
            tracing::info!(%id, %purpose, "an auxiliary problem comes first");
            record.studies.push(Study::auxiliary(id, table, purpose));
        }
    }

    fn next(&self) -> Option<NextQuestion> {
        self.plan();

        let record = self.record.read().expect("record lock");

        let mut needed_aux: HashSet<String> = HashSet::new();

        for study in record
            .studies
            .iter()
            .filter(|s| s.size.is_none() && s.purpose.is_none())
        {
            for restriction in record.lemmas.restrictions(study.table) {
                if !restriction.exact {
                    needed_aux.insert(key(restriction.table));
                }
            }
        }

        record
            .studies
            .iter()
            .filter(|study| {
                study.size.is_none()
                    && (study.purpose.is_none() || needed_aux.contains(&key(study.table)))
            })
            .min_by_key(|study| {
                (
                    study.limit_seconds,
                    study.lower,
                    study.table.inputs,
                    study.purpose.is_none(),
                    study.id.clone(),
                )
            })
            .map(|study| {
                let restricted_sides = record.lemmas.restricted_sides(study.table);
                let restricted = restricted_sides
                    .iter()
                    .map(|&(lo, hi)| lo.max(hi))
                    .collect();

                NextQuestion {
                    id: study.id.clone(),
                    table: study.table,
                    gates: study.lower,
                    limit_seconds: study.limit_seconds,
                    restricted,
                    restricted_sides,
                    restricted_pairs: record.lemmas.restricted_pairs(study.table),
                }
            })
    }

    fn settle(&self, id: &str, limit_seconds: u64, tried: Attempt) -> anyhow::Result<()> {
        let mut stale = None;
        let mut keep_file = None;

        {
            let mut record = self.record.write().expect("record lock");
            let mut rollback = false;
            let study = record
                .studies
                .iter_mut()
                .find(|study| study.id == id)
                .ok_or_else(|| anyhow::anyhow!("{id} vanished from the record"))?;

            let source = if study.purpose.is_some() {
                Source::Auxiliary
            } else {
                Source::Study
            };

            let learned = match &tried.outcome {
                Outcome::Impossible { proof } => {
                    study.lower = tried.gates + 1;

                    if let Some(file) = &proof.file {
                        keep_file = Some(file.clone());
                        stale = study.proof.replace(file.clone());
                    }

                    Some((study.table, tried.gates + 1, false))
                }
                Outcome::Found { circuit } => {
                    study.size = Some(tried.gates);
                    study.circuit = Some(circuit.clone());

                    Some((study.table, tried.gates, true))
                }
                Outcome::Unknown { reason } => {
                    if reason.starts_with(PROOF_FAILED) {
                        tracing::error!(
                            %id,
                            gates = tried.gates,
                            method = tried.method,
                            %reason,
                            "proof verification failed"
                        );

                        if tried.method != 1 {
                            rollback = true;
                        }
                    } else {
                        study.limit_seconds = study
                            .limit_seconds
                            .saturating_mul(GROWTH)
                            .min(MAX_LIMIT_SECONDS);
                    }

                    None
                }
            };

            study.attempts.push(Stamped {
                at: now(),
                limit_seconds,
                attempt: tried,
            });

            if let Some((table, lower, exact)) = learned {
                record.lemmas.learn(table, lower, exact, source);
            }

            if rollback {
                tracing::error!("rolling back incumbent method to version 1 after proof failure");
                record.incumbent = 1;
            }
        }

        if let Some(stale) = stale {
            if keep_file.as_deref() != Some(stale.as_str()) {
                for extension in ["lrat", "cnf"] {
                    let _ =
                        std::fs::remove_file(self.proofs().join(format!("{stale}.{extension}")));
                }
            }
        }

        self.save()
    }

    pub fn run(self: Arc<Self>) {
        tracing::info!(workers = self.workers, "the lab opens");

        if let Err(error) = self.calibrate() {
            tracing::error!(%error, "the census failed; no research until it passes");

            return;
        }

        if !self.with_record(|r| r.calibration.as_ref().is_some_and(|c| c.matches)) {
            tracing::error!("the census disagrees with Knuth; no research until it passes");

            return;
        }

        while !self.stopped() {
            let Some(NextQuestion {
                id,
                table,
                gates,
                limit_seconds,
                restricted,
                restricted_sides,
                restricted_pairs,
            }) = self.next()
            else {
                tracing::info!("every study is settled");

                while !self.stopped() {
                    std::thread::sleep(Duration::from_secs(5));
                }

                break;
            };

            *self.working.lock().expect("working lock") = Some(Working {
                id: id.clone(),
                gates,
                since: now(),
                limit_seconds,
                lemmas: 0,
                note: None,
            });

            let cut = cuts(gates, &restricted);
            let scut = side_cuts(gates, &restricted_sides);
            let pcut = pair_cuts(gates, &restricted, &restricted_pairs);

            tracing::info!(
                %id,
                gates,
                limit_seconds,
                cuts = cut.len(),
                pair_cuts = pcut.len(),
                "asking for a smaller circuit"
            );

            let budget = self.budget(Duration::from_secs(limit_seconds));
            let method = self.method();
            let tried = attempt_full(table, gates, &budget, true, &cut, &scut, &pcut, &method);

            *self.working.lock().expect("working lock") = None;

            match tried {
                Ok(tried) => {
                    let cancelled = matches!(
                        &tried.outcome,
                        Outcome::Unknown { reason } if reason == "cancelled"
                    );

                    if cancelled {
                        break;
                    }

                    self.record.write().expect("record lock").since_trial_millis += tried.millis;

                    if let Err(error) = self.settle(&id, limit_seconds, tried) {
                        tracing::error!(%error, "could not record the attempt");
                    }

                    if self.stopped() {
                        break;
                    }

                    if self.trial_due() {
                        if let Err(error) = self.trial() {
                            tracing::error!(%error, "the trial failed");
                        }
                    }
                }
                Err(error) => {
                    if self.stopped() {
                        break;
                    }

                    tracing::error!(%id, gates, %error, "the attempt failed");

                    {
                        let mut record = self.record.write().expect("record lock");

                        if let Some(study) = record.studies.iter_mut().find(|s| s.id == id) {
                            study.limit_seconds = study
                                .limit_seconds
                                .saturating_mul(GROWTH)
                                .min(MAX_LIMIT_SECONDS);
                        }
                    }

                    if let Err(save_err) = self.save() {
                        tracing::error!(%save_err, "could not persist updated limit after error");
                    }
                }
            }
        }

        tracing::info!("the lab closes");
    }
}

impl Study {
    pub fn new(explicit: &Explicit) -> Self {
        Study {
            id: explicit.id.clone(),
            table: explicit.table,
            lower: if explicit.table.free().is_some() {
                0
            } else {
                1
            },
            size: explicit.table.free().map(|_| 0),
            circuit: None,
            limit_seconds: FIRST_LIMIT_SECONDS,
            attempts: Vec::new(),
            proof: None,
            purpose: None,
        }
    }

    pub fn auxiliary(id: String, table: Table, purpose: String) -> Self {
        Study {
            id,
            table,
            lower: if table.free().is_some() { 0 } else { 1 },
            size: table.free().map(|_| 0),
            circuit: None,
            limit_seconds: FIRST_LIMIT_SECONDS,
            attempts: Vec::new(),
            proof: None,
            purpose: Some(purpose),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_known_value_names_a_catalog_entry() {
        let ids: Vec<String> = catalog_ref().iter().map(|e| e.id.clone()).collect();

        for known in KNOWN {
            assert!(ids.contains(&known.id.to_string()), "{}", known.id);
        }
    }

    fn stamped(at: i64, gates: usize, millis: u64) -> Stamped {
        Stamped {
            at,
            limit_seconds: 60,
            attempt: Attempt {
                gates,
                variables: 1,
                clauses: 1,
                millis,
                outcome: Outcome::Impossible {
                    proof: crate::synth::Proof {
                        lemmas: 10,
                        hints: 10,
                        bytes: 10,
                        check_millis: 1,
                        file: None,
                    },
                },
                cuts: Vec::new(),
                pair_cuts: Vec::new(),
                method: 1,
            },
        }
    }

    #[test]
    fn the_benchmark_takes_recent_distinct_rungs_of_useful_length() {
        let data = std::env::temp_dir().join(format!("gates-bench-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let lab = Lab::open(&data, 1).unwrap();

        {
            let mut record = lab.record.write().unwrap();

            record.studies[0].attempts = vec![
                stamped(1, 3, 5_000),
                stamped(2, 3, 5_000),
                stamped(3, 4, 50),
                stamped(4, 5, 400_000),
            ];

            for (at, study) in record.studies.iter_mut().enumerate().skip(1).take(10) {
                study.attempts = vec![stamped(10 + at as i64, 2, 1_000)];
            }
        }

        let bench = lab.benchmark();

        assert_eq!(bench.len(), PAIRS);
        assert!(bench
            .iter()
            .all(|(_, _, _, millis, _)| BENCHMARK_MILLIS.contains(millis)));
        assert!(!bench
            .iter()
            .any(|(id, _, gates, _, _)| id == &lab.record().studies[0].id && *gates == 3));

        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn proof_failure_rolls_back_method_without_expanding_limit() {
        let data = std::env::temp_dir().join(format!("gates-rollback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);

        let lab = Lab::open(&data, 1).unwrap();
        let study_id = lab.record().studies[0].id.clone();

        {
            let mut record = lab.record.write().unwrap();
            let v2 = Method {
                version: 2,
                ..Method::default()
            };

            record.methods.push(v2);
            record.incumbent = 2;
        }

        lab.settle(
            &study_id,
            60,
            Attempt {
                gates: 1,
                variables: 1,
                clauses: 1,
                millis: 10,
                outcome: Outcome::Unknown {
                    reason: "the solver said no, but its proof failed: bad hint".into(),
                },
                cuts: Vec::new(),
                pair_cuts: Vec::new(),
                method: 2,
            },
        )
        .unwrap();

        let record = lab.record();

        assert_eq!(record.incumbent, 1);
        assert_eq!(record.studies[0].limit_seconds, FIRST_LIMIT_SECONDS);

        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn a_reopened_lab_keeps_its_record_and_cleans_partials() {
        let data = std::env::temp_dir().join(format!("gates-lab-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);

        let lab = Lab::open(&data, 1).unwrap();
        let first = lab.record().studies.len();

        assert_eq!(first, catalog_ref().len());

        lab.record.write().unwrap().studies[0].lower = 3;
        lab.save().unwrap();

        std::fs::write(data.join("proofs/stale.1.partial"), b"leftover").unwrap();
        std::fs::write(data.join("record.json.partial"), b"leftover").unwrap();

        let reopened = Lab::open(&data, 1).unwrap();

        assert_eq!(reopened.record().studies[0].lower, 3);
        assert!(!data.join("proofs/stale.1.partial").exists());
        assert!(!data.join("record.json.partial").exists());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn next_skips_orphaned_auxiliary_studies_when_all_main_studies_are_settled() {
        let data = std::env::temp_dir().join(format!("gates-orphan-aux-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);

        let lab = Lab::open(&data, 1).unwrap();

        {
            let mut record = lab.record.write().unwrap();
            for study in &mut record.studies {
                study.size = Some(1);
            }
            let orphan_table = Table::from_fn(5, |row| row.count_ones() >= 3);
            record.studies.push(Study::auxiliary(
                "aux-5-orphan".into(),
                orphan_table,
                "hamiltonian-6".into(),
            ));
        }

        assert!(lab.next().is_none());
        let _ = std::fs::remove_dir_all(&data);
    }

    fn proved(lemmas: u64) -> RaceResult {
        RaceResult {
            lemmas: Some(lemmas),
            millis: 100,
            found: None,
        }
    }

    #[test]
    fn pairs_run_on_any_number_of_workers_and_stop_once_the_candidate_cannot_pass() {
        let bench: Vec<Rung> = (0..PAIRS)
            .map(|at| (format!("rung-{at}"), Table::new(2, 0b0110), 3, 1_000, true))
            .collect();

        for workers in [1, 3] {
            let winning = run_pairs(
                &bench,
                workers,
                || false,
                |_, _| (proved(1_000), proved(100)),
            );

            assert_eq!(
                winning.iter().map(|run| run.at).collect::<Vec<_>>(),
                (0..PAIRS).collect::<Vec<_>>()
            );
            assert!(winning.iter().all(|run| run.pair.side() == Side::Win));

            let losing = run_pairs(
                &bench,
                workers,
                || false,
                |_, _| (proved(100), proved(1_000)),
            );

            assert!(
                (2..PAIRS).contains(&losing.len()),
                "{workers} workers ran {} pairs",
                losing.len()
            );
            assert!(run_pairs(&bench, workers, || true, |_, _| (proved(1), proved(1))).is_empty());
        }
    }

    #[test]
    fn a_circuit_found_during_a_trial_is_recorded_as_it_ran() {
        let data = std::env::temp_dir().join(format!("gates-discovery-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);

        let lab = Lab::open(&data, 1).unwrap();
        let xor = Table::new(2, 0b0110);

        lab.record.write().unwrap().studies.push(Study::auxiliary(
            "aux-xor".into(),
            xor,
            "mod3-4".into(),
        ));

        let cap = Duration::from_secs(30);
        let found = lab.race(xor, 1, cap, &Method::default()).found.unwrap();
        let (variables, clauses) = (found.variables, found.clauses);

        assert!(variables > 0 && clauses > 0);

        lab.keep_discovery("aux-xor", cap.as_secs(), found);

        let again = lab.race(xor, 1, cap, &Method::default()).found.unwrap();

        lab.keep_discovery("aux-xor", cap.as_secs(), again);

        let record = lab.record();
        let study = record.studies.iter().find(|s| s.id == "aux-xor").unwrap();

        assert_eq!(study.size, Some(1));
        assert_eq!(study.attempts.len(), 1);
        assert_eq!(study.attempts[0].limit_seconds, 30);
        assert_eq!(study.attempts[0].attempt.variables, variables);
        assert_eq!(study.attempts[0].attempt.clauses, clauses);
        let _ = std::fs::remove_dir_all(&data);
    }
}
