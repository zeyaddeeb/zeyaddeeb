"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
	type ArgumentValue,
	action,
	decisionFor,
	type Proposal,
	sameAction,
	type ToolSpec,
} from "@zeyaddeeb/understudy";
import { useId, useMemo, useState } from "react";
import {
	type Control,
	Controller,
	type FieldErrors,
	useFieldArray,
	useForm,
	useWatch,
} from "react-hook-form";
import type { z } from "zod";
import { FieldError } from "@/components/field-error";
import { Listbox } from "@/components/listbox";
import { Switch } from "@/components/switch";
import { TextArea } from "@/components/text-area";
import { Label, TextField } from "./controls";
import { Thread, ToolList } from "./situation";

type Schema = ReturnType<typeof decisionFor>;
export type DecisionInput = z.input<Schema>;
export type DecisionOutput = z.output<Schema>;
type Values = DecisionInput;
type Output = DecisionOutput;

export interface Failure {
	id: string;
	message: string;
	values: DecisionInput;
}

const KIND_LABEL: Record<Proposal["kind"], string> = {
	reply: "Reply",
	code: "Code",
	chat: "Chat",
	task: "Task",
};

function blank(tool: ToolSpec): Record<string, ArgumentValue> {
	return Object.fromEntries(
		Object.entries(tool.parameters.properties).map(([key, spec]) => [
			key,
			spec.type === "boolean" ? false : "",
		]),
	);
}

function toolOptions(tools: ToolSpec[]) {
	return tools.map((tool) => ({
		value: tool.name,
		label: tool.name,
		detail: tool.description,
	}));
}

interface ItemFormProps {
	item: Proposal;
	restore: Failure | null;
	onDecide: (values: Output, input: Values) => void;
}

export function ItemForm(props: ItemFormProps) {
	return props.item.model === "blind" ? (
		<BlindVote {...props} />
	) : (
		<EditForm {...props} />
	);
}

function BlindVote({ item, restore, onDecide }: ItemFormProps) {
	const vote = (answer?: string) => {
		const values: Output = {
			verdict: answer ? "accept" : "deny",
			final: { content: answer ?? "", toolCalls: [] },
			note: answer ? "" : "None of these",
			public: false,
		};
		onDecide(values, values);
	};
	return (
		<section className="space-y-5">
			<h2 className="text-xl font-semibold">Which would you send?</h2>
			<Thread messages={item.context.filter((m) => m.role === "user")} />
			<p className="text-sm text-neutral-400">
				Same prompt, shuffled answers. Only the vote counts toward the
				comparison. These answers stay out of training and the public book.
			</p>
			{item.context
				.filter((m) => m.role === "assistant")
				.map((m) => (
					<button
						type="button"
						key={m.author}
						onClick={() => vote(m.content)}
						className="block w-full rounded-lg border border-neutral-700 p-5 text-left hover:border-white focus-visible:border-white"
					>
						<span className="block text-xs font-medium text-neutral-400">
							Choose {m.author}
						</span>
						<span className="mt-2 block whitespace-pre-wrap break-words">
							{m.content}
						</span>
					</button>
				))}
			<button
				type="button"
				className="rounded-lg border border-neutral-700 px-4 py-2 text-sm hover:border-white"
				onClick={() => vote()}
			>
				None of these
			</button>
			{restore && (
				<p role="alert" className="text-sm text-red-400">
					{restore.message}
				</p>
			)}
		</section>
	);
}

