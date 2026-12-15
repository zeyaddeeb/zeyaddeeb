use super::line::Move;
use super::machine::Table;
use std::collections::{HashMap, HashSet};

pub const EDGE: u8 = u8::MAX;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Closure {
    Figures,
    Silent,
    Endless,
    Open,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct Local {
    state: u16,
    head: u8,
    left: Vec<u8>,
    right: Vec<u8>,
}

#[derive(Default)]
struct Grams {
    all: HashSet<Vec<u8>>,
    after: HashMap<Vec<u8>, Vec<u8>>,
}

impl Grams {
    fn seeded(n: usize) -> Grams {
        let mut g = Grams::default();
        g.add(vec![EDGE; n]);
        g
    }

    fn add(&mut self, gram: Vec<u8>) -> bool {
        if self.all.contains(&gram) {
            return false;
        }
        let (body, last) = gram.split_at(gram.len() - 1);
        self.after.entry(body.to_vec()).or_default().push(last[0]);
        self.all.insert(gram);
        true
    }

    fn next(&self, body: &[u8]) -> &[u8] {
        self.after.get(body).map(Vec::as_slice).unwrap_or(&[])
    }
}

fn pop(grams: &Grams, window: &[u8]) -> Vec<(u8, Vec<u8>)> {
    if window[0] == EDGE {
        return vec![(0, window.to_vec())];
    }
    grams
        .next(&window[1..])
        .iter()
        .map(|&x| {
            let mut popped = window[1..].to_vec();
            popped.push(x);
            (window[0], popped)
        })
        .collect()
}

pub fn close(table: &Table, n: usize, cap: usize) -> Closure {
    let start = Local {
        state: 1,
        head: 0,
        left: vec![EDGE; n],
        right: vec![EDGE; n],
    };
    let mut left = Grams::seeded(n);
    let mut right = Grams::seeded(n);
    let mut index: HashMap<Local, usize> = HashMap::new();
    let mut nodes: Vec<Local> = Vec::new();
    index.insert(start.clone(), 0);
    nodes.push(start);
    let mut edges: HashSet<(usize, usize, bool)> = HashSet::new();
    loop {
        let grams = left.all.len() + right.all.len();
        let mut i = 0;
        while i < nodes.len() {
            if nodes.len() > cap {
                return Closure::Open;
            }
            let at = nodes[i].clone();
            let Some(line) = table.get(at.state, at.head) else {
                return Closure::Open;
            };
            let print = line.print as u8;
            let figure = line.prints_figure();
            let mut succ = Vec::new();
            match line.step {
                Move::Stay => succ.push(Local {
                    state: line.next,
                    head: print,
                    left: at.left.clone(),
                    right: at.right.clone(),
                }),
                Move::Right => {
                    let mut pushed = vec![print];
                    pushed.extend_from_slice(&at.left[..n - 1]);
                    left.add(pushed.clone());
                    for (head, popped) in pop(&right, &at.right) {
                        succ.push(Local {
                            state: line.next,
                            head,
                            left: pushed.clone(),
                            right: popped,
                        });
                    }
                }
                Move::Left => {
                    let mut pushed = vec![print];
                    pushed.extend_from_slice(&at.right[..n - 1]);
                    right.add(pushed.clone());
                    for (head, popped) in pop(&left, &at.left) {
                        succ.push(Local {
                            state: line.next,
                            head,
                            left: popped,
                            right: pushed.clone(),
                        });
                    }
                }
            }
            for s in succ {
                let j = match index.get(&s) {
                    Some(&j) => j,
                    None => {
                        index.insert(s.clone(), nodes.len());
                        nodes.push(s);
                        nodes.len() - 1
                    }
                };
                edges.insert((i, j, figure));
            }
            i += 1;
        }
        if left.all.len() + right.all.len() == grams {
            break;
        }
    }
    if every_silent_loop_ends(&nodes, &edges, table, n) {
        Closure::Figures
    } else if figures_are_transient(nodes.len(), &edges) {
        Closure::Silent
    } else {
        Closure::Endless
    }
}

fn figures_are_transient(count: usize, edges: &HashSet<(usize, usize, bool)>) -> bool {
    let mut out = vec![Vec::new(); count];
    for &(a, b, _) in edges {
        out[a].push(b);
    }
    let comp = components(count, &out);
    edges
        .iter()
        .all(|&(a, b, figure)| !figure || comp[a] != comp[b])
}

fn components(count: usize, out: &[Vec<usize>]) -> Vec<usize> {
    let mut order = Vec::with_capacity(count);
    let mut seen = vec![false; count];
    for root in 0..count {
        if seen[root] {
            continue;
        }
        seen[root] = true;
        let mut stack = vec![(root, 0usize)];
        while let Some((v, k)) = stack.pop() {
            if k < out[v].len() {
                stack.push((v, k + 1));
                let w = out[v][k];
                if !seen[w] {
                    seen[w] = true;
                    stack.push((w, 0));
                }
            } else {
                order.push(v);
            }
        }
    }
    let mut back = vec![Vec::new(); count];
    for (v, ws) in out.iter().enumerate() {
        for &w in ws {
            back[w].push(v);
        }
    }
    let mut comp = vec![usize::MAX; count];
    let mut next = 0;
    for &root in order.iter().rev() {
        if comp[root] != usize::MAX {
            continue;
        }
        comp[root] = next;
        let mut stack = vec![root];
        while let Some(v) = stack.pop() {
            for &w in &back[v] {
                if comp[w] == usize::MAX {
                    comp[w] = next;
                    stack.push(w);
                }
            }
        }
        next += 1;
    }
    comp
}

fn every_silent_loop_ends(
    nodes: &[Local],
    edges: &HashSet<(usize, usize, bool)>,
    table: &Table,
    n: usize,
) -> bool {
    let count = nodes.len();
    let step = |v: usize| {
        table
            .get(nodes[v].state, nodes[v].head)
            .map(|l| l.step)
            .expect("closed pictures have lines")
    };
    let mut out = vec![Vec::new(); count];
    for &(a, b, figure) in edges {
        if !figure {
            out[a].push(b);
        }
    }
    let comp = components(count, &out);
    let mut members: HashMap<usize, Vec<usize>> = HashMap::new();
    for (v, &c) in comp.iter().enumerate() {
        members.entry(c).or_default().push(v);
    }
    for group in members.values() {
        let mut inside: Vec<(usize, usize)> = Vec::new();
        for &a in group {
            for &b in &out[a] {
                if comp[b] == comp[a] {
                    inside.push((a, b));
                }
            }
        }
        if inside.is_empty() {
            continue;
        }
        let moves: HashSet<Move> = inside.iter().map(|&(a, _)| step(a)).collect();
        let way = match (moves.contains(&Move::Left), moves.contains(&Move::Right)) {
            (true, false) => Move::Left,
            (false, true) => Move::Right,
            _ => return false,
        };
        let stays: Vec<(usize, usize)> = inside
            .iter()
            .copied()
            .filter(|&(a, _)| step(a) == Move::Stay)
            .collect();
        if has_cycle(group, &stays) {
            return false;
        }
        let blank = vec![EDGE; n];
        let fresh = group.iter().any(|&v| {
            let ahead = match way {
                Move::Right => &nodes[v].right,
                _ => &nodes[v].left,
            };
            nodes[v].head == 0 && *ahead == blank
        });
        if fresh {
            return false;
        }
    }
    true
}

fn has_cycle(group: &[usize], edges: &[(usize, usize)]) -> bool {
    let mut indegree: HashMap<usize, usize> = group.iter().map(|&v| (v, 0)).collect();
    for &(_, b) in edges {
        *indegree.get_mut(&b).expect("member") += 1;
    }
    let mut ready: Vec<usize> = indegree
        .iter()
        .filter(|(_, &d)| d == 0)
        .map(|(&v, _)| v)
        .collect();
    let mut removed = 0;
    while let Some(v) = ready.pop() {
        removed += 1;
        for &(a, b) in edges {
            if a == v {
                let d = indegree.get_mut(&b).expect("member");
                *d -= 1;
                if *d == 0 {
                    ready.push(b);
                }
            }
        }
    }
    removed < group.len()
}

pub fn prove(
    table: &Table,
    widths: std::ops::RangeInclusive<usize>,
    cap: usize,
) -> Option<(usize, Closure)> {
    widths
        .map(|n| (n, close(table, n, cap)))
        .find(|(_, c)| matches!(c, Closure::Figures | Closure::Silent))
}
