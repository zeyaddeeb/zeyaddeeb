use super::clock::{nanos, TICKS_PER_SECOND};
use super::cpu::{Bus, Fault};
use super::pl011::{Frame, Pl011};
use super::rp1::{self, Effect, Rp1};
use super::trace::{kind, level, pin, unit, Trace, Transaction};
use std::collections::VecDeque;

pub const DRAM_BYTES: usize = 16 << 20;
pub const KERNEL_ADDRESS: u64 = 0x8_0000;
pub const RP1_WINDOW: u64 = 0x1f_0000_0000;
pub const RP1_WINDOW_BYTES: u64 = 4 << 20;
pub const RP1_BASE: u64 = 0x4000_0000;
pub const SYSTEM_TIMER: u64 = 0x10_7c00_3000;
pub const DEBUG_UART: u64 = 0x10_7d00_1000;
pub const AON_GPIO: u64 = 0x10_7d51_7c00;
pub const ACT_LED_BIT: u32 = 9;
pub const DEBUG_UART_CLOCK_HZ: u64 = 44_236_800;

pub struct Latency {
    pub dram: u64,
    pub peripheral: u64,
    pub pcie_link: u64,
    pub pcie_issue: u64,
    pub rio_pacing: u64,
}

pub const LATENCY: Latency = Latency {
    dram: nanos(115),
    peripheral: nanos(115),
    pcie_link: nanos(1000),
    pcie_issue: nanos(25),
    rio_pacing: nanos(10),
};

const ICACHE_SETS: usize = 256;
const ICACHE_WAYS: usize = 4;
const LINE: u64 = 64;

#[derive(Clone)]
struct ICache {
    tags: Vec<[u64; ICACHE_WAYS]>,
    ages: Vec<[u32; ICACHE_WAYS]>,
    clock: u32,
}

impl ICache {
    fn new() -> ICache {
        ICache {
            tags: vec![[u64::MAX; ICACHE_WAYS]; ICACHE_SETS],
            ages: vec![[0; ICACHE_WAYS]; ICACHE_SETS],
            clock: 0,
        }
    }

    fn lookup(&mut self, addr: u64) -> bool {
        let line = addr / LINE;
        let set = (line as usize) % ICACHE_SETS;
        self.clock = self.clock.wrapping_add(1);
        if let Some(way) = self.tags[set].iter().position(|&t| t == line) {
            self.ages[set][way] = self.clock;
            return true;
        }
        let victim = (0..ICACHE_WAYS)
            .min_by_key(|&w| self.ages[set][w])
            .unwrap_or(0);
        self.tags[set][victim] = line;
        self.ages[set][victim] = self.clock;
        false
    }

    fn clear(&mut self) {
        for set in self.tags.iter_mut() {
            *set = [u64::MAX; ICACHE_WAYS];
        }
    }
}

struct Posted {
    arrive: u64,
    addr: u64,
    value: u32,
}

pub struct Aon {
    pub oden: u32,
    pub data: u32,
    pub iodir: u32,
}

impl Aon {
    fn level(&self, bit: u32) -> u8 {
        if self.iodir >> bit & 1 == 1 {
            level::FLOATING
        } else if self.data >> bit & 1 == 1 {
            level::HIGH
        } else {
            level::LOW
        }
    }
}

pub struct Board {
    pub dram: Vec<u8>,
    pub rp1: Rp1,
    pub debug_uart: Pl011,
    pub aon: Aon,
    pub trace: Trace,
    icache: Vec<ICache>,
    posted: VecDeque<Posted>,
    link_ready: u64,
    last_arrival: u64,
    pub secure: Vec<SecureCall>,
}

pub struct SecureCall {
    pub core: u8,
    pub time: u64,
    pub function: u64,
    pub target: u64,
    pub entry: u64,
    pub context: u64,
}

pub fn rp1_address(addr: u64) -> Option<u64> {
    if (RP1_WINDOW..RP1_WINDOW + RP1_WINDOW_BYTES).contains(&addr) {
        Some(addr - RP1_WINDOW + RP1_BASE)
    } else {
        None
    }
}

enum Target {
    Dram(usize),
    SystemTimer(u64),
    DebugUart(u64),
    Aon(u64),
    Rp1(u64),
    Unmapped,
}

fn target(addr: u64, size: u8) -> Target {
    let bytes = 1u64 << size;
    if addr + bytes <= DRAM_BYTES as u64 {
        return Target::Dram(addr as usize);
    }
    if let Some(rp1) = rp1_address(addr) {
        return Target::Rp1(rp1);
    }
    match addr & !0xfff {
        SYSTEM_TIMER => Target::SystemTimer(addr & 0xfff),
        DEBUG_UART => Target::DebugUart(addr & 0xfff),
        a if a == AON_GPIO & !0xfff && addr >= AON_GPIO && addr < AON_GPIO + 0x20 => {
            Target::Aon(addr - AON_GPIO)
        }
        _ => Target::Unmapped,
    }
}