function EditForm({ item, restore, onDecide }: ItemFormProps) {
	const schema = useMemo(() => decisionFor(item.tools), [item.tools]);
	const defaults: Values = {
		verdict: "accept",
		final: item.draft,
		note: "",
		public: false,
	};
	const form = useForm<Values, unknown, Output>({
		resolver: zodResolver(schema),
		defaultValues: restore?.values ?? defaults,
	});
	const calls = useFieldArray({
		control: form.control,
		name: "final.toolCalls",
	});
	const final = useWatch({ control: form.control, name: "final" });
	const parsedFinal = action.safeParse(final);
	const changed =
		!parsedFinal.success || !sameAction(parsedFinal.data, item.draft);
	const [generation, setGeneration] = useState(0);
	const serverError = restore?.message ?? null;
	const initial = generation === 0 && restore ? restore.values : defaults;
	const ids = useId();
	const errors = form.formState.errors;
	const mono = item.kind === "code" || item.kind === "task";

	const submit = (verdict: Values["verdict"]) => {
		form.setValue("verdict", verdict);

		if (verdict === "deny") form.setValue("public", false);

		void form.handleSubmit((values) => onDecide(values, form.getValues()))();
	};

	const resetEdits = () => {
		form.reset(defaults);
		setGeneration((value) => value + 1);
	};

	return (
		<form
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				submit("accept");
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
					event.preventDefault();
					submit("accept");
				}
			}}
			className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
		>
			<section aria-labelledby={`${ids}-situation`} className="space-y-8">
				<div>
					<p className="mb-2 text-xs text-neutral-500">
						{KIND_LABEL[item.kind]} · drafted by {item.model}
					</p>
					<h2
						id={`${ids}-situation`}
						className="text-xl font-semibold text-neutral-100"
					>
						{item.title}
					</h2>
				</div>
				<Thread messages={item.context} />
				<div>
					<h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">
						Tools it may use
					</h3>
					<ToolList tools={item.tools} />
				</div>
			</section>

			<section aria-label="The draft" className="space-y-6">
				<div key={generation} className="space-y-6">
					<div>
						<div className="flex items-baseline justify-between">
							<Label htmlFor={`${ids}-content`}>Answer</Label>
							<button
								type="button"
								onClick={resetEdits}
								tabIndex={changed ? 0 : -1}
								aria-hidden={!changed}
								className={`text-xs text-neutral-400 hover:text-white ${changed ? "" : "invisible"}`}
							>
								Undo my edits
							</button>
						</div>
						<TextArea
							id={`${ids}-content`}
							mono={mono}
							minRows={4}
							aria-invalid={Boolean(errors.final?.content) || undefined}
							aria-describedby={`${ids}-content-error`}
							defaultValue={initial.final.content}
							{...form.register("final.content")}
						/>
						<FieldError
							id={`${ids}-content-error`}
							message={errors.final?.content?.message}
						/>
					</div>

					<div>
						<h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">
							Tool calls, in order
						</h3>
						<ol className="space-y-3">
							{calls.fields.map((call, index) => (
								<CallRow
									key={call.id}
									index={index}
									tools={item.tools}
									control={form.control}
									errors={errors}
									onTool={(name) => {
										const tool = item.tools.find((t) => t.name === name);

										if (tool)
											calls.update(index, { name, arguments: blank(tool) });
									}}
									onRemove={() => calls.remove(index)}
								/>
							))}
						</ol>
						{item.tools.length > 0 ? (
							<div className="mt-3 max-w-60">
								<Listbox
									value={null}
									options={toolOptions(item.tools)}
									onChange={(name) => {
										const tool = item.tools.find((t) => t.name === name);

										if (tool) calls.append({ name, arguments: blank(tool) });
									}}
									placeholder="Add a call"
									label="Add a tool call"
									mono
								/>
							</div>
						) : (
							<p className="text-sm text-neutral-500">
								This one has no tools, so the answer is the whole action.
							</p>
						)}
					</div>
				</div>

				<div>
					<Label htmlFor={`${ids}-note`}>Note</Label>
					<TextArea
						id={`${ids}-note`}
						minRows={2}
						placeholder="What should change next time? Required to deny."
						aria-invalid={Boolean(errors.note) || undefined}
						aria-describedby={`${ids}-note-error`}
						defaultValue={initial.note}
						{...form.register("note")}
					/>
					<FieldError id={`${ids}-note-error`} message={errors.note?.message} />
					<p className="text-xs text-neutral-400">
						Private feedback. On a similar topic, magenta can use it to choose
						between drafts.
					</p>
				</div>

				<Controller
					control={form.control}
					name="public"
					render={({ field }) => (
						<Switch
							checked={field.value}
							onChange={field.onChange}
							label="Show it on the public page"
							hint={
								item.context.some((m) => m.role === "assistant")
									? "Publishes the full thread, including earlier answers and simulated results, plus this draft and your final version."
									: "The situation, the draft and your final version become public. Off by default."
							}
						/>
					)}
				/>

				<div>
					<p role="alert" className="min-h-5 text-sm text-red-400">
						{serverError ?? errors.public?.message ?? ""}
					</p>
					<div className="mt-2 flex flex-wrap items-center gap-3">
						<button
							type="submit"
							className="rounded-lg bg-white px-5 py-2.5 text-sm font-medium text-black transition-colors hover:bg-neutral-200 disabled:opacity-50"
						>
							<span className="grid">
								<span
									className={`[grid-area:1/1] ${changed ? "invisible" : ""}`}
								>
									Approve
								</span>
								<span
									className={`[grid-area:1/1] ${changed ? "" : "invisible"}`}
								>
									Approve with my edits
								</span>
							</span>
						</button>
						<button
							type="button"
							onClick={() => submit("deny")}
							className="rounded-lg border border-neutral-700 px-5 py-2.5 text-sm transition-colors hover:bg-neutral-900 disabled:opacity-50"
						>
							Deny
						</button>
						<span className="text-xs text-neutral-500">
							Cmd+Return approves
						</span>
					</div>
				</div>
			</section>
		</form>
	);
}

