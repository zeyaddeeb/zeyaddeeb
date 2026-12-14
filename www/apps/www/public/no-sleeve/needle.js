const HELD = 0.25;

class Needle extends AudioWorkletProcessor {
	constructor() {
		super();
		this.samples = null;
		this.at = 0;
		this.goal = 0;
		this.rate = 0;
		this.wanted = 0;
		this.gain = 0;
		this.on = false;
		this.silent = 0;
		this.port.onmessage = ({ data }) => {
			if (data.samples) {
				this.samples = data.samples;

				return;
			}

			if (data.patch) {
				this.samples?.set(data.patch, data.from);

				return;
			}

			if (Math.abs(data.at - this.at) > 12000) this.at = data.at;

			this.goal = data.at;
			this.wanted = data.rate;
			this.on = data.on;
			this.silent = 0;
		};
	}

	process(_, [[out]]) {
		const { samples } = this;

		if (!samples) return true;

		const held = HELD * sampleRate;
		const last = samples.length - 2;
		const scale = 48000 / sampleRate;

		for (let i = 0; i < out.length; i++) {
			this.silent++;
			this.goal += this.wanted * scale;
			this.rate += (this.wanted - this.rate) * 0.004;
			this.at += this.rate * scale + (this.goal - this.at) * 0.0006;

			const moving = Math.min(1, Math.abs(this.rate) * 5);
			const loud = this.on && this.silent < held ? moving : 0;

			this.gain += (loud - this.gain) * 0.002;

			const index = Math.floor(this.at);

			if (index < 0 || index > last) {
				out[i] = 0;
				continue;
			}

			const part = this.at - index;

			out[i] =
				(samples[index] * (1 - part) + samples[index + 1] * part) * this.gain;
		}

		return true;
	}
}

registerProcessor("needle", Needle);
