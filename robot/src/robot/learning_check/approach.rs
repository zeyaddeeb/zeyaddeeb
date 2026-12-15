use super::*;
use crate::robot::constants::*;

use crate::robot::student::{
    simulation::{rollout, Frame, Trip},
    Controller, Plan, Walk, PREP,
};

fn run(p: Plan, max: usize) -> Trip {
    simulate(p, max, None)
}

fn simulate(p: Plan, max: usize, local: Option<[f32; 3]>) -> Trip {
    rollout(p, max, local, None)
}

fn assess(r: &Trip) -> (f32, String) {
    let p = r.plan;
    let w = p.gait;
    let l = r.frames.len() - 1;
    let last = r.frames.last().unwrap();
    let mut gain = 0.;
    let mut stats = Vec::new();
    for j in 0..w.steps {
        let start = PREP + j * w.period;
        let end = (start + w.period + 4).min(l);
        if start >= end {
            break;
        }
        let foot = |k: usize| {
            if j % 2 == 0 {
                r.frames[k].left[0]
            } else {
                r.frames[k].right[0]
            }
        };
        let clearance = (start..end)
            .map(|t| r.frames[t].clear[j % 2])
            .fold(0., f32::max);
        let dx = foot(end) - foot(start);
        let air: f32 = (start..end)
            .filter(|&t| r.frames[t].clear[j % 2] > 0.002)
            .map(|t| foot(t + 1) - foot(t))
            .sum();
        gain += dx.clamp(0., 0.16) + clearance.min(0.022) * 8. + air.clamp(-0.05, 0.1) * 2.;
        stats.push(format!(
            "{:.0}/{:.0}/{:.0}",
            1000. * dx,
            1000. * clearance,
            1000. * air
        ));
    }
    let final_x = last.left[0].min(last.right[0]) - 0.08;
    let loss = last.torso[2].abs()
        + last.yaw.abs() * 0.2
        + last.velocity[0].abs() * 0.15
        + (1.59 - last.torso[1]).abs();
    let quality = if r.end.is_none() {
        2. + gain + final_x.clamp(-0.1, 0.25) + last.torso[0].min(0.25)
            - loss
            - 0.6 * (final_x - last.torso[0]).abs()
    } else {
        0.005 * l as f32 + gain
    };
    (
        quality,
        format!(
            "{} {:.2} {:.2} {:.2} {:.2} {}",
            l,
            final_x,
            last.torso[0],
            last.yaw,
            last.velocity[0],
            stats.join(" ")
        ),
    )
}

#[test]
#[ignore]
fn find_walk() {
    use rand::{RngExt, SeedableRng};
    let mut rng = rand::rngs::StdRng::seed_from_u64(
        std::env::var("SEED").unwrap_or("6".into()).parse().unwrap(),
    );

    let mut pool: Vec<(f32, Walk)> = vec![(0., Walk::default())];

    let mut best = -100.;
    for i in 0..720 {
        let mut w = pool[rng.random_range(0..pool.len())].1;
        let mag = if i < 50 {
            1.
        } else {
            [0.015, 0.05, 0.13, 0.35][rng.random_range(0..4)]
        };
        if rng.random_bool(0.3) {
            w.period = rng.random_range(13..=28);
        }
        for (param, a, b) in [
            (&mut w.bend, 0.5, 1.),
            (&mut w.stride, -0.12, 0.21),
            (&mut w.ankle, 0., 30.),
            (&mut w.drive, -4., 15.),
            (&mut w.shift, -0.3, 0.4),
            (&mut w.lead, 0.25, 0.95),
            (&mut w.steer, -0.45, 0.45),
            (&mut w.rest, -0.08, 0.08),
            (&mut w.drag, -6., 6.),
        ] {
            if rng.random_bool(0.52) {
                *param = (*param + mag * (b - a) * rng.random_range(-1.0..1.0)).clamp(a, b);
            }
        }
        let p = Plan {
            gait: w,
            wait: 60,
            ..default()
        };
        let trip = run(p, p.end_walk() + 55);
        let (score, desc) = assess(&trip);
        if score > best {
            best = score;
            println!(
                "BEST {i} {score:.3} {desc} {}",
                serde_json::to_string(&w).unwrap()
            );
        }
        pool.push((score, w));
        pool.sort_by(|a, b| b.0.total_cmp(&a.0));
        pool.truncate(10);
    }
}

