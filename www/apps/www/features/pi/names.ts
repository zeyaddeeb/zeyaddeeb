import { KIND, UNIT } from "./capture";
import { GUEST } from "./guest-data";
import { IMAGE_END, symbolAt } from "./program";

const RP1_WINDOW = 0x1f_0000_0000;
const RP1_BASE = 0x4000_0000;
const AON_GPIO = 0x10_7d51_7c00;
const SYSTEM_TIMER = 0x10_7c00_3000;
const DEBUG_UART = 0x10_7d00_1000;

const ALIASES = ["", "xor", "set", "clear"] as const;

const UART_REGISTERS = new Map<number, string>([
	[0x00, "DR"],
	[0x04, "RSR"],
	[0x18, "FR"],
	[0x20, "ILPR"],
	[0x24, "IBRD"],
	[0x28, "FBRD"],
	[0x2c, "LCRH"],
	[0x30, "CR"],
	[0x34, "IFLS"],
	[0x38, "IMSC"],
	[0x3c, "RIS"],
	[0x40, "MIS"],
	[0x44, "ICR"],
	[0x48, "DMACR"],
]);

const RIO_REGISTERS = new Map<number, string>([
	[0x0, "OUT"],
	[0x4, "OE"],
	[0x8, "NOSYNC_IN"],
	[0xc, "SYNC_IN"],
]);

const AON_REGISTERS = new Map<number, string>([
	[0x0, "ODEN"],
	[0x4, "DATA"],
	[0x8, "IODIR"],
]);

const TIMER_REGISTERS = new Map<number, string>([
	[0x0, "CS"],
	[0x4, "CLO"],
	[0x8, "CHI"],
]);

export const FUNCTIONS: Record<number, string> = {
	4: "UART0",
	5: "SYS_RIO",
	31: "NULL",
};

export interface Place {
	block: string;
	register: string;
	alias: string;
	pin: number | null;
}

const hex = (n: number, width = 0) =>
	`0x${n.toString(16).padStart(width, "0")}`;

function rp1(offset: number): Place {
	const block = offset & 0xff_0000;
	const inside = offset & 0xffff;
	const alias = ALIASES[(inside >> 12) & 3];
	const local = inside & 0xfff;

	if (block === 0x0d_0000) {
		const pin = local >> 3;
		const register = local & 4 ? "CTRL" : "STATUS";

		return {
			block: "IO_BANK0",
			register: `GPIO${pin}_${register}`,
			alias,
			pin,
		};
	}

	if (block === 0x0f_0000) {
		if (local === 0)
			return {
				block: "PADS_BANK0",
				register: "VOLTAGE_SELECT",
				alias,
				pin: null,
			};

		const pin = (local - 4) >> 2;

		return { block: "PADS_BANK0", register: `GPIO${pin}`, alias, pin };
	}

	if (block === 0x0e_0000)
		return {
			block: "SYS_RIO0",
			register: RIO_REGISTERS.get(local) ?? hex(local),
			alias,
			pin: null,
		};

	if (block === 0x03_0000)
		return {
			block: "UART0",
			register: UART_REGISTERS.get(inside) ?? hex(inside),
			alias: "",
			pin: null,
		};

	return {
		block: "RP1",
		register: hex(RP1_BASE + offset, 8),
		alias: "",
		pin: null,
	};
}

export function describe(addr: number, unit: number): Place {
	if (unit >= UNIT.rp1Io && unit <= UNIT.rp1Other)
		return rp1(addr - RP1_WINDOW);

	if (unit === UNIT.aonGpio)
		return {
			block: "AON_GPIO",
			register: AON_REGISTERS.get(addr - AON_GPIO) ?? hex(addr - AON_GPIO),
			alias: "",
			pin: null,
		};

	if (unit === UNIT.systemTimer)
		return {
			block: "SYSTEM_TIMER",
			register:
				TIMER_REGISTERS.get(addr - SYSTEM_TIMER) ?? hex(addr - SYSTEM_TIMER),
			alias: "",
			pin: null,
		};

	if (unit === UNIT.debugUart)
		return {
			block: "UART10",
			register: UART_REGISTERS.get(addr - DEBUG_UART) ?? hex(addr - DEBUG_UART),
			alias: "",
			pin: null,
		};

	if (unit === UNIT.dram) {
		const symbol = addr < IMAGE_END ? symbolAt(addr) : null;
		const inCode = addr < (GUEST.code.at(-1)?.pc ?? 0) + 4;
		const where =
			inCode && symbol ? symbol.name : addr < IMAGE_END ? "rodata" : "DRAM";

		return { block: "DRAM", register: where, alias: "", pin: null };
	}

	return { block: "unmapped", register: hex(addr), alias: "", pin: null };
}

export function short(place: Place) {
	const alias = place.alias ? ` ${place.alias}` : "";

	return `${place.register}${alias}`;
}

const printable = (byte: number) => {
	if (byte === 0x0d) return "\\r";
	if (byte === 0x0a) return "\\n";
	if (byte >= 0x20 && byte < 0x7f) return String.fromCharCode(byte);
	return hex(byte, 2);
};

export const character = printable;

function bits(value: number) {
	const set: number[] = [];

	for (let i = 0; i < 32; i++) if ((value >>> i) & 1) set.push(i);

	return set;
}

export function meaning(place: Place, value: number, kind: number) {
	if (place.block === "UART0" || place.block === "UART10") {
		if (place.register === "DR" && kind !== KIND.read)
			return `“${printable(value & 0xff)}”`;
		if (place.register === "FR")
			return value & 0x20 ? "FIFO full" : "room in FIFO";
	}

	if (place.register.endsWith("_CTRL")) {
		const select = value & 0x1f;

		return `function ${select}${FUNCTIONS[select] ? ` ${FUNCTIONS[select]}` : ""}`;
	}

	if (place.block === "SYS_RIO0" || place.block === "AON_GPIO") {
		const set = bits(value);

		if (set.length === 1)
			return place.block === "AON_GPIO" ? `bit ${set[0]}` : `GPIO${set[0]}`;
	}

	if (place.block === "PADS_BANK0" && place.alias) {
		const names: string[] = [];

		if (value & 0x80) names.push("output disable");
		if (value & 0x40) names.push("input enable");
		if (names.length > 0) return names.join(", ");
	}

	if (
		place.block === "DRAM" &&
		kind === KIND.read &&
		place.register === "rodata"
	)
		return `“${printable(value & 0xff)}”`;

	return "";
}

export { hex };
