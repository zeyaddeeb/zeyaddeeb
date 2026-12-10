use super::clock::TICKS_PER_SECOND;
use std::collections::VecDeque;

pub const DR: u64 = 0x00;
pub const FR: u64 = 0x18;
pub const IBRD: u64 = 0x24;
pub const FBRD: u64 = 0x28;
pub const LCRH: u64 = 0x2c;
pub const CR: u64 = 0x30;
pub const IFLS: u64 = 0x34;
pub const IMSC: u64 = 0x38;
pub const RIS: u64 = 0x3c;
pub const MIS: u64 = 0x40;
pub const ICR: u64 = 0x44;

pub const FR_BUSY: u32 = 1 << 3;
pub const FR_RXFE: u32 = 1 << 4;
pub const FR_TXFF: u32 = 1 << 5;
pub const FR_TXFE: u32 = 1 << 7;

pub const LCRH_FEN: u32 = 1 << 4;
pub const LCRH_STP2: u32 = 1 << 3;
pub const LCRH_PEN: u32 = 1 << 1;
pub const CR_UARTEN: u32 = 1;
pub const CR_TXE: u32 = 1 << 8;

const FIFO_DEPTH: usize = 32;
const PERIPH_ID: [u32; 8] = [0x11, 0x10, 0x34, 0x00, 0x0d, 0xf0, 0x05, 0xb1];

pub struct Frame {
    pub start: u64,
    pub bit: u64,
    pub byte: u8,
    pub bits: u8,
}

pub struct Pl011 {
    pub clock_hz: u64,
    pub ibrd: u32,
    pub fbrd: u32,
    pub lcrh: u32,
    pub cr: u32,
    pub ifls: u32,
    pub imsc: u32,
    queue: VecDeque<(u64, u64)>,
    last_end: u64,
}

impl Pl011 {
    pub fn new(clock_hz: u64) -> Pl011 {
        Pl011 {
            clock_hz,
            ibrd: 0,
            fbrd: 0,
            lcrh: 0,
            cr: CR_TXE | (1 << 9),
            ifls: 0x12,
            imsc: 0,
            queue: VecDeque::new(),
            last_end: 0,
        }
    }

    pub fn configured(clock_hz: u64, baud: u64) -> Pl011 {
        let mut uart = Pl011::new(clock_hz);
        let scaled = (clock_hz * 4 + baud / 2) / baud;
        uart.ibrd = (scaled >> 6) as u32;
        uart.fbrd = (scaled & 63) as u32;
        uart.lcrh = (3 << 5) | LCRH_FEN;
        uart.cr = CR_UARTEN | CR_TXE | (1 << 9);
        uart
    }

    pub fn bit_ticks(&self) -> u64 {
        let divisor = 64 * self.ibrd as u128 + self.fbrd as u128;
        if divisor == 0 {
            return 0;
        }
        (16 * divisor * TICKS_PER_SECOND as u128 / (64 * self.clock_hz as u128)) as u64
    }

    pub fn frame_bits(&self) -> u8 {
        let data = 5 + ((self.lcrh >> 5) & 3) as u8;
        let parity = (self.lcrh & LCRH_PEN != 0) as u8;
        let stop = if self.lcrh & LCRH_STP2 != 0 { 2 } else { 1 };
        1 + data + parity + stop
    }

    fn depth(&self) -> usize {
        if self.lcrh & LCRH_FEN != 0 {
            FIFO_DEPTH
        } else {
            1
        }
    }

    fn settle(&mut self, time: u64) {
        while matches!(self.queue.front(), Some(&(_, end)) if end <= time) {
            self.queue.pop_front();
        }
    }

    fn waiting(&self, time: u64) -> usize {
        self.queue.iter().filter(|(start, _)| *start > time).count()
    }

    pub fn idle_at(&self) -> u64 {
        self.last_end
    }

    pub fn read(&mut self, time: u64, offset: u64) -> u32 {
        self.settle(time);
        match offset {
            DR => 0,
            FR => {
                let waiting = self.waiting(time);
                let mut fr = FR_RXFE;
                if waiting >= self.depth() {
                    fr |= FR_TXFF;
                }
                if waiting == 0 {
                    fr |= FR_TXFE;
                }
                if self.last_end > time {
                    fr |= FR_BUSY;
                }
                fr
            }
            IBRD => self.ibrd,
            FBRD => self.fbrd,
            LCRH => self.lcrh,
            CR => self.cr,
            IFLS => self.ifls,
            IMSC => self.imsc,
            RIS | MIS => 0,
            0xfe0..=0xffc => PERIPH_ID[((offset - 0xfe0) / 4) as usize],
            _ => 0,
        }
    }

    pub fn write(&mut self, time: u64, offset: u64, value: u32) -> Option<Frame> {
        self.settle(time);
        match offset {
            DR => return self.transmit(time, value as u8),
            IBRD => self.ibrd = value & 0xffff,
            FBRD => self.fbrd = value & 0x3f,
            LCRH => self.lcrh = value & 0xff,
            CR => self.cr = value & 0xff87,
            IFLS => self.ifls = value & 0x3f,
            IMSC => self.imsc = value & 0x7ff,
            _ => {}
        }
        None
    }

    fn transmit(&mut self, time: u64, byte: u8) -> Option<Frame> {
        if self.cr & CR_UARTEN == 0 || self.cr & CR_TXE == 0 {
            return None;
        }
        if self.waiting(time) >= self.depth() {
            return None;
        }
        let bit = self.bit_ticks();
        if bit == 0 {
            return None;
        }
        let bits = self.frame_bits();
        let start = time.max(self.last_end);
        let end = start + bit * bits as u64;
        self.queue.push_back((start, end));
        self.last_end = end;
        Some(Frame {
            start,
            bit,
            byte,
            bits,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baud_from_divisors() {
        let uart = Pl011::configured(48_000_000, 115_200);
        assert_eq!((uart.ibrd, uart.fbrd), (26, 3));
        let seconds = uart.bit_ticks() as f64 / TICKS_PER_SECOND as f64;
        assert!((1.0 / seconds - 115_200.0).abs() < 200.0);
        assert_eq!(uart.frame_bits(), 10);
    }

    #[test]
    fn fifo_fills_and_drains() {
        let mut uart = Pl011::configured(48_000_000, 115_200);
        for _ in 0..33 {
            uart.write(0, DR, b'a' as u32);
        }
        assert!(uart.read(0, FR) & FR_TXFF != 0);
        let frame = uart.bit_ticks() * 10;
        assert!(uart.read(frame, FR) & FR_TXFF == 0);
        assert!(uart.read(frame * 34, FR) & (FR_BUSY | FR_TXFF) == 0);
    }
}