const SEED_SHOT: [f32; 9] = [
    0.46212083,
    0.17356792,
    0.02865355,
    0.3518736,
    0.521005,
    -0.071752906,
    0.8972393,
    -0.96833676,
    -0.07713065,
];

fn baseline() -> Plan {
    let gait = strides()[0];
    Plan {
        gait,
        shot: Some(SEED_SHOT),
        ..default()
    }
}

fn deficit(f: &Frame) -> Vec3 {
    let pos = Vec3::from_array(f.ball);
    let v = Vec3::from_array(f.speed);
    (20..100)
        .filter_map(|i| {
            let dt = i as f32 / 64.;
            let target = (HOOP_POS - pos) / dt + Vec3::Y * (4.905 * dt);
            (target.y - 9.81 * dt < -0.5).then_some(target - v)
        })
        .min_by(|a, b| a.length_squared().total_cmp(&b.length_squared()))
        .unwrap_or(Vec3::splat(10.))
}

fn cost(trip: &Trip) -> f32 {
    let t = trip.plan.end_walk() + trip.plan.wait + 45;
    let Some(f) = trip.frames.get(t) else {
        return 20. + (t - trip.frames.len()) as f32 * 0.02;
    };
    let miss = crate::robot::episode::shot_miss_distance(f.ball.into(), f.speed.into());
    deficit(f).length() + miss.min(3.) * 0.5
}

#[test]
#[ignore]
fn calibrate() {
    use rand::{RngExt, SeedableRng};
    let seed = std::env::var("SEED")
        .unwrap_or("40".into())
        .parse()
        .unwrap();
    let mut rng = rand::rngs::StdRng::seed_from_u64(seed);

    let mut p = baseline();
    p.wait = seed as usize;
    let mut pool = vec![(100., SEED_SHOT)];
    let mut best = 100.;
    for i in 0..200 {
        let mut arm = pool[rng.random_range(0..pool.len())].1;
        let mag = if i == 0 {
            0.
        } else {
            [0.005, 0.02, 0.05, 0.1, 0.2][rng.random_range(0..5)]
        };
        for (j, q) in arm.iter_mut().enumerate() {
            if rng.random_bool(0.5) {
                *q = (*q + mag * rng.random_range(-1.0..1.0) * if j % 3 == 2 { 0.25 } else { 1. })
                    .clamp(-1., 1.);
            }
        }
        p.shot = Some(arm);
        let trip = run(p, p.end_walk() + p.wait + 45);
        let score = cost(&trip);
        if score < best {
            best = score;
            let r = run(p, EPISODE_STEPS);
            let f = trip.frames.last().unwrap();
            println!(
                "BEST {i} {score:.3} {:?} {} pos{:.2?} v{:.2?} {}",
                r.end,
                trip.frames.len(),
                f.ball,
                f.speed,
                serde_json::to_string(&arm).unwrap()
            );
        }
        pool.push((score, arm));
        pool.sort_by(|a, b| a.0.total_cmp(&b.0));
        pool.truncate(8);
    }
}

#[test]
#[ignore]
fn compare_approaches() {
    let releases: Vec<(usize, [f32; 9])> =
        serde_json::from_str(include_str!("releases.json")).unwrap();
    let shard: usize = std::env::var("SHARD")
        .unwrap_or("0".into())
        .parse()
        .unwrap();
    let count: usize = std::env::var("SHARDS")
        .unwrap_or("1".into())
        .parse()
        .unwrap();
    let budget: usize = std::env::var("BUDGET")
        .unwrap_or("180".into())
        .parse()
        .unwrap();
    for (i, &x) in [-0.6f32, 0., 0.6].iter().enumerate() {
        for (j, &z) in [-1.2f32, -0.6, 0., 0.6, 1.2].iter().enumerate() {
            let id = 5 * i + j;
            if id % count != shard {
                continue;
            }
            let mut init = baseline();
            init.wait = releases[0].0;
            init.shot = Some(releases[0].1);
            init.start = [x, z, z.atan2(4. - x)];
            init = select_stride(init);
            for mode in ["timed", "locked"] {
                let (loss, p) = adapt(init, mode == "timed", budget, 3900 + id as u64, None);
                let trip = run(p, EPISODE_STEPS);
                let end = trip.end.unwrap().as_str();
                let f = &trip.frames[p.pair_end().min(trip.frames.len() - 1)];
                println!(
                    "TRIAL {id} {mode} {loss:.4} {end} {:.2} {:.2} {:.2} {}",
                    f.torso[0] - x,
                    f.velocity[0],
                    f.yaw - init.start[2],
                    serde_json::to_string(&p).unwrap()
                );
            }
        }
    }
}

