use super::{control, Controller, Court, Plan};
use crate::robot::{
    constants::*,
    episode::{should_release, EpisodeEndReason},
    reset::release_ball,
    resources::{BallGrip, CurriculumStage, RobotEntities},
    setup::spawn_court,
    state::{extract_robot_state, BallQuery, JointReadQuery},
    torque::{apply_torques, ComputedTorques, TorqueWriteQuery},
};

use avian3d::prelude::*;
use bevy::{prelude::*, time::TimeUpdateStrategy};
use serde::Serialize;

pub(in crate::robot) fn physics_app(substeps: u32) -> App {
    let mut app = App::new();

    app.add_plugins((
        MinimalPlugins,
        TransformPlugin,
        AssetPlugin::default(),
        PhysicsPlugins::default(),
    ))
    .add_plugins(crate::robot::BallGripPlugin)
    .init_asset::<Mesh>()
    .init_asset::<StandardMaterial>()
    .insert_resource(TimeUpdateStrategy::FixedTimesteps(1))
    .insert_resource(SubstepCount(substeps))
    .insert_resource(Gravity(Vec3::new(0.0, -9.81, 0.0)));

    app
}

#[derive(Resource, Default)]
pub(in crate::robot) struct Trip {
    pub(in crate::robot) plan: Plan,
    pub(in crate::robot) controller: Option<Controller>,
    pub(in crate::robot) frames: Vec<Frame>,
    pub(in crate::robot) end: Option<EpisodeEndReason>,
}

#[derive(Serialize, Debug, Default)]
pub(in crate::robot) struct Frame {
    pub(in crate::robot) torso: [f32; 3],
    pub(in crate::robot) yaw: f32,
    pub(in crate::robot) velocity: [f32; 3],
    pub(in crate::robot) left: [f32; 3],
    pub(in crate::robot) right: [f32; 3],
    pub(in crate::robot) clear: [f32; 2],
    pub(in crate::robot) ball: [f32; 3],
    pub(in crate::robot) speed: [f32; 3],
    pub(in crate::robot) bodies: Vec<([f32; 3], [f32; 4])>,
}

type PoseQuery<'w, 's> = Query<'w, 's, (&'static Position, &'static Rotation)>;

fn tick(
    mut trip: ResMut<Trip>,
    court: Res<Court>,
    mut commands: Commands,
    mut grip: ResMut<BallGrip>,
    ids: Res<RobotEntities>,
    mut queries: ParamSet<(JointReadQuery, TorqueWriteQuery, BallQuery, PoseQuery)>,
) {
    if trip.end.is_some() {
        return;
    }

    let Some(state) = extract_robot_state(&queries.p0()) else {
        return;
    };
    let (ball, velocity) = {
        let balls = queries.p2();
        let (pos, v, _) = balls.single().unwrap();
        (pos.0, v.0)
    };

    let poses = queries.p3();
    let (_, torso_rotation) = poses.get(ids.torso).unwrap();
    let side = torso_rotation.0 * Vec3::Z;
    let yaw = side.x.atan2(side.z);
    let step = trip.frames.len();
    let previous_ball = trip.frames.last().map(|f| Vec3::from_array(f.ball));

    let clear = [
        (ids.left_foot, state.left_foot_pos),
        (ids.right_foot, state.right_foot_pos),
    ]
    .map(|(id, pos)| {
        let (_, rotation) = poses.get(id).unwrap();
        let vertical = rotation.0.inverse() * Vec3::Y;
        pos.y
            - 0.001
            - 0.5
                * vertical
                    .abs()
                    .dot(Vec3::new(FOOT_SIZE_X, FOOT_SIZE_Y, FOOT_SIZE_Z))
    });

    let bodies = [
        ids.torso,
        ids.left_upper_arm,
        ids.left_forearm,
        ids.left_hand,
        ids.right_upper_arm,
        ids.right_forearm,
        ids.right_hand,
        ids.left_thigh,
        ids.left_shin,
        ids.left_foot,
        ids.right_thigh,
        ids.right_shin,
        ids.right_foot,
    ]
    .into_iter()
    .map(|id| {
        let (pos, rot) = poses.get(id).unwrap();
        (pos.0.to_array(), rot.0.to_array())
    })
    .collect();

    trip.frames.push(Frame {
        bodies,
        clear,
        torso: state.torso_pos.to_array(),
        yaw,
        velocity: state.torso_lin_vel.to_array(),
        left: state.left_foot_pos.to_array(),
        right: state.right_foot_pos.to_array(),
        ball: ball.to_array(),
        speed: velocity.to_array(),
    });

    let world = |pos| court.world(pos);
    trip.end = if grip.dropped {
        Some(EpisodeEndReason::BallDropped)
    } else {
        EpisodeEndReason::check(
            world(ball),
            previous_ball.map(world),
            world(state.torso_pos),
            state.torso_up,
            grip.released,
            CurriculumStage::Shooting,
            step,
        )
    };
    if trip.end.is_some() {
        return;
    }

    let action = if let Some(controller) = &mut trip.controller {
        let action = controller.action(&state, yaw, step);
        trip.plan = controller.plan;
        action
    } else {
        control(&state, yaw, trip.plan, step)
    };
    apply_torques(&mut queries.p1(), &ComputedTorques::from_action(&action));

    if !grip.released && should_release(CurriculumStage::Shooting, step, action[13]) {
        release_ball(&mut commands, &mut grip);
    }
}

pub(in crate::robot) fn rollout(
    p: Plan,
    max: usize,
    local: Option<[f32; 3]>,
    controller: Option<Controller>,
) -> Trip {
    bevy::tasks::ComputeTaskPool::get_or_init(|| {
        bevy::tasks::TaskPoolBuilder::new().num_threads(1).build()
    });

    let mut sim = physics_app(12);
    sim.insert_resource(Court(local.unwrap_or_default()))
        .add_systems(Startup, setup);
    sim.finish();
    sim.cleanup();

    let [x, z, yaw] = p.start;
    sim.insert_resource(Trip {
        plan: p,
        controller,
        ..default()
    })
    .add_systems(
        Startup,
        (move |mut bodies: Query<(&mut Transform, &RigidBody)>| {
            for (mut body, kind) in &mut bodies {
                if *kind == RigidBody::Dynamic {
                    let rot = Quat::from_rotation_y(yaw);
                    body.translation = rot * body.translation + Vec3::new(x, 0., z);
                    body.rotation = rot * body.rotation;
                }
            }
        })
        .after(setup),
    )
    .add_systems(FixedUpdate, tick);

    if local.is_some() {
        sim.add_systems(Startup, super::place_basket.after(setup));
    }

    for _ in 0..max + 5 {
        sim.update();
        let trip = sim.world().resource::<Trip>();
        if trip.end.is_some() || trip.frames.len() > max {
            break;
        }
    }

    sim.world_mut().remove_resource().unwrap()
}

pub(super) fn setup(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    spawn_court(&mut commands, &mut meshes, &mut materials);
}
