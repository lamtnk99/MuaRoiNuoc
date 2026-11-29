"""Check compiled constants: compiler success alone missed the hub-load error."""
import pytest

from ev3_control_web.spike import build_program
from tools.check_pybricks_mpy import check_pybricks_mpy

mpy_cross = pytest.importorskip("mpy_cross_v6")


def compile_mpy(source):
    result, binary = mpy_cross.mpy_cross_compile("spike.py", source, small_number_bits=31)
    assert result.returncode == 0, result.stderr.decode()
    return binary


@pytest.mark.parametrize("hub_id", range(9))
def test_every_hub_program_has_loadable_small_integer_constants(hub_id):
    check_pybricks_mpy(compile_mpy(build_program(hub_id, 65535, 247, "ABCDEF")))


@pytest.mark.parametrize("source", [
    # This was in a function shared by the master and every satellite file.
    "def unused_on_satellite():\n    return 0xffffffff\nprint('ready')\n",
    "value = (1 << 32) - 1\n",
    "value = ('scene', (4294967295,))\n",
])
def test_mpy_check_catches_long_ints_even_when_compilation_succeeds(source):
    with pytest.raises(OverflowError, match="long int not supported"):
        check_pybricks_mpy(compile_mpy(source))


def test_mpy_check_accepts_small_int_boundaries_and_nested_scene_values():
    source = "values = (-1073741824, 1073741823, ('motor', 'A', 120, -720), None, True, b'bytes')\n"
    check_pybricks_mpy(compile_mpy(source))
