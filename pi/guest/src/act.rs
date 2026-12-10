use crate::mmio::{read, write};

const AON_GPIO: usize = 0x10_7d51_7c00;
const DATA: usize = AON_GPIO + 0x04;
const DIRECTION: usize = AON_GPIO + 0x08;
const ACT: u32 = 1 << 9;

pub fn init() {
    write(DIRECTION, read(DIRECTION) & !ACT);
}

pub fn set(on: bool) {
    let data = read(DATA);
    write(DATA, if on { data | ACT } else { data & !ACT });
}
