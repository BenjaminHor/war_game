import json
import os
import queue
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import defaultdict
from typing import Any, Dict, Optional, Tuple

from TikTokLive.client.client import TikTokLiveClient
from TikTokLive.client.logger import LogLevel
from TikTokLive.events import ConnectEvent, GiftEvent, LikeEvent

# --- Gift wiring configuration -------------------------------------------------

# Map TikTok gift identifiers or lowercase names to in-game payloads.
# Use gift IDs when possible (stable across locales) and fall back to names for
# quick prototypes. Fill these out with the gifts you expect during the stream.
GIFT_MAPPING: Dict[str, Dict[str, Any]] = {
    # Examples — replace with your actual mapping:
    "rose": {"team": "red", "ballType": "small"},   # Rose (name)
}

DEFAULT_GIFT = {"team": "red", "ballType": "small"}
KNOWN_TEAMS = ("red", "blue")

# Queue used to hand off events from TikTokLive callbacks to the HTTP bridge.
EVENT_QUEUE: "queue.Queue[str]" = queue.Queue()

# Track gift streaks per (user, gift) so streakable gifts can spawn instantly
# without double-counting when TikTok emits the final "streak finished" packet.
STREAK_COUNTS: Dict[Tuple[str, str], int] = {}

# Tally diamond contributions per team so we can surface top supporters.
TEAM_TOTALS: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
LIKE_PROGRESS: Dict[str, int] = defaultdict(int)
LIKE_LAST_TOTAL: Dict[str, int] = defaultdict(int)
LIKE_THRESHOLD = max(1, int(os.getenv("LIKE_THRESHOLD", "25")))


def _env_lower(name: str, fallback: str) -> str:
    value = os.getenv(name)
    if value is None:
        return fallback
    normalized = value.strip().lower()
    return normalized or fallback


LIKE_REWARD_TEAM = _env_lower(
    "LIKE_REWARD_TEAM",
    str(DEFAULT_GIFT.get("team", "red")).lower(),
)
LIKE_REWARD_BALLTYPE = _env_lower("LIKE_REWARD_BALLTYPE", "small")


def _like_reward_team() -> str:
    team = LIKE_REWARD_TEAM
    if team in KNOWN_TEAMS:
        return team
    fallback = str(DEFAULT_GIFT.get("team", "red")).lower()
    if fallback in KNOWN_TEAMS:
        return fallback
    # Final fallback: first known team
    return KNOWN_TEAMS[0]

# --- Lightweight long-poll bridge for the browser ------------------------------


class EventRequestHandler(BaseHTTPRequestHandler):
    """Expose /next for the front-end to long-poll gift events."""

    server_version = "GiftBridge/1.0"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: D401
        """Silence default logging so the console stays readable."""

    def _set_common_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")

    def do_OPTIONS(self) -> None:  # noqa: N802 (method name required by BaseHTTPRequestHandler)
        self.send_response(HTTPStatus.NO_CONTENT)
        self._set_common_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] != "/next":
            self.send_error(HTTPStatus.NOT_FOUND, "Unknown endpoint")
            return

        try:
            payload = EVENT_QUEUE.get(timeout=25)
        except queue.Empty:
            payload = json.dumps({"type": "heartbeat"})

        body = payload.encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self._set_common_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            # Client went away before we finished sending the payload; ignore.
            pass

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/simulate":
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError:
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid JSON body")
                return

            EVENT_QUEUE.put_nowait(json.dumps(data))
            body = json.dumps({"status": "queued"}).encode("utf-8")
        elif path == "/reset":
            STREAK_COUNTS.clear()
            TEAM_TOTALS.clear()
            LIKE_PROGRESS.clear()
            LIKE_LAST_TOTAL.clear()
            body = json.dumps({"status": "reset"}).encode("utf-8")
        else:
            self.send_error(HTTPStatus.NOT_FOUND, "Unknown endpoint")
            return

        self.send_response(HTTPStatus.OK)
        self._set_common_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def start_bridge_server(host: str = "127.0.0.1", port: int = 9000) -> None:
    """Run the HTTP bridge in a daemon thread so TikTokLive can keep control."""

    def _serve() -> None:
        httpd = ThreadingHTTPServer((host, port), EventRequestHandler)
        httpd.serve_forever(poll_interval=0.5)

    thread = threading.Thread(target=_serve, name="gift-bridge", daemon=True)
    thread.start()


