import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import { bobAt, bobMass, reduction, WAX } from "./penrose";
import { BODIES, bits, FACES, history, look, SIZE, TICKS } from "./universe";

const SOURCES = [
	{
		href: "https://doi.org/10.1103/PhysRev.160.1113",
		text: "DeWitt (1967), Quantum Theory of Gravity. I. The Canonical Theory, Physical Review 160, 1113–1148",
	},
	{
		href: "https://doi.org/10.1103/PhysRevD.27.2885",
		text: "Page and Wootters (1983), Evolution without evolution: Dynamics described by stationary observables, Physical Review D 27, 2885–2892",
	},
	{
		href: "https://doi.org/10.1007/BF02214098",
		text: "Wootters (1984), “Time” replaced by quantum correlations, International Journal of Theoretical Physics 23, 701–711",
	},
	{
		href: "https://doi.org/10.1103/PhysRevA.89.052122",
		text: "Moreva, Brida, Gramegna, Giovannetti, Maccone and Genovese (2014), Time from quantum entanglement: An experimental illustration, Physical Review A 89, 052122",
	},
	{
		href: "https://doi.org/10.1103/PhysRevD.92.045033",
		text: "Giovannetti, Lloyd and Maccone (2015), Quantum time, Physical Review D 92, 045033",
	},
	{
		href: "https://doi.org/10.1103/PhysRevD.77.063506",
		text: "Albrecht and Iglesias (2008), Clock ambiguity and the emergence of physical laws, Physical Review D 77, 063506",
	},
	{
		href: "https://doi.org/10.1103/PhysRevD.95.043510",
		text: "Marletto and Vedral (2017), Evolution without evolution and without ambiguities, Physical Review D 95, 043510",
	},
	{
		href: "https://doi.org/10.1016/0375-9601(87)90681-5",
		text: "Diósi (1987), A universal master equation for the gravitational violation of quantum mechanics, Physics Letters A 120, 377–381",
	},
	{
		href: "https://doi.org/10.1103/PhysRevA.40.1165",
		text: "Diósi (1989), Models for universal reduction of macroscopic quantum fluctuations, Physical Review A 40, 1165–1174",
	},
	{
		href: "https://doi.org/10.1007/BF02105068",
		text: "Penrose (1996), On Gravity’s role in Quantum State Reduction, General Relativity and Gravitation 28, 581–600",
	},
	{
		href: "https://doi.org/10.1103/RevModPhys.85.471",
		text: "Bassi, Lochan, Satin, Singh and Ulbricht (2013), Models of wave-function collapse, underlying theories, and experimental tests, Reviews of Modern Physics 85, 471–527",
	},
	{
		href: "https://doi.org/10.1016/j.plrev.2013.08.002",
		text: "Hameroff and Penrose (2014), Consciousness in the universe, Physics of Life Reviews 11, 39–78",
	},
	{
		href: "https://doi.org/10.1103/PhysRevE.61.4194",
		text: "Tegmark (2000), Importance of quantum decoherence in brain processes, Physical Review E 61, 4194–4206",
	},
	{
		href: "https://doi.org/10.1038/s41567-020-1008-4",
		text: "Donadi, Piscicchia, Curceanu, Diósi, Laubenstein and Bassi (2021), Underground test of gravity-related wave function collapse, Nature Physics 17, 74–78",
	},
	{
		href: "https://www.bauhaus.de/en/discover/article/who-was-ludwig-hirschfeld-mack",
		text: "Bauhaus-Archiv, Who was Ludwig Hirschfeld-Mack?, on the 1924 Optischer Farbmischer",
	},
	{
		href: "https://quoteinvestigator.com/2019/07/06/time/",
		text: "Quote Investigator (2019), Time Is What Keeps Everything From Happening At Once",
	},
];

const SUPERSCRIPT: Record<string, string> = {
	"-": "⁻",
	"0": "⁰",
	"1": "¹",
	"2": "²",
	"3": "³",
	"4": "⁴",
	"5": "⁵",
	"6": "⁶",
	"7": "⁷",
	"8": "⁸",
	"9": "⁹",
};

