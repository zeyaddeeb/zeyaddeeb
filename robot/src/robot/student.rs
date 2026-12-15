use super::{constants::*, state::RobotState};
use bevy::prelude::*;
use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(super) struct Walk {
    pub(super) period: usize,
    pub(super) steps: usize,
    pub(super) stride: f32,
    pub(super) bend: f32,
    pub(super) drive: f32,
    pub(super) steer: f32,
    pub(super) ankle: f32,
    pub(super) lead: f32,
    pub(super) shift: f32,
    pub(super) rest: f32,
    pub(super) drag: f32,
}

impl Default for Walk {
    fn default() -> Self {
        Self {
            period: 20,
            steps: 2,
            stride: 0.115,
            bend: 0.66,
            drive: 4.,
            steer: 0.,
            ankle: 21.,
            lead: 0.85,
            shift: 0.,
            rest: 0.,
            drag: 0.,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub(super) struct Plan {
    pub(super) gait: Walk,
    pub(super) wait: usize,
    pub(super) start: [f32; 3],
    pub(super) shot: Option<[f32; 9]>,
    pub(super) trim: [f32; 2],
    pub(super) extra: bool,
}

pub(super) const PREP: usize = 12;

impl Plan {
    pub(super) fn pair_end(&self) -> usize {
        PREP + self.gait.steps * self.gait.period
    }

    pub(super) fn end_walk(&self) -> usize {
        self.pair_end() + if self.extra { 12 + self.gait.period } else { 0 }
    }
}

fn smooth(t: f32) -> f32 {
    let t = t.clamp(0., 1.);
    t * t * (3. - 2. * t)
}

pub(super) fn control(state: &RobotState, yaw: f32, plan: Plan, tick: usize) -> Vec<f32> {
    let mut action = vec![0.; 14];
    let q = state.joint_angles();
    let dq = state.joint_velocities();

    let lift = smooth(tick.saturating_sub(plan.end_walk() + plan.wait) as f32 / 40.);
    let forward = Quat::from_rotation_y(yaw) * Vec3::X;
    let pitch = (-state.torso_up.dot(forward)).atan2(state.torso_up.y);
    let target = [-70. + 50. * lift, 110. - 25. * lift, -25. * lift].map(f32::to_radians);

    for i in [0, 3] {
        let arm_angle = q[i] + pitch;
        let elbow = 9.81 * (0.5 * 0.2 + 0.344 * 0.46) * (arm_angle + q[i + 1]).cos();
        let shoulder = 9.81 * (0.77 * 0.225 + 0.844 * 0.45) * arm_angle.cos() + elbow;
        action[i] = (shoulder + 30. * (target[0] - q[i]) - 4. * dq[i]) / 25.;
        action[i + 1] = (elbow + 15. * (target[1] - q[i + 1]) - 1.5 * dq[i + 1]) / 12.;
        action[i + 2] = (0.4 * (target[2] - q[i + 2]) - 0.015 * dq[i + 2]) / 3.;
    }

    let gait = plan.gait;
    let balance_error = (state.torso_pos - (state.left_foot_pos + state.right_foot_pos) * 0.5)
        .dot(forward)
        + FOOT_FORWARD_OFFSET;
    let speed = state.torso_lin_vel.dot(forward);

    let extra_step = plan.extra && tick >= plan.pair_end() + 12;
    let active = (tick >= PREP && tick < plan.pair_end()) || (extra_step && tick < plan.end_walk());
    let step = if extra_step {
        0
    } else {
        tick.saturating_sub(PREP) / gait.period
    };
    let step_start = if extra_step {
        plan.pair_end() + 12
    } else {
        PREP
    };
    let phase = (tick.saturating_sub(step_start) % gait.period) as f32 / gait.period as f32;
    let shoulder_load = (action[0] + action[3]) * 12.5;

    for (j, i) in [7, 10].into_iter().enumerate() {
        let swing = j == step % 2;
        let side = if j == 0 { 1. } else { -1. };
        let direction = if swing { 1. } else { -1. };
        let mut hip = 0.;
        let mut knee = 0.;
        let mut drive = 0.;

        if active {
            knee = if swing {
                -gait.bend * (PI * phase).sin().powi(2)
            } else {
                0.
            };
            let from = if step == 0 { 0. } else { -direction };
            let to = if extra_step || step + 1 == gait.steps {
                0.
            } else {
                direction
            };
            hip = (from + (to - from) * smooth(phase + gait.shift * (PI * phase).sin()))
                * gait.stride
                * (1. + side * gait.steer)
                - gait.lead * knee
                + gait.rest;
            drive = gait.drive + gait.drag * (phase * 2. * PI).sin();
        }

        action[i] = (-shoulder_load + 220. * (hip - q[i]) - 2. * dq[i]) / 40.;
        action[i + 1] = (-3.8 + 250. * (knee - q[i + 1]) - 1.5 * dq[i + 1]) / 40.;

        let brake = (PI * (tick.saturating_sub(plan.end_walk()) as f32 / 16.).min(1.)).sin();
        drive += brake * (plan.trim[0] + side * plan.trim[1]);
        let balance = -3.8 - 260. * balance_error - 40. * speed + drive;
        let level = -gait.ankle * (pitch + q[i] + q[i + 1] + q[i + 2]);
        action[i + 2] = (if swing && active { level } else { balance } - 0.1 * dq[i + 2]) / 10.;
    }

    action[13] = -1.;
    let shot_tick = tick.saturating_sub(plan.end_walk() + plan.wait);
    if let Some(shot) = plan.shot {
        if (28..46).contains(&shot_tick) {
            let offset = (shot_tick - 28) / 6 * 3;
            for i in [0, 3] {
                action[i..i + 3].copy_from_slice(&shot[offset..offset + 3]);
            }
        }
        if shot_tick == 40 {
            action[13] = 1.;
        }
    }

    for x in &mut action {
        *x = x.clamp(-1., 1.);
    }

    action
}

#[derive(Deserialize)]
struct Network {
    sigma: f32,
    centers: Vec<[f32; 2]>,
    weights: Vec<Vec<f32>>,
}

impl Network {
    fn predict(&self, input: Vec3) -> usize {
        let mut scores = vec![0.; self.weights[0].len()];

        for ([x, z], weights) in self.centers.iter().zip(&self.weights) {
            let distance_sq = (input.x - x).powi(2) + (input.z - z).powi(2);
            let activation = (-distance_sq / (2. * self.sigma.powi(2))).exp();
            for (score, weight) in scores.iter_mut().zip(weights) {
                *score += activation * weight;
            }
        }

        scores
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0
    }
}

#[derive(Deserialize)]
struct Throw {
    wait: usize,
    trim: [f32; 2],
    shot: [f32; 9],
}

#[derive(Deserialize)]
struct Skill {
    walk: Walk,
    release: Network,
    actions: Vec<Throw>,
}

#[derive(Deserialize)]
struct Policy {
    version: u32,
    gait: Network,
    skills: Vec<Skill>,
}

fn policy() -> &'static Policy {
    static POLICY: std::sync::OnceLock<Policy> = std::sync::OnceLock::new();

    POLICY.get_or_init(|| {
        let policy: Policy =
            serde_json::from_str(include_str!("../../experiments/student/student.json"))
                .expect("invalid shot policy");
        assert_eq!(policy.version, 1);
        policy
    })
}

#[derive(Clone, Copy, Resource)]
pub(super) struct Court(pub(super) [f32; 3]);

impl Court {
    pub(super) fn world(self, local: Vec3) -> Vec3 {
        let [x, z, yaw] = self.0;
        Quat::from_rotation_y(yaw) * local + Vec3::new(x, 0., z)
    }

    pub(super) fn local(self, world: Vec3) -> Vec3 {
        let [x, z, yaw] = self.0;
        Quat::from_rotation_y(-yaw) * (world - Vec3::new(x, 0., z))
    }
}

fn place_basket(
    court: Res<Court>,
    mut hoop: Query<&mut Transform, With<super::setup::BasketAssembly>>,
) {
    for mut tf in &mut hoop {
        tf.translation = court.local(tf.translation);
        tf.rotation = Quat::from_rotation_y(-court.0[2]) * tf.rotation;
    }
}

#[derive(Resource)]
pub(super) struct Controller {
    pub(super) plan: Plan,
    pub(super) route: usize,
    pub(super) choice: Option<usize>,
    goal: Vec3,
}

impl Controller {
    pub(super) fn new(start: [f32; 3], local: bool) -> Self {
        let hoop = Court(start).local(HOOP_POS);
        let route = policy().gait.predict(hoop);
        let plan = Plan {
            gait: policy().skills[route].walk,
            start: if local { [0.; 3] } else { start },
            ..default()
        };

        Self {
            plan,
            route,
            choice: None,
            goal: if local { hoop } else { HOOP_POS },
        }
    }

    pub(super) fn action(&mut self, state: &RobotState, yaw: f32, tick: usize) -> Vec<f32> {
        if tick == self.plan.pair_end() && self.choice.is_none() {
            let skill = &policy().skills[self.route];
            let relative = Quat::from_rotation_y(-yaw)
                * (self.goal - state.torso_pos - 0.2 * state.torso_lin_vel);

            let choice = skill.release.predict(relative);
            self.choice = Some(choice);
            let throw = &skill.actions[choice];
            self.plan.wait = throw.wait;
            self.plan.shot = Some(throw.shot);
            self.plan.trim = throw.trim;
        }

        control(state, yaw, self.plan, tick)
    }
}

pub(super) mod simulation;

pub fn play(start: [f32; 3]) {
    let controller = Controller::new(start, true);
    let trip = simulation::rollout(
        controller.plan,
        crate::rl::EPISODE_STEPS,
        Some(start),
        Some(controller),
    );

    let controller = trip.controller.unwrap();
    let release = trip.plan.end_walk() + trip.plan.wait + 40;
    let frame = &trip.frames[release.min(trip.frames.len() - 1)];

    println!(
        "{}",
        serde_json::json!({
            "outcome": trip.end.unwrap().as_str(),
            "start": start,
            "commanded_steps": trip.plan.gait.steps,
            "forward_m": frame.torso[0],
            "turn_deg": frame.yaw.to_degrees(),
            "gait": controller.route,
            "release_choice": controller.choice,
            "ticks": trip.frames.len()
        })
    );
}

#[cfg(test)]
pub(super) fn nearest(start: [f32; 3]) -> Plan {
    let target = Court(start).local(HOOP_POS);
    let points: Vec<Vec<[f32; 2]>> =
        serde_json::from_str(include_str!("../../experiments/student/targets.json")).unwrap();

    let (_, i, j) = points
        .iter()
        .enumerate()
        .flat_map(|(i, group)| {
            group
                .iter()
                .enumerate()
                .map(move |(j, [x, z])| ((target.x - x).powi(2) + (target.z - z).powi(2), i, j))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .unwrap();

    let skill = &policy().skills[i];
    let arm = &skill.actions[j];
    Plan {
        gait: skill.walk,
        trim: arm.trim,
        wait: arm.wait,
        shot: Some(arm.shot),
        ..default()
    }
}
