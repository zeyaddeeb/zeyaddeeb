# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = [
#     "numpy>=2,<3",
#     "pillow>=11",
#     "scipy>=1.15",
#     "soundfile>=0.13",
# ]
# ///
import json
import subprocess
import sys
import tempfile
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import soundfile as sf
from PIL import Image
from scipy.ndimage import map_coordinates
from scipy.signal import decimate, lfilter, resample_poly

TRANSFER = (
    "https://archive.org/download/voyager_images_384khz/"
    "voyager_images_384khz.flac"
)
GREETING = (
    "https://upload.wikimedia.org/wikipedia/commons/6/6f/"
    "Voyager_Golden_Record_greeting_in_English.ogg"
)
ANDROMEDA = (
    "https://upload.wikimedia.org/wikipedia/commons/9/98/"
    "Andromeda_Galaxy_%28with_h-alpha%29.jpg"
)
AGENT = "audio-research-script/1.0"

FINE, RATE = 96_000, 48_000
PAIR = 1598.5
BEEP_HZ, BEEP_FLOOR, BEEP_STEPS = 1951.0, 0.22, 30
TAU, LEAK = 0.0015, 0.02
SIDES = ("one", "two")
PICTURES, CENTER, TOP = 6, 265, 30
FROM_S, SILENCE_S, VOICE_PEAK = 3.4, 0.5, 0.28
BEFORE, AFTER = 12, 45
SKY_SIZE, SKY_STEP, SKY_TURN = (720, 480), 1.78, 70.45
SKY_CENTER, SKY_FLOOR, SKY_GAMMA = (1525.4, 996.4), 22, 0.8

HERE = Path(__file__).parent.parent
GROOVE = HERE / "public/no-sleeve/groove.flac"
SKY = HERE / "public/no-sleeve/sky.webp"
STOPS = HERE / "public/no-sleeve/stops.json"
DATA = HERE / "features/sleeve/groove-data.ts"
CACHE = Path(
    sys.argv[1]
    if len(sys.argv) > 1
    else Path(tempfile.gettempdir()) / "no-sleeve"
)

type Track = np.ndarray


@dataclass
class Frame:
    beep: float
    end: float
    period: float
    origin: float
    stop: "Stop | None"


@dataclass
class Stop:
    last: float
    period: float
    before: float
    after: float


@dataclass
class Band:
    kind: str
    start: int
    end: int
    anchor: float
    fold: float
    low: float
    high: float


def fetch(url: str, name: str) -> Path:
    path = CACHE / name

    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(url, headers={"User-Agent": AGENT})

        with urllib.request.urlopen(request) as reply, path.open("wb") as out:
            while block := reply.read(1 << 20):
                out.write(block)

    return path


def sides() -> Track:
    saved = CACHE / "sides.npy"

    if saved.exists():
        return np.load(saved)

    audio, _ = sf.read(fetch(TRANSFER, "transfer.flac"), dtype="float32")
    halves = [
        decimate(audio[:, side], 4, ftype="fir").astype(np.float32)
        for side in (0, 1)
    ]
    np.save(saved, np.stack(halves))

    return np.stack(halves)


def wrap(phase):
    return (phase + 0.5) % 1 - 0.5


def between(ticks: Track, start: float, end: float) -> Track:
    return ticks[np.searchsorted(ticks, start) : np.searchsorted(ticks, end)]


def crossing(x: Track, tick: int, base: float) -> float:
    half = 0.5 * (base + x[tick + 6 : tick + 12].mean())
    at = tick - 8

    while x[at] < half and at < tick + 8:
        at += 1

    return at - 1 + (half - x[at - 1]) / (x[at] - x[at - 1] + 1e-12)


def ticks_of(x: Track) -> Track:
    rise = np.zeros(len(x), dtype=np.float32)
    rise[3:-3] = x[6:] - x[:-6]
    middle = rise[1:-1]
    peaks = (middle > 0.07) & (middle >= rise[:-2]) & (middle > rise[2:])
    kept: list[int] = []

    for tick in np.flatnonzero(peaks) + 1:
        if kept and tick - kept[-1] < 12:
            if rise[tick] > rise[kept[-1]]:
                kept[-1] = tick
        else:
            kept.append(int(tick))

    found = []

    for tick in kept:
        if tick < 20 or tick + 60 >= len(x):
            continue

        lead = x[tick - 14 : tick - 6]
        base = lead.mean()
        body = x[tick + 6 : tick + 34].mean() - base
        tail = x[tick + 44 : tick + 56].mean() - base

        if body > 0.04 and tail < 0.4 * body and np.ptp(lead) < 0.06:
            found.append(crossing(x, tick, base))

    return np.array(found)