# --- TikTokLive hooks ----------------------------------------------------------


client: TikTokLiveClient = TikTokLiveClient(
    unique_id="@dorainjs"
)


def _resolve_gift(event: GiftEvent) -> Optional[Dict[str, Any]]:
    """Return the configured mapping for this gift, if any."""

    gift_id_key = str(getattr(event.gift, "gift_id", ""))
    name_raw = event.gift.name or ""
    name_key = name_raw.lower()

    mapping = (
        GIFT_MAPPING.get(gift_id_key)
        or GIFT_MAPPING.get(name_key)
        or GIFT_MAPPING.get(name_raw)
    )

    if mapping:
        return mapping

    # Last chance: allow prefix matches for convenience (e.g. "rose" -> "rose bouquet")
    for key, value in GIFT_MAPPING.items():
        if not key:
            continue
        source = str(key).lower()
        if source == gift_id_key or source == name_key or name_key.startswith(source):
            return value

    return None


def _streak_key(event: GiftEvent) -> Tuple[str, str]:
    user_key = event.user.unique_id or getattr(event.user, "user_id", "")
    gift_key = str(getattr(event.gift, "gift_id", "")) or (event.gift.name or "").lower()
    return user_key, gift_key


def _record_contribution(team: str, user: str, amount: int) -> None:
    if amount <= 0:
        return
    team_key = team.lower()
    if team_key not in KNOWN_TEAMS:
        TEAM_TOTALS[team_key]  # ensure key exists even if unknown
    TEAM_TOTALS[team_key][user] += amount


def _leaderboard_snapshot() -> Dict[str, Optional[Dict[str, Any]]]:
    snapshot: Dict[str, Optional[Dict[str, Any]]] = {}
    for team in KNOWN_TEAMS:
        totals = TEAM_TOTALS.get(team, {})
        if not totals:
            snapshot[team] = None
            continue
        user, value = max(totals.items(), key=lambda item: item[1])
        snapshot[team] = {"user": user, "value": value}
    return snapshot


@client.on(ConnectEvent)
async def on_connect(event: ConnectEvent) -> None:
    client.logger.info(f"Connected to @{event.unique_id}!")


@client.on(GiftEvent)
async def on_gift(event: GiftEvent) -> None:
    # client.logger.info(
    #     "Gift received: id=%s name=%s streakable=%s streaking=%s repeat=%s user=%s",
    #     getattr(event.gift, "gift_id", "?"),
    #     event.gift.name,
    #     event.gift.streakable,
    #     event.streaking,
    #     event.repeat_count,
    #     event.user.unique_id,
    # )
    mapping = _resolve_gift(event)
    if not mapping:
        client.logger.debug(
            "Gift %s (%s) has no mapping; using default",
            getattr(event.gift, "gift_id", "?"),
            event.gift.name,
        )
        mapping = DEFAULT_GIFT

    raw_count = max(1, event.repeat_count)

    spawn_count = raw_count
    key = None
    prev = 0
    if event.gift.streakable:
        key = _streak_key(event)
        prev = STREAK_COUNTS.get(key, 0)
        spawn_count = max(0, raw_count - prev)
        STREAK_COUNTS[key] = raw_count
        if not event.streaking:
            STREAK_COUNTS.pop(key, None)

    if spawn_count <= 0:
        client.logger.debug(
            "Skipping duplicate streak packet (raw=%s prev=%s)",
            raw_count,
            prev,
        )
        return

    team_name = (mapping.get("team") or DEFAULT_GIFT["team"]).lower()
    diamond_value = (event.gift.diamond_count or 0) * spawn_count
    _record_contribution(team_name, event.user.unique_id, diamond_value)

    payload = {
        "type": "spawn",
        "team": team_name,
        "ballType": mapping.get("ballType", "small"),
        "count": spawn_count,
        "rawRepeatCount": raw_count,
        "user": event.user.unique_id,
        "gift": {
            "id": getattr(event.gift, "gift_id", None),
            "name": event.gift.name,
            "diamondValue": event.gift.diamond_count,
        },
        "leaderboard": _leaderboard_snapshot(),
    }

    EVENT_QUEUE.put_nowait(json.dumps(payload))
    client.logger.info(
        "Queued spawn: %sx %s %s for %s (team=%s)",
        spawn_count,
        event.gift.name,
        event.user.unique_id,
        event.gift.diamond_count or 0,
        team_name,
    )


