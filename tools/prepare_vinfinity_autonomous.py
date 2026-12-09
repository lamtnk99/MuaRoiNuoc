"""Add opt-in web launch of a self-contained scene to the WIRELESS_1 master."""

import argparse
import ast
from pathlib import Path


def prepare_master(source):
    changes = [
        ("# Vinfinity B4 WEB + on-hub controls. Deploy this revision on both hubs.",
         "# Vinfinity B4 master with autonomous scene launch. Load on Hub 1 only."),
        ('"vinfinity-b4-web-wireless-1"', '"vinfinity-b4-web-autonomous-2"'),
        ('''    def host_input(self, now, partial):''', '''    def autonomous_running(self):
        return self.phase == GO and self.active is not None and self.active.get("autonomous", False)

    def host_input(self, now, partial):'''),
        ('''        if kind == "HELLO":
            expected = message.get("expected", [])''', '''        if self.active and self.active.get("autonomous"):
            if kind == "HELLO":
                self.outputs.append({"v": VERSION, "s": session, "q": seq, "t": "ERROR",
                                     "message": "Hai hub đang tự chạy. Chờ hết bài hoặc dừng tại Hub 1."})
                return
            if kind != "STOP" and (kind != "PING" or self.phase == GO):
                return
        if kind == "HELLO":
            expected = message.get("expected", [])'''),
        ('''        if kind != "RUN":
            return''', '''        if kind not in ("RUN", "RUN_LOCAL"):
            return
        if kind == "RUN_LOCAL":
            op = message.get("op")
            if (not self.web_connected or type(op) is not int or op not in WEB_SCENES
                    or message.get("targets") not in ([0, 1], [1, 0])):
                self.emit("ERROR", seq, message="Chọn cảnh có chương trình trên cả Hub 1 và Hub 2.")
                return'''),
        ('''        if kind == "STOP":
            self.hello = None''', '''        if kind == "STOP":
            if self.active and self.active.get("autonomous"):
                self.web_connected = True
            self.hello = None'''),
        ('''        if plans:
            self.active["motorPlans"] = plans''', '''        if kind == "RUN_LOCAL":
            self.active["autonomous"] = True
            self.active["passive"] = message.get("passive") == 1
        if plans:
            self.active["motorPlans"] = plans'''),
        ('''                if not self.manual_active:
                    self.emit("ACK")''', '''                if self.active.get("autonomous"):
                    passive = self.active["passive"]
                    self.emit("ACK", autonomous=1, passive=1 if passive else 0)
                    self.last_host = None
                    self.web_connected = passive
                elif not self.manual_active:
                    self.emit("ACK")'''),
        ('''                if self.confirm_stop and not self.manual_active:
                    self.emit("DONE")''', '''                if self.confirm_stop and not self.manual_active:
                    self.emit("DONE", stopped=True)'''),
        ('''        for identity in range(1, 9):
            coordinator.observe(identity,''', '''        pressed = set(hub.buttons.pressed())
        if (coordinator.phase in (PREPARE, GO) and coordinator.active and
                coordinator.active.get("autonomous") and Button.LEFT in pressed and Button.RIGHT in pressed):
            if coordinator.autonomous_running():
                coordinator.halt(now, confirm=True)
            else:
                coordinator.error("Đã dừng cảnh tự chủ tại Hub 1 trước khi chạy.", now)
        for identity in range(1, 9):
            coordinator.observe(identity,'''),
        ('''        pressed = set(hub.buttons.pressed())
        just_pressed = pressed - prev_buttons''',
         '''        just_pressed = pressed - prev_buttons'''),
        ('''                        coordinator.error("Invalid command JSON", now)''',
         '''                        if coordinator.web_connected and not coordinator.autonomous_running():
                            coordinator.error("Invalid command JSON", now)'''),
        ('''                    coordinator.error("Command line too long", now)''',
         '''                    if coordinator.web_connected and not coordinator.autonomous_running():
                        coordinator.error("Command line too long", now)'''),
        ('''                    message["heartbeatMs"] = 800''', '''                    message["heartbeatMs"] = 800
                    message["passiveAutonomous"] = 1
                    message["autonomousOps"] = sorted(WEB_SCENES)'''),
        ('''        ready_output = any(message["t"] == "READY" for message in coordinator.outputs)''',
         '''        autonomous_running = coordinator.autonomous_running()
        ready_output = any(message["t"] == "READY" for message in coordinator.outputs)'''),
        ('''elif attached and coordinator.web_connected and now - last_status >= 2000:''',
         '''elif attached and coordinator.web_connected and not autonomous_running and now - last_status >= 2000:'''),
        ('''            if not combined and (consumed or (coordinator.web_connected and input_count and now - last_credit >= 800)):''',
         '''            kickoff = any(message["t"] == "ACK" and message.get("autonomous") == 1 for message in outputs)
            if not combined and (not autonomous_running or kickoff) and (
                    consumed or (coordinator.web_connected and input_count and now - last_credit >= 800)):'''),
        ('''            if driver.debug_line:
                host_output.debug, driver.debug_line = driver.debug_line, None''', '''            if driver.debug_line and coordinator.web_connected and not autonomous_running:
                host_output.debug, driver.debug_line = driver.debug_line, None
            if not coordinator.web_connected or autonomous_running:
                host_output.status = None
                host_output.debug = None
                driver.debug_line = None'''),
    ]
    for old, new in changes:
        if source.count(old) != 1:
            raise ValueError("Unexpected WIRELESS_1 structure: " + old)
        source = source.replace(old, new, 1)
    ast.parse(source)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("master", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.master.resolve() == args.output.resolve():
        parser.error("Choose a separate output file.")
    master = prepare_master(args.master.read_text(encoding="utf-8-sig"))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(master, encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    main()
