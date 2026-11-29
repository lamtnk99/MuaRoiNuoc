"""Check MPY-v6 constants against the 32-bit Pybricks no-long-int build.

mpy-cross can successfully compile a module the hub cannot load. Its object
table is loaded even for functions that will never execute on a satellite.
Layout: MicroPython v1.19.1 tools/mpy-tool.py, read_mpy/read_obj (MPY v6).
"""
from io import BytesIO

SMALL_INT_MIN = -1073741824
SMALL_INT_MAX = 1073741823


def check_pybricks_mpy(data: bytes) -> None:
    reader = BytesIO(data)

    def take(size):
        chunk = reader.read(size)
        if len(chunk) != size:
            raise ValueError("Truncated MPY object table")
        return chunk

    def uint():
        value = 0
        for _ in range(5):
            byte = take(1)[0]
            value = (value << 7) | (byte & 127)
            if not byte & 128:
                return value
        raise ValueError("Invalid MPY variable-length integer")

    def constant():
        kind = take(1)[0]
        if kind <= 4:  # function table, None, False, True, Ellipsis
            return
        if kind == 10:  # tuple: nested objects are loaded too
            for _ in range(uint()):
                constant()
            return
        if kind not in (5, 6, 7, 8, 9):
            raise ValueError("Unknown MPY constant type")
        value = take(uint())
        if kind in (5, 6):  # str and bytes include a null terminator
            if take(1) != b"\x00":
                raise ValueError("Invalid MPY string terminator")
        elif kind == 7:
            integer = int(value)
            if not SMALL_INT_MIN <= integer <= SMALL_INT_MAX:
                raise OverflowError("long int not supported in this build: MPY constant " + str(integer))

    header = take(4)
    if header[:2] != b"M\x06" or header[2] != 0 or header[3] > 31:
        raise ValueError("Expected MPY v6 bytecode for a 31-bit signed small-int target")
    qstrings, objects = uint(), uint()
    for _ in range(qstrings):
        size = uint()
        if not size & 1:  # even: a dynamic qstr; odd: a static qstr index
            take(size >> 1)
            if take(1) != b"\x00":
                raise ValueError("Invalid MPY qstr terminator")
    for _ in range(objects):
        constant()
