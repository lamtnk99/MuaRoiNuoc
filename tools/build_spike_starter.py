"""Generate import-ready Pybricks files and a starter ZIP from current sources.

Use --check to also compile them with the official mpy-cross-v6 compiler.
"""
import argparse
import shutil
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ev3_control_web.spike import build_program
from tools.check_pybricks_mpy import check_pybricks_mpy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    directory = ROOT / "output" / "spike_prime_starter"
    directory.mkdir(parents=True, exist_ok=True)
    files = []
    for identity in (0, 1, 2):
        role = "master" if identity == 0 else "satellite"
        path = directory / f"spike_{role}_{identity}.py"
        source = build_program(identity)
        if args.check:
            from mpy_cross_v6 import mpy_cross_compile
            result, binary = mpy_cross_compile(path.name, source, small_number_bits=31)
            if result.returncode:
                print(result.stderr.decode("utf-8", errors="replace"))
                raise SystemExit(result.returncode)
            check_pybricks_mpy(binary)
            print(f"MPY + small-int OK: hub {identity}, {len(binary)} bytes")
        path.write_text(source, encoding="utf-8")
        files.append(path)
    guide = directory / "HUONG_DAN.md"
    shutil.copyfile(ROOT / "docs" / "spike-prime.md", guide)
    files.append(guide)
    note = directory / "README.txt"
    note.write_text(
        "SPIKE Prime / Pybricks 4.0 stable\n"
        "Team: 2026. Radio channel: 40. Hub IDs: 0, 1, 2.\n"
        "No motor ports enabled: these files safely demo lights/beeps only.\n"
        "For motor tests, use /spike to download a new file with the actual motor ports enabled.\n"
        "Import ONE file into the matching hub using Pybricks Code.\n"
        "Run once to save, then disconnect Pybricks Code. Start satellites with their hub buttons.\n"
        "Connect Bluetooth to hub 0 only; the master may be stopped.\n"
        "Then click Chay master / Nhan READY to start the selected slot and initialize control.\n"
        "Only test lights/beeps/motors after READY. For three hubs, enter expected IDs 1,2.\n"
        "Read HUONG_DAN.md for scene programming and troubleshooting.\n",
        encoding="utf-8",
    )
    files.append(note)
    archive = ROOT / "output" / "spike_prime_starter.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zip_file:
        for path in files:
            zip_file.write(path, arcname=f"spike_prime_starter/{path.name}")
    print(f"Starter generated: {archive}")


if __name__ == "__main__":
    main()
