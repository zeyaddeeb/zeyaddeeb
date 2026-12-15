use ::robot::{camera, robot, ui};
use avian3d::prelude::*;
use bevy::prelude::*;

fn should_reset(training: Option<Res<robot::TrainingState>>) -> bool {
    training.map(|t| t.needs_reset).unwrap_or(false)
}

fn main() {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("--student") {
        let values: Result<Vec<f32>, _> = args.map(|a| a.parse()).collect();
        match values.as_deref() {
            Ok([x, z, degrees]) if x.is_finite() && z.is_finite() && degrees.is_finite() => {
                robot::student::play([*x, *z, degrees.to_radians()]);
            }
            _ => {
                eprintln!("Usage: robot --student X_METRES Z_METRES YAW_DEGREES");
                std::process::exit(2);
            }
        }
        return;
    }

    if std::env::var("HEADLESS").is_ok() {
        println!("=== Basketball Robot Training (headless) ===");

        robot::run_headless(
            std::sync::Arc::new(::robot::rl::SacAsyncTrainer::new()),
            None,
        );

        return;
    }

    println!("=== Basketball Robot Training ===");

    App::new()
        .add_plugins((DefaultPlugins, PhysicsPlugins::default()))
        .add_plugins(robot::BallGripPlugin)
        .insert_resource(SubstepCount(24))
        .insert_resource(Gravity(Vec3::new(0.0, -9.81, 0.0)))
        .add_systems(
            Startup,
            (
                camera::spawn_camera,
                robot::setup,
                robot::start_zenoh,
                ui::setup_ui,
            ),
        )
        .add_systems(
            Update,
            (
                camera::orbit_camera,
                robot::reset_robot_positions.run_if(should_reset),
                ui::update_stats_ui,
            ),
        )
        .add_systems(FixedUpdate, robot::training_loop)
        .run();
}
