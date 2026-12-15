use crate::decide::{Proof, Side, Verdict};
use crate::line::{Line, Move};
use std::collections::{BTreeMap, BTreeSet};

struct Plain<'a> {
    lines: &'a [Line],
    tape: BTreeMap<i64, u16>,
    head: i64,
    state: u16,
    figures: u64,
    lo: i64,
    hi: i64,
}

impl<'a> Plain<'a> {
    fn new(lines: &'a [Line]) -> Plain<'a> {
        Plain {
            lines,
            tape: BTreeMap::new(),
            head: 0,
            state: 1,
            figures: 0,
            lo: 0,
            hi: 0,
        }
    }

    fn symbol(&self, pos: i64) -> u16 {
        self.tape.get(&pos).copied().unwrap_or(0)
    }

    fn line(&self) -> Option<Line> {
        let read = self.symbol(self.head);
        self.lines
            .iter()
            .find(|l| l.state == self.state && l.read == read)
            .copied()
    }

    fn step(&mut self) -> Result<(), String> {
        let line = self
            .line()
            .ok_or_else(|| format!("no line for q{} at a claimed move", self.state))?;
        if line.print == 0 {
            self.tape.remove(&self.head);
        } else {
            self.tape.insert(self.head, line.print);
        }
        if line.print == 1 || line.print == 2 {
            self.figures += 1;
        }
        self.head += line.step.shift();
        self.state = line.next;
        self.lo = self.lo.min(self.head);
        self.hi = self.hi.max(self.head);
        Ok(())
    }

    fn run(&mut self, steps: u64) -> Result<(), String> {
        for _ in 0..steps {
            self.step()?;
        }
        Ok(())
    }

    fn window(&self, from: i64, width: u64) -> Vec<u16> {
        (0..=width as i64).map(|i| self.symbol(from + i)).collect()
    }
}

fn distinct(lines: &[Line]) -> bool {
    for (i, a) in lines.iter().enumerate() {
        for b in &lines[i + 1..] {
            if a.state == b.state && a.read == b.read {
                return false;
            }
        }
    }
    true
}

type Local = (u16, u16, Vec<u16>, Vec<u16>);

const FRESH: u16 = u16::MAX;

fn popped(grams: &BTreeSet<Vec<u16>>, window: &[u16]) -> Vec<(u16, Vec<u16>)> {
    if window[0] == FRESH {
        return vec![(0, window.to_vec())];
    }
    grams
        .iter()
        .filter(|g| g[..g.len() - 1] == window[1..])
        .map(|g| (window[0], g.clone()))
        .collect()
}

fn reach(from: usize, arrows: &[(usize, usize)], count: usize) -> Vec<bool> {
    let mut seen = vec![false; count];
    let mut todo = vec![from];
    while let Some(v) = todo.pop() {
        for &(a, b) in arrows {
            if a == v && !seen[b] {
                seen[b] = true;
                todo.push(b);
            }
        }
    }
    seen
}

fn closure(lines: &[Line], n: usize) -> Result<Verdict, String> {
    if n == 0 {
        return Err("closed sets need a positive width".into());
    }
    let find = |state: u16, read: u16| lines.iter().find(|l| l.state == state && l.read == read);
    let mut left: BTreeSet<Vec<u16>> = BTreeSet::from([vec![FRESH; n]]);
    let mut right = left.clone();
    let mut seen: BTreeSet<Local> = BTreeSet::from([(1, 0, vec![FRESH; n], vec![FRESH; n])]);
    let mut arrows: BTreeSet<(Local, Local)> = BTreeSet::new();
    loop {
        let before = (seen.len(), left.len(), right.len(), arrows.len());
        let snapshot: Vec<Local> = seen.iter().cloned().collect();
        for at in snapshot {
            let (state, head, l, r) = at.clone();
            let line = find(state, head).ok_or("a reachable picture has no line")?;
            let mut next = Vec::new();
            match line.step {
                Move::Stay => next.push((line.next, line.print, l.clone(), r.clone())),
                Move::Right => {
                    let pushed: Vec<u16> = std::iter::once(line.print)
                        .chain(l[..n - 1].iter().copied())
                        .collect();
                    left.insert(pushed.clone());
                    for (h, w) in popped(&right, &r) {
                        next.push((line.next, h, pushed.clone(), w));
                    }
                }
                Move::Left => {
                    let pushed: Vec<u16> = std::iter::once(line.print)
                        .chain(r[..n - 1].iter().copied())
                        .collect();
                    right.insert(pushed.clone());
                    for (h, w) in popped(&left, &l) {
                        next.push((line.next, h, w, pushed.clone()));
                    }
                }
            }
            for to in next {
                seen.insert(to.clone());
                arrows.insert((at.clone(), to));
            }
        }
        if (seen.len(), left.len(), right.len(), arrows.len()) == before {
            break;
        }
    }
    let pictures: Vec<Local> = seen.into_iter().collect();
    let place = |p: &Local| pictures.binary_search(p).expect("seen");
    let line_at = |v: usize| find(pictures[v].0, pictures[v].1).expect("checked above");
    let all: Vec<(usize, usize)> = arrows.iter().map(|(a, b)| (place(a), place(b))).collect();
    let quiet: Vec<(usize, usize)> = all
        .iter()
        .copied()
        .filter(|&(a, _)| !line_at(a).prints_figure())
        .collect();
    let count = pictures.len();
    let ahead_fresh = |v: usize, way: Move| {
        let ahead = match way {
            Move::Right => &pictures[v].3,
            _ => &pictures[v].2,
        };
        pictures[v].1 == 0 && ahead.iter().all(|&x| x == FRESH)
    };
    let mut figures_forever = true;
    for v in 0..count {
        let from_v = reach(v, &quiet, count);
        if !from_v[v] {
            continue;
        }
        let group: Vec<usize> = (0..count)
            .filter(|&w| from_v[w] && reach(w, &quiet, count)[v])
            .collect();
        let inner: Vec<(usize, usize)> = quiet
            .iter()
            .copied()
            .filter(|(a, b)| group.contains(a) && group.contains(b))
            .collect();
        let ways: BTreeSet<u8> = inner
            .iter()
            .map(|&(a, _)| line_at(a).step.digit())
            .collect();
        let way = match (ways.contains(&b'4'), ways.contains(&b'5')) {
            (true, false) => Move::Left,
            (false, true) => Move::Right,
            _ => {
                figures_forever = false;
                break;
            }
        };
        let stays: Vec<(usize, usize)> = inner
            .iter()
            .copied()
            .filter(|&(a, _)| line_at(a).step == Move::Stay)
            .collect();
        if group.iter().any(|&w| reach(w, &stays, count)[w])
            || group.iter().any(|&w| ahead_fresh(w, way))
        {
            figures_forever = false;
            break;
        }
    }
    if figures_forever {
        return Ok(Verdict::Satisfactory);
    }
    let transient = all
        .iter()
        .filter(|&&(a, _)| line_at(a).prints_figure())
        .all(|&(a, b)| !reach(b, &all, count)[a]);
    if transient {
        return Ok(Verdict::Silent);
    }
    Err("the closed set leaves a loop that may stop printing".into())
}

pub fn check(lines: &[Line], proof: &Proof) -> Result<Verdict, String> {
    if !distinct(lines) {
        return Err("two lines share an m-configuration and symbol".into());
    }
    let mut m = Plain::new(lines);
    match *proof {
        Proof::Closed { width } => closure(lines, width as usize),
        Proof::Stuck { time } => {
            m.run(time)?;
            match m.line() {
                None => Ok(Verdict::Stuck),
                Some(_) => Err("the machine can still move".into()),
            }
        }
        Proof::Cycle { start, period } => {
            if period == 0 {
                return Err("empty cycle".into());
            }
            m.run(start)?;
            let (state, head, tape, figures) = (m.state, m.head, m.tape.clone(), m.figures);
            m.run(period)?;
            if m.state != state || m.head != head || m.tape != tape {
                return Err("configuration does not repeat".into());
            }
            Ok(if m.figures > figures {
                Verdict::Satisfactory
            } else {
                Verdict::Silent
            })
        }
        Proof::Shift {
            start,
            period,
            side,
            width,
        } => {
            if period == 0 {
                return Err("empty period".into());
            }
            m.run(start)?;
            let at_edge = |m: &Plain| match side {
                Side::Right => m.head == m.hi,
                Side::Left => m.head == m.lo,
            };
            if !at_edge(&m) {
                return Err("start is not at the edge".into());
            }
            let w = width as i64;
            let from = |head: i64| match side {
                Side::Right => head - w,
                Side::Left => head,
            };
            let (state, h0, figures) = (m.state, m.head, m.figures);
            let before = m.window(from(h0), width);
            let mut reach = h0;
            for _ in 0..period {
                m.step()?;
                reach = match side {
                    Side::Right => reach.min(m.head),
                    Side::Left => reach.max(m.head),
                };
            }
            let moved = match side {
                Side::Right => m.head > h0 && reach >= h0 - w,
                Side::Left => m.head < h0 && reach <= h0 + w,
            };
            if !moved || !at_edge(&m) || m.state != state {
                return Err("the period does not end at the advanced edge".into());
            }
            if m.window(from(m.head), width) != before {
                return Err("the edge windows differ".into());
            }
            Ok(if m.figures > figures {
                Verdict::Satisfactory
            } else {
                Verdict::Silent
            })
        }
    }
}
