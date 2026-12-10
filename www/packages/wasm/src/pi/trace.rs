pub const INSTR_STRIDE: usize = 5;
pub const WRITE_STRIDE: usize = 5;
pub const BUS_STRIDE: usize = 11;
pub const PIN_STRIDE: usize = 3;
pub const FRAME_STRIDE: usize = 5;
pub const CORE_STRIDE: usize = 3;

pub mod kind {
    pub const FETCH: u8 = 0;
    pub const READ: u8 = 1;
    pub const WRITE: u8 = 2;
    pub const POSTED: u8 = 3;
    pub const FAULT: u8 = 4;
}

pub mod unit {
    pub const DRAM: u8 = 0;
    pub const SYSTEM_TIMER: u8 = 1;
    pub const DEBUG_UART: u8 = 2;
    pub const AON_GPIO: u8 = 3;
    pub const RP1_IO: u8 = 4;
    pub const RP1_RIO: u8 = 5;
    pub const RP1_PADS: u8 = 6;
    pub const RP1_UART: u8 = 7;
    pub const RP1_OTHER: u8 = 8;
    pub const UNMAPPED: u8 = 9;
}

pub mod pin {
    pub const ACT_LED: u8 = 60;
    pub const DEBUG_TX: u8 = 61;
}

pub mod level {
    pub const LOW: u8 = 0;
    pub const HIGH: u8 = 1;
    pub const FLOATING: u8 = 2;
    pub const UART: u8 = 3;
}

pub mod run {
    pub const RUNNING: u8 = 0;
    pub const WAIT_EVENT: u8 = 1;
    pub const WAIT_INTERRUPT: u8 = 2;
    pub const OFF: u8 = 3;
}

pub mod register {
    pub const SP: u8 = 31;
    pub const NZCV: u8 = 32;
    pub const EL: u8 = 33;
}

#[derive(Default)]
pub struct Trace {
    pub instructions: Vec<f64>,
    pub writes: Vec<f64>,
    pub bus: Vec<f64>,
    pub pins: Vec<f64>,
    pub frames: Vec<f64>,
    pub cores: Vec<f64>,
}

pub struct Transaction {
    pub start: u64,
    pub service: u64,
    pub end: u64,
    pub addr: u64,
    pub value: u64,
    pub core: u8,
    pub kind: u8,
    pub size: u8,
    pub unit: u8,
    pub pc: u64,
}

fn split(value: u64) -> (f64, f64) {
    ((value & 0xffff_ffff) as f64, (value >> 32) as f64)
}

impl Trace {
    pub fn instruction(&mut self, time: u64, ticks: u64, pc: u64, word: u32, core: u8) {
        self.instructions.extend_from_slice(&[
            time as f64,
            ticks as f64,
            pc as f64,
            word as f64,
            core as f64,
        ]);
    }

    pub fn write(&mut self, time: u64, core: u8, register: u8, value: u64) {
        let (lo, hi) = split(value);
        self.writes
            .extend_from_slice(&[time as f64, core as f64, register as f64, lo, hi]);
    }

    pub fn transaction(&mut self, t: Transaction) {
        let (lo, hi) = split(t.value);
        self.bus.extend_from_slice(&[
            t.start as f64,
            t.service as f64,
            t.end as f64,
            t.addr as f64,
            lo,
            hi,
            t.core as f64,
            t.kind as f64,
            t.size as f64,
            t.unit as f64,
            t.pc as f64,
        ]);
    }

    pub fn pin(&mut self, time: u64, id: u8, level: u8) {
        self.pins
            .extend_from_slice(&[time as f64, id as f64, level as f64]);
    }

    pub fn frame(&mut self, start: u64, bit: u64, unit: u8, byte: u8, bits: u8) {
        self.frames.extend_from_slice(&[
            start as f64,
            bit as f64,
            unit as f64,
            byte as f64,
            bits as f64,
        ]);
    }

    pub fn core(&mut self, time: u64, core: u8, state: u8) {
        self.cores
            .extend_from_slice(&[time as f64, core as f64, state as f64]);
    }
}