fn strides() -> Vec<Walk> {
    serde_json::from_str(include_str!("strides.json")).unwrap()
}

fn progress(r: &Trip) -> (f32, f32) {
    let p = r.plan;
    let fwd = Quat::from_rotation_y(p.start[2]) * Vec3::X;
    let mut clear: f32 = 1.;
    let mut travel: f32 = 1.;
    for side in 0..2 {
        let start = PREP + side * p.gait.period;
        let end = (start + p.gait.period + 4).min(r.frames.len() - 1);
        let foot = |i: usize| {
            Vec3::from_array(if side == 0 {
                r.frames[i].left
            } else {
                r.frames[i].right
            })
        };
        let h = (start..end)
            .map(|i| r.frames[i].clear[side])
            .fold(0., f32::max);
        let air: f32 = (start..end)
            .filter(|&i| r.frames[i].clear[side] > 0.002)
            .map(|i| (foot(i + 1) - foot(i)).dot(fwd))
            .sum();
        clear = clear.min(h);
        travel = travel.min(air);
    }
    (clear, travel)
}

fn select_stride(init: Plan) -> Plan {
    let mut best = f32::INFINITY;
    let mut result = init;
    for delta in [
        0., 0.003, -0.003, 0.008, -0.008, 0.015, -0.015, 0.024, -0.024,
    ] {
        for mut gait in strides() {
            gait.bend += delta;
            let p = Plan { gait, ..init };
            let r = run(p, p.end_walk() + 40);
            let last = r.frames.last().unwrap();
            let (h, d) = progress(&r);
            let error = last.yaw - last.torso[2].atan2(4. - last.torso[0]);
            let quality = if r.end.is_some() {
                10. - r.frames.len() as f32 * 0.01
            } else if h < 0.003 || d < 0.02 {
                5.
            } else {
                error.abs() + 0.1 * last.velocity[2].abs() + 0.03 * last.velocity[0].abs()
                    - h.min(0.02)
            };
            if quality < best {
                best = quality;
                result = p;
            }
        }
    }
    result
}

#[derive(Clone, Copy)]
struct Attempt {
    p: Plan,
    loss: f32,
    residual: Option<Vec3>,
}

fn attempt(p: Plan) -> Attempt {
    let t = p.end_walk() + p.wait + 45;
    let r = run(p, t);
    Attempt {
        p,
        loss: cost(&r),
        residual: r.frames.get(t).map(deficit),
    }
}

