"""Reduce B4 host traffic and add radio measurements, preserving choreography."""
import argparse
import ast
from pathlib import Path


def prepare_master(source):
    helper = Path(__file__).with_name("vinfinity_wireless_profile.py").read_text(encoding="utf-8")
    changes = [
        ('"vinfinity-b4-web-compact-ping"', '"vinfinity-b4-web-wireless-1"'),
        ('async def read_master_input(', helper + '\n\nasync def read_master_input('),
        ('    last_credit = -400\n', '    last_credit = -800\n    pong_credit = False\n'),
        ('            host_output = HostOutput()\n', '            host_output = HostOutput()\n            pong_credit = False\n'),
        ('                            hello_count = input_count\n',
         '                            hello_count = input_count\n                            pong_credit = message.get("pongCredit") == 1\n'),
        ('now - last_status >= 1000', 'now - last_status >= 2000'),
        ('        if attached:\n            # A lost INPUT',
         '        if attached:\n            combined = shape_wireless_outputs(outputs, input_count, now, radio, coordinator, pong_credit) and not line\n            if combined:\n                last_credit = now\n            # A lost INPUT'),
        ('if consumed or (coordinator.web_connected and input_count and now - last_credit >= 400):',
         'if not combined and (consumed or (coordinator.web_connected and input_count and now - last_credit >= 800)):'),
        ('                    message["compactPing"] = 1\n',
         '                    message["compactPing"] = 1\n                    message["pongCredit"] = 1 if pong_credit else 0\n                    message["heartbeatMs"] = 800\n'),
    ]
    for old, new in changes:
        if source.count(old) != 1:
            raise ValueError("Unexpected COMPACT_PING structure: " + old)
        source = source.replace(old, new, 1)
    ast.parse(source)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("master", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    output = prepare_master(args.master.read_text(encoding="utf-8-sig"))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(output, encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    main()
