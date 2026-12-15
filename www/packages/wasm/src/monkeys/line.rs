use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Move {
    Left,
    Right,
    Stay,
}

impl Move {
    pub const ALL: [Move; 3] = [Move::Left, Move::Right, Move::Stay];

    pub fn digit(self) -> u8 {
        match self {
            Move::Left => b'4',
            Move::Right => b'5',
            Move::Stay => b'6',
        }
    }

    pub fn shift(self) -> i64 {
        match self {
            Move::Left => -1,
            Move::Right => 1,
            Move::Stay => 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Key {
    pub state: u16,
    pub read: u16,
}

impl Key {
    pub fn cost(self) -> usize {
        self.state as usize + self.read as usize
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Line {
    pub state: u16,
    pub read: u16,
    pub print: u16,
    pub step: Move,
    pub next: u16,
}

impl Line {
    pub fn key(&self) -> Key {
        Key {
            state: self.state,
            read: self.read,
        }
    }

    pub fn width(&self) -> usize {
        6 + self.state as usize + self.read as usize + self.print as usize + self.next as usize
    }

    pub fn prints_figure(&self) -> bool {
        self.print == 1 || self.print == 2
    }

    pub fn write(&self, out: &mut Vec<u8>) {
        out.push(b'3');
        out.extend(std::iter::repeat_n(b'1', self.state as usize));
        out.push(b'3');
        out.extend(std::iter::repeat_n(b'2', self.read as usize));
        out.push(b'3');
        out.extend(std::iter::repeat_n(b'2', self.print as usize));
        out.push(self.step.digit());
        out.push(b'3');
        out.extend(std::iter::repeat_n(b'1', self.next as usize));
        out.push(b'7');
    }

    pub fn digits(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.width());
        self.write(&mut out);
        out
    }

    pub fn cmp_digits(&self, other: &Line) -> Ordering {
        self.digits().cmp(&other.digits())
    }
}

impl fmt::Display for Line {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let step = match self.step {
            Move::Left => 'L',
            Move::Right => 'R',
            Move::Stay => 'N',
        };
        write!(
            f,
            "q{} S{} S{} {} q{}",
            self.state, self.read, self.print, step, self.next
        )
    }
}

pub fn digits(lines: &[Line]) -> String {
    let mut out = Vec::new();
    for line in lines {
        line.write(&mut out);
    }
    String::from_utf8(out).expect("digits are ascii")
}

pub fn letters(dn: &str) -> String {
    dn.chars()
        .map(|c| match c {
            '1' => 'A',
            '2' => 'C',
            '3' => 'D',
            '4' => 'L',
            '5' => 'R',
            '6' => 'N',
            '7' => ';',
            other => other,
        })
        .collect()
}

pub fn length(lines: &[Line]) -> usize {
    lines.iter().map(Line::width).sum()
}

pub fn distinct(lines: &[Line]) -> bool {
    lines
        .iter()
        .enumerate()
        .all(|(i, a)| lines[..i].iter().all(|b| b.key() != a.key()))
}

#[derive(Debug, PartialEq, Eq)]
pub enum ParseError {
    Empty,
    Unexpected { at: usize },
    Unfinished,
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ParseError::Empty => write!(f, "empty description"),
            ParseError::Unexpected { at } => write!(f, "unexpected digit at {at}"),
            ParseError::Unfinished => write!(f, "description ends mid-line"),
        }
    }
}

impl std::error::Error for ParseError {}

struct Cursor<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Cursor<'_> {
    fn expect(&mut self, byte: u8) -> Result<(), ParseError> {
        match self.bytes.get(self.at) {
            Some(&b) if b == byte => {
                self.at += 1;
                Ok(())
            }
            Some(_) => Err(ParseError::Unexpected { at: self.at }),
            None => Err(ParseError::Unfinished),
        }
    }

    fn run(&mut self, byte: u8) -> usize {
        let start = self.at;
        while self.bytes.get(self.at) == Some(&byte) {
            self.at += 1;
        }
        self.at - start
    }

    fn count(&mut self, byte: u8, least: usize) -> Result<u16, ParseError> {
        let n = self.run(byte);
        if n < least {
            return match self.bytes.get(self.at) {
                Some(_) => Err(ParseError::Unexpected { at: self.at }),
                None => Err(ParseError::Unfinished),
            };
        }
        u16::try_from(n).map_err(|_| ParseError::Unexpected { at: self.at })
    }

    fn step(&mut self) -> Result<Move, ParseError> {
        let step = match self.bytes.get(self.at) {
            Some(b'4') => Move::Left,
            Some(b'5') => Move::Right,
            Some(b'6') => Move::Stay,
            Some(_) => return Err(ParseError::Unexpected { at: self.at }),
            None => return Err(ParseError::Unfinished),
        };
        self.at += 1;
        Ok(step)
    }

    fn line(&mut self) -> Result<Line, ParseError> {
        self.expect(b'3')?;
        let state = self.count(b'1', 1)?;
        self.expect(b'3')?;
        let read = self.count(b'2', 0)?;
        self.expect(b'3')?;
        let print = self.count(b'2', 0)?;
        let step = self.step()?;
        self.expect(b'3')?;
        let next = self.count(b'1', 1)?;
        self.expect(b'7')?;
        Ok(Line {
            state,
            read,
            print,
            step,
            next,
        })
    }
}

pub fn parse(dn: &str) -> Result<Vec<Line>, ParseError> {
    let bytes = dn.trim().as_bytes();
    if bytes.is_empty() {
        return Err(ParseError::Empty);
    }
    let mut cursor = Cursor { bytes, at: 0 };
    let mut lines = Vec::new();
    while cursor.at < bytes.len() {
        lines.push(cursor.line()?);
    }
    Ok(lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TURING_I: &str = "31332531173113353111731113322531111731111335317";

    #[test]
    fn reproduces_turings_first_description_number() {
        let lines = parse(TURING_I).unwrap();
        assert_eq!(lines.len(), 4);
        assert_eq!(digits(&lines), TURING_I);
        assert_eq!(
            letters(TURING_I),
            "DADDCRDAA;DAADDRDAAA;DAAADDCCRDAAAA;DAAAADDRDA;"
        );
        assert_eq!(length(&lines), 47);
    }

    #[test]
    fn rejects_malformed_numbers() {
        assert_eq!(parse(""), Err(ParseError::Empty));
        assert_eq!(parse("3133"), Err(ParseError::Unfinished));
        assert!(matches!(parse("313324317313"), Err(ParseError::Unfinished)));
        assert!(matches!(parse("33"), Err(ParseError::Unexpected { at: 1 })));
        assert!(matches!(
            parse("313327317"),
            Err(ParseError::Unexpected { .. })
        ));
    }

    #[test]
    fn lines_never_prefix_each_other() {
        let a = parse("313324317").unwrap()[0];
        let b = parse("3133243117").unwrap()[0];
        assert_eq!(a.cmp_digits(&b), Ordering::Greater);
        assert_eq!(a.width(), 9);
    }
}
