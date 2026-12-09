import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import {
	egressPerToken,
	fixedMegabytes,
	homeFrom,
	kilobytesPerToken,
	micro,
	PLAIN_SPEED,
	peerFrom,
	perHour,
	readPerToken,
} from "./facts";
import { RULE, SITES } from "./rule";
import { TALLY } from "./tally";

const SOURCES = [
	{
		href: "https://github.com/agentgateway/agentgateway",
		text: "agentgateway, the front door in every cluster",
	},
	{
		href: "https://github.com/llm-d/llm-d",
		text: "llm-d, which runs my cost plugin to pick a server",
	},
	{
		href: "https://github.com/mesh-llm/mesh-llm",
		text: "Mesh-LLM, which carries requests between clusters over QUIC",
	},
	{
		href: "https://github.com/vllm-project/vllm",
		text: "vLLM",
	},
	{
		href: "https://github.com/sgl-project/sglang",
		text: "SGLang",
	},
	{
		href: "https://github.com/EricLBuehler/mistral.rs",
		text: "mistral.rs",
	},
];

const thousands = (n: number | null) => (n ?? 0).toLocaleString("en-US");

export function TripNotes() {
	return (
		<>
			<div className="notes-grid">
				<Note title="The trip" open>
					<p>
						Every turn of a chat goes in at a front door, agentgateway, in the
						app’s own cluster. Names like Claude, GPT or Gemini leave there for
						Amazon Bedrock or Vertex AI. Everything else goes to llm-d, which
						picks one of my two Qwen servers, one on AWS and one on Google
						Cloud, and Mesh-LLM carries the request there over QUIC. There are
						three clusters, one on AWS and two on Google Cloud; the third serves
						a different model and is left off the map. Each has its own front
						door and its own llm-d, so one going down leaves the others working.
					</p>
				</Note>

				<Note title="How llm-d prices a server">
					<p>
						For each server, llm-d finds the cheapest way to go on with the chat
						there. The chat may still be in that server’s memory, so only the
						new tokens need reading. The server may load what it saved in its
						own cloud’s bucket, or fetch what the other server saved, across
						clouds. Or it reads the whole chat again. Every second is priced at
						${RULE.waitPrice}, ${perHour.toFixed(2)} an hour. A chat’s memory is{" "}
						{fixedMegabytes} MB plus {kilobytesPerToken} KB a token, and a fetch
						across clouds pays the egress the other cloud charges. Add the wait
						for a free slot, and the cheapest server gets the turn. The rule is
						a plugin I wrote for llm-d. This tab runs the same rule, ported and
						checked against its tests, with each server’s configured prompt
						speed: {SITES.aws.speed} tokens a second on AWS and{" "}
						{SITES.gcp.speed} on Google Cloud.
					</p>
				</Note>

				<Note title="Why the memory stays put">
					<p>
						Reading a token again costs {micro(readPerToken("aws"))} millionths
						of a dollar on AWS and {micro(readPerToken("gcp"))} on Google Cloud.
						Fetching its memory from the other cloud costs{" "}
						{micro(egressPerToken("aws"))} to {micro(egressPerToken("gcp"))}{" "}
						millionths in egress alone, before the fixed {fixedMegabytes} MB, so
						with AMX a fetch across clouds never wins at any length. Loading
						from a server’s own bucket has no egress and pays from about{" "}
						{thousands(homeFrom("aws"))} tokens on AWS and{" "}
						{thousands(homeFrom("gcp"))} on Google Cloud. At {PLAIN_SPEED}{" "}
						tokens a second, without AMX, reading costs{" "}
						{micro(readPerToken("aws", "plain"))} millionths a token and a fetch
						across clouds pays from about {thousands(peerFrom("gcp", "plain"))}{" "}
						tokens. The {PLAIN_SPEED} tokens/s plate shows that world: the chat
						waits out lines instead of moving, until a five-minute line sends it
						to the other cloud, memory and all.
					</p>
				</Note>

				<Note title="What the real router did">
					<p>
						On {TALLY.readOn} I read llm-d’s own counters on AWS, kept since its
						two copies there started about a day earlier: {TALLY.priced} chats
						priced, {TALLY.warm} still in memory, {TALLY.recompute} read again (
						{TALLY.recomputeOnGoogle} of them sent to Google Cloud), none loaded
						from a bucket or fetched across clouds, and ${TALLY.egress} of
						egress. The copies on Google Cloud priced nothing: every chat that
						day came in on AWS. Each copy knows only the chats it sent itself.
					</p>
				</Note>

				<Note title="The engines I tried">
					<p>
						A server can run llama.cpp, vLLM, SGLang or mistral.rs, and
						switching is one setting. The Google Cloud server ran SGLang until
						December 6. Replaying the same 167 recorded chats on the same 4-CPU
						Google Cloud machine, one chat at a time for 15 minutes, my patched
						llama.cpp finished 53 turns, SGLang 10 and vLLM 4. With 16 chats at
						once they came close, 58, 54 and 47 turns, and SGLang got first
						tokens out soonest, since it runs all 16 at once. On another
						machine, mistral.rs held the model in 32-bit floats and wrote 1.3
						tokens a second. A chat’s saved memory can move between llama.cpp
						and SGLang, converted on the way, which is why the rule checks the
						engine and the weights before it prices a fetch.
					</p>
				</Note>

				<Note title="What it leaves out">
					<p>
						The chat is made up and you set the lines. The real rule works out
						each line from the chats it has sent to that server and how long
						answers there took lately. A server with a line is treated as having
						pushed this chat out of memory, and a free one as still holding it.
						The app always comes in on AWS, as every chat did on the day I read
						the counters. How far a server is over the network is not part of
						the price.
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
