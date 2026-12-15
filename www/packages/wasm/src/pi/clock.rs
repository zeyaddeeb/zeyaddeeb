pub const TICKS_PER_SECOND: u64 = 21_600_000_000;
pub const CPU_HZ: u64 = 2_400_000_000;
pub const TICKS_PER_CYCLE: u64 = TICKS_PER_SECOND / CPU_HZ;
pub const COUNTER_HZ: u64 = 54_000_000;
pub const TICKS_PER_COUNT: u64 = TICKS_PER_SECOND / COUNTER_HZ;

pub const fn nanos(ns: u64) -> u64 {
    ns * (TICKS_PER_SECOND / 1_000_000_000)
        + ns * (TICKS_PER_SECOND % 1_000_000_000) / 1_000_000_000
}

pub const fn cycles(count: u64) -> u64 {
    count * TICKS_PER_CYCLE
}

pub const fn counter_at(time: u64) -> u64 {
    time / TICKS_PER_COUNT
}

pub const fn ticks_per(hz: u64) -> u64 {
    TICKS_PER_SECOND / hz
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clocks_divide_the_tick_exactly() {
        for hz in [CPU_HZ, COUNTER_HZ, 48_000_000, 200_000_000, 1_000_000] {
            assert_eq!(TICKS_PER_SECOND % hz, 0, "{hz}");
        }
        assert_eq!(TICKS_PER_CYCLE, 9);
        assert_eq!(TICKS_PER_COUNT, 400);
        assert_eq!(nanos(1000), 21_600);
    }
}