fn adapt(
    initial: Plan,
    coupled: bool,
    budget: usize,
    seed: u64,
    example: Option<Plan>,
) -> (f32, Plan) {
    use rand::{RngExt, SeedableRng};
    let mut rng = rand::rngs::StdRng::seed_from_u64(seed);
    let releases: Vec<(usize, [f32; 9])> =
        serde_json::from_str(include_str!("releases.json")).unwrap();
    let mut pool = Vec::new();
    let mut pending = None;
    for i in 0..budget {
        let mut p = initial;
        let mut probe = None;
        if let Some(demo) = example.filter(|_| i == releases.len() - 1) {
            p.shot = demo.shot;
            p.trim = demo.trim;
            p.wait = demo.wait;
            p.extra = demo.extra;
        } else if i < releases.len() {
            let (wait, arm) = releases[i];
            if coupled {
                p.wait = wait;
            }
            p.shot = Some(arm);
        } else if let Some(candidate) = pending.take() {
            p = candidate;
        } else {
            let parent: Attempt = pool[if rng.random_bool(0.65) {
                0
            } else {
                rng.random_range(0..pool.len())
            }];
            p = parent.p;
            let size = [0.001, 0.004, 0.012, 0.03, 0.07][rng.random_range(0..5)];
            if coupled && (i < 15 || rng.random_bool(0.1)) {
                p.wait = rng.random_range(0..=48);
                if i == 7 || rng.random_bool(0.18) {
                    p.extra = !p.extra;
                }
            } else {
                let lateral = parent.residual.is_some_and(|v| {
                    v.dot(Quat::from_rotation_y(p.start[2]) * Vec3::Z).abs() > v.length() * 0.5
                });
                let feet = coupled && rng.random_bool(if lateral { 0.55 } else { 0.14 });
                if feet {
                    let side = usize::from(lateral || rng.random_bool(0.5));
                    p.trim[side] =
                        (p.trim[side] + size * rng.random_range(-60.0..60.)).clamp(-6., 6.);
                } else {
                    let j = rng.random_range(0..6);
                    for (k, q) in p.shot.as_mut().unwrap().iter_mut().enumerate() {
                        if j == k || rng.random_bool(0.28) {
                            *q = (*q
                                + size
                                    * rng.random_range(-1.0..1.0)
                                    * if k % 3 == 2 { 0.25 } else { 1. })
                            .clamp(-1., 1.);
                        }
                    }
                }
                probe = Some(parent);
            }
        }
        let next = attempt(p);
        if let Some(parent) = probe {
            if let (Some(a), Some(b)) = (parent.residual, next.residual) {
                let delta = b - a;
                let alpha = (-a.dot(delta) / (delta.length_squared() + 1e-6)).clamp(-1.5, 2.5);
                if alpha.abs() > 0.04
                    && (alpha - 1.).abs() > 0.04
                    && (a + delta * alpha).length() < a.length().min(b.length()) * 0.97
                {
                    let mut q = parent.p;
                    for (v, w) in q.shot.as_mut().unwrap().iter_mut().zip(p.shot.unwrap()) {
                        *v = (*v + alpha * (w - *v)).clamp(-1., 1.);
                    }
                    for (v, w) in q.trim.iter_mut().zip(p.trim) {
                        *v = (*v + alpha * (w - *v)).clamp(-6., 6.);
                    }
                    pending = Some(q);
                }
            }
        }
        pool.push(next);
        pool.sort_by(|a, b| a.loss.total_cmp(&b.loss));
        pool.truncate(5);
    }
    (pool[0].loss, pool[0].p)
}

#[test]
#[ignore]
fn replay_approaches() {
    let input = std::fs::read_to_string(std::env::var("PLANS").unwrap()).unwrap();
    let plans: Vec<(usize, String, Plan)> = serde_json::from_str(&input).unwrap();
    let mut results = vec![];
    for (id, mode, plan) in plans {
        let mut checks = vec![];
        for (dx, dz) in [(0., 0.), (-0.05, 0.), (0.05, 0.), (0., -0.05), (0., 0.05)] {
            if matches!(mode.as_str(), "motion" | "center" | "nearby" | "six")
                && (dx != 0. || dz != 0.)
            {
                continue;
            }
            let mut p = plan;
            p.start[0] += dx;
            p.start[1] += dz;
            let trip = run(p, EPISODE_STEPS);
            let (height, air) = progress(&trip);
            let reason = trip.end.unwrap().as_str();
            let release = p.end_walk() + p.wait + 40;
            let f = &trip.frames[release.min(trip.frames.len() - 1)];
            let toward = (Vec3::from_array(f.torso) - Vec3::new(p.start[0], TORSO_Y, p.start[1]))
                .dot(Quat::from_rotation_y(p.start[2]) * Vec3::X);
            let valid = height >= 0.003 && air >= 0.02 && toward > 0.05;
            let frames = if dx == 0. && dz == 0. {
                trip.frames
            } else {
                vec![]
            };
            checks.push(serde_json::json!({
                "offset": [dx, dz],
                "end": reason,
                "advance": toward,
                "clearance": height,
                "air": air,
                "valid": valid,
                "frames": frames
            }));
        }
        results.push(serde_json::json!({
            "id": id,
            "mode": mode,
            "plan": plan,
            "checks": checks
        }));
    }
    std::fs::write(
        std::env::var("REPLAY").unwrap(),
        serde_json::to_vec(&results).unwrap(),
    )
    .unwrap();
}

