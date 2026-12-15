use super::board::{Board, SecureCall, KERNEL_ADDRESS};
use super::cpu::{Core, Outcome, Run};
use super::trace::{register, run};

pub const CORES: usize = 4;

pub mod psci {
    pub const VERSION: u64 = 0x8400_0000;
    pub const CPU_OFF: u64 = 0x8400_0002;
    pub const CPU_ON_32: u64 = 0x8400_0003;
    pub const CPU_ON_64: u64 = 0xc400_0003;
    pub const VERSION_1_1: u64 = 0x1_0001;
    pub const SUCCESS: u64 = 0;
    pub const NOT_SUPPORTED: u64 = -1i64 as u64;
    pub const INVALID_PARAMETERS: u64 = -2i64 as u64;
    pub const ALREADY_ON: u64 = -4i64 as u64;
}

pub struct Machine {
    pub cores: Vec<Core>,
    pub board: Board,
    pub horizon: u64,
    pub retired: u64,
}

fn run_code(state: Run) -> u8 {
    match state {
        Run::Running => run::RUNNING,
        Run::WaitEvent => run::WAIT_EVENT,
        Run::WaitInterrupt => run::WAIT_INTERRUPT,
        Run::Off => run::OFF,
    }
}

impl Machine {
    pub fn new(image: &[u8]) -> Machine {
        let mut board = Board::new(CORES);
        board.load(KERNEL_ADDRESS, image);
        let mut cores: Vec<Core> = (0..CORES as u8).map(Core::new).collect();
        cores[0].power_on(KERNEL_ADDRESS, 2, 0);
        for core in &cores {
            board.trace.core(0, core.id, run_code(core.run));
            for (register, value) in Machine::state(core).into_iter().enumerate() {
                if value != 0 {
                    board.trace.write(0, core.id, register as u8, value);
                }
            }
        }
        Machine {
            cores,
            board,
            horizon: 0,
            retired: 0,
        }
    }

    fn set_run(&mut self, index: usize, state: Run, time: u64) {
        let core = &mut self.cores[index];
        if core.run != state {
            core.run = state;
            self.board.trace.core(time, core.id, run_code(state));
        }
    }

    fn earliest_running(&self) -> Option<usize> {
        self.cores
            .iter()
            .enumerate()
            .filter(|(_, c)| c.run == Run::Running)
            .min_by_key(|(_, c)| c.time)
            .map(|(i, _)| i)
    }

    fn wake_time(&self, index: usize) -> Option<u64> {
        let core = &self.cores[index];
        match core.run {
            Run::WaitEvent => core.next_event().map(|t| t.max(core.time)),
            _ => None,
        }
    }

    pub fn run(&mut self, until: u64, budget: u64) -> bool {
        let mut left = budget;
        loop {
            let next_wake = (0..CORES)
                .filter_map(|i| self.wake_time(i).map(|t| (t, i)))
                .min();
            let next_run = self.earliest_running().map(|i| (self.cores[i].time, i));
            let choice = match (next_run, next_wake) {
                (Some(r), Some(w)) if w.0 < r.0 => Some((w, true)),
                (Some(r), _) => Some((r, false)),
                (None, Some(w)) => Some((w, true)),
                (None, None) => None,
            };
            let Some(((time, index), wake)) = choice else {
                break;
            };
            if time >= until {
                break;
            }
            if wake {
                self.cores[index].time = time;
                self.cores[index].event = false;
                self.set_run(index, Run::Running, time);
                continue;
            }
            if left == 0 {
                self.horizon = self.horizon.max(time);
                self.board.settle(self.horizon);
                return false;
            }
            left -= 1;
            self.step(index);
        }
        for core in self.cores.iter_mut() {
            if core.run != Run::Running {
                core.time = core.time.max(until);
            }
        }
        self.horizon = until;
        self.board.settle(until);
        true
    }

    fn state(core: &Core) -> [u64; 34] {
        let mut state = [0u64; 34];
        state[..31].copy_from_slice(&core.x);
        state[register::SP as usize] = core.sp();
        state[register::NZCV as usize] = core.nzcv as u64;
        state[register::EL as usize] = core.el as u64;
        state
    }

    fn step(&mut self, index: usize) {
        let start = self.cores[index].time;
        self.board.settle(start);
        let before = Machine::state(&self.cores[index]);
        let retire = self.cores[index].step(&mut self.board);
        self.retired += 1;
        let core = &self.cores[index];
        let done = start + retire.ticks;
        self.board
            .trace
            .instruction(start, retire.ticks, retire.pc, retire.word, core.id);
        let after = core.time;
        match retire.outcome {
            Outcome::Sleep => {
                let state = self.cores[index].run;
                self.cores[index].run = Run::Running;
                self.set_run(index, state, after);
            }
            Outcome::SendEvent => {
                for other in 0..CORES {
                    if other == index {
                        continue;
                    }
                    self.cores[other].event = true;
                    if self.cores[other].run == Run::WaitEvent {
                        let at = after.max(self.cores[other].time);
                        self.cores[other].time = at;
                        self.cores[other].event = false;
                        self.set_run(other, Run::Running, at);
                    }
                }
            }
            _ => {}
        }
        if let Some(addr) = retire.store {
            for (other, core) in self.cores.iter_mut().enumerate() {
                if other != index {
                    if let Some((base, span)) = core.monitor {
                        if addr >= base & !63 && addr < (base + span + 63) & !63 {
                            core.monitor = None;
                        }
                    }
                }
            }
        }
        let calls: Vec<SecureCall> = self.board.secure.drain(..).collect();
        for call in calls {
            let result = self.secure(&call);
            self.cores[call.core as usize].x[0] = result;
        }
        let id = self.cores[index].id;
        for (register, (&old, new)) in before
            .iter()
            .zip(Machine::state(&self.cores[index]))
            .enumerate()
        {
            if old != new {
                self.board.trace.write(done, id, register as u8, new);
            }
        }
    }

    fn secure(&mut self, call: &SecureCall) -> u64 {
        match call.function {
            psci::VERSION => psci::VERSION_1_1,
            psci::CPU_ON_32 | psci::CPU_ON_64 => {
                let target = ((call.target >> 8) & 0xff) as usize;
                if target >= CORES || call.target & !0xff00 != 0 {
                    return psci::INVALID_PARAMETERS;
                }
                if self.cores[target].run != Run::Off {
                    return psci::ALREADY_ON;
                }
                let entry = if call.function == psci::CPU_ON_32 {
                    call.entry & 0xffff_ffff
                } else {
                    call.entry
                };
                self.cores[target].power_on(entry, 2, call.time);
                self.cores[target].run = Run::Off;
                self.cores[target].x[0] = call.context;
                let core = &self.cores[target];
                for (register, value) in Machine::state(core).into_iter().enumerate() {
                    if value != 0 {
                        self.board
                            .trace
                            .write(call.time, core.id, register as u8, value);
                    }
                }
                self.set_run(target, Run::Running, call.time);
                psci::SUCCESS
            }
            psci::CPU_OFF => {
                let index = call.core as usize;
                let time = self.cores[index].time;
                self.set_run(index, Run::Off, time);
                psci::SUCCESS
            }
            _ => psci::NOT_SUPPORTED,
        }
    }
}
