"""Render and measure two independent E12 Cornell diagnostic sample streams."""

import argparse
import hashlib
import json
from pathlib import Path
import platform
import subprocess

from audit_cornell import ROI, SIZE, mean_roi, read, rms

SOURCE = Path(__file__).with_name("cornell-reference.cpp")
ROOM_SOURCE = SOURCE.with_name("cornell-room.inc")
FLAGS = ("-std=c++20", "-O3", "-ffp-contract=off")


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate(seeds, budget):
    if len(seeds) != 2 or len(set(seeds)) != 2 or not all(0 <= s < (1 << 31) for s in seeds):
        raise ValueError("Choose two distinct seeds in [0, 2^31)")
    if not 256 < budget <= 4096:
        raise ValueError("Choose a final sample budget in [257, 4096]")


def measure(out, seeds, budget):
    validate(seeds, budget)
    fulls, directs, pilot, receipts = [], [], [], []
    for seed in seeds:
        directory = out / f"seed-{seed}"
        full = directory / f"cornell-{budget}spp.pfm"
        direct = directory / f"cornell-direct-{budget}spp.pfm"
        pilot_path = directory / "cornell-256spp.pfm"
        fulls.append(read(full))
        directs.append(read(direct))
        pilot.append(read(pilot_path))
        receipts.append({
            "seed": seed,
            "linearImageSha256": {path.name: sha256(path) for path in (full, direct, pilot_path)},
        })
    for name in receipts[0]["linearImageSha256"]:
        if receipts[0]["linearImageSha256"][name] == receipts[1]["linearImageSha256"][name]:
            raise ValueError(f"Different seeds produced identical evidence: {name}")
    regions = {}
    for c, (name, xy) in enumerate(ROI.items()):
        samples = []
        for f, d in zip(fulls, directs):
            direct = mean_roi(d, xy)
            if min(direct) < 0.025 or max(direct) - min(direct) > 1e-5:
                raise ValueError(f"Direct-only neutral-region control failed: {name}")
            full = mean_roi(f, xy)
            bounce = [a - b for a, b in zip(full, direct)]
            samples.append({"fullLinearRgb": full, "directLinearRgb": direct,
                            "bounceLinearRgb": bounce, "signedColorMargin": bounce[c] - bounce[1 - c]})
        margins = [s["signedColorMargin"] for s in samples]
        regions[name] = {
            "centerFromTopLeft": xy,
            "width": 5,
            "pairs": samples,
            "absRgbMeanDifference": [abs(a - b) for a, b in
                                     zip(samples[0]["fullLinearRgb"], samples[1]["fullLinearRgb"])],
            "absColorMarginDifference": abs(margins[0] - margins[1]),
            "positiveColorMarginInBoth": min(margins) > 0,
        }
    return {
        "scope": "CPU diagnostic prototype, not runtime, scene freeze, or acceptance",
        "size": [SIZE, SIZE],
        "finalSpp": budget,
        "replicates": receipts,
        "independentLinearRgbRms": {
            "fullAt256Spp": rms(*pilot),
            "fullAtFinalSpp": rms(*fulls),
            "directAtFinalSpp": rms(*directs),
        },
        "rois": regions,
    }


def run(out, seeds, budget, cxx):
    validate(seeds, budget)
    out.mkdir()
    source = out / SOURCE.name
    # Compile only the exact inputs retained alongside the receipt.
    inputs = (SOURCE, ROOM_SOURCE)
    for item in inputs:
        (out / item.name).write_bytes(item.read_bytes())
    executable = out / "cornell-reference"
    subprocess.run([cxx, *FLAGS, source.name, "-o", executable.name], cwd=out, check=True)
    for seed in seeds:
        subprocess.run([str(executable.resolve()), f"seed-{seed}", str(seed), str(budget)], cwd=out, check=True)
    evidence = measure(out, seeds, budget)
    evidence["renderer"] = {
        "sourceSha256": sha256(source),
        "sourceInputsSha256": {item.name: sha256(out / item.name) for item in inputs},
        "executableSha256": sha256(executable),
        "compiler": subprocess.check_output([cxx, "--version"], text=True).splitlines()[0],
        "compilerFlags": FLAGS,
        "hostArchitecture": platform.machine(),
    }
    with (out / "replicates.json").open("x", encoding="utf-8") as target:
        json.dump(evidence, target, indent=2, allow_nan=False)
        target.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seeds", nargs=2, type=int, default=(20261127, 20261129))
    parser.add_argument("--spp", type=int, default=1024)
    parser.add_argument("--cxx", default="c++")
    args = parser.parse_args()
    try:
        run(args.output.resolve(), args.seeds, args.spp, args.cxx)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"cornell-replicates: {error}\n")


if __name__ == "__main__":
    main()
