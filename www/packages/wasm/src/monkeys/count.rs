use std::collections::HashMap;
use std::sync::{Arc, RwLock};

pub type Profile = Vec<u8>;

pub struct Counter {
    pub lmax: usize,
    pub emax: usize,
    base: Vec<i128>,
    cache: RwLock<HashMap<Profile, Arc<Vec<i128>>>>,
    factorial: Vec<i128>,
}

impl Counter {
    pub fn new(lmax: usize) -> Counter {
        let emax = lmax / 8;
        let mut base = vec![0i128; (emax + 1) * (lmax + 1)];
        base[0] = 1;
        let mut counter = Counter {
            lmax,
            emax,
            base: Vec::new(),
            cache: RwLock::new(HashMap::new()),
            factorial: (0..=emax + 8)
                .scan(1i128, |f, n| {
                    if n > 0 {
                        *f *= n as i128;
                    }
                    Some(*f)
                })
                .collect(),
        };
        for c in 1..=lmax.saturating_sub(7) {
            for _ in 0..c {
                base = counter.times(&base, c);
            }
        }
        counter.base = base;
        counter
    }

    fn at(&self, e: usize, l: usize) -> usize {
        e * (self.lmax + 1) + l
    }

    fn times(&self, poly: &[i128], c: usize) -> Vec<i128> {
        let mut out = poly.to_vec();
        for e in 1..=self.emax {
            for l in 0..=self.lmax {
                let mut sum = 0i128;
                let mut a = 1;
                while 6 + c + a <= l {
                    sum += 3 * a as i128 * poly[self.at(e - 1, l - 6 - c - a)];
                    a += 1;
                }
                out[self.at(e, l)] += sum;
            }
        }
        out
    }

    fn over(&self, poly: &[i128], c: usize) -> Vec<i128> {
        let mut out = poly.to_vec();
        for e in 1..=self.emax {
            for l in 0..=self.lmax {
                let mut sum = 0i128;
                let mut a = 1;
                while 6 + c + a <= l {
                    sum += 3 * a as i128 * out[self.at(e - 1, l - 6 - c - a)];
                    a += 1;
                }
                let i = self.at(e, l);
                out[i] -= sum;
            }
        }
        out
    }

    pub fn table(&self, profile: &[u8]) -> Arc<Vec<i128>> {
        if let Some(t) = self.cache.read().expect("cache").get(profile) {
            return t.clone();
        }
        let mut poly = self.base.clone();
        for &c in profile {
            poly = self.over(&poly, c as usize);
        }
        let poly = Arc::new(poly);
        self.cache
            .write()
            .expect("cache")
            .insert(profile.to_vec(), poly.clone());
        poly
    }

    pub fn factorial(&self, n: usize) -> i128 {
        self.factorial[n]
    }

    pub fn extras(&self, profile: &[u8], e: usize, l: usize) -> i128 {
        if e > self.emax || l > self.lmax {
            return 0;
        }
        self.table(profile)[self.at(e, l)]
    }

    pub fn arranged(&self, profile: &[u8], fixed: usize, room: usize) -> i128 {
        self.arranged_in(&self.table(profile), fixed, room)
    }

    pub fn arranged_in(&self, table: &[i128], fixed: usize, room: usize) -> i128 {
        if room > self.lmax {
            return 0;
        }
        (0..=self.emax)
            .map(|e| self.factorial(fixed + e) * table[self.at(e, room)])
            .sum()
    }

    pub fn strings(&self) -> Vec<i128> {
        let mut out = vec![0i128; self.lmax + 1];
        out[0] = 1;
        for l in 1..=self.lmax {
            let mut sum = 0i128;
            for c in 1..=l.saturating_sub(7) {
                let mut a = 1;
                while 6 + c + a <= l {
                    sum += c as i128 * 3 * a as i128 * out[l - 6 - c - a];
                    a += 1;
                }
            }
            out[l] = sum;
        }
        out
    }

    pub fn machines(&self) -> Vec<i128> {
        (0..=self.lmax).map(|l| self.arranged(&[], 0, l)).collect()
    }
}

pub fn profile(costs: impl IntoIterator<Item = usize>) -> Profile {
    let mut p: Profile = costs.into_iter().map(|c| c as u8).collect();
    p.sort_unstable();
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn string_counts_match_the_closed_form() {
        let c = Counter::new(20);
        let s = c.strings();
        assert_eq!(s[8], 3);
        assert_eq!(s[9], 12);
        assert_eq!(s[10], 30);
        assert_eq!(s[16], 504);
        assert_eq!(s[20], 4335);
    }

    #[test]
    fn single_lines_are_all_machines() {
        let c = Counter::new(15);
        let m = c.machines();
        let s = c.strings();
        for l in 0..=15 {
            assert_eq!(m[l], s[l]);
        }
    }
}
