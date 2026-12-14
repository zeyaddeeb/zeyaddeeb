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
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
from PIL import Image
from scipy.ndimage import (
    gaussian_filter,
    gaussian_filter1d,
    map_coordinates,
    uniform_filter1d,
)
from scipy.optimize import minimize
from scipy.signal import lfilter

SURVEY = (
    "https://alasky.cds.unistra.fr/hips-image-services/hips2fits"
    "?hips=CDS/P/DSS2/blue&width=1500&height=1500&fov=2.0&projection=TAN"
    "&coordsys=icrs&ra=10.6847&dec=41.269&format=jpg"
)
COPY = (
    "https://science.nasa.gov/wp-content/uploads/2024/03/"
    "solar-location-map-30992503150-o.gif"
)
AGENT = "audio-research-script/1.0"
PULSARS = (
    342.57,
    14.11,
    313.87,
    302.05,
    241.90,
    228.91,
    263.55,
    196.96,
    184.56,
    183.86,
    145.00,
    98.38,
    68.10,
    47.38,
)
ANDROMEDA = 121.17

ROW_WIDTH = 0.00229
PHOTO = (-228, -50, 62, 198)
HUB, SHEET, REACH = (128.5, 95.5), (28, 372, 44, 434), (14, 230)

HERE = Path(__file__).parent.parent
GROOVE = HERE / "public/no-sleeve/groove.flac"
BANDS = HERE / "features/sleeve/groove-data.ts"
DATA = HERE / "features/sleeve/sky-data.ts"
CACHE = Path(
    sys.argv[1]
    if len(sys.argv) > 1
    else Path(tempfile.gettempdir()) / "no-sleeve"
)

type Picture = np.ndarray


def picture(url: str, name: str) -> Picture:
    path = CACHE / name

    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(url, headers={"User-Agent": AGENT})

        with urllib.request.urlopen(request) as reply:
            path.write_bytes(reply.read())

    return np.asarray(Image.open(path).convert("L"), float)


def second_picture():
    text = BANDS.read_text()
    anchors = [float(v) for v in re.findall(r"anchor: ([\d.]+)", text)]
    folds = [float(v) for v in re.findall(r"fold: ([\d.]+)", text)]
    tau = float(re.search(r"TAU = ([\d.]+)", text)[1])
    hold = float(re.search(r"LEAK = ([\d.]+)", text)[1])
    raw, rate = sf.read(GROOVE, dtype="float64")
    leak = np.exp(-1 / (hold * rate))
    clean = raw + lfilter([1 / (tau * rate)], [1, -leak], raw)

    def at(row, sample):
        place = anchors[2] + np.floor(row) * folds[2] + sample

        return -np.interp(place, np.arange(len(clean)), clean)

    return at, folds[2]


def band(picture: Picture, fine: float, wide: float) -> Picture:
    return gaussian_filter(picture, fine) - gaussian_filter(picture, wide)


def galaxy(at, fold: float, sky: Picture) -> dict[str, float]:
    left, right, top, bottom = PHOTO
    width = 214
    tall = (bottom - top) / fold / ((right - left) * ROW_WIDTH)
    height = round(width * tall)
    down, across = np.mgrid[0:height, 0:width].astype(float)
    photo = at(
        left + (right - left) * across / width,
        top + (bottom - top) * down / height,
    )
    x, y = across - (width - 1) / 2, down - (height - 1) / 2
    middle = (slice(6, -6), slice(6, -6))
    skies = [band(sky, 6, 60), band(sky, 3, 14)]
    photos = [band(photo, 2.5, 25)[middle], band(photo, 1.2, 6)[middle]]

    def score(level: int, place, side: int) -> float:
        turn, wide, high, skew, east, north = place
        u, v = x * wide * side, y * high + x * skew
        cos, sin = np.cos(turn), np.sin(turn)
        seen = map_coordinates(
            skies[level],
            [north + sin * u + cos * v, east + cos * u - sin * v],
            order=1,
            mode="nearest",
        )[middle]

        return float(np.corrcoef(seen.ravel(), photos[level].ravel())[0, 1])

    def settle(level: int, place, size, side: int):
        result = minimize(
            lambda move: -score(level, place + move * size, side),
            np.zeros(6),
            method="Nelder-Mead",
            options={"maxiter": 800},
        )

        return place + result.x * size

    def best(side: int) -> float:
        starts = [
            np.array((np.radians(turn), size, size, 0, east, north))
            for turn in range(0, 360, 5)
            for size in (2.4, 2.8, 3.2, 3.6)
            for east in range(630, 871, 60)
            for north in range(630, 871, 60)
        ]
        starts.sort(key=lambda place: -score(0, place, side))
        step = np.array([0.04, 0.1, 0.1, 0.1, 12, 12])
        found = []

        for start in starts[:14]:
            place = start

            for level, size in ((0, step), (1, step / 3)):
                place = settle(level, place, size, side)

            found.append(score(1, place, side))

        return max(found)

    return {"straight": round(best(1), 2), "mirrored": round(best(-1), 2)}


def pulsars(copy: Picture) -> dict[str, float]:
    turns = np.arange(0, 360, 0.25)
    reach = np.arange(*REACH)
    across = HUB[0] + np.cos(np.radians(turns))[:, None] * reach
    down = HUB[1] + np.sin(np.radians(turns))[:, None] * reach
    left, right, top, bottom = SHEET
    inside = (across > left) & (across < right)
    inside &= (down > top) & (down < bottom)
    light = map_coordinates(copy, [down, across], order=1, mode="nearest")
    dark = uniform_filter1d(light, 60, axis=0, mode="wrap") - light
    ink = np.where(inside, dark, 0).sum(1) / np.maximum(inside.sum(1), 1)
    ink = gaussian_filter1d(ink, 4, mode="wrap")
    ink = (ink - ink.mean()) / ink.std()

    def score(side: int):
        aims = (turns[:, None] + side * np.array(PULSARS)) % 360
        fits = np.interp(aims, turns, ink, period=360).mean(1)

        return float(fits.max()), float(turns[fits.argmax()])

    straight, mirrored = score(-1), score(1)
    beam = (mirrored[1] + ANDROMEDA) % 360
    near = np.abs((turns - beam + 180) % 360 - 180) < 5
    drawn = turns[near][ink[near].argmax()]

    return {
        "straight": round(straight[0], 2),
        "mirrored": round(mirrored[0], 2),
        "beamOff": round(abs(float((drawn - beam + 180) % 360 - 180)), 1),
    }


def main() -> None:
    at, fold = second_picture()
    known = {
        "galaxy": galaxy(at, fold, picture(SURVEY, "survey.jpg")),
        "pulsars": pulsars(picture(COPY, "copy.gif")),
    }
    DATA.write_text(f"export const BACKWARD = {json.dumps(known)};\n")
    print(json.dumps(known, indent=2))


if __name__ == "__main__":
    main()
