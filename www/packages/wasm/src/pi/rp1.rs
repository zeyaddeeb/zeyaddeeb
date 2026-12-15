use super::pl011::{Frame, Pl011};
use super::trace::{level, unit};

pub const IO_BANK0: u64 = 0x400d_0000;
pub const SYS_RIO0: u64 = 0x400e_0000;
pub const PADS_BANK0: u64 = 0x400f_0000;
pub const UART0: u64 = 0x4003_0000;
pub const BANK_STRIDE: u64 = 0x4000;
pub const UART_CLOCK_HZ: u64 = 48_000_000;

pub const FUNCSEL_UART0: u32 = 4;
pub const FUNCSEL_SYS_RIO: u32 = 5;
pub const FUNCSEL_NULL: u32 = 0x1f;

pub const PAD_OD: u32 = 1 << 7;
pub const PAD_IE: u32 = 1 << 6;
const PAD_RESET: u32 = PAD_OD | (1 << 4) | (1 << 2) | (1 << 1);
const CTRL_RESET: u32 = (4 << 5) | FUNCSEL_NULL;

pub const BANK_PINS: [usize; 3] = [28, 6, 20];
pub const BANK_FIRST: [usize; 3] = [0, 28, 34];
pub const UART_TX_GPIO: usize = 14;
pub const PWR_LED_GPIO: usize = 44;
pub const PINS: usize = 54;

#[derive(Clone)]
struct Bank {
    ctrl: Vec<u32>,
    pads: Vec<u32>,
    voltage: u32,
    out: u32,
    oe: u32,
}

impl Bank {
    fn new(pins: usize) -> Bank {
        Bank {
            ctrl: vec![CTRL_RESET; pins],
            pads: vec![PAD_RESET; pins],
            voltage: 0,
            out: 0,
            oe: 0,
        }
    }
}

pub struct Rp1 {
    banks: Vec<Bank>,
    pub uart0: Pl011,
    pub levels: [u8; PINS],
}

pub enum Effect {
    None,
    Frame(Frame),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Alias {
    Normal,
    Xor,
    Set,
    Clear,
}

fn apply(alias: Alias, old: u32, value: u32) -> u32 {
    match alias {
        Alias::Normal => value,
        Alias::Xor => old ^ value,
        Alias::Set => old | value,
        Alias::Clear => old & !value,
    }
}

pub fn unit_of(addr: u64) -> u8 {
    match addr & !0xffff {
        IO_BANK0 => unit::RP1_IO,
        SYS_RIO0 => unit::RP1_RIO,
        PADS_BANK0 => unit::RP1_PADS,
        UART0 => unit::RP1_UART,
        _ => unit::RP1_OTHER,
    }
}

impl Default for Rp1 {
    fn default() -> Self {
        Self::new()
    }
}

impl Rp1 {
    pub fn new() -> Rp1 {
        let mut rp1 = Rp1 {
            banks: BANK_PINS.iter().map(|&n| Bank::new(n)).collect(),
            uart0: Pl011::new(UART_CLOCK_HZ),
            levels: [level::FLOATING; PINS],
        };
        rp1.levels = rp1.compute();
        rp1
    }

    fn locate(addr: u64) -> Option<(u64, usize, Alias, u64)> {
        let block = addr & !0xffff;
        let inner = addr & 0xffff;
        let bank = (inner / BANK_STRIDE) as usize;
        if bank >= 3 {
            return None;
        }
        let alias = match (inner % BANK_STRIDE) >> 12 {
            0 => Alias::Normal,
            1 => Alias::Xor,
            2 => Alias::Set,
            _ => Alias::Clear,
        };
        Some((block, bank, alias, inner & 0xfff))
    }

    pub fn read(&mut self, time: u64, addr: u64) -> u32 {
        if addr & !0xfff == UART0 {
            return self.uart0.read(time, addr & 0xfff);
        }
        let Some((block, bank, _, offset)) = Self::locate(addr) else {
            return 0;
        };
        let pins = BANK_PINS[bank];
        let b = &self.banks[bank];
        match block {
            IO_BANK0 => {
                let n = (offset / 8) as usize;
                if n >= pins {
                    return 0;
                }
                if offset % 8 == 4 {
                    b.ctrl[n]
                } else {
                    self.status(bank, n)
                }
            }
            SYS_RIO0 => match offset {
                0x00 => b.out,
                0x04 => b.oe,
                0x08 | 0x0c => self.inputs(bank),
                _ => 0,
            },
            PADS_BANK0 => {
                if offset == 0 {
                    b.voltage
                } else {
                    let n = (offset / 4 - 1) as usize;
                    if n < pins {
                        b.pads[n]
                    } else {
                        0
                    }
                }
            }
            _ => 0,
        }
    }

