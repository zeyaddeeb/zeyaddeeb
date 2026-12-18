import { zodResolver } from "@hookform/resolvers/zod";
import {
	type ChangeEvent,
	useEffect,
	useEffectEvent,
	useId,
	useRef,
	useState,
} from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import {
	type ImageInput,
	type ImageOutput,
	imageSchema,
	PICTURE_ACCEPT,
} from "@/lib/write-schema";
import { FieldError } from "../field-error";
import { errorId, TextInput } from "../form-field";
import { DialogForm } from "./dialog-form";

const WIDTHS = ["25%", "50%", "75%", "100%"];

const EMPTY: ImageInput = { address: "", file: null, alt: "", width: "" };

export interface Picture {
	src: string;
	alt: string;
	width: ImageOutput["width"];
}

function readAsDataUrl(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

function useThumbnail(file: File | null) {
	const [url, setUrl] = useState<string | null>(null);

	useEffect(() => {
		if (!file) return;

		const next = URL.createObjectURL(file);

		setUrl(next);

		return () => {
			setUrl(null);
			URL.revokeObjectURL(next);
		};
	}, [file]);

	return url;
}

interface ImageDialogProps {
	open: boolean;
	onClose: () => void;
	onPicture: (picture: Picture) => void;
}

export function ImageDialog({ open, onClose, onPicture }: ImageDialogProps) {
	const id = useId();
	const fileId = useId();
	const chosen = useRef<Picture | null>(null);
	const field = useRef<HTMLInputElement>(null);
	const form = useForm<ImageInput, unknown, ImageOutput>({
		resolver: zodResolver(imageSchema),
		defaultValues: EMPTY,
	});
	const { control, register, formState } = form;
	const { errors, isSubmitted } = formState;
	const [file, width] = useWatch({ control, name: ["file", "width"] });
	const usable = file && !errors.file ? file : null;
	const thumbnail = useThumbnail(usable);

	const { ref: registerField, ...address } = register("address", {
		onChange: () => {
			if (!form.getValues("file")) return;

			form.setValue("file", null);
			form.clearErrors("file");
		},
	});

	const start = useEffectEvent(() => {
		chosen.current = null;
		form.reset(EMPTY, { keepFieldsRef: true });
		field.current?.focus();
	});

	useEffect(() => {
		if (open) start();
	}, [open]);

	const pick = async (event: ChangeEvent<HTMLInputElement>) => {
		const picked = event.target.files?.[0];

		event.target.value = "";

		if (!picked) return;

		form.setValue("address", "");
		form.setValue("file", picked);
		form.clearErrors("address");

		if ((await form.trigger("file")) && !form.getValues("alt"))
			form.setValue("alt", picked.name.replace(/\.[^.]+$/, ""));
	};

	const submit = form.handleSubmit(async ({ address, file, alt, width }) => {
		const src = file ? await readAsDataUrl(file).catch(() => null) : address;

		if (!src) {
			form.setError("file", { message: "Could not read that file" });

			return;
		}

		chosen.current = { src, alt, width };
		onClose();
	});

	return (
		<DialogForm
			id={id}
			open={open}
			title="Insert image"
			action="Insert"
			onSubmit={submit}
			onClose={onClose}
			onClosed={() => {
				if (chosen.current) onPicture(chosen.current);
			}}
		>
			<TextInput
				{...address}
				ref={(node) => {
					registerField(node);
					field.current = node;
				}}
				size="regular"
				label="Address"
				error={errors.address?.message}
				placeholder="https://example.com/image.jpg"
				inputMode="url"
				autoCapitalize="none"
			/>

			<div className="mb-3 flex items-center gap-3">
				<span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 text-neutral-700">
					{thumbnail ? (
						<img
							src={thumbnail}
							alt={usable?.name ?? ""}
							className="size-full object-cover"
						/>
					) : (
						<svg aria-hidden viewBox="0 0 24 24" className="size-6">
							<path
								d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.5"
								strokeLinejoin="round"
							/>
						</svg>
					)}
				</span>
				<div className="min-w-0 flex-1">
					<Controller
						control={control}
						name="file"
						render={({ field, fieldState }) => (
							<label className="relative inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-neutral-700 px-3 text-sm transition-colors hover:bg-neutral-800 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-neutral-300">
								Or choose a picture
								<input
									ref={field.ref}
									type="file"
									accept={PICTURE_ACCEPT}
									onChange={pick}
									onBlur={field.onBlur}
									aria-invalid={fieldState.invalid || undefined}
									aria-describedby={errorId(fileId)}
									className="sr-only"
								/>
							</label>
						)}
					/>
					<div className="grid *:col-start-1 *:row-start-1">
						<p className="truncate pt-1 text-xs leading-4 text-neutral-500">
							{usable?.name ?? ""}
						</p>
						<FieldError id={errorId(fileId)} message={errors.file?.message} />
					</div>
				</div>
			</div>

			<TextInput
				{...register("alt")}
				size="regular"
				label="Description for screen readers (optional)"
				error={errors.alt?.message}
				placeholder="What the picture shows"
			/>

			<div className="grid gap-x-2 sm:grid-cols-[minmax(0,1fr)_auto]">
				<TextInput
					{...register("width")}
					size="regular"
					label="Width (optional)"
					error={errors.width?.message}
					placeholder="500px or 50%"
					autoCapitalize="none"
				/>
				<div className="mt-1 mb-5 flex gap-1 sm:my-0 sm:pt-7">
					{WIDTHS.map((value) => (
						<button
							key={value}
							type="button"
							aria-pressed={width === value}
							onClick={() =>
								form.setValue("width", value, { shouldValidate: isSubmitted })
							}
							className="h-10 rounded-lg border border-neutral-800 px-2 text-xs tabular-nums text-neutral-400 transition-colors hover:text-white aria-pressed:border-neutral-500 aria-pressed:text-white"
						>
							{value}
						</button>
					))}
				</div>
			</div>
		</DialogForm>
	);
}
