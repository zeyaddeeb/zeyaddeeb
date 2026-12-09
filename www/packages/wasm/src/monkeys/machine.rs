use super::line::{Key, Line};

#[derive(Clone, Debug)]
pub struct Table {
    lines: Vec<Line>,
}

impl Table {
    pub fn new(lines: &[Line]) -> Option<Table> {
        if !super::line::distinct(lines) || lines.iter().any(|l| l.print > u8::MAX as u16) {
            return None;
        }
        Some(Table {
            lines: lines.to_vec(),
        })
    }

    pub fn lines(&self) -> &[Line] {
        &self.lines
    }

    pub fn get(&self, state: u16, read: u8) -> Option<&Line> {
        self.lines
            .iter()
            .find(|l| l.state == state && l.read == read as u16)
    }
}

#[derive(Clone, Debug)]
pub struct Config {
    cells: Vec<u8>,
    left: i64,
    pub head: i64,
    pub state: u16,
    pub time: u64,
    pub figures: u64,
    pub lo: i64,
    pub hi: i64,
}

impl Default for Config {
    fn default() -> Self {
        Config::start()
    }
}

impl Config {
    pub fn start() -> Config {
        Config {
            cells: vec![0; 16],
            left: -8,
            head: 0,
            state: 1,
            time: 0,
            figures: 0,
            lo: 0,
            hi: 0,
        }
    }

    pub fn cell(&self, pos: i64) -> u8 {
        let i = pos - self.left;
        if i < 0 || i >= self.cells.len() as i64 {
            0
        } else {
            self.cells[i as usize]
        }
    }

    pub fn read(&self) -> u8 {
        self.cell(self.head)
    }

    fn put(&mut self, value: u8) {
        let mut i = self.head - self.left;
        if i < 0 {
            let grow = (self.cells.len().max(16) as i64).max(-i);
            let mut cells = vec![0; grow as usize];
            cells.extend_from_slice(&self.cells);
            self.cells = cells;
            self.left -= grow;
            i += grow;
        } else if i >= self.cells.len() as i64 {
            let grow = (self.cells.len().max(16) as i64).max(i + 1 - self.cells.len() as i64);
            self.cells.resize(self.cells.len() + grow as usize, 0);
        }
        self.cells[i as usize] = value;
    }

    pub fn missing(&self, table: &Table) -> Option<Key> {
        let read = self.read();
        match table.get(self.state, read) {
            Some(_) => None,
            None => Some(Key {
                state: self.state,
                read: read as u16,
            }),
        }
    }

    pub fn apply(&mut self, line: &Line) {
        if line.print != self.read() as u16 {
            self.put(line.print as u8);
        }
        if line.prints_figure() {
            self.figures += 1;
        }
        self.head += line.step.shift();
        self.state = line.next;
        self.time += 1;
        self.lo = self.lo.min(self.head);
        self.hi = self.hi.max(self.head);
    }

    pub fn step(&mut self, table: &Table) -> Option<Key> {
        let read = self.read();
        match table.get(self.state, read) {
            Some(line) => {
                let line = *line;
                self.apply(&line);
                None
            }
            None => Some(Key {
                state: self.state,
                read: read as u16,
            }),
        }
    }

    pub fn same(&self, other: &Config) -> bool {
        if self.state != other.state || self.head != other.head {
            return false;
        }
        let from = self.left.min(other.left);
        let to = (self.left + self.cells.len() as i64).max(other.left + other.cells.len() as i64);
        (from..to).all(|p| self.cell(p) == other.cell(p))
    }

    pub fn window(&self, from: i64, out: &mut [u8]) {
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = self.cell(from + i as i64);
        }
    }

    pub fn tape(&self) -> (i64, Vec<u8>) {
        let first = self.cells.iter().position(|&c| c != 0);
        let last = self.cells.iter().rposition(|&c| c != 0);
        match (first, last) {
            (Some(a), Some(b)) => (self.left + a as i64, self.cells[a..=b].to_vec()),
            _ => (0, Vec::new()),
        }
    }
}
