use super::*;
use rand::{RngExt, SeedableRng};

fn shard() -> (usize, usize) {
    let read = |key, default| {
        std::env::var(key)
            .ok()
            .map(|s| s.parse::<usize>().unwrap())
            .unwrap_or(default)
    };
    (read("SHARD", 0), read("SHARDS", 1))
}

fn demos() -> Vec<Plan> {
    let source: Vec<(usize, String, Plan, String)> =
        serde_json::from_str(include_str!("../../../../experiments/approach/plans.json")).unwrap();
    let mut out: Vec<_> = source
        .into_iter()
        .filter(|(_, _, _, e)| e == "basket_made")
        .map(|(_, _, p, _)| p)
        .collect();
    let recovery: Vec<(usize, String, i32, f32, String, Plan)> = serde_json::from_str(
        include_str!("../../../../experiments/approach/recovery.json"),
    )
    .unwrap();
    out.extend(
        recovery
            .into_iter()
            .filter(|(_, _, _, _, e, _)| e == "basket_made")
            .map(|(_, _, _, _, _, p)| p),
    );
    let shots: Vec<(usize, [f32; 9])> =
        serde_json::from_str(include_str!("../releases.json")).unwrap();
    out.extend(shots.into_iter().map(|(wait, shot)| Plan {
        wait,
        shot: Some(shot),
        ..baseline()
    }));
    let mut uniq = vec![];
    for mut p in out {
        p.start = [0.; 3];
        if !uniq.iter().any(|a: &Plan| {
            a.shot == p.shot && a.wait == p.wait && a.trim == p.trim && a.extra == p.extra
        }) {
            uniq.push(p)
        }
    }
    uniq
}

fn step_metrics(r: &Trip) -> (f32, f32, usize) {
    let p = r.plan;
    let mut height = 1f32;
    let mut travel = 1f32;
    let mut landed = 0;
    for j in 0..p.gait.steps {
        let start = PREP + j * p.gait.period;
        let end = (start + p.gait.period + 4).min(r.frames.len() - 1);
        let foot = |t: usize| {
            if j % 2 == 0 {
                r.frames[t].left[0]
            } else {
                r.frames[t].right[0]
            }
        };
        let mut h = 0f32;
        let mut dx = 0.;
        for t in start..end {
            let clear = r.frames[t].clear[j % 2];
            h = h.max(clear);
            if clear > 0.002 {
                dx += foot(t + 1) - foot(t)
            }
        }
        height = height.min(h);
        travel = travel.min(dx);
        if h >= 0.003
            && dx >= 0.02
            && r.frames[end..]
                .iter()
                .take(20)
                .any(|f| f.clear[j % 2] < 0.002)
        {
            landed += 1;
        }
    }
    (height, travel, landed)
}

#[test]
#[ignore]
fn survey() {
    let (id, n) = shard();
    let mut rng = rand::rngs::StdRng::seed_from_u64(210 + id as u64);
    let mut bank = strides();
    for p in demos() {
        if !bank.iter().any(|w| w.bend == p.gait.bend) {
            bank.push(p.gait)
        }
    }
    for k in 0..480 {
        let mut gait = if k * n + id < bank.len() * 3 {
            bank[(k * n + id) / 3]
        } else {
            bank[rng.random_range(0..bank.len())]
        };
        if k * n + id < bank.len() * 3 {
            gait.steps = [2, 4, 6][(k * n + id) % 3];
        } else {
            gait.bend += rng.random_range(-0.04..0.04);
            gait.drive += rng.random_range(-1.0..1.0);
            gait.steps = [2, 2, 3, 4, 4, 6][rng.random_range(0..6)];
        }
        let p = Plan {
            gait,
            wait: 45,
            ..default()
        };
        let r = run(p, p.end_walk() + 42);
        if r.end.is_some() {
            continue;
        }
        let (h, d, count) = step_metrics(&r);
        let f = r.frames.last().unwrap();
        let a = &r.frames[p.end_walk()];
        if h > 0.002 && d > 0.01 && f.torso[0] > 0.1 {
            println!(
                "WALK {} {count} {:.3} {:.3} {:.3} {:.3} {:.3} {:.3} {}",
                gait.steps,
                h,
                d,
                f.torso[0],
                f.torso[2],
                a.yaw,
                f.yaw,
                serde_json::to_string(&gait).unwrap()
            );
        }
    }
}