#[test]
fn descending_velocity_deficit_is_zero_for_a_centered_arc() {
    let v = Vec3::new(4., 4., 0.);
    let dt = 0.625;
    let pos = HOOP_POS - v * dt + Vec3::Y * (4.905 * dt * dt);
    let f = Frame {
        ball: pos.to_array(),
        speed: v.to_array(),
        ..default()
    };
    assert!(deficit(&f).length() < 1e-5);
    let sideways = Frame {
        speed: (v + Vec3::Z * 0.5).to_array(),
        ..f
    };
    assert!((deficit(&sideways).z + 0.5).abs() < 1e-5);
}

fn arrival(p: Plan) -> [f32; 5] {
    let r = run(p, p.pair_end());
    let f = r.frames.last().unwrap();
    let local = Quat::from_rotation_y(-f.yaw);
    let v = local * Vec3::from_array(f.velocity);
    let hoop = local * (HOOP_POS - Vec3::from_array(f.torso));
    let feet = local * (Vec3::from_array(f.left) - Vec3::from_array(f.right));
    [hoop.x, 2. * hoop.z, 2. * v.x, 2. * v.z, 3. * feet.x]
}

#[test]
#[ignore]
fn recover_approaches() {
    let input = std::fs::read_to_string(std::env::var("PLANS").unwrap()).unwrap();
    let plans: Vec<(usize, String, Plan, String)> = serde_json::from_str(&input).unwrap();
    let shard: usize = std::env::var("SHARD")
        .unwrap_or("0".into())
        .parse()
        .unwrap();
    let count: usize = std::env::var("SHARDS")
        .unwrap_or("1".into())
        .parse()
        .unwrap();
    let library: Vec<_> = plans
        .iter()
        .filter(|(_, m, _, end)| m == "timed" && end == "basket_made")
        .map(|(id, _, p, _)| (*id, *p, arrival(*p)))
        .collect();
    for (spot, mode, plan, _) in plans {
        for round in 0..4 {
            let i = spot + round * 15;
            if mode != "timed" || i % count != shard {
                continue;
            }
            let mut init = baseline();
            init.wait = 40;
            init.start = plan.start;
            let (dx, dz) = [(-0.05, 0.), (0.05, 0.), (0., -0.05), (0., 0.05)][i % 4];
            init.start[0] += dx;
            init.start[1] += dz;
            init = select_stride(init);
            let state = arrival(init);
            for variant in ["center", "nearby", "motion", "six"] {
                if std::env::var("ONLY_SIX").is_ok() && variant != "six" {
                    continue;
                }
                let distance = |p: Plan, features: [f32; 5]| -> f32 {
                    if variant == "nearby" {
                        (init.start[0] - p.start[0]).powi(2) + (init.start[1] - p.start[1]).powi(2)
                    } else {
                        state
                            .iter()
                            .zip(features)
                            .map(|(a, b)| (a - b).powi(2))
                            .sum()
                    }
                };
                let demo = if variant == "center" {
                    None
                } else if variant == "six" {
                    library.iter().find(|d| d.0 == 5)
                } else {
                    library
                        .iter()
                        .min_by(|a, b| distance(a.1, a.2).total_cmp(&distance(b.1, b.2)))
                };
                let (loss, p) = adapt(init, true, 120, 6100 + i as u64, demo.map(|d| d.1));
                let r = run(p, EPISODE_STEPS);
                let end = r.end.unwrap().as_str();
                println!(
                    "RECOVER {i} {variant} {} {loss:.4} {end} {}",
                    demo.map_or(-1, |d| d.0 as i32),
                    serde_json::to_string(&p).unwrap()
                );
            }
        }
    }
}

mod student;
