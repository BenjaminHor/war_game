import json
import os
import queue
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import defaultdict
from typing import Any, Dict, Optional, Tuple
import random

from TikTokLive.client.client import TikTokLiveClient
from TikTokLive.client.logger import LogLevel
from TikTokLive.events import ConnectEvent, GiftEvent, LikeEvent, CommentEvent


def _env_lower(name: str, fallback: str) -> str:
    value = os.getenv(name)
    if value is None:
        return fallback
    normalized = value.strip().lower()
    return normalized or fallback


# Default gift behavior: fallback team + baseline ball type when no explicit routing is desired.
DEFAULT_GIFT = {
    "team": _env_lower("DEFAULT_GIFT_TEAM", "red"),
    "ballType": _env_lower("DEFAULT_GIFT_BALLTYPE", "small"),
}
KNOWN_TEAMS = ("red", "blue")

# Ladder of gift rewards keyed by the single-gift diamond value.
# Each entry pairs a minimum diamond threshold with the reward payload applied per gift.
GIFT_REWARD_TABLE = [
    (5000, {"power": "enemy-wipe", "ballType": "big"}),
    (2000, {"ballType": "ultra", "count": 1}),
    (1000, {"ballType": "big", "count": 1}),
    (500, {"ballType": "medium", "count": 10}),
    (100, {"ballType": "medium", "count": 3}),
    (50, {"ballType": "small", "count": 50}),
    (1, {"ballType": "small", "count": 1}),
]

# Queue used to hand off events from TikTokLive callbacks to the HTTP bridge.
EVENT_QUEUE: "queue.Queue[str]" = queue.Queue()

# Track gift streaks per (user, gift) so streakable gifts can spawn instantly
# without double-counting when TikTok emits the final "streak finished" packet.
STREAK_COUNTS: Dict[Tuple[str, str], int] = {}

# Tally diamond contributions per team so we can surface top supporters.
TEAM_TOTALS: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
TOTAL_DIAMONDS: int = 0
LIKE_PROGRESS: Dict[str, int] = defaultdict(int)
LIKE_LAST_TOTAL: Dict[str, int] = defaultdict(int)
LIKE_THRESHOLD = max(1, int(os.getenv("LIKE_THRESHOLD", "20")))


LIKE_REWARD_BALLTYPE = _env_lower(
    "LIKE_REWARD_BALLTYPE",
    DEFAULT_GIFT.get("ballType", "small"),
)

USER_TEAMS: Dict[str, str] = {}


def _normalize_user_id(user: str) -> str:
    return (user or "").strip().lower()


def _user_primary_id(user: Any) -> str:
    if user is None:
        return ""
    for attr in (
        "unique_id",
        "user_id",
        "username",
        "nick_name",
        "nickname",
        "sec_uid",
        "id",
    ):
        value = getattr(user, attr, None)
        if value:
            return str(value).strip()
    return ""


def _user_display_name(user: Any) -> str:
    if user is None:
        return ""
    for attr in ("nickname", "nick_name", "username", "unique_id"):
        value = getattr(user, attr, None)
        if value:
            return str(value).strip()
    return ""


def _team_for_user(user: str) -> str:
    normalized = _normalize_user_id(user)
    if not normalized:
        return random.choice(KNOWN_TEAMS)
    team = USER_TEAMS.get(normalized)
    if team in KNOWN_TEAMS:
        return team
    team = random.choice(KNOWN_TEAMS)
    USER_TEAMS[normalized] = team
    return team


def _reward_for_gift(diamonds: int, fallback_ball: str) -> Dict[str, Any]:
    """Determine the per-gift reward configuration for a given diamond value."""

    for threshold, reward in GIFT_REWARD_TABLE:
        if diamonds >= threshold:
            payload = dict(reward)
            payload.setdefault("ballType", fallback_ball)
            payload["threshold"] = threshold
            return payload

    # Free gifts or 0-diamond fallbacks: behave like a single small ball.
    return {
        "ballType": fallback_ball,
        "count": 1,
        "threshold": 0,
    }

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
        global TOTAL_DIAMONDS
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
            USER_TEAMS.clear()
            TOTAL_DIAMONDS = 0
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
    unique_id="@thefronk"
)


def _streak_key(event: GiftEvent) -> Tuple[str, str]:
    user_key = _user_primary_id(getattr(event, "user", None))
    if not user_key:
        user_key = _user_display_name(getattr(event, "user", None))
    if not user_key:
        user_key = "anonymous"
    gift_obj = getattr(event, "gift", None)
    gift_id = None
    if gift_obj is not None:
        gift_id = getattr(gift_obj, "gift_id", None) or getattr(gift_obj, "id", None)
    gift_name = ""
    if gift_obj is not None:
        gift_name = getattr(gift_obj, "name", "") or ""
    gift_key = str(gift_id).strip() if gift_id not in (None, "") else gift_name.lower().strip()
    if not gift_key:
        gift_key = "gift"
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


def _team_roster_counts() -> Dict[str, int]:
    """Return the current unique user counts per team."""

    counts = {team: 0 for team in KNOWN_TEAMS}
    for assigned_team in USER_TEAMS.values():
        team_key = str(assigned_team).lower()
        if team_key in counts:
            counts[team_key] += 1
    return counts


@client.on(ConnectEvent)
async def on_connect(event: ConnectEvent) -> None:
    client.logger.info(f"Connected to @{event.unique_id}!")


