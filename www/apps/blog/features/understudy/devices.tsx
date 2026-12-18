"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { FieldError } from "@/components/field-error";
import { connectDevice, revokeDevice } from "@/lib/actions/understudy";
import type { DeviceRow } from "@/lib/understudy/store";
import { Label, TextField } from "./controls";
import { type DeviceForm, deviceForm } from "./schemas";
import { Ago } from "./time";

export function Devices({ devices }: { devices: DeviceRow[] }) {
	const ids = useId();
	const [link, setLink] = useState<{ token: string; site: string } | null>(
		null,
	);
	const [copied, setCopied] = useState(false);
	const [serverError, setServerError] = useState<string | null>(null);
	const [pending, startTransition] = useTransition();
	const form = useForm<DeviceForm>({
		resolver: zodResolver(deviceForm),
		defaultValues: { name: "magenta" },
	});

	const onSubmit = form.handleSubmit((values) =>
		startTransition(async () => {
			const result = await connectDevice(values);

			if (result.success) {
				setServerError(null);
				setCopied(false);
				const { origin, pathname } = window.location;
				const base = pathname.slice(0, Math.max(0, pathname.indexOf("/write")));
				setLink({ token: result.data.token, site: `${origin}${base}` });
			} else setServerError(result.error);
		}),
	);

	return (
		<section aria-labelledby={`${ids}-heading`} className="mt-16">
			<h2 id={`${ids}-heading`} className="mb-1 text-lg font-semibold">
				Machines
			</h2>
			<p className="mb-6 max-w-2xl text-sm text-neutral-500">
				magenta calls this site; nothing calls magenta. Each machine holds a
				token that can post drafts, collect your decisions and post the public
				numbers, and nothing else.
			</p>

			{devices.length > 0 && (
				<ul className="mb-8 divide-y divide-neutral-800 border-y border-neutral-800">
					{devices.map((device) => (
						<li
							key={device.id}
							className="flex items-center gap-4 py-2.5 text-sm"
						>
							<span className="flex-1 font-medium">{device.name}</span>
							<span className="text-xs text-neutral-500">
								{device.lastSeenAt ? (
									<>
										seen <Ago at={device.lastSeenAt} />
									</>
								) : (
									"never seen"
								)}
							</span>
							<button
								type="button"
								disabled={pending}
								onClick={() =>
									startTransition(async () => {
										const result = await revokeDevice(device.id);

										setServerError(result.success ? null : result.error);
									})
								}
								className="text-xs text-red-400 transition-colors hover:text-red-300 disabled:opacity-50"
							>
								Revoke
							</button>
						</li>
					))}
				</ul>
			)}

			<form
				noValidate
				onSubmit={onSubmit}
				className="flex flex-wrap items-start gap-3"
			>
				<div className="w-64">
					<Label htmlFor={`${ids}-name`}>Machine name</Label>
					<TextField
						id={`${ids}-name`}
						aria-invalid={Boolean(form.formState.errors.name) || undefined}
						aria-describedby={`${ids}-name-error`}
						{...form.register("name")}
					/>
					<FieldError
						id={`${ids}-name-error`}
						message={
							form.formState.errors.name?.message ?? serverError ?? undefined
						}
					/>
				</div>
				<button
					type="submit"
					disabled={pending}
					className="mt-6 rounded-lg border border-neutral-700 px-4 py-2.5 text-sm transition-colors hover:bg-neutral-900 disabled:opacity-50"
				>
					Connect a machine
				</button>
			</form>

			{link && (
				<div className="mt-4 max-w-2xl rounded-lg border border-neutral-700 p-4">
					<p className="mb-2 text-sm text-neutral-300">
						Shown once. On the machine, run
					</p>
					<code className="mb-3 block break-all rounded-md bg-neutral-900 px-3 py-2 font-mono text-[13px] text-neutral-100">
						understudy link --site {link.site}
					</code>
					<p className="mb-2 text-sm text-neutral-300">and paste this token.</p>
					<div className="flex items-center gap-3">
						<code className="flex-1 break-all rounded-md bg-neutral-900 px-3 py-2 font-mono text-[13px]">
							{link.token}
						</code>
						<button
							type="button"
							onClick={async () => {
								await navigator.clipboard.writeText(link.token);
								setCopied(true);
							}}
							className="rounded-lg border border-neutral-700 px-3 py-2 text-xs transition-colors hover:bg-neutral-900"
						>
							<span className="grid">
								<span
									className={`[grid-area:1/1] ${copied ? "invisible" : ""}`}
								>
									Copy
								</span>
								<span
									className={`[grid-area:1/1] ${copied ? "" : "invisible"}`}
								>
									Copied
								</span>
							</span>
						</button>
					</div>
				</div>
			)}
		</section>
	);
}
