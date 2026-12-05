use gates::{
    census::{census, census_by, verify_census_by, Verified, KNUTH_FOUR},
    lemmas::{Lemmas, Source},
    method::{Breaks, Method},
    synth::Budget,
};
use std::time::Duration;

fn budget() -> Budget {
    Budget::new(
        Duration::from_secs(600),
        std::env::temp_dir().join(format!("gates-breaks-{}", std::process::id())),
    )
}

fn with(breaks: Breaks) -> Method {
    Method {
        breaks,
        ..Method::default()
    }
}

#[test]
fn every_combination_of_breaks_keeps_the_three_input_census() {
    let budget = budget();
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get());
    let plain = census(3, &budget, workers).unwrap();

    for bits in 1..256u16 {
        let method = with(Breaks {
            distinct: bits & 1 != 0,
            colex: bits & 2 != 0,
            reapply: bits & 4 != 0,
            amo: bits & 8 != 0,
            op_order: bits & 16 != 0,
            symmetry: bits & 32 != 0,
            pair_cuts: false,
            automorphism: bits & 64 != 0,
            dual_op: bits & 128 != 0,
            cascade_cuts: false,
        });
        let found = census_by(3, &budget, workers, &method).unwrap();

        assert_eq!(found.by_size, plain.by_size, "{:?}", method.breaks);
    }
}

#[test]
fn all_breaks_together_reproduce_knuths_table() {
    let budget = budget();
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get());
    let found = census_by(
        4,
        &budget,
        workers,
        &with(Breaks {
            distinct: true,
            colex: true,
            reapply: true,
            amo: true,
            op_order: true,
            symmetry: true,
            pair_cuts: true,
            automorphism: true,
            dual_op: true,
            cascade_cuts: true,
        }),
    )
    .unwrap();

    assert_eq!(found.unresolved, 0);
    assert_eq!(found.by_size, KNUTH_FOUR);
}

#[test]
fn the_cut_breaks_keep_every_four_input_class_at_its_size() {
    let budget = budget();
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut lemmas = Lemmas::default();

    for inputs in [2, 3] {
        for (table, size) in census(inputs, &budget, workers).unwrap().sizes {
            lemmas.learn(table, size, true, Source::Census);
        }
    }

    let reference = census(4, &budget, workers).unwrap().sizes;
    let all = Breaks {
        distinct: true,
        colex: true,
        reapply: true,
        amo: true,
        op_order: true,
        symmetry: true,
        pair_cuts: true,
        automorphism: true,
        dual_op: true,
        cascade_cuts: true,
    };

    for breaks in [
        Breaks {
            cascade_cuts: true,
            pair_cuts: true,
            ..Breaks::default()
        },
        Breaks {
            reapply: false,
            ..all
        },
        all,
    ] {
        assert_eq!(
            verify_census_by(4, &reference, &lemmas, &budget, workers, &with(breaks)).unwrap(),
            Verified::Agrees,
            "{breaks:?}"
        );
    }
}