#[test]
#[ignore]
fn extend_walk() {
    let (id, _) = shard();
    let mut rng = rand::rngs::StdRng::seed_from_u64(320 + id as u64);
    let initial = serde_json::from_str::<Walk>(&std::env::var("LONG").unwrap()).unwrap();
    let mut pool = vec![(0., initial)];
    for i in 0..710 {
        let mut gait = pool[rng.random_range(0..pool.len())].1;
        let size = [0.00001, 0.0001, 0.001, 0.005, 0.02][rng.random_range(0..5)];
        for (v, s) in [
            (&mut gait.stride, 0.1),
            (&mut gait.drive, 5.),
            (&mut gait.bend, 0.6),
            (&mut gait.shift, 0.5),
            (&mut gait.rest, 0.05),
            (&mut gait.lead, 0.4),
            (&mut gait.steer, 0.5),
            (&mut gait.ankle, 10.),
        ] {
            if rng.random_bool(0.5) {
                *v += s * size * rng.random_range(-1.0..1.0);
            }
        }

        let p = Plan {
            gait,
            wait: 60,
            ..default()
        };

        let r = run(p, p.end_walk() + 50);
        if r.end.is_some() {
            continue;
        }

        let (h, d, count) = step_metrics(&r);
        let f = r.frames.last().unwrap();
        let a = &r.frames[p.end_walk()];
        let score = count as f32 + h.min(0.02) * 12. + d.min(0.08) * 3.
            - (f.yaw - 0.08 * (id as f32 - 2.)).abs()
            - f.velocity[0].abs() * 0.1;
        if score >= pool.last().unwrap().0 || pool.len() < 12 {
            pool.push((score, gait));
            pool.sort_by(|a, b| b.0.total_cmp(&a.0));
            pool.truncate(12);
        }
        if count == gait.steps {
            println!(
                "LONG {i} {count} {:.3} {:.3} {:.3} {:.3} {:.3} {:.3} {}",
                h,
                d,
                f.torso[0],
                f.torso[2],
                a.yaw,
                f.yaw,
                serde_json::to_string(&gait).unwrap()
            );
        }
    }
}

fn crossing(r: &Trip) -> Option<Vec3> {
    if !matches!(
        r.end,
        Some(EpisodeEndReason::ShotMissed | EpisodeEndReason::BasketMade)
    ) {
        return None;
    }
    let start = r.plan.end_walk() + r.plan.wait + 40;
    r.frames.get(start..)?.windows(2).find_map(|pair| {
        let a = Vec3::from_array(pair[0].ball);
        let b = Vec3::from_array(pair[1].ball);
        (a.y > HOOP_POS.y && b.y <= HOOP_POS.y).then(|| a.lerp(b, (a.y - HOOP_POS.y) / (a.y - b.y)))
    })
}