def beeps_of(x: Track) -> list[tuple[float, float]]:
    size, hop = FINE // 50, FINE // 400
    window = np.hanning(size)
    tone = np.exp(-2j * np.pi * BEEP_HZ * np.arange(size) / FINE) * window
    count = (len(x) - size) // hop
    purity = np.empty(count)

    for i in range(count):
        part = x[i * hop : i * hop + size]
        part = part - part.mean()
        power = (part * part).sum() * (window * window).sum()
        purity[i] = 2 * np.abs((part * tone).sum()) ** 2 / (power + 1e-9)

    smooth = np.convolve(purity, np.ones(5) / 5, "same") > BEEP_FLOOR
    edges = np.flatnonzero(np.diff(np.concatenate([[0], smooth, [0]])))

    return [
        (start * hop + size // 2, end * hop + size // 2)
        for start, end in edges.reshape(-1, 2)
        if end - start >= BEEP_STEPS
    ]


def period_at(ticks: Track, at: float) -> float:
    steps = np.diff(between(ticks, at - 4 * FINE, at + 4 * FINE))
    steps = steps[np.abs(steps - PAIR) < 6]

    return float(np.clip(steps, *np.percentile(steps, [10, 90])).mean())


def settled(phases: Track) -> float:
    grid = np.arange(0, 1, 0.005)
    misses = np.abs(wrap(phases[None, :] - grid[:, None]))
    best = grid[int(np.argmin(np.minimum(misses, 0.03).sum(1)))]
    close = wrap(phases - best)
    close = close[np.abs(close) < 0.02]

    return float((best + (np.median(close) if len(close) else 0)) % 1)


def stop_before(ticks: Track, beep: float) -> Stop | None:
    period = period_at(ticks, beep)
    near = between(ticks, beep - 1.6 * FINE, beep - 0.005 * FINE)
    phase = near / period % 1
    best: tuple[float, Stop] | None = None

    for k in range(6, len(near) - 8):
        split = near[k]

        if beep - split < 0.15 * FINE:
            break

        rest = 0.2 if beep - split > 0.45 * FINE else 0.1
        older = phase[(near > split - 0.35 * FINE) & (near <= split)]
        newer = phase[near > split + rest * FINE]

        if len(older) < 5 or len(newer) < 5:
            continue

        before, after = settled(older), settled(newer)

        if abs(wrap(before - after)) < 0.01:
            continue

        left = np.minimum(np.abs(wrap(phase[near <= split] - before)), 0.05)
        right = np.minimum(np.abs(wrap(phase[near > split] - after)), 0.05)
        miss = float(left[-40:].sum() + right.sum())

        if best is None or miss < best[0]:
            best = (miss, Stop(float(split), period, before, after))

    return best[1] if best else None


def frames_of(x: Track, ticks: Track) -> list[Frame]:
    frames = []

    for beep, end in beeps_of(x):
        period = period_at(ticks, end + 2 * FINE)
        phase = settled(between(ticks, beep - 0.1 * FINE, beep) / period % 1)
        origin = (np.ceil(end / period - phase) + phase) * period
        stop = stop_before(ticks, beep)
        frames.append(Frame(beep, end, period, origin, stop))

    return frames


def unshade(x: Track) -> Track:
    leak = float(np.exp(-1 / (LEAK * RATE)))

    return x + lfilter([1 / (TAU * RATE)], [1, -leak], x)


def picture_band(frame: Frame, following: Frame, clean: Track, cut: int):
    fold = frame.period / 2 * RATE / FINE
    anchor = frame.origin * RATE / FINE + CENTER * fold + TOP - cut
    start = int(frame.stop.last * RATE / FINE) - cut
    end = int(following.stop.last * RATE / FINE) - cut
    rows = clean[int(anchor - 250 * fold) : int(anchor + 250 * fold)]
    count = len(rows) // round(fold)
    at = np.arange(count)[:, None] * fold + np.arange(330)[None, :]
    inside = np.interp(at.ravel(), np.arange(len(rows)), rows)
    low, high = np.percentile(inside, [1, 99])

    return Band("picture", start, end, anchor, fold, float(low), float(high))


def level_band(kind: str, start: int, end: int, fold: float, clean: Track):
    low, high = np.percentile(clean[start:end], [1, 99])
    anchor = (start + end) / 2

    return Band(kind, start, end, anchor, fold, float(low), float(high))


def voice() -> Track:
    audio, rate = sf.read(
        fetch(GREETING, "greeting.ogg"), dtype="float32", always_2d=True
    )
    mono = resample_poly(audio.mean(1), RATE, rate).astype(np.float32)

    return mono * VOICE_PEAK / np.abs(mono).max()


def pitch_of(x: Track) -> float:
    part = x - x.mean()
    spectrum = np.abs(np.fft.rfft(part, 2 * len(part))) ** 2
    likeness = np.fft.irfft(spectrum)[: RATE // 60]
    first = RATE // 500

    return float(first + np.argmax(likeness[first:]))


def groove(side: Track, frames: list[Frame]) -> tuple[Track, list[Band]]:
    cut = int(FROM_S * RATE)
    until = int(frames[PICTURES].stop.last * RATE / FINE)
    half = decimate(side, FINE // RATE, ftype="fir").astype(np.float32)
    pictures = half[cut:until]
    quiet = np.zeros(int(SILENCE_S * RATE), dtype=np.float32)
    spoken = voice()
    whole = np.concatenate([pictures, quiet, spoken])
    clean = unshade(whole)
    first = int(frames[0].stop.last * RATE / FINE) - cut
    tone = first - int(4.3 * RATE)
    heard = len(pictures) + len(quiet)
    bands = [
        level_band("tone", tone, first, RATE / 1195, clean),
        *(
            picture_band(frames[i], frames[i + 1], clean, cut)
            for i in range(PICTURES)
        ),
        level_band("voice", heard, len(whole), pitch_of(spoken), clean),
    ]

    return whole, bands


def sky() -> Image.Image:
    photo = Image.open(fetch(ANDROMEDA, "andromeda.jpg")).convert("L")
    width, height = SKY_SIZE
    down, across = np.mgrid[0:height, 0:width].astype(float)
    across = (across - (width - 1) / 2) * SKY_STEP
    down = (down - (height - 1) / 2) * SKY_STEP
    turn = np.radians(SKY_TURN)
    x = SKY_CENTER[0] + np.cos(turn) * across - np.sin(turn) * down
    y = SKY_CENTER[1] + np.sin(turn) * across + np.cos(turn) * down
    light = map_coordinates(np.asarray(photo, float), [y, x], order=1)
    light = np.clip((light - SKY_FLOOR) / (250 - SKY_FLOOR), 0, 1)

    return Image.fromarray((light**SKY_GAMMA * 255).astype(np.uint8))


def offsets(ticks: Track, stop: Stop, phase: float, loose: float):
    row: list[int | None] = []
    line = (np.floor(stop.last / stop.period - phase) + phase) * stop.period

    for k in range(-BEFORE, AFTER):
        at = line + k * stop.period
        near = between(ticks, at - 0.5 * stop.period, at + 0.5 * stop.period)
        near = near[np.abs(near - at) < loose * stop.period]

        if len(near) == 0:
            row.append(None)
            continue

        off = near[np.argmin(np.abs(near - at))] - at
        row.append(round(float(off / FINE * 1e6)))

    return row


def own_line(ticks: Track, stop: Stop) -> list[int | None]:
    jump = wrap(stop.after - stop.before)
    older = offsets(ticks, stop, stop.before, 0.03)
    newer = offsets(ticks, stop, (stop.before + jump) % 1, 0.09)
    moved = round(jump * stop.period / FINE * 1e6)

    return [
        a if k < 1 else (b + moved if b is not None else None)
        for k, (a, b) in enumerate(
            zip(older, newer, strict=True), start=-BEFORE
        )
    ]


def other_line(ticks: Track, stop: Stop) -> list[int | None]:
    span = between(ticks, stop.last - 0.25 * FINE, stop.last + 0.35 * FINE)

    if len(span) < 12:
        return [None] * (BEFORE + AFTER)

    return offsets(ticks, stop, settled(span / stop.period % 1), 0.03)


def stops_of(ticks: list[Track], frames: list[list[Frame]]) -> list[dict]:
    found = []

    for side in (0, 1):
        for index, frame in enumerate(frames[side]):
            stop = frame.stop

            if stop is None:
                continue

            found.append(
                {
                    "side": SIDES[side],
                    "frame": index + 1,
                    "wait": round((frame.beep - stop.last) / FINE, 3),
                    "own": own_line(ticks[side], stop),
                    "other": other_line(ticks[1 - side], stop),
                }
            )

    return found


def moved(stop: dict) -> tuple[float, float] | None:
    before = [v for v in stop["other"][: BEFORE + 1] if v is not None]
    after = [v for v in stop["other"][BEFORE + 1 :] if v is not None]
    own = [v for v in stop["own"][-15:] if v is not None]

    if len(before) < 8 or len(after) < 30 or not own:
        return None

    other = abs(float(np.median(after) - np.median(before)))

    return abs(float(np.median(own))), other


def facts(stops: list[dict], frames: list[list[Frame]]) -> dict:
    pairs = [pair for stop in stops if (pair := moved(stop))]
    waits = np.array([stop["wait"] for stop in stops])
    periods = [np.array([f.period for f in side]) for side in frames]
    grid = np.arange(40, 455, 5)
    drift = [
        np.interp(grid, [f.end / FINE for f in side], period)
        for side, period in zip(frames, periods, strict=True)
    ]

    return {
        "frames": sum(len(side) for side in frames),
        "stops": len(stops),
        "compared": len(pairs),
        "ownMs": round(float(np.median([p[0] for p in pairs])) / 1000, 1),
        "otherMs": round(float(np.median([p[1] for p in pairs])) / 1000, 3),
        "waitMean": round(float(waits.mean()), 2),
        "waitSpread": round(float(waits.std(ddof=1)), 3),
        "waitMin": round(float(waits.min()), 2),
        "waitMax": round(float(waits.max()), 2),
        "driftPercent": round(
            float(np.mean([d.max() / d.min() - 1 for d in drift])) * 100, 2
        ),
        "driftMatch": round(float(np.corrcoef(*drift)[0, 1]), 2),
        "pairMs": round(
            float(np.mean([p.mean() for p in periods])) / FINE * 1000, 2
        ),
    }


def rounded(band: Band) -> dict:
    return {
        key: round(value, 4) if isinstance(value, float) else value
        for key, value in asdict(band).items()
    }


def typescript(whole: Track, bands: list[Band], known: dict) -> str:
    rows = json.dumps([rounded(band) for band in bands], indent="\t")

    return (
        'export type BandKind = "tone" | "picture" | "voice";\n\n'
        "export interface Band {\n"
        "\tkind: BandKind;\n"
        "\tstart: number;\n"
        "\tend: number;\n"
        "\tanchor: number;\n"
        "\tfold: number;\n"
        "\tlow: number;\n"
        "\thigh: number;\n"
        "}\n\n"
        f"export const RATE = {RATE};\n"
        f"export const LENGTH = {len(whole)};\n"
        f"export const TAU = {TAU};\n"
        f"export const LEAK = {LEAK};\n"
        f"export const TICKS_BEFORE = {BEFORE};\n\n"
        f"export const bands: Band[] = {rows};\n\n"
        f"export const FACTS = {json.dumps(known, indent=chr(9))};\n"
    )


def main() -> None:
    audio = sides()
    ticks = [ticks_of(side) for side in audio]
    frames = [
        frames_of(side, tick) for side, tick in zip(audio, ticks, strict=True)
    ]
    whole, bands = groove(audio[0], frames[0])
    stops = stops_of(ticks, frames)
    known = facts(stops, frames)
    GROOVE.parent.mkdir(parents=True, exist_ok=True)
    sf.write(GROOVE, whole, RATE, subtype="PCM_16")
    sky().save(SKY, quality=80, method=6)
    STOPS.write_text(json.dumps(stops, separators=(",", ":")) + "\n")
    DATA.write_text(typescript(whole, bands, known))
    size = subprocess.check_output(["du", "-k", GROOVE, STOPS, SKY], text=True)
    print(size, json.dumps(known, indent=2), sep="")


if __name__ == "__main__":
    main()
