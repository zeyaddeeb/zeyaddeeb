#![no_std]
#![no_main]

mod act;
mod gpio;
mod mmio;
mod timer;
mod uart;

use core::arch::asm;
use core::panic::PanicInfo;

const LED: usize = 17;

#[no_mangle]
pub extern "C" fn main() -> ! {
    gpio::output(LED);
    act::init();
    uart::init();
    timer::start_events();
    uart::print(b"blink\r\n");
    let mut lit = false;
    loop {
        lit = !lit;
        gpio::set(LED, lit);
        act::set(lit);
        uart::print(if lit { b"on\r\n" } else { b"off\r\n" });
        timer::sleep_ms(500);
    }
}

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    loop {
        unsafe { asm!("wfe") };
    }
}
