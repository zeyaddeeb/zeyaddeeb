use crate::line::Move;
use crate::machine::Table;

#[derive(Default)]
struct Side {
    runs: Vec<(u8, u64)>,
}

impl Side {
    fn push(&mut self, symbol: u8, count: u64) {
        if count == 0 {
            return;
        }
        match self.runs.last_mut() {
            Some((s, n)) if *s == symbol => *n += count,
            _ => self.runs.push((symbol, count)),
        }
    }

    fn pop(&mut self) -> u8 {
        match self.runs.last_mut() {
            None => 0,
            Some((s, n)) => {
                let symbol = *s;
                *n -= 1;
                if *n == 0 {
                    self.runs.pop();
                }
                symbol
            }
        }
    }

    fn run_of(&self, symbol: u8) -> Option<u64> {
        match self.runs.last() {
            None if symbol == 0 => None,
            None => Some(0),
            Some(&(s, n)) if s == symbol => {
                if symbol == 0 && self.runs.len() == 1 {
                    None
                } else {
                    Some(n)
                }
            }
            Some(_) => Some(0),
        }
    }

    fn take(&mut self, count: u64) {
        let mut left = count;
        while left > 0 {
            let Some((_, n)) = self.runs.last_mut() else {
                return;
            };
            if *n > left {
                *n -= left;
                return;
            }
            left -= *n;
            self.runs.pop();
        }
    }
}

pub struct Fast<'a> {
    table: &'a Table,
    left: Side,
    right: Side,
    current: u8,
    pub state: u16,
    pub time: u64,
    pub figures: u64,
}

pub enum Burst {
    Figures { value: u8, count: u64 },
    Forever { value: u8 },
    Quiet,
    Halted,
    Stalled,
}

impl<'a> Fast<'a> {
    pub fn new(table: &'a Table) -> Fast<'a> {
        Fast {
            table,
            left: Side::default(),
            right: Side::default(),
            current: 0,
            state: 1,
            time: 0,
            figures: 0,
        }
    }

    pub fn advance(&mut self) -> Burst {
        let Some(&line) = self.table.get(self.state, self.current) else {
            return Burst::Halted;
        };
        let print = line.print as u8;
        let figure = line.prints_figure();
        let value = print.saturating_sub(1);
        let (ahead, behind) = match line.step {
            Move::Right => (&mut self.right, &mut self.left),
            Move::Left => (&mut self.left, &mut self.right),
            Move::Stay => {
                self.current = print;
                self.state = line.next;
                self.time += 1;
                if figure {
                    self.figures += 1;
                    return Burst::Figures { value, count: 1 };
                }
                return Burst::Quiet;
            }
        };
        let sweep = if line.next == self.state {
            ahead.run_of(self.current)
        } else {
            Some(0)
        };
        let Some(extra) = sweep else {
            return if figure {
                Burst::Forever { value }
            } else {
                Burst::Stalled
            };
        };
        let count = 1 + extra;
        behind.push(print, count);
        ahead.take(extra);
        self.current = ahead.pop();
        self.state = line.next;
        self.time += count;
        if figure {
            self.figures += count;
            Burst::Figures { value, count }
        } else {
            Burst::Quiet
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::line::parse;
    use crate::machine::Config;

    fn plain(table: &Table, figures: u64) -> (Vec<u8>, u64) {
        let mut c = Config::start();
        let mut out = Vec::new();
        while c.figures < figures {
            let line = *table.get(c.state, c.read()).expect("runs");
            if line.prints_figure() {
                out.push((line.print - 1) as u8);
            }
            c.apply(&line);
        }
        (out, c.time)
    }

    fn fast(table: &Table, figures: u64) -> (Vec<u8>, u64) {
        let mut f = Fast::new(table);
        let mut out = Vec::new();
        while (out.len() as u64) < figures {
            match f.advance() {
                Burst::Figures { value, count } => {
                    out.extend(std::iter::repeat_n(value, count as usize));
                }
                Burst::Forever { value } => {
                    while (out.len() as u64) < figures {
                        out.push(value);
                    }
                    return (out, u64::MAX);
                }
                Burst::Quiet => {}
                Burst::Halted | Burst::Stalled => panic!("stopped printing"),
            }
        }
        out.truncate(figures as usize);
        (out, f.time)
    }

    #[test]
    fn matches_the_plain_machine_on_closed_rows() {
        for dn in [
            "311323631731133431731323243173133253117",
            "31332531173113353111731113322531111731111335317",
            "3133431117311133253173111323224311173132235317",
        ] {
            let table = Table::new(&parse(dn).expect("dn")).expect("machine");
            let (a, _) = plain(&table, 200_000);
            let (b, _) = fast(&table, 200_000);
            assert_eq!(a, b, "{dn}");
        }
    }
}
