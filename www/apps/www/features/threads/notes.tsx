import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import {
	COSTS,
	checkGap,
	copied,
	copies,
	extraTokens,
	keptShare,
	oneDecimal,
	percent,
	RECORDED_ON,
	secondsOf,
	speedup,
	threeGuess,
} from "./facts";
import { TripNotes } from "./trip/notes";

const SOURCES = [
	{
		href: "https://arxiv.org/abs/2211.17192",
		text: "Leviathan, Kalman and Matias (2023), Fast Inference from Transformers via Speculative Decoding, ICML",
	},
	{
		href: "https://arxiv.org/abs/2302.01318",
		text: "Chen et al. (2023), Accelerating Large Language Model Decoding with Speculative Sampling",
	},
	{
		href: "https://arxiv.org/abs/2404.19737",
		text: "Gloeckle et al. (2024), Better & Faster Large Language Models via Multi-token Prediction, ICML",
	},
	{
		href: "https://github.com/apoorvumang/prompt-lookup-decoding",
		text: "Saxena (2023), Prompt Lookup Decoding, the copy-from-the-prompt idea behind n-gram drafts",
	},
	{
		href: "https://huggingface.co/Qwen/Qwen3.5-4B",
		text: "Qwen team, Qwen3.5-4B model card",
	},
	{
		href: "https://github.com/ggml-org/llama.cpp",
		text: "llama.cpp, the server that runs it, with its MTP and n-gram drafters",
	},
	{
		href: "https://www.albersfoundation.org/",
		text: "The Josef and Anni Albers Foundation, for Anni Albers and the Bauhaus weaving workshop",
	},
];