#[test]
#[ignore]
fn relabel() {
    let (id, n) = shard();
    let bank: Vec<Walk> =
        serde_json::from_str(include_str!("../../../../experiments/student/walks.json")).unwrap();
    let examples = demos();
    for (j, gait) in bank.into_iter().enumerate() {
        if j % n != id {
            continue;
        }
        let mut rng = rand::rngs::StdRng::seed_from_u64(1710 + j as u64);
        let mut good = vec![];
        for i in 0..420 {
            let mut p = if i < examples.len() {
                examples[i]
            } else if !good.is_empty() && rng.random_bool(0.75) {
                good[rng.random_range(0..good.len())]
            } else {
                examples[rng.random_range(0..examples.len())]
            };
            p.gait = gait;
            p.extra = false;
            if i >= examples.len() {
                if rng.random_bool(0.32) {
                    p.wait = rng.random_range(0..=45);
                }
                if rng.random_bool(0.36) {
                    p.trim = [rng.random_range(-5.0..5.), rng.random_range(-5.0..5.)];
                }
                let scale = [0.002, 0.008, 0.025, 0.06][rng.random_range(0..4)];
                for (idx, v) in p.shot.as_mut().unwrap().iter_mut().enumerate() {
                    if rng.random_bool(0.45) {
                        *v = (*v
                            + scale
                                * rng.random_range(-1.0..1.0)
                                * if idx % 3 == 2 { 0.25 } else { 1. })
                        .clamp(-1., 1.);
                    }
                }
            }
            let r = simulate(p, EPISODE_STEPS, Some([0., -3., 0.]));
            if let Some(c) = crossing(&r) {
                let (h, d, count) = step_metrics(&r);
                if count != gait.steps || c.x < 2.5 || c.x > 4.95 || c.z.abs() > 1.8 {
                    continue;
                }
                let a = &r.frames[p.pair_end()];
                let f = &r.frames[p.end_walk() + p.wait + 40];
                if f.torso[0] < 0.1 {
                    continue;
                }
                good.push(p);
                println!(
                    "LABEL {j} {i} {:.6} {:.6} {:.4} {:.4} {:.4} {:.4} {}",
                    c.x,
                    c.z,
                    f.yaw,
                    f.torso[0],
                    h,
                    d,
                    serde_json::to_string(&(p, a.torso, a.yaw, a.velocity, a.left, a.right))
                        .unwrap()
                );
            }
        }
    }
}

fn trials() -> Vec<(&'static str, usize, [f32; 3])> {
    let old: Vec<(usize, String, i32, f32, String, Plan)> = serde_json::from_str(include_str!(
        "../../../../experiments/approach/recovery.json"
    ))
    .unwrap();
    let mut cases: Vec<_> = old
        .into_iter()
        .filter(|(_, m, _, _, _, _)| m == "motion")
        .map(|(i, _, _, _, _, p)| ("shift", i, p.start))
        .collect();
    let mut rng = rand::rngs::StdRng::seed_from_u64(452776);
    for i in 0..150 {
        let x = rng.random_range(-0.53..1.05);
        let z: f32 = rng.random_range(-1.38..1.38);
        let angle = [-10., -5., 0., 5., 10., 15., 20.][i % 7] + rng.random_range(-2.0f32..2.);
        cases.push(("turn", i, [x, z, z.atan2(4. - x) + angle.to_radians()]));
    }
    cases
}

#[test]
#[ignore]
fn benchmark() {
    std::fs::create_dir_all("target/student").unwrap();
    let (id, n) = shard();
    let mut clips = vec![];
    for (group, i, start) in trials() {
        if i % n != id {
            continue;
        }
        for mode in ["local", "world", "copy", "nearest"] {
            let local = mode != "world";
            let controller = Controller::new(start, local);
            let plan = if mode == "nearest" {
                crate::robot::student::nearest(start)
            } else if mode == "copy" {
                let mut p = baseline();
                p.wait = 40;
                p.shot = Some(
                    serde_json::from_str::<Vec<(usize, [f32; 9])>>(include_str!(
                        "../releases.json"
                    ))
                    .unwrap()[0]
                        .1,
                );
                p
            } else {
                controller.plan
            };
            let r = rollout(
                plan,
                EPISODE_STEPS,
                local.then_some(start),
                matches!(mode, "local" | "world").then_some(controller),
            );
            let end = r.end.unwrap().as_str();
            let p = r.plan;
            let release = p.end_walk() + p.wait + 40;
            let f = &r.frames[release.min(r.frames.len() - 1)];
            let (height, air, landed) = step_metrics(&r);
            let route = r.controller.as_ref().map_or(99, |a| a.route);
            let action = r.controller.as_ref().and_then(|a| a.choice);
            let origin = if local {
                Vec3::ZERO
            } else {
                Vec3::new(start[0], 0., start[1])
            };
            let advance = (Vec3::from_array(f.torso) - origin)
                .dot(Quat::from_rotation_y(p.start[2]) * Vec3::X);
            let turn = (f.yaw - p.start[2]).to_degrees();
            let row = serde_json::json!({
                "group": group,
                "id": i,
                "mode": mode,
                "start": start,
                "end": end,
                "steps": p.gait.steps,
                "landed": landed,
                "air": air,
                "clear": height,
                "advance": advance,
                "turn": turn,
                "route": route,
                "action": action,
                "release": release,
                "swing": p.pair_end(),
                "wait": p.wait
            });
            println!("RESULT {row}");
            if mode == "local" {
                let frames: Vec<_> = r.frames.iter().map(|f| (&f.ball, &f.bodies)).collect();
                clips.push(serde_json::json!([row, frames]));
            }
        }
    }
    std::fs::write(
        format!("target/student/replay{id}.json"),
        serde_json::to_vec(&clips).unwrap(),
    )
    .unwrap();
}

