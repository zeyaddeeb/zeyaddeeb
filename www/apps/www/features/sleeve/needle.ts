export class Needle {
	private context: AudioContext | null = null;
	private node: AudioWorkletNode | null = null;
	private starting: Promise<void> | null = null;

	start(samples: Float32Array<ArrayBuffer>) {
		this.starting ??= this.build(samples).catch(() => {
			this.starting = null;
		});
		this.context?.resume();

		return this.starting;
	}

	move(at: number, rate: number, on: boolean) {
		this.node?.port.postMessage({ at, rate, on });
	}

	patch(samples: Float32Array<ArrayBuffer>, from: number) {
		this.node?.port.postMessage({ patch: samples.slice(), from });
	}

	close() {
		this.node?.disconnect();
		this.context?.close();
		this.context = null;
		this.node = null;
	}

	private async build(samples: Float32Array<ArrayBuffer>) {
		const context = new AudioContext();

		this.context = context;
		context.resume();
		await context.audioWorklet.addModule("/no-sleeve/needle.js");

		if (this.context !== context) return;

		const node = new AudioWorkletNode(context, "needle", {
			numberOfInputs: 0,
			outputChannelCount: [1],
		});
		const level = new GainNode(context, { gain: 0.6 });

		node.connect(level).connect(context.destination);
		node.port.postMessage({ samples: samples.slice() });
		this.node = node;
	}
}