    pub fn write(&mut self, time: u64, addr: u64, value: u32) -> Effect {
        if addr & !0xfff == UART0 {
            return match self.uart0.write(time, addr & 0xfff, value) {
                Some(frame) => Effect::Frame(frame),
                None => Effect::None,
            };
        }
        let Some((block, bank, alias, offset)) = Self::locate(addr) else {
            return Effect::None;
        };
        let pins = BANK_PINS[bank];
        let b = &mut self.banks[bank];
        match block {
            IO_BANK0 => {
                let n = (offset / 8) as usize;
                if n < pins && offset % 8 == 4 {
                    b.ctrl[n] = apply(alias, b.ctrl[n], value) & !(1 << 28);
                }
            }
            SYS_RIO0 => {
                let mask = if pins == 32 {
                    u32::MAX
                } else {
                    (1 << pins) - 1
                };
                match offset {
                    0x00 => b.out = apply(alias, b.out, value) & mask,
                    0x04 => b.oe = apply(alias, b.oe, value) & mask,
                    _ => {}
                }
            }
            PADS_BANK0 => {
                if offset == 0 {
                    b.voltage = apply(alias, b.voltage, value) & 1;
                } else {
                    let n = (offset / 4 - 1) as usize;
                    if n < pins {
                        b.pads[n] = apply(alias, b.pads[n], value) & 0xff;
                    }
                }
            }
            _ => {}
        }
        Effect::None
    }

    fn peripheral(&self, bank: usize, n: usize) -> (u8, bool) {
        let b = &self.banks[bank];
        let gpio = BANK_FIRST[bank] + n;
        match b.ctrl[n] & 0x1f {
            FUNCSEL_SYS_RIO => ((b.out >> n & 1) as u8, b.oe >> n & 1 == 1),
            FUNCSEL_UART0 if gpio == UART_TX_GPIO => (level::UART, true),
            _ => (level::LOW, false),
        }
    }

    fn resolve(&self, bank: usize, n: usize) -> (u8, bool) {
        let b = &self.banks[bank];
        let (out, oe) = self.peripheral(bank, n);
        let ctrl = b.ctrl[n];
        let out = match (ctrl >> 12) & 3 {
            0 => out,
            1 => match out {
                level::LOW => level::HIGH,
                level::HIGH => level::LOW,
                other => other,
            },
            2 => level::LOW,
            _ => level::HIGH,
        };
        let oe = match (ctrl >> 14) & 3 {
            0 => oe,
            1 => !oe,
            2 => false,
            _ => true,
        };
        (out, oe && b.pads[n] & PAD_OD == 0)
    }

    fn status(&self, bank: usize, n: usize) -> u32 {
        let (out, oe) = self.peripheral(bank, n);
        let (pad_out, pad_oe) = self.resolve(bank, n);
        let input = self.input_of(bank, n);
        let mut status = 0;
        if out == level::HIGH {
            status |= 1 << 8;
        }
        if pad_out == level::HIGH {
            status |= 1 << 9;
        }
        if oe {
            status |= 1 << 12;
        }
        if pad_oe {
            status |= 1 << 13;
        }
        if input {
            status |= (1 << 17) | (1 << 18) | (1 << 19) | (1 << 23);
        } else {
            status |= 1 << 22;
        }
        status
    }

    fn input_of(&self, bank: usize, n: usize) -> bool {
        let b = &self.banks[bank];
        if b.pads[n] & PAD_IE == 0 {
            return false;
        }
        let gpio = BANK_FIRST[bank] + n;
        match self.levels[gpio] {
            level::HIGH | level::UART => true,
            level::LOW => false,
            _ => b.pads[n] & (1 << 3) != 0,
        }
    }

    fn inputs(&self, bank: usize) -> u32 {
        (0..BANK_PINS[bank])
            .filter(|&n| self.input_of(bank, n))
            .fold(0, |acc, n| acc | 1 << n)
    }

    pub fn compute(&self) -> [u8; PINS] {
        let mut levels = [level::FLOATING; PINS];
        for (bank, &pins) in BANK_PINS.iter().enumerate() {
            for n in 0..pins {
                let (out, driven) = self.resolve(bank, n);
                levels[BANK_FIRST[bank] + n] = if driven { out } else { level::FLOATING };
            }
        }
        levels
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gpio_output(rp1: &mut Rp1, n: u64) {
        rp1.write(0, PADS_BANK0 + 0x3000 + 4 + 4 * n, PAD_OD);
        rp1.write(0, PADS_BANK0 + 0x2000 + 4 + 4 * n, PAD_IE);
        rp1.write(0, IO_BANK0 + 4 + 8 * n, FUNCSEL_SYS_RIO);
        rp1.write(0, SYS_RIO0 + 0x2000 + 4, 1 << n);
    }

    #[test]
    fn pin_drives_only_after_pad_function_and_enable() {
        let mut rp1 = Rp1::new();
        assert_eq!(rp1.compute()[17], level::FLOATING);
        gpio_output(&mut rp1, 17);
        assert_eq!(rp1.compute()[17], level::LOW);
        rp1.write(0, SYS_RIO0 + 0x2000, 1 << 17);
        assert_eq!(rp1.compute()[17], level::HIGH);
        rp1.levels = rp1.compute();
        assert_eq!(rp1.read(0, SYS_RIO0 + 8) >> 17 & 1, 1);
        rp1.write(0, SYS_RIO0 + 0x1000, 1 << 17);
        assert_eq!(rp1.compute()[17], level::LOW);
    }

    #[test]
    fn uart_owns_gpio14_when_selected() {
        let mut rp1 = Rp1::new();
        rp1.write(0, PADS_BANK0 + 0x3000 + 4 + 4 * 14, PAD_OD);
        rp1.write(0, IO_BANK0 + 4 + 8 * 14, FUNCSEL_UART0);
        assert_eq!(rp1.compute()[14], level::UART);
    }
}
