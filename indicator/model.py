"""
Ubupods model — Python port of omarchy-pods/Model.js
No GTK imports; usable from tests.
Keeps parity with JS so status.json changes stay in one place.
"""
from __future__ import annotations
import json
import math

NOISE_OFF = 0
NOISE_ANC = 1
NOISE_TRANSPARENCY = 2
NOISE_ADAPTIVE = 3

LID_OPEN = 0
LID_CLOSED = 1
LID_UNKNOWN = 2

EAR_PAUSE_ONE_OUT = 0
EAR_PAUSE_BOTH_OUT = 1
EAR_DISABLED = 2

SUPPORTED_SCHEMA = 1
LEVEL_UNKNOWN = -1
NOISE_UNKNOWN = -1
EAR_BEHAVIOR_COUNT = 3

GLYPH_CHECK = "\u2713"  # JS uses nf-md-check private glyph; fallback to ✓ on Ubuntu

MAX_ERROR_CHARS = 140
ELIDED_ERROR_CHARS = 137


def default_pod():
    return {"level": LEVEL_UNKNOWN, "charging": False, "inEar": False}


def default_status():
    return {
        "ok": False,
        "lastError": "",
        "schemaVersion": 0,
        "schemaTooNew": False,
        "connected": False,
        "deviceName": "",
        "modelName": "",
        "isProSeries": False,
        "isHeadset": False,
        "supportsNoiseOff": True,
        "supportsNoiseControl": True,
        "supportsAdaptive": False,
        "supportsConversationalAwareness": False,
        "supportsOneBudANC": False,
        "noiseMode": NOISE_UNKNOWN,
        "adaptiveNoiseLevel": 0,
        "oneBudANC": False,
        "conversationalAwareness": False,
        "earDetectionBehavior": EAR_PAUSE_ONE_OUT,
        "lidState": LID_UNKNOWN,
        "left": default_pod(),
        "right": default_pod(),
        "caseBattery": {"level": LEVEL_UNKNOWN, "charging": False},
        "headset": {"level": LEVEL_UNKNOWN, "charging": False},
    }


def _int_or(v, fallback):
    try:
        n = int(v)
        if math.isfinite(n):
            return n
    except Exception:
        pass
    return fallback


def _bool_or(v, fallback):
    if v is None:
        return fallback
    return v is True


def pod_from(raw):
    pod = default_pod()
    if not isinstance(raw, dict):
        return pod
    if raw.get("available") is not True:
        return pod
    pod["level"] = _int_or(raw.get("level"), LEVEL_UNKNOWN)
    pod["charging"] = raw.get("charging") is True
    pod["inEar"] = raw.get("in_ear") is True
    return pod