impl Board {
    pub fn new(cores: usize) -> Board {
        let mut board = Board {
            dram: vec![0; DRAM_BYTES],
            rp1: Rp1::new(),
            debug_uart: Pl011::configured(DEBUG_UART_CLOCK_HZ, 115_200),
            aon: Aon {
                oden: 0,
                data: 1 << ACT_LED_BIT,
                iodir: !(1 << ACT_LED_BIT),
            },
            trace: Trace::default(),
            icache: vec![ICache::new(); cores],
            posted: VecDeque::new(),
            link_ready: 0,
            last_arrival: 0,
            secure: Vec::new(),
        };
        board.record_levels(0, None);
        board
    }

    pub fn load(&mut self, addr: u64, image: &[u8]) {
        let at = addr as usize;
        self.dram[at..at + image.len()].copy_from_slice(image);
    }

    fn record_levels(&mut self, time: u64, before: Option<([u8; rp1::PINS], u8)>) {
        let levels = self.rp1.compute();
        let act = self.aon.level(ACT_LED_BIT);
        for (gpio, &now) in levels.iter().enumerate() {
            if before.is_none_or(|(old, _)| old[gpio] != now) {
                self.trace.pin(time, gpio as u8, now);
            }
        }
        if before.is_none_or(|(_, old)| old != act) {
            self.trace.pin(time, pin::ACT_LED, act);
        }
        if before.is_none() {
            self.trace.pin(time, pin::DEBUG_TX, level::UART);
        }
        self.rp1.levels = levels;
    }

    fn snapshot(&self) -> ([u8; rp1::PINS], u8) {
        (self.rp1.levels, self.aon.level(ACT_LED_BIT))
    }

    pub fn settle(&mut self, until: u64) {
        while matches!(self.posted.front(), Some(p) if p.arrive <= until) {
            let p = self.posted.pop_front().unwrap_or(Posted {
                arrive: 0,
                addr: 0,
                value: 0,
            });
            self.rp1_write(p.arrive, p.addr, p.value);
        }
    }

    fn rp1_write(&mut self, time: u64, addr: u64, value: u32) {
        let before = self.snapshot();
        if let Effect::Frame(frame) = self.rp1.write(time, addr, value) {
            self.frame(frame, unit::RP1_UART);
        }
        self.record_levels(time, Some(before));
    }

    fn frame(&mut self, frame: Frame, unit: u8) {
        self.trace
            .frame(frame.start, frame.bit, unit, frame.byte, frame.bits);
    }

    #[allow(clippy::too_many_arguments)]
    fn record(
        &mut self,
        core: u8,
        pc: u64,
        start: u64,
        service: u64,
        end: u64,
        addr: u64,
        value: u64,
        kind: u8,
        size: u8,
        unit: u8,
    ) {
        self.trace.transaction(Transaction {
            start,
            service,
            end,
            addr,
            value,
            core,
            kind,
            size,
            unit,
            pc,
        });
    }

    fn device_read(&mut self, time: u64, target: &Target) -> (u64, u8) {
        match *target {
            Target::SystemTimer(offset) => {
                let micros = time / (TICKS_PER_SECOND / 1_000_000);
                let value = match offset {
                    0x04 => micros & 0xffff_ffff,
                    0x08 => micros >> 32,
                    _ => 0,
                };
                (value, unit::SYSTEM_TIMER)
            }
            Target::DebugUart(offset) => {
                (self.debug_uart.read(time, offset) as u64, unit::DEBUG_UART)
            }
            Target::Aon(offset) => {
                let value = match offset {
                    0x00 => self.aon.oden,
                    0x04 => self.aon.data,
                    0x08 => self.aon.iodir,
                    _ => 0,
                };
                (value as u64, unit::AON_GPIO)
            }
            _ => (0, unit::UNMAPPED),
        }
    }

    fn device_write(&mut self, time: u64, target: &Target, value: u64) -> u8 {
        match *target {
            Target::DebugUart(offset) => {
                if let Some(frame) = self.debug_uart.write(time, offset, value as u32) {
                    self.frame(frame, unit::DEBUG_UART);
                }
                unit::DEBUG_UART
            }
            Target::Aon(offset) => {
                let before = self.snapshot();
                match offset {
                    0x00 => self.aon.oden = value as u32,
                    0x04 => self.aon.data = value as u32,
                    0x08 => self.aon.iodir = value as u32,
                    _ => {}
                }
                self.record_levels(time, Some(before));
                unit::AON_GPIO
            }
            Target::SystemTimer(_) => unit::SYSTEM_TIMER,
            _ => unit::UNMAPPED,
        }
    }

    pub fn pending_until(&self) -> Option<u64> {
        self.posted.back().map(|p| p.arrive)
    }
}

