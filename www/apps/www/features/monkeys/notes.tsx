import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import { CENSUS } from "./census-data";
import { grouped } from "./keys";

const SOURCES = [
	{
		href: "https://doi.org/10.1112/plms/s2-42.1.230",
		text: "Turing (1936), On Computable Numbers, with an Application to the Entscheidungsproblem, Proceedings of the London Mathematical Society s2-42, 230–265",
	},
	{
		href: "https://doi.org/10.1112/plms/s2-43.6.544",
		text: "Turing (1937), On Computable Numbers: A Correction, Proceedings of the London Mathematical Society s2-43, 544–546",
	},
	{
		href: "https://doi.org/10.1145/321264.321270",
		text: "Lin and Rado (1965), Computer Studies of Turing Machine Problems, Journal of the ACM 12, 196–212",
	},
	{
		href: "https://doi.org/10.1007/BF01933190",
		text: "Brent (1980), An Improved Monte Carlo Factorization Algorithm, BIT 20, 176–184, the cycle finder used here",
	},
	{
		href: "https://wiki.bbchallenge.org/wiki/Translated_cycler",
		text: "Busy Beaver Challenge wiki, Translated cycler",
	},
	{
		href: "https://wiki.bbchallenge.org/wiki/Closed_Position_Set_(CPS)",
		text: "Busy Beaver Challenge wiki, Closed Position Set",
	},
	{
		href: "https://wiki.bbchallenge.org/wiki/Antihydra",
		text: "Busy Beaver Challenge wiki, Antihydra",
	},
];

const through = (length: number, key: "strings" | "machines") =>
	CENSUS.lengths
		.filter((l) => l.length <= length)
		.reduce((sum, l) => sum + BigInt(l[key]), BigInt(0))
		.toString();

const rowsThrough = (length: number) =>
	CENSUS.lengths.find((l) => l.length === length)?.rows ?? "0";

export function Notes() {
	const t = CENSUS.turing;
	const w = CENSUS.wall;

	return (
		<>
			<div className="notes-grid">
				<Note title="Turing’s list" open>
					<p>
						In 1936 Turing wrote every machine as a string of seven letters, A C
						D L R N and the semicolon, then swapped them for the digits 1 to 7.
						That integer is the machine’s description number. A machine is
						circle-free if it prints infinitely many figures, 0s and 1s, and a
						description number of such a machine is satisfactory. Sort the
						satisfactory numbers and the nth row prints the nth sequence on the
						list. Flip the nth figure of the nth row and you get β, which
						disagrees with every row, so no machine prints it. Turing’s
						conclusion: no machine can tell which numbers are satisfactory.
					</p>
				</Note>

				<Note title="What was computed">
					<p>
						Every well-formed number up to {CENSUS.depth} digits,{" "}
						{grouped(through(CENSUS.depth, "strings"))} strings for{" "}
						{grouped(through(CENSUS.depth, "machines"))} machines, was sorted
						into circle-free, circular or undecided. Machines are not run one at
						a time. A tree branches only when a machine first reaches a line it
						lacks, so one run settles every number that shares those lines, and
						generating functions count the rest: {grouped(CENSUS.leaves)} runs
						in all. Through {CENSUS.list} digits the list has{" "}
						{grouped(rowsThrough(CENSUS.list))} rows. Your browser rebuilds that
						index in about a second and can name any row or place any number.
					</p>
				</Note>

				<Note title="Every verdict carries a proof">
					<p>
						A circular machine either halts, with the step where it found no
						line, or repeats a configuration without printing. A circle-free one
						repeats exactly ({grouped(CENSUS.kinds.cycle)} rows), repeats while
						drifting along the tape ({grouped(CENSUS.kinds.shift)} rows), or has
						a closed set of tape windows in which every path keeps printing (
						{grouped(CENSUS.kinds.closed)} rows). A separate checker with its
						own tape and its own closure rechecks every proof, with no failures.
						The census matches brute force at every length up to 33 digits, and
						row numbers match brute force on random numbers up to 36 digits.
					</p>
				</Note>

				<Note title="Turing’s own machine">
					<p>
						Machine I from section 3 of the paper prints 0 1 0 1 forever. In
						standard form its description number is {t.dn.length} digits,{" "}
						<code>{t.letters}</code>. It is row {grouped(t.row)}:{" "}
						{grouped(t.shorter)} satisfactory numbers are shorter and{" "}
						{grouped(t.same)} have as many digits but are smaller. From step 53
						the checker sees it repeat every 4 steps, shifted right.
					</p>
				</Note>

				<Note title="The far rows">
					<p>
						Figure n of row n can sit billions of figures into a run. Cycles and
						drifts repeat, so any figure is arithmetic. The{" "}
						{grouped(CENSUS.closed.rows)} rows proved by closed windows are not
						caught repeating, so each was worked out offline to its own
						diagonal: some by running them for billions of steps, the rest
						because every figure they print is the same, even the ones that slow
						down quadratically. The page loads these figures when you reach one.
						The first is row {grouped(CENSUS.closed.first)}.
					</p>
				</Note>

				<Note title="The wall">
					<p>
						At {w.length} digits the provers stop. The smallest undecided number
						is <code>{w.letters}</code>, a three-state counter;{" "}
						{grouped(w.undecided)} numbers of that length are undecided, every
						order of {w.cores} such machines. So the list is known exactly
						through row {grouped(w.known)}. These three-state counters are not a
						wall for mathematics: Lin and Rado settled every three-state,
						two-symbol machine in 1965, partly by hand. Antihydra is. It has six
						states and {CENSUS.antihydra.lines} lines, {CENSUS.antihydra.length}{" "}
						digits here, and it can be on the list only if it never halts, which
						turns on a Collatz-like question no one has settled.
					</p>
				</Note>

				<Note title="The monkeys">
					<p>
						A monkey typing 47 keys at random hits Turing’s number once in 7⁴⁷,
						about 5 × 10³⁹ tries. Of all 47-key strings, one in about 5.5 × 10³⁰
						is satisfactory. Given forever, monkeys type every row of the list,
						infinitely often. None of those rows prints β. The monkey on this
						page has a jammed typewriter: keys that would break the grammar do
						not strike, which is the only reason it gets anywhere.
					</p>
				</Note>

				<Note title="Conventions">
					<p>
						Machines start in q1 on a blank tape. A figure counts each time a
						line prints 0 or 1, as Turing’s universal machine does. Two lines
						for the same state and symbol make the number something other than a
						machine. Lines a machine never reaches still change its number, so
						each machine appears many times, once per order of its lines and per
						unused line.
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
