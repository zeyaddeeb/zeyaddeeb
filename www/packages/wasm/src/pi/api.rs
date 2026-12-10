use super::board::{DEBUG_UART_CLOCK_HZ, LATENCY};
use super::clock::{COUNTER_HZ, CPU_HZ, TICKS_PER_SECOND};
use super::cpu::TIMING;
use super::decode::decode;
use super::disasm::disassemble;
use super::machine::{Machine, CORES};
use super::rp1::UART_CLOCK_HZ;
use super::trace::{
    BUS_STRIDE, CORE_STRIDE, FRAME_STRIDE, INSTR_STRIDE, PIN_STRIDE, WRITE_STRIDE,
};
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[derive(Serialize)]
struct Clocks {
    ticks_per_second: u64,
    cpu_hz: u64,
    counter_hz: u64,
    rp1_uart_hz: u64,
    debug_uart_hz: u64,
}

#[derive(Serialize)]
struct Latencies {
    dram: f64,
    peripheral: f64,
    pcie_link: f64,
    pcie_issue: f64,
    rio_pacing: f64,
}

#[derive(Serialize)]
struct Cycles {
    base: u64,
    multiply: u64,
    multiply_high: u64,
    divide_w: u64,
    divide_x: u64,
    barrier: u64,
    exception: u64,
}

#[derive(Serialize)]
struct Strides {
    instructions: usize,
    writes: usize,
    bus: usize,
    pins: usize,
    frames: usize,
    cores: usize,
}

#[derive(Serialize)]
struct Model {
    cores: usize,
    clocks: Clocks,
    latency_ns: Latencies,
    cycles: Cycles,
    strides: Strides,
}

fn ns(ticks: u64) -> f64 {
    ticks as f64 * 1e9 / TICKS_PER_SECOND as f64
}

#[wasm_bindgen]
pub fn pi_model() -> String {
    let model = Model {
        cores: CORES,
        clocks: Clocks {
            ticks_per_second: TICKS_PER_SECOND,
            cpu_hz: CPU_HZ,
            counter_hz: COUNTER_HZ,
            rp1_uart_hz: UART_CLOCK_HZ,
            debug_uart_hz: DEBUG_UART_CLOCK_HZ,
        },
        latency_ns: Latencies {
            dram: ns(LATENCY.dram),
            peripheral: ns(LATENCY.peripheral),
            pcie_link: ns(LATENCY.pcie_link),
            pcie_issue: ns(LATENCY.pcie_issue),
            rio_pacing: ns(LATENCY.rio_pacing),
        },
        cycles: Cycles {
            base: TIMING.base,
            multiply: TIMING.multiply,
            multiply_high: TIMING.multiply_high,
            divide_w: TIMING.divide_w,
            divide_x: TIMING.divide_x,
            barrier: TIMING.barrier,
            exception: TIMING.exception,
        },
        strides: Strides {
            instructions: INSTR_STRIDE,
            writes: WRITE_STRIDE,
            bus: BUS_STRIDE,
            pins: PIN_STRIDE,
            frames: FRAME_STRIDE,
            cores: CORE_STRIDE,
        },
    };
    serde_json::to_string(&model).unwrap_or_default()
}

#[wasm_bindgen]
pub fn pi_disassemble(word: u32, pc: f64) -> String {
    disassemble(&decode(word), word, pc as u64)
}

#[wasm_bindgen]
pub struct Pi5 {
    machine: Machine,
}

#[wasm_bindgen]
impl Pi5 {
    #[wasm_bindgen(constructor)]
    pub fn new(image: &[u8]) -> Pi5 {
        Pi5 {
            machine: Machine::new(image),
        }
    }

    pub fn run(&mut self, until: f64, budget: u32) -> bool {
        self.machine.run(until.max(0.0) as u64, budget as u64)
    }

    pub fn now(&self) -> f64 {
        self.machine.horizon as f64
    }

    pub fn retired(&self) -> f64 {
        self.machine.retired as f64
    }

    pub fn take_instructions(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.instructions)
    }

    pub fn take_writes(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.writes)
    }

    pub fn take_bus(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.bus)
    }

    pub fn take_pins(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.pins)
    }

    pub fn take_frames(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.frames)
    }

    pub fn take_cores(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.machine.board.trace.cores)
    }
}
