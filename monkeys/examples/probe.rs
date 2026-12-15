use monkeys::cps::close;
use monkeys::line::parse;
use monkeys::machine::Table;

fn main() {
    for dn in std::env::args().skip(1) {
        let lines = parse(&dn).expect("dn");
        let table = Table::new(&lines).expect("machine");
        let res: Vec<String> = (1..=9)
            .map(|n| format!("{n}:{:?}", close(&table, n, 2_000_000)))
            .collect();
        println!("{dn} {}", res.join(" "));
    }
}
