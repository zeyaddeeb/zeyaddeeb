import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";

const SOURCES = [
	{
		href: "https://arxiv.org/abs/2404.15269",
		text: "Gao, Taymanov, Salinas, Mineiro and Misra (2024), Aligning LLM Agents by Learning Latent Preference from User Edits, NeurIPS 2024",
	},
	{
		href: "https://arxiv.org/abs/2106.09685",
		text: "Hu, Shen, Wallis, Allen-Zhu, Li, Wang, Wang and Chen (2021), LoRA: Low-Rank Adaptation of Large Language Models",
	},
	{
		href: "https://arxiv.org/abs/1811.11682",
		text: "Rolnick, Ahuja, Schwarz, Lillicrap and Wayne (2019), Experience Replay for Continual Learning, NeurIPS 2019",
	},
	{
		href: "https://huggingface.co/Qwen/Qwen4-35B-A3B",
		text: "Qwen team, Qwen4-35B-A3B model card",
	},
	{
		href: "https://github.com/ml-explore/mlx",
		text: "Apple machine learning research, MLX: an array framework for Apple silicon",
	},
	{
		href: "https://docs.python.org/3/library/difflib.html",
		text: "Python documentation, difflib: helpers for computing deltas",
	},
];

export function Notes() {
	return (
		<>
			<div className="notes-grid">
				<Note title="An understudy for one person" open>
					<p>
						An understudy learns a lead’s lines so they can go on when the lead
						can’t. This one learns mine. Every night a Mac called magenta writes
						a few things I might be asked to do: answer a message, write some
						code, explain something in a chat, take the first step of a coding
						task. It invents the person asking from a list of themes, so the
						names in the cues are made up, then drafts my answer.
					</p>
					<p>
						In the morning I read each draft on a private page behind my login.
						I accept it as written, correct it, or send it back with a note
						saying what was wrong. The pages here are the ones I chose to make
						public. Red strikes are what I cut, blue is what I wrote instead.
					</p>
				</Note>

				<Note title="Going off book">
					<p>
						An actor is off book once they no longer need the script in hand.
						Here that means a night when I accept every draft without changing a
						word. The bars in the rehearsal reports measure the opposite: how
						much of each accepted line I rewrote that night, averaged. It is one
						minus Python’s SequenceMatcher similarity between the draft and what
						I accepted, tool calls included. Drafts I send back are counted, but
						they have no ink: there is nothing of mine to compare them to.
					</p>
					<p>
						The word counts on each page come from a separate word-by-word
						comparison, the longest common subsequence, which is only there to
						draw the marks.
					</p>
				</Note>

				<Note title="How it learns">
					<p>
						The model is Qwen4-35B-A3B, quantized to 4 bits, trained and served
						by MLX on magenta in one process. Once a day, after 2 a.m., it
						trains a LoRA adapter from the base model on everything I have
						accepted so far: my final versions, not its drafts. Lines I accept
						unchanged are capped, since corrections carry the signal. Forty
						percent of the training rows are the base model’s own answers to a
						fixed set of prompts, replayed so it keeps what it already knew. Two
						passes over that mix, at most 400 steps, learning rate 0.00001.
					</p>
					<p>
						Sending a draft back does not train it. The note waits for a method
						that can use it.
					</p>
				</Note>

				<Note title="Went on, or held back">
					<p>
						One accepted line in six is set aside by a hash of its id and never
						trained on. A new adapter goes on stage only if its loss on those
						held-out lines is lower than whatever is on stage now, meaning it
						finds my real wording more likely. It also has to pass a forgetting
						check: its loss on the base model’s own answers, in four kinds
						(chat, code, prose and tool calls), may not rise past a budget. The
						numbers on each slip are those changes; positive means worse.
					</p>
					<p>
						A slip that says held back is the gate working. With a handful of
						lines, an adapter can learn them by heart and get worse at
						everything else, and the held-out lines catch that.
					</p>
				</Note>

				<Note title="What stays private">
					<p>
						Nothing calls magenta. It pulls my decisions from this site over
						HTTPS with its own token, and once it has them the site deletes the
						private text. What stays here is what you see: pages I marked
						public, counts per night, and the numbers from each run. Nothing is
						sent anywhere on my behalf. The understudy drafts; I decide.
					</p>
				</Note>

				<Note title="What it can’t tell you">
					<p>
						Less ink is not proof that it writes like me. It only means I
						stopped correcting it on the things it chose to draft, and it picks
						from a fixed list of themes, so the hard cases may never come up.
						Two slow drifts can also fake progress: I can get lazier about
						correcting, or the drafts can shrink toward short, safe answers that
						are easy to accept. The ink alone shows neither.
					</p>
					<p>
						The closest published work, PRELUDE, learns a written description of
						a person’s preferences from their edits and leaves the model’s
						weights alone. This one changes the weights, which is slower and
						riskier, and is why every run has to pass the gate.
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
