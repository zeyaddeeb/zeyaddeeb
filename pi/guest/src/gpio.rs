use crate::mmio::write;

pub const RP1: usize = 0x1f_0000_0000;
const IO_BANK0: usize = RP1 + 0x0d_0000;
const SYS_RIO0: usize = RP1 + 0x0e_0000;
const PADS_BANK0: usize = RP1 + 0x0f_0000;

const SET: usize = 0x2000;
const CLEAR: usize = 0x3000;

const RIO_OUT: usize = 0x00;
const RIO_OE: usize = 0x04;

const PAD_OUTPUT_DISABLE: u32 = 1 << 7;
const PAD_INPUT_ENABLE: u32 = 1 << 6;

pub const SYS_RIO: u32 = 5;
pub const UART0: u32 = 4;

pub fn select(pin: usize, function: u32) {
    let pad = PADS_BANK0 + 4 + 4 * pin;
    write(pad + CLEAR, PAD_OUTPUT_DISABLE);
    write(pad + SET, PAD_INPUT_ENABLE);
    write(IO_BANK0 + 4 + 8 * pin, function);
}

pub fn output(pin: usize) {
    select(pin, SYS_RIO);
    write(SYS_RIO0 + RIO_OE + SET, 1 << pin);
}

pub fn set(pin: usize, high: bool) {
    let alias = if high { SET } else { CLEAR };
    write(SYS_RIO0 + RIO_OUT + alias, 1 << pin);
}
