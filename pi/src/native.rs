use anyhow::{bail, Result};
use std::ffi::c_void;

pub const TEMPLATE: [u32; 56] = [
    0xa9ba7bfd, 0xa90153f3, 0xa9025bf5, 0xa90363f7, 0xa9046bf9, 0xa90573fb, 0x910003e1, 0xf9008001,
    0x9100001f, 0xf9407fe1, 0xd51b4201, 0xa94007e0, 0xa9410fe2, 0xa94217e4, 0xa9431fe6, 0xa94427e8,
    0xa9452fea, 0xa94637ec, 0xa9473fee, 0xa94847f0, 0xa9494ff2, 0xa94a57f4, 0xa94b5ff6, 0xa94c67f8,
    0xa94d6ffa, 0xa94e77fc, 0xf9407bfe, 0xd503201f, 0xa90007e0, 0xa9010fe2, 0xa90217e4, 0xa9031fe6,
    0xa90427e8, 0xa9052fea, 0xa90637ec, 0xa9073fee, 0xa90847f0, 0xa9094ff2, 0xa90a57f4, 0xa90b5ff6,
    0xa90c67f8, 0xa90d6ffa, 0xa90e77fc, 0xf9007bfe, 0xd53b4201, 0xf9007fe1, 0xf94083e1, 0x9100003f,
    0xa94153f3, 0xa9425bf5, 0xa94363f7, 0xa9446bf9, 0xa94573fb, 0xa8c67bfd, 0xd65f03c0, 0xd503201f,
];

pub const SLOT: usize = 27;
pub const SCRATCH: usize = 64 * 1024;

#[repr(C, align(16))]
pub struct State {
    pub x: [u64; 31],
    pub nzcv: u64,
    pub saved: u64,
    pad: u64,
}

#[repr(C, align(4096))]
pub struct Scratch(pub [u8; SCRATCH]);

extern "C" {
    fn pthread_jit_write_protect_np(enabled: libc::c_int);

    fn sys_icache_invalidate(start: *mut c_void, len: libc::size_t);
}

pub struct Jit {
    code: *mut u32,
    state: *mut State,
    pub scratch: Box<Scratch>,
}

const STACK_SLACK: usize = 96 * 1024;

fn map(size: usize, flags: libc::c_int, prot: libc::c_int) -> Result<*mut c_void> {
    let at = unsafe { libc::mmap(std::ptr::null_mut(), size, prot, flags, -1, 0) };
    if at == libc::MAP_FAILED {
        bail!("mmap failed");
    }
    Ok(at)
}

impl Jit {
    pub fn new() -> Result<Jit> {
        let code = map(
            16 * 1024,
            libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_JIT,
            libc::PROT_READ | libc::PROT_WRITE | libc::PROT_EXEC,
        )?;
        let region = map(
            STACK_SLACK + 4096,
            libc::MAP_PRIVATE | libc::MAP_ANON,
            libc::PROT_READ | libc::PROT_WRITE,
        )?;
        let state = unsafe { (region as *mut u8).add(STACK_SLACK) as *mut State };
        unsafe {
            state.write(State {
                x: [0; 31],
                nzcv: 0,
                saved: 0,
                pad: 0,
            });
        }
        let jit = Jit {
            code: code as *mut u32,
            state,
            scratch: Box::new(Scratch([0; SCRATCH])),
        };
        jit.write(&TEMPLATE);
        Ok(jit)
    }

    fn write(&self, words: &[u32]) {
        unsafe {
            pthread_jit_write_protect_np(0);
            std::ptr::copy_nonoverlapping(words.as_ptr(), self.code, words.len());
            pthread_jit_write_protect_np(1);
            sys_icache_invalidate(self.code as *mut c_void, words.len() * 4);
        }
    }

    pub fn slot_address(&self) -> u64 {
        unsafe { self.code.add(SLOT) as u64 }
    }

    pub fn state_address(&self) -> u64 {
        self.state as u64
    }

    pub fn state(&mut self) -> &mut State {
        unsafe { &mut *self.state }
    }

    pub fn scratch_address(&self) -> u64 {
        self.scratch.0.as_ptr() as u64
    }

    pub fn run(&mut self, word: u32) {
        unsafe {
            pthread_jit_write_protect_np(0);
            self.code.add(SLOT).write(word);
            pthread_jit_write_protect_np(1);
            sys_icache_invalidate(self.code.add(SLOT) as *mut c_void, 4);
            let entry: extern "C" fn(*mut State) = std::mem::transmute(self.code);
            entry(self.state);
        }
    }
}