@client.on(LikeEvent)
async def on_like(event: LikeEvent) -> None:
    user = event.user.unique_id or getattr(event.user, "user_id", "")
    if not user:
        return

    # Prefer total_likes to avoid missing batched events; fall back to the raw like_count.
    total_raw = getattr(event, "total_likes", None)
    delta = None
    if total_raw is not None:
        try:
            total_val = int(total_raw)
        except (TypeError, ValueError):
            total_val = None
        if total_val is not None:
            prev_total = LIKE_LAST_TOTAL[user]
            if total_val >= prev_total:
                delta = total_val - prev_total
                LIKE_LAST_TOTAL[user] = total_val
            else:
                # Totals should be monotonic; if they are not, reset our snapshot and skip this delta.
                LIKE_LAST_TOTAL[user] = total_val
                delta = 0

    if delta is None or delta <= 0:
        raw_candidates = (
            getattr(event, "like_count", None),
            getattr(event, "likes", None),
            getattr(event, "count", None),
        )
        for raw in raw_candidates:
            if raw is None:
                continue
            try:
                delta = int(raw)
            except (TypeError, ValueError):
                continue
            if delta > 0:
                break
        else:
            delta = 1  # Minimum progress per event so likes feel responsive.

    if delta <= 0:
        return

    progress = LIKE_PROGRESS[user] + delta
    rewards = progress // LIKE_THRESHOLD
    remainder = progress % LIKE_THRESHOLD
    LIKE_PROGRESS[user] = remainder

    if rewards <= 0:
        return

    team_name = _like_reward_team()
    payload = {
        "type": "spawn",
        "team": team_name,
        "ballType": LIKE_REWARD_BALLTYPE,
        "count": rewards,
        "user": user,
        "source": "like",
        "like": {
            "delta": delta,
            "threshold": LIKE_THRESHOLD,
            "rewardCount": rewards,
            "remainder": remainder,
            "totalLikes": getattr(event, "total_likes", None),
        },
        "leaderboard": _leaderboard_snapshot(),
    }

    EVENT_QUEUE.put_nowait(json.dumps(payload))
    client.logger.info(
        "Like threshold %s reached: +%s likes from %s → %s %s ball(s); remainder %s",
        LIKE_THRESHOLD,
        delta,
        user,
        rewards,
        LIKE_REWARD_BALLTYPE,
        remainder,
    )

if __name__ == "__main__":
    # Enable debug info
    client.logger.setLevel(LogLevel.INFO.value)

    # Serve bridge for the browser before connecting to TikTok.
    bridge_host = os.getenv("BRIDGE_HOST", "127.0.0.1")
    bridge_port = int(os.getenv("BRIDGE_PORT", "9000"))
    start_bridge_server(bridge_host, bridge_port)
    client.logger.info(
        "Gift bridge running on http://%s:%s/next",
        bridge_host,
        bridge_port,
    )

    # Connect
    client.run()
