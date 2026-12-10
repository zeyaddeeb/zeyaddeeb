use core::arch::asm;

const EVENT_STREAM: u64 = 1 << 2;
const EVERY_2_POW_16_TICKS: u64 = 15 << 4;

pub fn now() -> u64 {
    let ticks: u64;
    unsafe { asm!("mrs {}, cntpct_el0", out(reg) ticks) };
    ticks
}

fn frequency() -> u64 {
    let hz: u64;
    unsafe { asm!("mrs {}, cntfrq_el0", out(reg) hz) };
    hz
}

pub fn start_events() {
    unsafe {
        let mut control: u64;
        asm!("mrs {}, cnthctl_el2", out(reg) control);
        control |= EVENT_STREAM | EVERY_2_POW_16_TICKS;
        asm!("msr cnthctl_el2, {}", in(reg) control);
    }
}

pub fn sleep_ms(ms: u64) {
    let until = now() + frequency() * ms / 1000;
    while now() < until {
        unsafe { asm!("wfe") };
    }
}
