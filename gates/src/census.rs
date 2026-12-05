use crate::{
    lemmas::Lemmas,
    method::Method,
    synth::{attempt_full, exact_with, Budget, Exact, Outcome, PROOF_FAILED},
    table::{permutations, Table},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

pub const KNUTH_FOUR: [u64; 8] = [10, 60, 456, 2474, 10624, 24184, 25008, 2720];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Class {
    pub representative: Table,
    pub members: u64,
}

pub fn classes_ref(inputs: u8) -> &'static [Class] {
    assert!(
        inputs <= 4,
        "the census enumerates every function, so at most four inputs"
    );

    static CACHE: [OnceLock<Vec<Class>>; 5] = [
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
    ];

    CACHE[inputs as usize].get_or_init(|| compute_classes(inputs))
}

pub fn classes(inputs: u8) -> Vec<Class> {
    classes_ref(inputs).to_vec()
}

fn compute_classes(inputs: u8) -> Vec<Class> {
    let orders = permutations(inputs);
    let count = 1u64 << (1u32 << inputs);
    let mut seen = vec![false; count as usize];
    let mut found = Vec::new();

    for bits in 0..count {
        if seen[bits as usize] {
            continue;
        }

        let table = Table::new(inputs, bits);
        let mut orbit = BTreeSet::new();

        for order in &orders {
            for flips in 0..1u32 << inputs {
                for negate in [false, true] {
                    orbit.insert(table.transform(order, flips, negate).bits);
                }
            }
        }

        for &member in &orbit {
            seen[member as usize] = true;
        }

        found.push(Class {
            representative: Table::new(inputs, *orbit.iter().next().unwrap_or(&bits)),
            members: orbit.len() as u64,
        });
    }

    found
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Census {
    pub inputs: u8,
    pub classes: usize,
    pub functions: u64,
    pub by_size: Vec<u64>,
    pub unresolved: usize,
    pub lemmas: u64,
    pub millis: u64,
    pub hardest: Vec<Exact>,
    #[serde(default)]
    pub sizes: Vec<(Table, usize)>,
}

pub fn census(inputs: u8, budget: &Budget, workers: usize) -> anyhow::Result<Census> {
    census_by(inputs, budget, workers, &Method::default())
}

pub fn census_by(
    inputs: u8,
    budget: &Budget,
    workers: usize,
    method: &Method,
) -> anyhow::Result<Census> {
    let began = Instant::now();
    let deadline = began + budget.limit;
    let all = classes_ref(inputs);
    let next = AtomicUsize::new(0);
    let failed = AtomicBool::new(false);
    let results: Mutex<Vec<(Class, Exact)>> = Mutex::new(Vec::with_capacity(all.len()));
    let failure: Mutex<Option<anyhow::Error>> = Mutex::new(None);
    let ceiling = 1usize << inputs;

    std::thread::scope(|scope| {
        for _ in 0..workers.max(1) {
            scope.spawn(|| loop {
                if failed.load(Ordering::Relaxed) || budget.cancel.load(Ordering::Relaxed) {
                    break;
                }

                let remaining = deadline.saturating_duration_since(Instant::now());

                if remaining.is_zero() {
                    break;
                }

                let at = next.fetch_add(1, Ordering::Relaxed);

                let Some(class) = all.get(at) else {
                    break;
                };

                let step_budget = Budget {
                    limit: remaining,
                    cancel: budget.cancel.clone(),
                    progress: budget.progress.clone(),
                    proofs: budget.proofs.clone(),
                };

                match exact_with(class.representative, &step_budget, ceiling, &[], method) {
                    Ok(found) => results
                        .lock()
                        .expect("census lock")
                        .push((class.clone(), found)),
                    Err(error) => {
                        failure.lock().expect("census lock").get_or_insert(error);
                        failed.store(true, Ordering::Relaxed);
                        break;
                    }
                }
            });
        }
    });

    if let Some(error) = failure.into_inner().expect("census lock") {
        return Err(error);
    }

    let results = results.into_inner().expect("census lock");
    let mut by_size = vec![0u64; ceiling + 1];
    let mut unresolved = all.len().saturating_sub(results.len());
    let mut lemmas = 0;
    let mut largest = 0;

    for (class, found) in &results {
        lemmas += found
            .attempts
            .iter()
            .filter_map(|attempt| match &attempt.outcome {
                crate::synth::Outcome::Impossible { proof } => Some(proof.lemmas),
                _ => None,
            })
            .sum::<u64>();

        match found.size {
            Some(size) => {
                by_size[size] += class.members;
                largest = largest.max(size);
            }
            None => unresolved += 1,
        }
    }

    by_size.truncate(largest + 1);

    let sizes = results
        .iter()
        .filter_map(|(class, found)| found.size.map(|size| (class.representative, size)))
        .collect();

    let hardest = results
        .iter()
        .filter(|(_, found)| found.size == Some(largest))
        .map(|(_, found)| found.clone())
        .collect();

    Ok(Census {
        inputs,
        classes: results.len(),
        functions: results.iter().map(|(class, _)| class.members).sum(),
        by_size,
        unresolved,
        lemmas,
        millis: began.elapsed().as_millis() as u64,
        hardest,
        sizes,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verified {
    Agrees,
    Disagrees,
    Unfinished,
}

pub fn verify_census_by(
    inputs: u8,
    reference: &[(Table, usize)],
    lemmas: &Lemmas,
    budget: &Budget,
    workers: usize,
    method: &Method,
) -> anyhow::Result<Verified> {
    if reference.len() != classes_ref(inputs).len() {
        return Ok(Verified::Disagrees);
    }

    let deadline = Instant::now() + budget.limit;
    let mut tasks: Vec<(Table, usize)> = reference.to_vec();

    tasks.sort_by_key(|&(_, size)| std::cmp::Reverse(size));

    let halt = Arc::new(AtomicBool::new(false));
    let disagrees = AtomicBool::new(false);
    let unfinished = AtomicBool::new(false);
    let failure: Mutex<Option<anyhow::Error>> = Mutex::new(None);

    let answer =
        |table: Table, gates: usize, remaining: Duration| -> anyhow::Result<Option<bool>> {
            if gates == 0 {
                return Ok(Some(table.free().is_some()));
            }

            let step = Budget {
                limit: remaining,
                cancel: halt.clone(),
                progress: budget.progress.clone(),
                proofs: budget.proofs.clone(),
            };
            let (cut, side, pair) = lemmas.cuts(table, gates);
            let tried = attempt_full(table, gates, &step, false, &cut, &side, &pair, method)?;

            Ok(match tried.outcome {
                Outcome::Found { .. } => Some(true),
                Outcome::Impossible { .. } => Some(false),
                Outcome::Unknown { reason } => {
                    if reason.starts_with(PROOF_FAILED) {
                        disagrees.store(true, Ordering::Relaxed);
                    }

                    None
                }
            })
        };

    let phase = |exists: bool| {
        let next = AtomicUsize::new(0);

        std::thread::scope(|scope| {
            for _ in 0..workers.max(1) {
                scope.spawn(|| loop {
                    if halt.load(Ordering::Relaxed) || budget.cancel.load(Ordering::Relaxed) {
                        break;
                    }

                    let remaining = deadline.saturating_duration_since(Instant::now());

                    if remaining.is_zero() {
                        unfinished.store(true, Ordering::Relaxed);
                        halt.store(true, Ordering::Relaxed);

                        break;
                    }

                    let at = next.fetch_add(1, Ordering::Relaxed);

                    let Some(&(table, size)) = tasks.get(at) else {
                        break;
                    };

                    let gates = if exists {
                        size
                    } else if size == 0 {
                        continue;
                    } else {
                        size - 1
                    };

                    match answer(table, gates, remaining) {
                        Ok(Some(found)) if found == exists => {}
                        Ok(Some(_)) => {
                            disagrees.store(true, Ordering::Relaxed);
                            halt.store(true, Ordering::Relaxed);

                            break;
                        }
                        Ok(None) => {
                            unfinished.store(true, Ordering::Relaxed);
                            halt.store(true, Ordering::Relaxed);

                            break;
                        }
                        Err(error) => {
                            failure.lock().expect("census lock").get_or_insert(error);
                            halt.store(true, Ordering::Relaxed);

                            break;
                        }
                    }
                });
            }
        });
    };

    phase(true);

    if !halt.load(Ordering::Relaxed) && !budget.cancel.load(Ordering::Relaxed) {
        phase(false);
    }

    if let Some(error) = failure.into_inner().expect("census lock") {
        return Err(error);
    }

    if disagrees.load(Ordering::Relaxed) {
        return Ok(Verified::Disagrees);
    }

    if unfinished.load(Ordering::Relaxed) || budget.cancel.load(Ordering::Relaxed) {
        return Ok(Verified::Unfinished);
    }

    Ok(Verified::Agrees)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lemmas::Source;

    #[test]
    fn classes_partition_every_function() {
        for (inputs, expected) in [(2u8, 4usize), (3, 14), (4, 222)] {
            let found = classes(inputs);

            assert_eq!(found.len(), expected, "{inputs} inputs");
            assert_eq!(
                found.iter().map(|class| class.members).sum::<u64>(),
                1u64 << (1u32 << inputs)
            );
        }
    }

    #[test]
    fn knuths_table_counts_every_four_input_function() {
        assert_eq!(KNUTH_FOUR.iter().sum::<u64>(), 65536);
    }

    #[test]
    fn a_census_error_does_not_cancel_the_parent_budget() {
        let budget = Budget::new(
            std::time::Duration::from_secs(30),
            std::env::temp_dir().join(format!("gates-census-err-{}", std::process::id())),
        );
        let mut bad = Method::default();

        bad.options.insert("nonexistent_option".into(), 0);

        let err = census_by(2, &budget, 2, &bad);

        assert!(err.is_err());
        assert!(!budget.cancel.load(Ordering::Relaxed));
    }

    #[test]
    fn the_fast_check_accepts_the_true_census_and_rejects_a_wrong_size() {
        let budget = Budget::new(
            Duration::from_secs(60),
            std::env::temp_dir().join(format!("gates-verify-census-{}", std::process::id())),
        );
        let baseline = census(3, &budget, 2).unwrap();
        let mut lemmas = Lemmas::default();

        for (table, size) in census(2, &budget, 2).unwrap().sizes {
            lemmas.learn(table, size, true, Source::Census);
        }

        let method = Method::default();
        let check = |sizes: &[(Table, usize)]| {
            verify_census_by(3, sizes, &lemmas, &budget, 2, &method).unwrap()
        };

        assert_eq!(check(&baseline.sizes), Verified::Agrees);

        let mut tampered = baseline.sizes.clone();
        let entry = tampered.iter_mut().find(|(_, size)| *size >= 2).unwrap();

        entry.1 -= 1;

        assert_eq!(check(&tampered), Verified::Disagrees);
        assert!(!budget.cancel.load(Ordering::Relaxed));
    }

    #[test]
    fn the_fast_check_feeds_cuts_so_a_false_bound_is_caught() {
        let budget = Budget::new(
            Duration::from_secs(60),
            std::env::temp_dir().join(format!("gates-verify-cuts-{}", std::process::id())),
        );
        let baseline = census(3, &budget, 2).unwrap();
        let mut lemmas = Lemmas::default();

        for (table, size) in census(2, &budget, 2).unwrap().sizes {
            lemmas.learn(table, size + 2, false, Source::Census);
        }

        assert_eq!(
            verify_census_by(3, &baseline.sizes, &lemmas, &budget, 2, &Method::default()).unwrap(),
            Verified::Disagrees
        );
    }

    #[test]
    fn the_fast_check_reports_running_out_of_time_as_unfinished() {
        let proofs = std::env::temp_dir().join(format!("gates-verify-time-{}", std::process::id()));
        let baseline = census(3, &Budget::new(Duration::from_secs(60), &proofs), 2).unwrap();

        assert_eq!(
            verify_census_by(
                3,
                &baseline.sizes,
                &Lemmas::default(),
                &Budget::new(Duration::ZERO, &proofs),
                2,
                &Method::default()
            )
            .unwrap(),
            Verified::Unfinished
        );
    }
}