impl Bus for Board {
    fn fetch(&mut self, core: u8, time: u64, addr: u64, cached: bool) -> Result<(u32, u64), Fault> {
        let Target::Dram(at) = target(addr, 2) else {
            self.record(
                core,
                addr,
                time,
                time,
                time,
                addr,
                0,
                kind::FAULT,
                2,
                unit::UNMAPPED,
            );
            return Err(Fault::External);
        };
        let word = u32::from_le_bytes(self.dram[at..at + 4].try_into().unwrap_or([0; 4]));
        if cached && self.icache[core as usize].lookup(addr) {
            return Ok((word, 0));
        }
        let cost = LATENCY.dram;
        let (size, base) = if cached {
            (6, addr & !(LINE - 1))
        } else {
            (2, addr)
        };
        self.record(
            core,
            addr,
            time,
            time + cost,
            time + cost,
            base,
            word as u64,
            kind::FETCH,
            size,
            unit::DRAM,
        );
        Ok((word, cost))
    }

    fn read(
        &mut self,
        core: u8,
        time: u64,
        pc: u64,
        addr: u64,
        size: u8,
    ) -> Result<(u64, u64), Fault> {
        self.settle(time);
        let place = target(addr, size);
        match place {
            Target::Dram(at) => {
                let n = 1usize << size;
                let mut bytes = [0u8; 8];
                bytes[..n].copy_from_slice(&self.dram[at..at + n]);
                let value = u64::from_le_bytes(bytes);
                let cost = LATENCY.dram;
                self.record(
                    core,
                    pc,
                    time,
                    time + cost,
                    time + cost,
                    addr,
                    value,
                    kind::READ,
                    size,
                    unit::DRAM,
                );
                Ok((value, cost))
            }
            Target::Rp1(rp1) => {
                let issue = time.max(self.link_ready);
                self.link_ready = issue + LATENCY.pcie_issue;
                let arrive =
                    (issue + LATENCY.pcie_link).max(self.last_arrival + LATENCY.rio_pacing);
                self.last_arrival = arrive;
                self.settle(arrive);
                let value = self.rp1.read(arrive, rp1 & !3) as u64;
                let back = arrive + LATENCY.pcie_link;
                self.record(
                    core,
                    pc,
                    time,
                    arrive,
                    back,
                    addr,
                    value,
                    kind::READ,
                    size,
                    rp1::unit_of(rp1),
                );
                Ok((value, back - time))
            }
            Target::Unmapped => {
                self.record(
                    core,
                    pc,
                    time,
                    time,
                    time,
                    addr,
                    0,
                    kind::FAULT,
                    size,
                    unit::UNMAPPED,
                );
                Err(Fault::External)
            }
            ref device => {
                let cost = LATENCY.peripheral;
                let service = time + cost / 2;
                let (value, unit) = self.device_read(service, device);
                self.record(
                    core,
                    pc,
                    time,
                    service,
                    time + cost,
                    addr,
                    value,
                    kind::READ,
                    size,
                    unit,
                );
                Ok((value, cost))
            }
        }
    }

    fn write(
        &mut self,
        core: u8,
        time: u64,
        pc: u64,
        addr: u64,
        size: u8,
        value: u64,
    ) -> Result<u64, Fault> {
        self.settle(time);
        let place = target(addr, size);
        match place {
            Target::Dram(at) => {
                let n = 1usize << size;
                self.dram[at..at + n].copy_from_slice(&value.to_le_bytes()[..n]);
                let cost = LATENCY.dram;
                self.record(
                    core,
                    pc,
                    time,
                    time + cost,
                    time + cost,
                    addr,
                    value,
                    kind::WRITE,
                    size,
                    unit::DRAM,
                );
                Ok(cost)
            }
            Target::Rp1(rp1) => {
                let issue = time.max(self.link_ready);
                let released = issue + LATENCY.pcie_issue;
                self.link_ready = released;
                let arrive =
                    (issue + LATENCY.pcie_link).max(self.last_arrival + LATENCY.rio_pacing);
                self.last_arrival = arrive;
                self.posted.push_back(Posted {
                    arrive,
                    addr: rp1 & !3,
                    value: value as u32,
                });
                self.record(
                    core,
                    pc,
                    time,
                    arrive,
                    released,
                    addr,
                    value,
                    kind::POSTED,
                    size,
                    rp1::unit_of(rp1),
                );
                Ok(released - time)
            }
            Target::Unmapped => {
                self.record(
                    core,
                    pc,
                    time,
                    time,
                    time,
                    addr,
                    value,
                    kind::FAULT,
                    size,
                    unit::UNMAPPED,
                );
                Err(Fault::External)
            }
            ref device => {
                let cost = LATENCY.peripheral;
                let service = time + cost / 2;
                let unit = self.device_write(service, device, value);
                self.record(
                    core,
                    pc,
                    time,
                    service,
                    time + cost,
                    addr,
                    value,
                    kind::WRITE,
                    size,
                    unit,
                );
                Ok(cost)
            }
        }
    }

    fn secure_call(&mut self, core: u8, time: u64, args: &mut [u64; 31]) -> bool {
        self.secure.push(SecureCall {
            core,
            time,
            function: args[0],
            target: args[1],
            entry: args[2],
            context: args[3],
        });
        true
    }

    fn invalidate_instructions(&mut self, core: u8, _: u64) {
        self.icache[core as usize].clear();
    }
}
