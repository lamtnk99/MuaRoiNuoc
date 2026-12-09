from types import SimpleNamespace

from tools.vinfinity_wireless_profile import shape_wireless_outputs


def test_combined_credit_preserves_pong_sequence_and_radio_freshness():
    coordinator = SimpleNamespace(channel=40, peers={1: {"at": 100}})
    radio = SimpleNamespace(signal_strength=lambda channel: -63 if channel == 41 else -128)
    outputs = [{"v": 1, "s": 7, "q": 9, "t": "PONG"},
               {"t": "STATUS", "nodes": [{"id": 0}, {"id": 1}, {"id": 2}]}]
    assert shape_wireless_outputs(outputs, 65530, 300, radio, coordinator, True)
    assert outputs[0] == {"v": 1, "s": 7, "q": 9, "t": "PONG", "inputCount": 65530}
    assert outputs[1]["nodes"] == [{"id": 0}, {"id": 1, "rssi": -63, "radioAgeMs": 200},
                                   {"id": 2, "rssi": -128, "radioAgeMs": None}]
    # Taking a cached signal measurement must never renew a peer lease.
    assert coordinator.peers[1]["at"] == 100


def test_old_client_keeps_separate_credits_and_unavailable_rssi_cannot_stop_scene():
    outputs = [{"t": "PONG", "q": 5}, {"t": "STATUS", "nodes": [{"id": 1}]}]
    assert not shape_wireless_outputs(outputs, 19, 500, object(), SimpleNamespace(channel=40, peers={}), False)
    assert outputs[0] == {"t": "PONG", "q": 5}
    assert outputs[1]["nodes"][0] == {"id": 1, "rssi": None, "radioAgeMs": None}


def test_status_alone_never_grants_consumption_credit():
    outputs = [{"t": "STATUS", "nodes": [{"id": 0}]}]
    assert not shape_wireless_outputs(outputs, 19, 500, object(), SimpleNamespace(channel=40, peers={}), True)
