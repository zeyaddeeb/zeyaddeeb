import { SignInForm } from "@/features/write/sign-in-form";

export default function LoginPage() {
	return (
		<main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center px-6">
			<div className="w-full max-w-md">
				<h1 className="text-3xl font-bold text-center mb-8">Sign In</h1>

				<SignInForm />

				<p className="mt-4 text-center text-neutral-500 text-sm">
					Only authorized users can access this area.
				</p>
			</div>
		</main>
	);
}
