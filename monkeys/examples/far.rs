use monkeys::line::parse;
use monkeys::machine::{Config, Table};
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let dn = args.next().expect("dn");
    let k: u64 = args.next().expect("k").parse().expect("k");
    let table = Table::new(&parse(&dn).expect("dn")).expect("machine");
    let t = Instant::now();
    let mut c = Config::start();
    let mut last = 0u8;
    while c.figures < k {
        let line = *table.get(c.state, c.read()).expect("runs forever");
        if line.prints_figure() {
            last = (line.print - 1) as u8;
        }
        c.apply(&line);
    }
    println!(
        "figure {k} = {last} after {} steps, span {}..{}, {:.1}s",
        c.time,
        c.lo,
        c.hi,
        t.elapsed().as_secs_f64()
    );
}
