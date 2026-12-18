import type { Message, ToolSpec } from "@zeyaddeeb/understudy";

const SPEAKER: Record<Message["role"], string> = {
	system: "Brief",
	user: "Them",
	assistant: "You, earlier",
	tool: "Tool result",
};

export function Thread({ messages }: { messages: Message[] }) {
	return (
		<ol className="space-y-3">
			{messages.map((message, index) => (
				<li
					key={`${message.role}-${index}`}
					className={
						message.role === "system"
							? "border-l-2 border-neutral-700 pl-3 text-sm text-neutral-400"
							: message.role === "assistant"
								? "ml-8 rounded-lg bg-neutral-800/60 px-3 py-2"
								: "mr-8 rounded-lg border border-neutral-800 px-3 py-2"
					}
				>
					<p className="mb-1 text-xs font-medium text-neutral-500">
						{message.author ?? SPEAKER[message.role]}
					</p>
					<p
						className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${message.role === "tool" ? "font-mono text-[13px]" : ""}`}
					>
						{message.content}
					</p>
					{message.toolCalls?.map((call, i) => (
						<pre
							key={`${call.name}-${i}`}
							className="mt-2 whitespace-pre-wrap break-words text-xs text-neutral-300"
						>
							{call.name}({JSON.stringify(call.arguments)})
						</pre>
					))}
				</li>
			))}
		</ol>
	);
}

export function ToolList({ tools }: { tools: ToolSpec[] }) {
	if (tools.length === 0)
		return <p className="text-sm text-neutral-500">No tools for this one.</p>;

	return (
		<ul className="space-y-2">
			{tools.map((tool) => {
				const properties = Object.entries(tool.parameters.properties);

				return (
					<li key={tool.name} className="text-sm">
						<p className="font-mono text-[13px] text-neutral-200">
							{tool.name}(
							{properties
								.map(
									([key, spec]) =>
										`${key}${tool.parameters.required.includes(key) ? "" : "?"}: ${spec.type}`,
								)
								.join(", ")}
							)
						</p>
						<p className="text-xs text-neutral-500">{tool.description}</p>
					</li>
				);
			})}
		</ul>
	);
}
