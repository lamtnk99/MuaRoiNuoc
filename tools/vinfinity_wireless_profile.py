"""Portable output shaping, embedded in the B4 wireless master."""


def shape_wireless_outputs(outputs, count, now, radio, coordinator, pong_credit):
    combined = False
    for message in outputs:
        if message["t"] == "PONG" and pong_credit:
            message["inputCount"] = count
            combined = True
        elif message["t"] == "STATUS":
            for node in message["nodes"]:
                identity = node["id"]
                if not identity:
                    continue
                try:
                    node["rssi"] = radio.signal_strength(coordinator.channel + identity)
                except (AttributeError, ValueError, OSError):
                    # Diagnostics must not stop a running scene.
                    node["rssi"] = None
                peer = coordinator.peers.get(identity)
                node["radioAgeMs"] = max(0, now - peer["at"]) if peer else None
    return combined