interface CallRowProps {
	index: number;
	tools: ToolSpec[];
	control: Control<Values, unknown, Output>;
	errors: FieldErrors<Values>;
	onTool: (name: string) => void;
	onRemove: () => void;
}

function CallRow({
	index,
	tools,
	control,
	errors,
	onTool,
	onRemove,
}: CallRowProps) {
	const ids = useId();
	const name = useWatch({ control, name: `final.toolCalls.${index}.name` });
	const tool = tools.find((t) => t.name === name);
	const message = errors.final?.toolCalls?.[index]?.message;

	return (
		<li className="rounded-lg border border-neutral-800 p-3">
			<div className="flex items-start gap-2">
				<span className="w-5 pt-2.5 text-xs tabular-nums text-neutral-500">
					{index + 1}
				</span>
				<div className="flex-1">
					<Listbox
						value={name}
						options={toolOptions(tools)}
						onChange={onTool}
						placeholder="Pick a tool"
						label={`Tool for call ${index + 1}`}
						invalid={Boolean(message)}
						mono
					/>
				</div>
				<button
					type="button"
					onClick={onRemove}
					aria-label={`Remove call ${index + 1}`}
					className="rounded-lg p-2.5 text-neutral-500 transition-colors hover:bg-neutral-900 hover:text-white"
				>
					<svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3">
						<path
							d="M3 3l6 6M9 3 3 9"
							stroke="currentColor"
							strokeWidth="1.5"
							strokeLinecap="round"
						/>
					</svg>
				</button>
			</div>
			{tool && (
				<div className="mt-3 grid gap-3 pl-7 sm:grid-cols-2">
					{Object.entries(tool.parameters.properties).map(([key, spec]) => {
						const fieldId = `${ids}-${key}`;
						const label = `${key}${tool.parameters.required.includes(key) ? "" : " (optional)"}`;

						return (
							<Controller
								key={key}
								control={control}
								name={`final.toolCalls.${index}.arguments.${key}`}
								render={({ field }) =>
									spec.type === "boolean" ? (
										<div className="pt-5">
											<Switch
												id={fieldId}
												checked={field.value === true}
												onChange={field.onChange}
												label={label}
												hint={spec.description}
											/>
										</div>
									) : (
										<div
											className={spec.type === "string" ? "sm:col-span-2" : ""}
										>
											<Label htmlFor={fieldId}>{label}</Label>
											{spec.type === "string" ? (
												<TextField
													id={fieldId}
													mono
													title={spec.description}
													value={
														typeof field.value === "string" ? field.value : ""
													}
													onChange={(event) =>
														field.onChange(event.target.value)
													}
													onBlur={field.onBlur}
												/>
											) : (
												<NumberField
													id={fieldId}
													title={spec.description}
													initial={field.value}
													onChange={field.onChange}
													onBlur={field.onBlur}
												/>
											)}
										</div>
									)
								}
							/>
						);
					})}
				</div>
			)}
			<p role="alert" className="min-h-5 pl-7 pt-1 text-xs text-red-400">
				{message ?? ""}
			</p>
		</li>
	);
}

interface NumberFieldProps {
	id: string;
	title?: string;
	initial: ArgumentValue | undefined;
	onChange: (value: ArgumentValue) => void;
	onBlur: () => void;
}

function NumberField({
	id,
	title,
	initial,
	onChange,
	onBlur,
}: NumberFieldProps) {
	const [text, setText] = useState(
		initial === undefined || initial === "" ? "" : String(initial),
	);

	return (
		<TextField
			id={id}
			title={title}
			numeric
			mono
			value={text}
			onBlur={onBlur}
			onChange={(event) => {
				const raw = event.target.value;
				const trimmed = raw.trim();

				setText(raw);
				onChange(
					trimmed === "" || !Number.isFinite(Number(trimmed))
						? trimmed
						: Number(trimmed),
				);
			}}
		/>
	);
}
