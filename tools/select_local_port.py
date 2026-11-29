"""Find a free loopback port without stopping any other project's server."""
import socket
import sys


def find_port(start=8000, end=8020):
    for port in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            try:
                listener.bind(("127.0.0.1", port))
            except OSError:
                continue
            return port
    raise RuntimeError(f"No free local port in {start}-{end}")


if __name__ == "__main__":
    try:
        print(find_port())
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
