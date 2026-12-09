"""Add negotiated single-packet PING to the reviewed CREDIT_FIX master.

Only the host parser and READY capabilities change. Motion and radio code
are copied verbatim from the supplied master, which must be CREDIT_FIX.
"""
import argparse
import ast
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def prepare_master(source):
    if '"vinfinity-b4-web-credit-fix"' not in source:
        raise ValueError("Expected the reviewed vinfinity-b4-web-credit-fix master")
    runtime = (ROOT / "ev3_control_web/pybricks/runtime.py").read_text(encoding="utf-8")
    helper = next(node for node in ast.parse(runtime).body
                  if isinstance(node, ast.FunctionDef) and node.name == "parse_host_line")
    parser = ast.get_source_segment(runtime, helper)
    changes = [
        ('"vinfinity-b4-web-credit-fix"', '"vinfinity-b4-web-compact-ping"'),
        ('message = json.loads(str(line, "utf-8"))', 'message = parse_host_line(line)'),
        ('message["stdinFlow"] = 1', 'message["stdinFlow"] = 1\n                    message["compactPing"] = 1'),
        ('async def read_master_input(', parser + '\n\n\nasync def read_master_input('),
    ]
    for old, new in changes:
        if source.count(old) != 1:
            raise ValueError("Unexpected master structure: " + old)
        source = source.replace(old, new, 1)
    ast.parse(source)
    return source


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("master", type=Path)
    args.add_argument("output", type=Path)
    options = args.parse_args()
    output = prepare_master(options.master.read_text(encoding="utf-8-sig"))
    options.output.parent.mkdir(parents=True, exist_ok=True)
    options.output.write_text(output, encoding="utf-8")
    print(options.output)


if __name__ == "__main__":
    main()