export function Notes() {
	const one = COSTS.one;
	const [h1, h2, h3] = COSTS.head;
	const prose = threeGuess("prose");
	const rename = copies("rename", "both");
	const rewrite = copies("rewrite", "copier");
	const failed = rename.filter((p) => p.thrown > 0).length;

	return (
		<div className="tn">
			<section className="tn-part" data-part="loom">
				<div className="notes-grid">
					<Note title="What a pass is" open>
						<p>
							The model writes one token per pass, and each pass reads all four
							billion weights. On the server a pass that writes one token takes{" "}
							{one} ms, about {oneDecimal(1000 / one)} tokens a second. Reading
							the weights is most of that time, so the same pass can check a few
							extra tokens almost for free: checking three guesses takes {h3} ms
							instead of {one}. A guess is kept only if it is exactly the token
							the model would have written there, and the first wrong guess ends
							the run, so every answer here is the one the model writes with no
							guessing at all.
						</p>
					</Note>

					<Note title="Reading the cloth">
						<p>
							Each pick, one row across a bolt, is one pass, and its height is
							how long that pass took. The pick is cut into one thread per token
							the pass checked: guesses that held on the left, in blue or
							yellow, then the token the model wrote itself in cream, then the
							guesses it threw away in red. A bolt that is all cream wrote one
							token a pass. Four columns of blue mean the head guessed three and
							all three held. The gray band at the top is the prompt being read,
							the same for every bolt.
						</p>
					</Note>

					<Note title="The head">
						<p>
							Qwen3.5 was trained with one extra layer that predicts the token
							after next from the model’s last hidden state, a multi-token
							prediction head. Run in a chain it guesses up to three tokens
							ahead. It kept {percent(keptShare("rename"))} of its guesses on
							the rename, {percent(keptShare("think"))} while thinking,{" "}
							{percent(keptShare("code"))} on new code,{" "}
							{percent(keptShare("json"))} on JSON and{" "}
							{percent(keptShare("prose"))} on prose. Prose is where it
							struggles: of {prose.reduce((s, n) => s + n, 0)} passes where it
							guessed three, {prose[0]} kept none and {prose[3]} kept all three.
							Each guess costs a little: {h1}, {h2} and {h3} ms for one, two and
							three.
						</p>
					</Note>

					<Note title="The copier">
						<p>
							The copier is a rule, not a model. When the last 24 tokens already
							appeared earlier in the chat, it offers the 48 to 64 tokens that
							came after them, which costs nothing to find. On the rename it
							offered {rename.length} runs and {copied("rename", "both")} tokens
							held. On JSON, thinking, new code and prose nothing repeated, so
							it never fired and its bolt is the same as no guesses. A run that
							goes wrong halfway is expensive: the model has to back up, and the
							copier’s pick turns thick and red. {failed} of the rename’s{" "}
							{rename.length} runs did, and on the rewrite, which changes every
							method, {rewrite.length} runs gave {copied("rewrite", "copier")}{" "}
							tokens.
						</p>
					</Note>

					<Note title="Both, as it runs">
						<p>
							The server tries the copier first and asks the head only when the
							copier has nothing. I patched llama.cpp so the server also picks
							how many guesses to ask the head for on every pass, from the pass
							times and hit rates it has measured; with one chat it nearly
							always asks for three. On the rename both together finished in{" "}
							{oneDecimal(secondsOf("rename", "both"))} s against{" "}
							{oneDecimal(secondsOf("rename", "off"))} s with no guesses,{" "}
							{oneDecimal(speedup("rename"))} times as fast, and on prose{" "}
							{oneDecimal(speedup("prose"))} times. Where nothing repeats, Both
							is a few tenths of a second behind Head: the policy asked for two
							guesses on some passes.
						</p>
					</Note>

					<Note title="Why it can back up">
						<p>
							Most of Qwen3.5’s layers are linear attention: instead of a list
							of every earlier token they keep one running state that each token
							updates, and an update cannot be undone. To throw away a wrong
							guess the server keeps the state from before the guesses. Short
							head guesses roll back in place. A long copy that fails restores
							that state and runs the kept part again, which is the extra height
							on the copier’s red picks.
						</p>
					</Note>

					<Note title="The server">
						<p>
							No GPU: the model runs on a few CPU cores with Intel AMX matrix
							units, in llama.cpp with patches of mine. Prompts are read in
							8-bit on the AMX tiles at a few hundred tokens a second; answers
							come from a 4-bit copy of the weights, which reads less memory per
							pass. The model is Qwen3.5-4B and the head is the matching file
							published by ggml-org. Answers are greedy, temperature zero, so
							the same request gets the same answer.
						</p>
					</Note>

					<Note title="How this was recorded">
						<p>
							On {RECORDED_ON} the six requests went one at a time to a
							production server with nothing else running, streamed with the
							server’s timings on every token. Tokens of one pass share the
							pass’s clock, which cuts the stream into passes, and running
							counts of guesses made and kept say what each pass guessed. That
							recording is the Both bolt. For the other three, the same model,
							head and copier ran on a laptop, held to the server’s exact text,
							and every pass was given the server’s measured time for a pass of
							its kind: {one} ms for one token (from {COSTS.samples.one}{" "}
							probes), {h1}, {h2} and {h3} ms for head guesses, {COSTS.full} ms
							to check a 64-token copy, and {COSTS.replayBase} ms plus{" "}
							{COSTS.replaySlope} ms a kept token to replay a failed one. Timed
							the same way, Both replayed on the laptop lands within{" "}
							{oneDecimal(checkGap())} s of the recording on all six.
						</p>
					</Note>

					<Note title="What it leaves out">
						<p>
							One chat at a time. With several chats on one server every pass is
							shared, a guess for one chat costs the others time, and the head’s
							guesses stop paying sooner. The replayed bolts split two words
							differently from the server, so thinking and new code have{" "}
							{extraTokens("think")} and {extraTokens("code")} more tokens
							there. Prompt reading is the server’s own in every bolt, though a
							server without the head reads prompts a little faster.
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
			</section>
			<section className="tn-part" data-part="trip">
				<TripNotes />
			</section>
		</div>
	);
}
