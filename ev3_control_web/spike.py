"""Build self-contained Pybricks programs from the tested coordination core."""
from pathlib import Path

SOURCE_DIR = Path(__file__).resolve().parent / "pybricks"


def build_program(hub_id: int = 0, team: int = 2026, channel: int = 40, ports: str = "") -> str:
    if not 0 <= hub_id <= 8 or not 1 <= team <= 65535 or not 0 <= channel <= 247:
        raise ValueError("ID, mã đội hoặc kênh không hợp lệ")
    if len(ports) > 6 or len(set(ports)) != len(ports) or any(port not in "ABCDEF" for port in ports):
        raise ValueError("Cổng motor phải là các chữ A–F, không lặp")
    header = (
        "# Hon Roi Nhan Hoa - Pybricks 4.0 stable / SPIKE Prime\n"
        "# Import this ONE file in Pybricks Code, run once to save, then disconnect.\n"
        "# Start satellites with the hub button. Connect web to master, then request READY.\n"
        f"HUB_ID = {hub_id}\nTEAM_ID = {team}\nRADIO_CHANNEL = {channel}\nMOTOR_PORTS = {tuple(ports)!r}\n\n"
    )
    return header + (SOURCE_DIR / "core.py").read_text(encoding="utf-8") + "\n\n" + (SOURCE_DIR / "runtime.py").read_text(encoding="utf-8")
