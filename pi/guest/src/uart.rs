use crate::gpio::{self, RP1};
use crate::mmio::{read, write};

const UART0: usize = RP1 + 0x3_0000;
const DR: usize = UART0;
const FR: usize = UART0 + 0x18;
const IBRD: usize = UART0 + 0x24;
const FBRD: usize = UART0 + 0x28;
const LCRH: usize = UART0 + 0x2c;
const CR: usize = UART0 + 0x30;

const FIFO_FULL: u32 = 1 << 5;
const EIGHT_BITS: u32 = 3 << 5;
const FIFO_ENABLE: u32 = 1 << 4;
const ENABLE: u32 = 1;
const TRANSMIT: u32 = 1 << 8;
const RECEIVE: u32 = 1 << 9;

const CLOCK: u32 = 48_000_000;
const BAUD: u32 = 115_200;

pub fn init() {
    gpio::select(14, gpio::UART0);
    gpio::select(15, gpio::UART0);
    write(CR, 0);
    let sixty_fourths = (CLOCK * 4 + BAUD / 2) / BAUD;
    write(IBRD, sixty_fourths >> 6);
    write(FBRD, sixty_fourths & 63);
    write(LCRH, EIGHT_BITS | FIFO_ENABLE);
    write(CR, RECEIVE | TRANSMIT | ENABLE);
}

pub fn print(text: &[u8]) {
    for &byte in text {
        while read(FR) & FIFO_FULL != 0 {}
        write(DR, byte as u32);
    }
}