#[test]
fn a_slide_or_unlanded_swing_is_not_a_step() {
    let mut r = Trip::default();
    for t in 0..90 {
        let foot = [t as f32 * 0.01, 0., 0.];
        r.frames.push(Frame {
            left: foot,
            right: foot,
            ..default()
        });
    }
    assert_eq!(step_metrics(&r).2, 0);
    for f in &mut r.frames[PREP..] {
        f.clear = [0.01; 2];
    }
    assert_eq!(step_metrics(&r).2, 0);
    for f in &mut r.frames[PREP + 10..] {
        f.clear[0] = 0.;
    }
    for f in &mut r.frames[PREP + 30..] {
        f.clear[1] = 0.;
    }
    assert_eq!(step_metrics(&r).2, 2);
}

#[test]
fn one_decision_per_phase_and_one_release() {
    let mut c = Controller::new([0.; 3], true);
    let state = crate::robot::state::RobotState::default();
    let switch = c.plan.pair_end();
    let mut releases = vec![];
    let mut chosen = None;
    for t in 0..EPISODE_STEPS {
        let u = c.action(&state, t as f32 * 0.01, t);
        assert!(u.iter().all(|v| v.is_finite() && v.abs() <= 1.));
        if t == switch {
            chosen = c.choice;
            assert!(chosen.is_some());
        }
        assert_eq!(c.choice, chosen);
        if u[13] > 0. {
            releases.push(t);
        }
    }
    assert_eq!(releases, vec![switch + c.plan.wait + 40]);
}

#[test]
fn translating_the_court_preserves_the_carry() {
    let p = Plan {
        wait: 40,
        ..baseline()
    };
    let reference = run(p, 90);
    let shifted = simulate(p, 90, Some([0.3, 1., -0.2]));
    assert!(reference.end.is_none() && shifted.end.is_none());
    for (a, b) in reference.frames.iter().zip(shifted.frames) {
        assert!(Vec3::from_array(a.ball).distance(b.ball.into()) < 0.0001);
    }
}

#[test]
fn four_step_turn_scores_in_world_coordinates() {
    let start = [0.7808286, 0.4454895, 27.597f32.to_radians()];
    let c = Controller::new(start, true);
    assert_eq!(c.plan.gait.steps, 4);
    let trip = rollout(c.plan, EPISODE_STEPS, Some(start), Some(c));
    assert_eq!(step_metrics(&trip).2, 4);
    assert_eq!(trip.end, Some(EpisodeEndReason::BasketMade));
    let f = &trip.frames[trip.plan.end_walk() + trip.plan.wait + 40];
    assert!(f.torso[0] > 0.50);
    assert!(f.yaw.to_degrees() < -10.);
    let n = trip.frames.len();
    let world = |i: usize| {
        let [x, z, yaw] = start;
        Quat::from_rotation_y(yaw) * Vec3::from_array(trip.frames[i].ball) + Vec3::new(x, 0., z)
    };
    assert!(crate::robot::episode::is_basket(world(n - 2), world(n - 1)));
}
