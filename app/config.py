"""Settings from environment variables. The only module that reads os.environ."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

repoRoot = Path(__file__).resolve().parent.parent


def envFlag(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None or not value.strip():
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


staticDir = (repoRoot / os.getenv("STATIC_DIR", "dist")).resolve()
maxRoomMembers = int(os.getenv("MAX_ROOM_MEMBERS", "4"))
maxRooms = int(os.getenv("MAX_ROOMS", "500"))
maxMessageBytes = int(os.getenv("MAX_MESSAGE_BYTES", "16384"))

roomCodeLength = 4
# No I, O, 0 or 1: codes get read aloud over voice chat.
roomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ"
maxNameLength = 16
knownGames = {"petanque"}

# ---------------------------------------------------------------- accounts

# Accounts, sessions, cloud saves and friends live in one SQLite file here. In Docker
# this must be a mounted volume, or every rebuild starts with an empty database.
dataDir = (repoRoot / os.getenv("DATA_DIR", "data")).resolve()
databaseUrl = os.getenv("DATABASE_URL", "").strip() or f"sqlite:///{dataDir / 'jackGames.db'}"

# Session cookies are Secure (HTTPS only) unless this is turned off for plain-HTTP dev.
cookieSecure = envFlag("COOKIE_SECURE", True)
sessionCookieName = "jgSession"
sessionDays = int(os.getenv("SESSION_DAYS", "60"))

# Games that keep a cloud save. The server stores each one as an opaque JSON blob.
savedGames = {"petanque", "dustline", "lanternwake"}
maxSaveBytes = int(os.getenv("MAX_SAVE_BYTES", "524288"))
maxStatItems = 8
maxStatLabelLength = 32
maxStatValueLength = 48

usernameMinLength = 3
usernameMaxLength = 20
passwordMinLength = 8
passwordMaxLength = 200

maxFriends = 200
maxPendingRequests = 50

# Sign-in throttling, per username and per client address, over a sliding window.
loginWindowSeconds = 15 * 60
maxLoginFailuresPerUser = 10
maxLoginFailuresPerAddress = 30
signupWindowSeconds = 60 * 60
maxSignupsPerAddress = 10
