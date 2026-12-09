export type RequestId =
	| "rename"
	| "json"
	| "rewrite"
	| "think"
	| "code"
	| "prose";

export interface LoomRequest {
	id: RequestId;
	label: string;
	think: boolean;
	limit: number;
	summary: string;
	ask: string;
}

export const SOURCE = `import time


class Stream:
    def __init__(self, url, timeout=60.0):
        self.url = url
        self.timeout = timeout
        self.chunks = []
        self.started = None

    def open(self):
        self.started = time.monotonic()
        self.chunks.clear()

    def add(self, chunk):
        stamp = time.monotonic() - self.started
        self.chunks.append((stamp, chunk))

    def passes(self):
        groups = []
        last = None
        for stamp, chunk in self.chunks:
            moment = chunk["timings"]["predicted_ms"]
            if moment != last:
                groups.append([])
                last = moment
            groups[-1].append(chunk)
        return groups

    def tokens(self):
        return sum(len(group) for group in self.passes())

    def speed(self):
        if not self.chunks:
            return 0.0
        elapsed = self.chunks[-1][0]
        return self.tokens() / elapsed if elapsed else 0.0

    def summary(self):
        groups = self.passes()
        return {
            "passes": len(groups),
            "tokens": self.tokens(),
            "tokens_per_pass": self.tokens() / len(groups) if groups else 0.0,
            "speed": round(self.speed(), 2),
        }
`;

export const REQUESTS: LoomRequest[] = [
	{
		id: "rename",
		summary:
			"Rename a class and one method in 46 lines of Python, change nothing else.",
		label: "Rename",
		think: false,
		limit: 640,
		ask: `Here is Python code:\n\n\`\`\`python\n${SOURCE}\`\`\`\n\nRename the class Stream to Recording and the method passes to picks everywhere. Change nothing else. Output the full code in one code block.`,
	},
	{
		id: "json",
		summary: "A JSON array of the first 16 chemical elements, one fact each.",
		label: "JSON",
		think: false,
		limit: 640,
		ask: "Return a JSON array of objects for the first 16 chemical elements. Each object has the fields number, symbol, name, group, period, and fact, where fact is one sentence. Output only the JSON.",
	},
	{
		id: "rewrite",
		summary:
			"Rewrite the same 46-line class so every method logs how long it took.",
		label: "Rewrite",
		think: false,
		limit: 640,
		ask: `Here is a Python class:\n\n\`\`\`python\n${SOURCE}\`\`\`\n\nRewrite the whole class so every method logs how long it took with the logging module. Output only the full rewritten class in one code block.`,
	},
	{
		id: "think",
		summary: "Three pipes fill and drain a tank: when is it full? Thinking on.",
		label: "Think",
		think: true,
		limit: 640,
		ask: "A tank fills through pipe A in 6 hours and through pipe B in 4 hours, and drains through pipe C in 12 hours. All three open at noon with the tank empty. When is it full? Then explain the general method.",
	},
	{
		id: "code",
		summary: "A new Python script that summarizes a CSV of weather readings.",
		label: "New code",
		think: false,
		limit: 640,
		ask: "Write a complete Python 3 script that reads a CSV of weather readings with the columns timestamp, station, temperature_c and rain_mm, then prints each station's daily minimum and maximum temperature and total rain, and the three wettest days overall. Use argparse and type hints.",
	},
	{
		id: "prose",
		summary:
			"Explain how a hand loom works, from warp and weft to reading a draft.",
		label: "Prose",
		think: false,
		limit: 640,
		ask: "Explain how a hand loom works: the warp and the weft, the shed, the shuttle, the beater and the fell, and how a weaver reads a draft.",
	},
];
