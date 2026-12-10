use core::ptr::{read_volatile, write_volatile};

pub fn write(addr: usize, value: u32) {
    unsafe { write_volatile(addr as *mut u32, value) }
}

pub fn read(addr: usize) -> u32 {
    unsafe { read_volatile(addr as *const u32) }
}