def parse_status(raw: str | bytes | None):
    status = default_status()
    text = ""
    if raw is None:
        text = ""
    elif isinstance(raw, bytes):
        try:
            text = raw.decode("utf-8", errors="replace")
        except Exception:
            text = ""
    else:
        text = str(raw)
    text = text.strip()
    if text == "":
        status["lastError"] = "The librepods status file is empty"
        return status
    try:
        parsed = json.loads(text)
    except Exception:
        status["lastError"] = "Could not read the librepods status file"
        return status
    if not isinstance(parsed, dict) or "schema_version" not in parsed:
        status["lastError"] = "The librepods status file carried no schema_version"
        return status
    status["schemaVersion"] = _int_or(parsed.get("schema_version"), 0)
    if status["schemaVersion"] > SUPPORTED_SCHEMA:
        status["schemaTooNew"] = True
        status["lastError"] = f"librepods speaks status schema {status['schemaVersion']}, this panel reads {SUPPORTED_SCHEMA}"
        return status
    status["ok"] = True
    status["connected"] = parsed.get("connected") is True
    status["deviceName"] = str(parsed.get("device_name") or "")
    status["modelName"] = str(parsed.get("model_name") or "")
    status["isProSeries"] = parsed.get("is_pro_series") is True
    status["isHeadset"] = parsed.get("is_headset") is True
    status["supportsNoiseOff"] = parsed.get("supports_noise_off") is not False
    status["supportsNoiseControl"] = _bool_or(parsed.get("supports_noise_control"), True)
    status["supportsAdaptive"] = _bool_or(parsed.get("supports_adaptive"), status["isProSeries"])
    status["supportsConversationalAwareness"] = _bool_or(parsed.get("supports_conversational_awareness"), status["isProSeries"])
    status["supportsOneBudANC"] = _bool_or(parsed.get("supports_one_bud_anc"), status["isProSeries"])
    status["noiseMode"] = _int_or(parsed.get("noise_mode"), NOISE_UNKNOWN)
    status["adaptiveNoiseLevel"] = _int_or(parsed.get("adaptive_noise_level"), 0)
    status["oneBudANC"] = parsed.get("one_bud_anc_mode") is True
    status["conversationalAwareness"] = parsed.get("conversational_awareness") is True
    status["earDetectionBehavior"] = _int_or(parsed.get("ear_detection_behavior"), EAR_PAUSE_ONE_OUT)
    status["lidState"] = _int_or(parsed.get("lid_state"), LID_UNKNOWN)
    status["left"] = pod_from(parsed.get("left"))
    status["right"] = pod_from(parsed.get("right"))
    case_raw = pod_from(parsed.get("case"))
    status["caseBattery"] = {"level": case_raw["level"], "charging": case_raw["charging"]}
    headset_raw = pod_from(parsed.get("headset"))
    status["headset"] = {"level": headset_raw["level"], "charging": headset_raw["charging"]}
    return status


def available_modes(has_noise_control: bool, has_off: bool, has_adaptive: bool):
    if not has_noise_control:
        return []
    modes = []
    if has_off:
        modes.append(NOISE_OFF)
    modes.append(NOISE_TRANSPARENCY)
    if has_adaptive:
        modes.append(NOISE_ADAPTIVE)
    modes.append(NOISE_ANC)
    return modes


def noise_mode_name(mode: int) -> str:
    if mode == NOISE_OFF:
        return "Off"
    if mode == NOISE_ANC:
        return "Noise Cancellation"
    if mode == NOISE_TRANSPARENCY:
        return "Transparency"
    if mode == NOISE_ADAPTIVE:
        return "Adaptive"
    return "Unknown"


def noise_mode_verb(mode: int) -> str:
    verbs = ["noise:off", "noise:anc", "noise:transparency", "noise:adaptive"]
    if 0 <= mode < len(verbs):
        return verbs[mode]
    return ""


def ear_detection_verb(behavior: int) -> str:
    verbs = ["ear:one", "ear:both", "ear:off"]
    if 0 <= behavior < len(verbs):
        return verbs[behavior]
    return ""


def ear_detection_name(behavior: int) -> str:
    if behavior == EAR_PAUSE_ONE_OUT:
        return "Pause when one is out"
    if behavior == EAR_PAUSE_BOTH_OUT:
        return "Pause when both are out"
    if behavior == EAR_DISABLED:
        return "Never pause"
    return "Unknown"


def level_text(level: int) -> str:
    return "--" if level == LEVEL_UNKNOWN else f"{level}%"


def level_fraction(level: int) -> float:
    if level == LEVEL_UNKNOWN:
        return 0.0
    return max(0, min(100, level)) / 100.0


def lid_text(lid_state: int) -> str:
    if lid_state == LID_OPEN:
        return "Open"
    if lid_state == LID_CLOSED:
        return "Closed"
    return ""


def pod_meta(pod: dict) -> str:
    if pod.get("charging"):
        return "Charging"
    if pod.get("inEar"):
        return "In ear"
    return ""


def elide_error(text: str) -> str:
    import re
    v = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(v) > MAX_ERROR_CHARS:
        return v[:ELIDED_ERROR_CHARS] + "…"
    return v