const sci = (x: number) => {
	const power = Math.floor(Math.log10(x));
	const mantissa = (x / 10 ** power).toFixed(1);
	const raised = String(power)
		.split("")
		.map((c) => SUPERSCRIPT[c])
		.join("");
	return `${mantissa} × 10${raised}`;
};

const index = (part: string) => BODIES.findIndex((b) => b.part === part);

export function Notes() {
	const state = history();
	const held = BODIES.map((_, j) => bits(state, j));
	const [candle, pendulum, top] = ["candle", "pendulum", "top"].map(
		(part) => held[index(part)],
	);
	const loose = reduction(look(state, null, 0).branches);
	const swung = reduction(look(state, index("pendulum"), 16).branches);
	const topMoments = Math.round(look(state, index("top"), 0).moments);
	const gap = loose ? Math.abs(loose.pair[1] - loose.pair[0]) : 0;
	const slab = (((WAX.full - WAX.stub) / (TICKS - 1)) * gap * 1000).toFixed(1);
	const still =
		loose !== null &&
		Math.hypot(
			bobAt(loose.pair[0])[0] - bobAt(loose.pair[1])[0],
			bobAt(loose.pair[0])[1] - bobAt(loose.pair[1])[1],
		) < 1e-9;

	return (
		<>
			<div className="notes-grid">
				<Note title="No time in the equation" open>
					<p>
						Apply quantum mechanics to the whole universe, spacetime included,
						and you get the Wheeler–DeWitt equation, HΨ = 0. There is no t in
						it. The state of the universe never changes, so nothing outside it
						can watch it change. This room is a universe of that kind: a candle,
						a pendulum, a spinning top and a stone,{" "}
						{SIZE.toLocaleString("en-US")} amplitudes, built as the sum of all{" "}
						{TICKS} moments of the room’s history. One tick of every law of
						motion maps that sum onto itself. Let time pass runs {TICKS} ticks
						and checks every amplitude; the largest change is rounding error.
					</p>
				</Note>

				<Note title="Time is the clock you pick">
					<p>
						Page and Wootters answered in 1983: time is a correlation inside the
						frozen state. Choose one part as a clock and ask what the rest looks
						like when the clock reads 3, then 4, then 5. In order of the
						reading, the answers follow the ordinary laws of motion. Wootters
						did his PhD at Texas with Wheeler as one of his two advisors. In
						2014 Moreva and colleagues did it with two photons: measured from
						inside, one photon evolved against the other; from outside, the pair
						stood still.
					</p>
				</Note>

				<Note title="Either, or both">
					<p>
						Pick the pendulum and set its bob partway out: the candle shows four
						moments. The pendulum’s face shows position only, but its state
						still holds which way it was swinging. So left and right are either
						one or the other, a mixture, drawn white and yellow. Nothing in the
						pendulum tells its first swing from its second, so those two are
						both at once, a superposition. The count is the perplexity of the
						candle’s moments; the mixed part is 2 raised to the entropy of what
						the clock holds back.
					</p>
				</Note>

				<Note title="Bits of time">
					<p>
						How much time can each object tell? What it holds is its
						entanglement with the rest of the room; what its face shows is
						capped by Holevo’s bound. The candle never repeats a height and
						holds and shows {candle.held.toFixed(1)} bits, log₂ {TICKS}. The
						pendulum holds {pendulum.held.toFixed(1)} but shows{" "}
						{pendulum.shown.toFixed(1)}: the missing bit is its direction. The
						top holds and shows {top.held.toFixed(1)}, log₂ {FACES}. The stone
						has one state and tells nothing. Every figure is computed from the
						frozen state by the same code that draws the room.
					</p>
				</Note>

				<Note title="The top">
					<p>
						Six faces, turning once in {TICKS} ticks. Its faces are phase
						states, so between faces it is partly in both, and one face spans
						about {topMoments} moments with ripples at the edges, the side lobes
						in the strip. Ludwig Hirschfeld-Mack’s 1924 Optischer Farbmischer, a
						Bauhaus spinning top, mixes its colors in motion. This one splits
						each wedge instead: a face’s share of the wedge is its probability,
						so you can see which faces are there. The hues are the site’s red,
						yellow and blue and the points halfway between them around the OKLCh
						hue circle.
					</p>
				</Note>

				<Note title="Drawn as a long exposure">
					<p>
						The room is drawn like Marey’s chronophotographs: every moment at
						once, each filled with opacity equal to its probability and traced
						with a hairline whose strength grows with the square root of its
						weight. Flames add as light. With a clock picked, the faint picture
						behind is the whole history, drawn at 16 percent, so you can see
						what this reading leaves out.
					</p>
				</Note>

				<Note title="Gravity keeps one">
					<p>
						Diósi in 1987 and Penrose in 1996 proposed that a superposition of
						two different arrangements of mass cannot last. It reduces to one
						within about τ = ħ/E, where E is the gravitational self-energy of
						the difference between the two arrangements. The bob here is brass,
						2 cm in radius ({Math.round(bobMass() * 1000)} g); the candle is
						paraffin, 1 cm in radius, burning from 20 cm down to 1.6 cm.
						{loose
							? ` With no clock, the closest pair of moments is ${slab} mm of wax apart${still ? " with the bob in the same place" : ""}: τ ≈ ${sci(loose.seconds)} s.`
							: ""}
						{swung
							? ` With the pendulum as the clock, its two swings differ by ${TICKS / 2} ticks of wax: τ ≈ ${sci(swung.seconds)} s.`
							: ""}{" "}
						The top spins in place and moves no mass, so on its own it could
						stay superposed forever, and so could the stone.
					</p>
				</Note>

				<Note title="How the reduction is computed">
					<p>
						A uniform sphere moved by d, with λ = d/2R, has E = (Gm²/R)(2λ² −
						3λ³/2 + λ⁵/5) while the copies overlap and (Gm²/R)(6/5 − 1/(2λ))
						once they part. The wax is a slab of cylinder, integrated
						numerically and checked against the thin-disk limit and random
						sampling. τ uses the closest pair of moments that each carry at
						least 1 percent of the largest weight. The kept moment is drawn with
						Born weights. Penrose holds that the real choice is not computable;
						here dice stand in. Conventions differ by a factor of 2: this page
						uses E = (G/2)∫∫ΔρΔρ/r as in Bassi and colleagues; Penrose’s own
						definition doubles E and halves every τ.
					</p>
				</Note>

				<Note title="Penrose’s big claim">
					<p>
						Hameroff and Penrose go further: reductions orchestrated in
						microtubules inside neurons would be moments of conscious awareness
						or choice, so a now is a gravitational event. It is contested.
						Tegmark estimated in 2000 that the brain decoheres in 10⁻¹³ to 10⁻²⁰
						s, far faster than the 0.001 to 0.1 s the proposed processes need.
						In 2021 Donadi and colleagues saw too little radiation from a
						germanium crystal 1.4 km under the Gran Sasso for the parameter-free
						version of Diósi’s collapse dynamics; versions with a wider mass
						spread survive, and the test does not reach Penrose’s lifetime rule
						directly. The Penrose button shows what the rule would do to this
						room, not that it happens.
					</p>
				</Note>

				<Note title="What the room leaves out">
					<p>
						The objects never interact, and real clocks do. With no rule for
						which parts count as clocks, Albrecht and Iglesias showed that the
						laws you see can depend on the clock you pick; Marletto and Vedral
						answer that subsystems fixed in advance remove the ambiguity, which
						is what this room does. Time comes in {TICKS} ticks, so the exact
						statement is that one tick changes nothing, the discrete form of HΨ
						= 0 worked out by Giovannetti, Lloyd and Maccone. After {TICKS}{" "}
						ticks the candle relights: a finite universe repeats.
					</p>
				</Note>

				<Note title="The title">
					<p>
						“Time is what keeps everything from happening at once” is often
						credited to Wheeler. It is older: Ray Cummings wrote it into pulp
						science fiction between 1919 and 1922.
					</p>
				</Note>
			</div>

			<h3>Sources</h3>
			<ol className="notes-sources">
				{SOURCES.map((s) => (
					<li key={s.href}>
						<Out href={s.href}>{s.text}</Out>
					</li>
				))}
			</ol>
		</>
	);
}
