import type { Kind } from "@zeyaddeeb/understudy";

export const KIND: Record<Kind, string> = {
	reply: "Message",
	code: "Code",
	chat: "Chat",
	task: "Agent task",
};

const MINUS = "−";

export function percent(value: number): string {
	return `${Math.round(value * 100)}%`;
}

export function signed(value: number, digits = 2): string {
	const text = Math.abs(value).toFixed(digits);

	if (Number(text) === 0) return text;

	return value < 0 ? `${MINUS}${text}` : `+${text}`;
}

const short = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

export function calendar(date: string): string {
	return short.format(new Date(`${date}T12:00:00Z`));
}

export function moment(iso: string): string {
	return new Intl.DateTimeFormat("en-US", {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	}).format(new Date(iso));
}

export function dayOfMonth(date: string): string {
	return String(Number(date.slice(8, 10)));
}

const ADAPTER = /^(\d{4})(\d{2})(\d{2})-\d{6}-[0-9a-f]+$/;

export function adapter(id: string): string {
	const found = id.match(ADAPTER);

	return found
		? `the ${calendar(`${found[1]}-${found[2]}-${found[3]}`)} adapter`
		: `adapter ${id}`;
}

export function onStage(serving: string | null): string {
	return serving ? adapter(serving) : "the base model";
}

export function drafter(model: string, base: string | null): string {
	if (model === base || model === "base") return "the base model";

	return ADAPTER.test(model) ? adapter(model) : model;
}

export function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}
