use monkeys::brute;
use monkeys::decide::Limits;
use monkeys::line::{digits, distinct, length, Line};
use monkeys::rank::{Cores, Index};
use monkeys::walk::walk;

fn main() {
    let max: usize = std::env::args()
        .nth(1)
        .map(|s| s.parse().unwrap())
        .unwrap_or(24);
    let samples: usize = std::env::args()
        .nth(2)
        .map(|s| s.parse().unwrap())
        .unwrap_or(40);
    let limits = Limits::default();
    let catalog = brute::lines_up_to(max);
    let mut seed = 0x9e3779b97f4a7c15u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let mut picks: Vec<Vec<Line>> = Vec::new();
    while picks.len() < samples {
        let mut lines: Vec<Line> = Vec::new();
        if next() % 2 == 0 {
            let first: Vec<&Line> = catalog
                .iter()
                .filter(|l| l.state == 1 && l.read == 0 && l.width() <= 11)
                .collect();
            lines.push(*first[(next() % first.len() as u64) as usize]);
        }
        loop {
            let l = catalog[(next() % catalog.len() as u64) as usize];
            if length(&lines) + l.width() > max {
                break;
            }
            lines.push(l);
            if lines.len() >= 3 && next() % 2 == 0 {
                break;
            }
        }
        if !lines.is_empty() && distinct(&lines) && length(&lines) >= 18 && lines.len() >= 2 {
            picks.push(lines);
        }
    }
    let mut bad = 0;
    for lines in &picks {
        let total = length(lines);
        let index = Index::new(total, walk(total, &limits, Cores::default));
        let fast = index.below(lines).unwrap();
        let (slow, _) = brute::rank(lines, &limits);
        let ok = fast == slow as i128;
        if !ok {
            bad += 1;
        }
        println!(
            "{} {} fast={} brute={} {}",
            total,
            digits(lines),
            fast,
            slow,
            if ok { "ok" } else { "MISMATCH" }
        );
    }
    println!("{bad} mismatches of {}", picks.len());
}
