use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    hash::{BuildHasherDefault, Hasher},
    io::{BufRead, Write},
    time::Instant,
};

#[derive(Default)]
struct IdHasher(u64);

impl Hasher for IdHasher {
    fn finish(&self) -> u64 {
        let mut x = self.0;
        x ^= x >> 33;
        x = x.wrapping_mul(0xff51_afd7_ed55_8ccd);
        x ^= x >> 33;
        x = x.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
        x ^ (x >> 33)
    }

    fn write(&mut self, bytes: &[u8]) {
        let mut h = self.0;
        for &b in bytes {
            h = h.wrapping_mul(0x517c_c1b7_2722_0a95) ^ u64::from(b);
        }
        self.0 = h;
    }

    fn write_i64(&mut self, i: i64) {
        self.0 = i as u64;
    }
}

type FastMap<K, V> = HashMap<K, V, BuildHasherDefault<IdHasher>>;

pub trait ProofSink: Write {
    fn overflowed(&self) -> bool {
        false
    }
}

impl ProofSink for Vec<u8> {}

impl<W: ProofSink + ?Sized> ProofSink for &mut W {
    fn overflowed(&self) -> bool {
        (**self).overflowed()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checked {
    pub lemmas: u64,
    pub deletions: u64,
    pub hints: u64,
    #[serde(default)]
    pub check_millis: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Value {
    Unset,
    True,
    False,
}

#[derive(Default)]
struct Assignment {
    values: Vec<Option<bool>>,
    trail: Vec<usize>,
}

impl Assignment {
    #[inline]
    fn value(&self, literal: i32) -> Value {
        let var = literal.unsigned_abs() as usize;

        match self.values.get(var).copied().flatten() {
            None => Value::Unset,
            Some(positive) if positive == (literal > 0) => Value::True,
            Some(_) => Value::False,
        }
    }

    #[inline]
    fn make_true(&mut self, literal: i32) -> bool {
        match self.value(literal) {
            Value::True => true,
            Value::False => false,
            Value::Unset => {
                let var = literal.unsigned_abs() as usize;

                if var >= self.values.len() {
                    self.values.resize(var + 1, None);
                }

                self.values[var] = Some(literal > 0);
                self.trail.push(var);

                true
            }
        }
    }

    #[inline]
    fn truncate(&mut self, len: usize) {
        for var in self.trail.drain(len..) {
            self.values[var] = None;
        }
    }

    #[inline]
    fn clear(&mut self) {
        self.truncate(0);
    }
}

#[derive(Clone, Copy)]
struct Span {
    start: u32,
    len: u32,
}

fn sorted(clause: &[i32]) -> Vec<i32> {
    let mut clause = clause.to_vec();

    clause.sort_unstable();
    clause.dedup();
    clause
}

pub struct Checker<W: ProofSink> {
    expected: Vec<Vec<i32>>,
    expected_count: usize,
    originals: usize,
    arena: Vec<i32>,
    live_lits: usize,
    clauses: FastMap<i64, Span>,
    renamed: FastMap<i64, u64>,
    pending_deletes: Vec<u64>,
    newest: u64,
    assignment: Assignment,
    out: Option<W>,
    overflowed: bool,
    checked: Checked,
    check_nanos: u64,
    refuted: bool,
    fault: Option<String>,
}

impl<W: ProofSink> Checker<W> {
    pub fn new(expected: &[Vec<i32>], out: Option<W>) -> Self {
        let expected_count = expected.len();
        let initial_lits: usize = expected.iter().map(Vec::len).sum();

        Checker {
            expected: expected.iter().map(|clause| sorted(clause)).collect(),
            expected_count,
            originals: 0,
            arena: Vec::with_capacity(initial_lits.max(1024)),
            live_lits: 0,
            clauses: FastMap::with_capacity_and_hasher(expected_count * 2, Default::default()),
            renamed: if out.is_some() {
                FastMap::with_capacity_and_hasher(expected_count * 2, Default::default())
            } else {
                FastMap::default()
            },
            pending_deletes: Vec::new(),
            newest: expected_count as u64,
            assignment: Assignment::default(),
            out,
            overflowed: false,
            checked: Checked::default(),
            check_nanos: 0,
            refuted: false,
            fault: None,
        }
    }

    fn fail(&mut self, fault: String) {
        if self.fault.is_none() {
            self.fault = Some(fault);
        }
    }

    fn compact(&mut self) {
        let mut next = Vec::with_capacity(self.live_lits.max(1024));

        for span in self.clauses.values_mut() {
            let start = span.start as usize;
            let len = span.len as usize;
            let new_start = next.len() as u32;

            next.extend_from_slice(&self.arena[start..start + len]);
            span.start = new_start;
        }

        self.arena = next;
    }

    fn insert_clause(&mut self, id: i64, lits: &[i32]) {
        if self.arena.len().saturating_add(lits.len()) > u32::MAX as usize
            || self.arena.len() > 2 * self.live_lits.max(65_536)
        {
            self.compact();
        }

        let start = self.arena.len() as u32;
        self.arena.extend_from_slice(lits);
        self.live_lits += lits.len();
        self.clauses.insert(
            id,
            Span {
                start,
                len: lits.len() as u32,
            },
        );
    }

    fn note_overflow(&mut self) {
        self.overflowed = true;
        self.renamed = FastMap::default();
        self.pending_deletes.clear();
    }

    pub fn original(&mut self, id: i64, clause: &[i32]) {
        if self.fault.is_some() {
            return;
        }

        let Some(expected) = self.expected.get(self.originals) else {
            return self.fail(format!("clause {id} was never part of the formula"));
        };

        if *expected != sorted(clause) {
            return self.fail(format!(
                "original clause {} differs from the formula",
                self.originals + 1
            ));
        }

        self.originals += 1;

        if self.originals == self.expected_count {
            self.expected = Vec::new();
        }

        if self.out.is_some() && !self.overflowed {
            self.renamed.insert(id, self.originals as u64);
        }

        self.insert_clause(id, clause);
    }

    pub fn derived(&mut self, id: i64, lemma: &[i32], hints: &[i64]) {
        if self.fault.is_some() || self.refuted {
            return;
        }

        let began = Instant::now();

        if self.clauses.contains_key(&id) {
            self.check_nanos = self
                .check_nanos
                .saturating_add(began.elapsed().as_nanos() as u64);

            return self.fail(format!("clause {id} is derived twice"));
        }

        let verdict = implied(
            lemma,
            hints,
            &self.clauses,
            &self.arena,
            &mut self.assignment,
        );

        self.assignment.clear();

        if let Err(fault) = verdict {
            self.check_nanos = self
                .check_nanos
                .saturating_add(began.elapsed().as_nanos() as u64);

            return self.fail(format!("lemma {id}: {fault}"));
        }

        let prev_newest = self.newest;
        self.newest += 1;
        self.checked.lemmas += 1;
        self.checked.hints += hints.len() as u64;

        if !self.overflowed {
            if let Some(out) = self.out.as_mut() {
                if out.overflowed() {
                    self.note_overflow();
                } else {
                    if !lemma.is_empty() {
                        self.renamed.insert(id, self.newest);
                    }

                    let renamed = &self.renamed;
                    let pending_deletes = &mut self.pending_deletes;
                    let newest = self.newest;

                    let write_result = (|| -> std::io::Result<()> {
                        if !pending_deletes.is_empty() {
                            write!(out, "{prev_newest} d")?;

                            for &del in pending_deletes.iter() {
                                write!(out, " {del}")?;
                            }

                            out.write_all(b" 0\n")?;
                            pending_deletes.clear();
                        }

                        if out.overflowed() {
                            return Ok(());
                        }

                        write!(out, "{newest}")?;

                        for literal in lemma {
                            write!(out, " {literal}")?;
                        }

                        out.write_all(b" 0")?;

                        for &hint in hints {
                            let abs = hint.abs();
                            let Some(&mapped) = renamed.get(&abs) else {
                                return Err(std::io::Error::new(
                                    std::io::ErrorKind::InvalidData,
                                    format!("hint {hint} has no renamed id"),
                                ));
                            };

                            if hint < 0 {
                                write!(out, " -{mapped}")?;
                            } else {
                                write!(out, " {mapped}")?;
                            }
                        }

                        out.write_all(b" 0\n")
                    })();

                    if let Err(error) = write_result {
                        self.check_nanos = self
                            .check_nanos
                            .saturating_add(began.elapsed().as_nanos() as u64);

                        return self.fail(format!("could not write the proof: {error}"));
                    }

                    if out.overflowed() {
                        self.note_overflow();
                    }
                }
            }
        }

        if lemma.is_empty() {
            self.refuted = true;
        } else {
            self.insert_clause(id, lemma);
        }

        self.check_nanos = self
            .check_nanos
            .saturating_add(began.elapsed().as_nanos() as u64);
    }

    pub fn delete(&mut self, id: i64) {
        if self.fault.is_some() || self.refuted {
            return;
        }

        if let Some(span) = self.clauses.remove(&id) {
            self.live_lits = self.live_lits.saturating_sub(span.len as usize);
            self.checked.deletions += 1;

            if !self.overflowed && self.out.is_some() {
                if let Some(renamed) = self.renamed.remove(&id) {
                    self.pending_deletes.push(renamed);
                }
            }
        }
    }

    pub fn finish(self) -> Result<Checked, String> {
        self.finish_with_output().0
    }

    pub fn finish_with_output(mut self) -> (Result<Checked, String>, Option<W>) {
        if let Some(out) = self.out.as_mut() {
            if let Err(error) = out.flush() {
                self.fail(format!("could not write the proof: {error}"));
            }
        }

        let out = self.out.take();

        (self.verdict(), out)
    }

    fn verdict(mut self) -> Result<Checked, String> {
        if let Some(fault) = self.fault {
            return Err(fault);
        }

        if self.originals != self.expected_count {
            return Err(format!(
                "the solver saw {} of {} clauses",
                self.originals, self.expected_count
            ));
        }

        if !self.refuted {
            return Err("the proof never derives the empty clause".into());
        }

        self.checked.check_millis = self.check_nanos / 1_000_000;

        Ok(self.checked)
    }
}

#[inline]
fn propagate_hint(
    hint: i64,
    clauses: &FastMap<i64, Span>,
    arena: &[i32],
    assignment: &mut Assignment,
) -> Result<bool, String> {
    if hint <= 0 {
        return Err(format!("invalid positive hint {hint}"));
    }

    let span = clauses
        .get(&hint)
        .ok_or_else(|| format!("hint {hint} names no live clause"))?;

    let clause = &arena[span.start as usize..(span.start + span.len) as usize];
    let mut open = None;
    let mut unset = 0;

    for &literal in clause {
        match assignment.value(literal) {
            Value::True => return Ok(false),
            Value::Unset => {
                unset += 1;
                open = Some(literal);
            }
            Value::False => {}
        }
    }

    match (unset, open) {
        (0, _) => Ok(true),
        (1, Some(literal)) => {
            assignment.make_true(literal);
            Ok(false)
        }
        _ => Err(format!("hint {hint} is not unit under the assignment")),
    }
}

fn check_rat(
    lemma: &[i32],
    hints: &[i64],
    first_neg: usize,
    clauses: &FastMap<i64, Span>,
    arena: &[i32],
    assignment: &mut Assignment,
) -> Result<(), String> {
    let Some(&pivot) = lemma.first() else {
        return Err("RAT step cannot derive the empty clause".into());
    };
    let neg_pivot = -pivot;
    let base_len = assignment.trail.len();
    let mut covered = Vec::new();
    let mut idx = first_neg;

    while idx < hints.len() {
        let neg = hints[idx];
        if neg >= 0 {
            return Err(format!("expected negative RAT hint, got {neg}"));
        }

        let target_id = -neg;
        idx += 1;

        let start_extra = idx;
        while idx < hints.len() && hints[idx] > 0 {
            idx += 1;
        }
        let extra = &hints[start_extra..idx];

        let span = clauses
            .get(&target_id)
            .ok_or_else(|| format!("RAT hint {target_id} names no live clause"))?;
        let target_clause = &arena[span.start as usize..(span.start + span.len) as usize];

        if !target_clause.contains(&neg_pivot) {
            return Err(format!(
                "RAT hint {target_id} does not contain negated pivot {neg_pivot}"
            ));
        }

        assignment.truncate(base_len);

        let mut conflicted = false;

        for &q in target_clause {
            if q == neg_pivot {
                continue;
            }
            if !assignment.make_true(-q) {
                conflicted = true;
                break;
            }
        }

        if !conflicted {
            for &hint in extra {
                if propagate_hint(hint, clauses, arena, assignment)? {
                    conflicted = true;
                    break;
                }
            }
        }

        if !conflicted {
            return Err(format!(
                "RAT hints for clause {target_id} end without a conflict"
            ));
        }

        covered.push(target_id);
    }

    assignment.truncate(base_len);
    covered.sort_unstable();

    for (&cid, &span) in clauses {
        let clause = &arena[span.start as usize..(span.start + span.len) as usize];

        if !clause.contains(&neg_pivot) || covered.binary_search(&cid).is_ok() {
            continue;
        }

        let blocked = clause
            .iter()
            .any(|&q| q != neg_pivot && assignment.value(q) == Value::True);

        if !blocked {
            return Err(format!(
                "RAT step omits live clause {cid} containing {neg_pivot}"
            ));
        }
    }

    Ok(())
}

fn implied(
    lemma: &[i32],
    hints: &[i64],
    clauses: &FastMap<i64, Span>,
    arena: &[i32],
    assignment: &mut Assignment,
) -> Result<(), String> {
    for &literal in lemma {
        if !assignment.make_true(-literal) {
            return Ok(());
        }
    }

    let first_neg = hints.iter().position(|&h| h < 0);
    let rup_end = first_neg.unwrap_or(hints.len());

    for &hint in &hints[..rup_end] {
        if propagate_hint(hint, clauses, arena, assignment)? {
            return Ok(());
        }
    }

    if let Some(at) = first_neg {
        return check_rat(lemma, hints, at, clauses, arena, assignment);
    }

    if !lemma.is_empty() && check_rat(lemma, hints, hints.len(), clauses, arena, assignment).is_ok()
    {
        return Ok(());
    }

    Err("the hints end without a conflict".into())
}

fn number<T: std::str::FromStr>(token: &str, line: usize) -> Result<T, String> {
    token
        .parse()
        .map_err(|_| format!("line {line}: {token:?} is not a number"))
}

pub fn check(original: &[Vec<i32>], proof: impl BufRead) -> Result<Checked, String> {
    let mut checker: Checker<Vec<u8>> = Checker::new(original, None);

    for (at, clause) in original.iter().enumerate() {
        checker.original(at as i64 + 1, clause);
    }

    for (at, text) in proof.lines().enumerate() {
        let line = at + 1;
        let text = text.map_err(|error| format!("line {line}: {error}"))?;
        let text = text.trim();

        if text.is_empty() || text.starts_with('c') {
            continue;
        }

        let mut tokens = text.split_ascii_whitespace();
        let id: i64 = number(tokens.next().unwrap_or_default(), line)?;
        let rest: Vec<&str> = tokens.collect();

        if rest.first() == Some(&"d") {
            for token in &rest[1..] {
                let target: i64 = number(token, line)?;

                if target == 0 {
                    break;
                }

                checker.delete(target);
            }

            continue;
        }

        if id <= checker.newest as i64 {
            return Err(format!("line {line}: lemma {id} reuses an old id"));
        }

        let split = rest
            .iter()
            .position(|&token| token == "0")
            .ok_or_else(|| format!("line {line}: the lemma has no terminating 0"))?;

        let lemma = rest[..split]
            .iter()
            .map(|token| number::<i32>(token, line))
            .collect::<Result<Vec<_>, _>>()?;

        let hints = rest[split + 1..]
            .iter()
            .map(|token| number::<i64>(token, line))
            .take_while(|hint| !matches!(hint, Ok(0)))
            .collect::<Result<Vec<_>, _>>()?;

        checker.newest = id as u64 - 1;
        checker.derived(id, &lemma, &hints);

        if let Some(fault) = &checker.fault {
            return Err(format!("line {line}: {fault}"));
        }

        if checker.refuted {
            break;
        }
    }

    checker.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all_four() -> Vec<Vec<i32>> {
        vec![vec![1, 2], vec![1, -2], vec![-1, 2], vec![-1, -2]]
    }

    #[test]
    fn accepts_a_correct_refutation() {
        let proof = "5 1 0 1 2 0\n6 0 5 3 4 0\n";
        let checked = check(&all_four(), proof.as_bytes()).unwrap();

        assert_eq!(checked.lemmas, 2);
        assert_eq!(checked.hints, 5);
    }

    #[test]
    fn rejects_a_lemma_whose_hints_do_not_conflict() {
        let proof = "5 1 0 1 0\n6 0 5 3 4 0\n";

        assert!(check(&all_four(), proof.as_bytes()).is_err());
    }

    #[test]
    fn rejects_hints_that_name_deleted_clauses() {
        let proof = "4 d 1 0\n5 1 0 1 2 0\n6 0 5 3 4 0\n";

        assert!(check(&all_four(), proof.as_bytes())
            .unwrap_err()
            .contains("no live clause"));
    }

    #[test]
    fn rejects_a_proof_that_stops_short() {
        assert!(check(&all_four(), "5 1 0 1 2 0\n".as_bytes()).is_err());
    }

    #[test]
    fn validates_rat_steps_and_rejects_invalid_ones() {
        assert!(check(&all_four(), "5 1 0 -1 0\n".as_bytes())
            .unwrap_err()
            .contains("RAT"));

        let proof = "5 3 -1 -2 0 0\n6 -3 1 0 -5 0\n7 -3 2 0 -5 0\n8 1 0 1 2 0\n9 0 8 3 4 0\n";
        assert!(check(&all_four(), proof.as_bytes()).is_ok());

        let rat_proof = "5 1 0 -3 1 -4 2 0\n6 0 5 3 4 0\n";
        assert!(check(&all_four(), rat_proof.as_bytes()).is_ok());

        let incomplete_rat = "5 1 0 -3 1 0\n6 0 5 3 4 0\n";
        assert!(check(&all_four(), incomplete_rat.as_bytes())
            .unwrap_err()
            .contains("omits live clause 4"));
    }

    #[test]
    fn refuses_to_refute_a_satisfiable_formula() {
        let formula = vec![vec![1, 2], vec![-1, 2]];

        assert!(check(&formula, "3 0 1 2 0\n".as_bytes()).is_err());
    }

    #[test]
    fn online_checking_renumbers_into_a_standard_file() {
        let mut written = Vec::new();
        let mut checker = Checker::new(&all_four(), Some(&mut written));

        for (id, clause) in [
            (10, vec![1, 2]),
            (11, vec![1, -2]),
            (13, vec![-1, 2]),
            (14, vec![-2, -1]),
        ] {
            checker.original(id, &clause);
        }

        checker.derived(12, &[1], &[10, 11]);
        checker.derived(20, &[], &[12, 13, 14]);

        let checked = checker.finish().unwrap();

        assert_eq!(checked.lemmas, 2);

        let text = String::from_utf8(written).unwrap();

        assert_eq!(text, "5 1 0 1 2 0\n6 0 5 3 4 0\n");
        assert!(check(&all_four(), text.as_bytes()).is_ok());
    }

    #[test]
    fn online_checking_catches_a_swapped_original() {
        let mut checker: Checker<Vec<u8>> = Checker::new(&all_four(), None);

        checker.original(1, &[1, 2]);
        checker.original(2, &[1, 3]);

        assert!(checker.finish().unwrap_err().contains("differs"));
    }

    #[test]
    fn deletions_batch_and_release_renamed_ids_and_outputless_skips_map() {
        let mut written = Vec::new();
        let mut checker = Checker::new(&all_four(), Some(&mut written));

        for (id, clause) in [
            (10, vec![1, 2]),
            (11, vec![1, -2]),
            (13, vec![-1, 2]),
            (14, vec![-2, -1]),
        ] {
            checker.original(id, &clause);
        }

        checker.derived(12, &[1], &[10, 11]);
        assert_eq!(checker.renamed.len(), 5);

        checker.delete(10);
        checker.delete(11);
        assert_eq!(checker.renamed.len(), 3);

        checker.derived(20, &[], &[12, 13, 14]);
        assert_eq!(checker.renamed.len(), 3);
        assert!(checker.finish().is_ok());

        let text = String::from_utf8(written).unwrap();
        assert_eq!(text, "5 1 0 1 2 0\n5 d 1 2 0\n6 0 5 3 4 0\n");
        assert!(check(&all_four(), text.as_bytes()).is_ok());

        let mut silent: Checker<Vec<u8>> = Checker::new(&all_four(), None);

        for (id, clause) in [
            (1, vec![1, 2]),
            (2, vec![1, -2]),
            (3, vec![-1, 2]),
            (4, vec![-1, -2]),
        ] {
            silent.original(id, &clause);
        }

        silent.derived(5, &[1], &[1, 2]);
        assert!(silent.renamed.is_empty());
        silent.derived(6, &[], &[5, 3, 4]);
        assert!(silent.finish().is_ok());
    }
}
