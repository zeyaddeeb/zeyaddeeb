"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { BusyLabel } from "@/components/busy-label";
import { TextInput } from "@/components/form-field";
import { signInWithEmail } from "@/lib/actions/auth";
import { fail, UNREACHABLE } from "@/lib/actions/result";
import { type SignInInput, signInSchema } from "@/lib/sign-in-schema";

export function SignInForm() {
	const router = useRouter();
	const [busy, startSigningIn] = useTransition();
	const [refusal, setRefusal] = useState<string | null>(null);
	const { register, handleSubmit, setFocus, formState } = useForm<SignInInput>({
		resolver: zodResolver(signInSchema),
	});
	const { errors } = formState;

	const submit = handleSubmit((values) => {
		setRefusal(null);
		startSigningIn(async () => {
			const result = await signInWithEmail(values).catch(() =>
				fail(UNREACHABLE),
			);

			if (result.success) {
				router.replace("/write/dashboard");

				return;
			}

			setRefusal(result.error);
			setFocus("password", { shouldSelect: true });
		});
	});

	return (
		<form noValidate onSubmit={submit} className="space-y-2">
			<TextInput
				{...register("email")}
				type="email"
				label="Email"
				error={errors.email?.message}
				autoComplete="username"
				placeholder="you@example.com"
				required
			/>

			<TextInput
				{...register("password")}
				type="password"
				label="Password"
				error={errors.password?.message}
				autoComplete="current-password"
				placeholder="••••••••"
				required
			/>

			<div>
				<button
					type="submit"
					disabled={busy}
					className="w-full px-6 py-3 bg-white text-black font-medium rounded-lg hover:bg-neutral-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
				>
					<BusyLabel busy={busy} idle="Sign In" working="Signing in..." />
				</button>
				<p role="alert" className="min-h-6 pt-2 text-xs text-red-400">
					{refusal ?? ""}
				</p>
			</div>
		</form>
	);
}