@client.on(GiftEvent)
async def on_gift(event: GiftEvent) -> None:
    global TOTAL_DIAMONDS
    raw_count = max(1, event.repeat_count)

    gift = event.gift
    streakable_attr = getattr(gift, "streakable", None)
    is_streakable = bool(streakable_attr) if streakable_attr is not None else (
        getattr(gift, "type", None) == 1
    )
    repeat_end = getattr(event, "repeat_end", None)
    is_streaking = is_streakable and not bool(repeat_end)

    spawn_count = raw_count
    key = None
    prev = 0
    if is_streakable:
        key = _streak_key(event)
        prev = STREAK_COUNTS.get(key, 0)
        spawn_count = max(0, raw_count - prev)
        STREAK_COUNTS[key] = raw_count
        if not is_streaking:
            STREAK_COUNTS.pop(key, None)

    if spawn_count <= 0:
        client.logger.debug(
            "Skipping duplicate streak packet (raw=%s prev=%s)",
            raw_count,
            prev,
        )
        return

    user_id = _user_primary_id(getattr(event, "user", None))
    nickname = _user_display_name(getattr(event, "user", None))
    user_label = user_id or nickname or "anonymous"
    assignment_key = user_id or user_label
    team_name = _team_for_user(assignment_key)
    gift_diamonds = event.gift.diamond_count or 0
    diamond_value = gift_diamonds * spawn_count
    record_name = user_id or user_label
    if record_name:
        _record_contribution(team_name, record_name, diamond_value)

    if diamond_value > 0:
        TOTAL_DIAMONDS += diamond_value
    running_total = TOTAL_DIAMONDS

    base_ball_type = str(DEFAULT_GIFT.get("ballType", "small"))
    reward = _reward_for_gift(gift_diamonds, base_ball_type)
    per_gift_count = int(reward.get("count", 0) or 0)
    total_balls = per_gift_count * spawn_count
    ball_type = str(reward.get("ballType", base_ball_type))
    power = reward.get("power")

    gift_name = getattr(event.gift, "name", "") or ""
    payload = {
        "type": "spawn",
        "team": team_name,
        "ballType": ball_type,
        "count": total_balls,
        "rawRepeatCount": raw_count,
        "user": user_label,
        "gift": {
            "id": getattr(event.gift, "gift_id", None) or getattr(event.gift, "id", None),
            "name": gift_name,
            "diamondValue": gift_diamonds,
        },
        "leaderboard": _leaderboard_snapshot(),
    }
    payload["roster"] = _team_roster_counts()

    payload["reward"] = {
        "tier": reward.get("threshold"),
        "perGiftCount": per_gift_count,
        "power": power,
    }

    if power:
        payload["power"] = {
            "type": power,
            "triggerCount": spawn_count,
            "tier": reward.get("threshold"),
        }

    EVENT_QUEUE.put_nowait(json.dumps(payload))
    client.logger.info(
        "%sx %s %s(team=%s, ball=%s, diamonds=%s, total=%s, $%.2f)",
        spawn_count,
        gift_name,
        user_label,
        team_name,
        ball_type,
        diamond_value,
        running_total,
        running_total * 0.0065,
    )


@client.on(LikeEvent)
async def on_like(event: LikeEvent) -> None:
    user_id = _user_primary_id(getattr(event, "user", None))
    nickname = _user_display_name(getattr(event, "user", None))
    user_label = user_id or nickname or "anonymous"
    assignment_key = user_id or user_label

    # Prefer total_likes to avoid missing batched events; fall back to the raw like_count.
    total_raw = getattr(event, "total_likes", None)
    delta = None
    if total_raw is not None:
        try:
            total_val = int(total_raw)
        except (TypeError, ValueError):
            total_val = None
        if total_val is not None:
            prev_total = LIKE_LAST_TOTAL[assignment_key]
            if total_val >= prev_total:
                delta = total_val - prev_total
                LIKE_LAST_TOTAL[assignment_key] = total_val
            else:
                # Totals should be monotonic; if they are not, reset our snapshot and skip this delta.
                LIKE_LAST_TOTAL[assignment_key] = total_val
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

    progress = LIKE_PROGRESS[assignment_key] + delta
    rewards = progress // LIKE_THRESHOLD
    remainder = progress % LIKE_THRESHOLD
    LIKE_PROGRESS[assignment_key] = remainder

    if rewards <= 0:
        return

    team_name = _team_for_user(assignment_key)
    payload = {
        "type": "spawn",
        "team": team_name,
        "ballType": LIKE_REWARD_BALLTYPE,
        "count": rewards,
        "user": user_label,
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
    payload["roster"] = _team_roster_counts()

    EVENT_QUEUE.put_nowait(json.dumps(payload))
    # client.logger.info(
    #     "+%s likes from %s → %s %s ball(s); remainder %s",
    #     delta,
    #     user_label,
    #     rewards,
    #     LIKE_REWARD_BALLTYPE,
    #     remainder,
    # )


@client.on(CommentEvent)
async def on_comment(event: CommentEvent) -> None:
    raw_comment = getattr(event, "comment", None)
    message = (raw_comment or "").strip()
    if message not in {"1", "2"}:
        return

    user_id = _user_primary_id(getattr(event, "user", None))
    nickname = _user_display_name(getattr(event, "user", None))
    user_label = user_id or nickname or "anonymous"
    assignment_key = user_id or user_label
    normalized_key = _normalize_user_id(assignment_key)

    if not normalized_key:
        return

    target_team = "red" if message == "1" else "blue"
    previous_team = USER_TEAMS.get(normalized_key)

    if previous_team == target_team:
        return

    USER_TEAMS[normalized_key] = target_team

    payload = {
        "type": "team-switch",
        "team": target_team,
        "user": user_label,
        "previousTeam": previous_team,
        "source": "chat",
    }
    payload["roster"] = _team_roster_counts()

    EVENT_QUEUE.put_nowait(json.dumps(payload))
    client.logger.info(
        "Team switch → %s to %s (prev=%s)",
        user_label,
        target_team,
        previous_team,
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
