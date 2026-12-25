"""Private HTTPS test server for the JLPT PWA."""

import argparse
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import ssl
import threading
import time
from contextlib import closing
from datetime import date, timedelta
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


COOKIE = "__Host-jlpt_session"
SESSION_SECONDS = 30 * 24 * 60 * 60
USERNAME = re.compile(r"[a-z0-9_.-]{3,32}")
NICKNAME = re.compile(r"[a-zA-Z0-9가-힣_-]{2,16}")
MAX_BODY = 2 * 1024 * 1024
REPORT_ID = re.compile(r"[a-z0-9-]{8,40}")
REPORT_FIELDS = {"at": 40, "ver": 20, "qid": 120, "level": 4, "kind": 20, "mode": 20, "prompt": 300, "answer": 300, "picked": 300, "type": 20, "text": 500}
MAX_REPORTS_PER_USER = 2000


def password_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**17, r=8, p=1, maxmem=160 * 1024 * 1024)


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def weekly_total(raw, start, end):
    days = json.loads(raw)["daily"] if raw else {}
    return sum(
        min(day["a"], 1_000_000)
        for key, day in days.items()
        if start <= key <= end and isinstance(day, dict)
        and type(day.get("a")) is int and day["a"] > 0
    )


class Server(ThreadingHTTPServer):
    def __init__(self, address, db_path, tls, assets):
        self.origin = f"https://{address[0]}:{address[1]}"
        self.db_path = db_path
        self.tls = tls
        self.assets = assets
        self.auth_lock = threading.BoundedSemaphore(2)
        self.rate_lock = threading.Lock()
        self.auth_attempts = {}
        super().__init__(address, Handler)

    def process_request_thread(self, request, client_address):
        try:
            request.settimeout(15)
            with self.tls.wrap_socket(request, server_side=True) as connection:
                super().process_request_thread(connection, client_address)
        except (OSError, ssl.SSLError):
            self.shutdown_request(request)

    def allow_auth(self, ip):
        now = time.monotonic()
        with self.rate_lock:
            self.auth_attempts = {
                address: (count, until)
                for address, (count, until) in self.auth_attempts.items()
                if until > now
            }
            count, until = self.auth_attempts.get(ip, (0, now + 300))
            if count >= 12:
                return False
            self.auth_attempts[ip] = (count + 1, until)
            return True


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=args[2].assets)

    def list_directory(self, path):
        self.send_error(404)

    def reply(self, status, body, cookie=None):
        payload = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if cookie is not None:
            value, age = cookie
            self.send_header("Set-Cookie", f"{COOKIE}={value}; Max-Age={age}; Path=/; Secure; HttpOnly; SameSite=Strict")
        self.end_headers()
        self.wfile.write(payload)

    def session_digest(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        token = cookie.get(COOKIE)
        return hashlib.sha256(token.value.encode()).digest() if token and len(token.value) == 43 else None

    def account(self, db):
        return db.execute(
            "SELECT users.id, users.username FROM sessions JOIN users ON users.id = sessions.user_id "
            "WHERE sessions.token = ? AND sessions.expires > ?",
            (self.session_digest(), int(time.time())),
        ).fetchone()

    @staticmethod
    def snapshot(db, user_id):
        row = db.execute("SELECT revision, state FROM backups WHERE user_id = ?", (user_id,)).fetchone()
        return {"revision": row["revision"], "state": json.loads(row["state"])} if row else {"revision": 0, "state": None}

    def do_GET(self):
        if not self.path.startswith("/api/"):
            return super().do_GET()
        if self.path not in ("/api/sync", "/api/leaderboard"):
            return self.reply(404, {"error": "not_found"})
        with closing(connect(self.server.db_path)) as db:
            account = self.account(db)
            if not account:
                return self.reply(401, {"error": "sign_in"})
            if self.path == "/api/leaderboard":
                return self.leaderboard(db, account["id"])
            self.reply(200, {"account": dict(account), **self.snapshot(db, account["id"])})

    def do_POST(self):
        if self.headers.get("Origin") != self.server.origin:
            return self.reply(403, {"error": "origin"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY:
                return self.reply(413, {"error": "size"})
            if self.headers.get_content_type() != "application/json":
                return self.reply(415, {"error": "type"})
            body = json.loads(self.rfile.read(size), parse_constant=self.reject_constant)
            if not isinstance(body, dict):
                raise ValueError()
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "invalid"})
        with closing(connect(self.server.db_path)) as db:
            if self.path in ("/api/register", "/api/login"):
                return self.authenticate(db, body, register=self.path == "/api/register")
            if self.path == "/api/logout":
                with db:
                    db.execute("DELETE FROM sessions WHERE token = ?", (self.session_digest(),))
                return self.reply(200, {}, ("", 0))
            if self.path == "/api/sync":
                return self.upload(db, body)
            if self.path == "/api/leaderboard":
                account = self.account(db)
                if not account:
                    return self.reply(401, {"error": "sign_in"})
                return self.update_leaderboard(db, account["id"], body)
            if self.path == "/api/reports":
                return self.save_reports(db, body)
            self.reply(404, {"error": "not_found"})

    def save_reports(self, db, body):
        """Store content-error reports; resending the same report is harmless."""
        account = self.account(db)
        if not account:
            return self.reply(401, {"error": "sign_in"})
        reports = body.get("reports")
        if not isinstance(reports, list) or not 0 < len(reports) <= 50 or not all(self.valid_report(r) for r in reports):
            return self.reply(400, {"error": "invalid"})
        now = int(time.time())
        with db:
            db.execute("BEGIN IMMEDIATE")
            count = db.execute("SELECT COUNT(*) FROM reports WHERE user_id=?", (account["id"],)).fetchone()[0]
            if count + len(reports) > MAX_REPORTS_PER_USER:
                return self.reply(429, {"error": "rate"})
            db.executemany(
                "INSERT OR IGNORE INTO reports(user_id, rid, data, received_at) VALUES (?, ?, ?, ?)",
                [(account["id"], r["rid"], json.dumps({k: r[k] for k in ("rid", *REPORT_FIELDS)}, ensure_ascii=True), now)
                 for r in reports],
            )
        self.reply(200, {"saved": [r["rid"] for r in reports]})

    @staticmethod
    def valid_report(report):
        return (isinstance(report, dict) and isinstance(report.get("rid"), str) and bool(REPORT_ID.fullmatch(report["rid"]))
                and all(isinstance(report.get(k), str) and len(report[k]) <= size for k, size in REPORT_FIELDS.items()))

    @staticmethod
    def reject_constant(value):
        raise ValueError(value)

    def leaderboard(self, db, user_id):
        today = date.today()
        monday = today - timedelta(days=today.weekday())
        profile = db.execute("SELECT nickname FROM leaderboard_profiles WHERE user_id=?", (user_id,)).fetchone()
        payload = {"nickname": profile["nickname"] if profile else None, "entries": [], "mine": None,
                   "weekStart": monday.isoformat(), "weekEnd": (monday + timedelta(days=6)).isoformat()}
        if not profile:
            return self.reply(200, payload)
        rows = db.execute("SELECT p.user_id, p.nickname, b.state FROM leaderboard_profiles p LEFT JOIN backups b ON b.user_id=p.user_id")
        scores = sorted(
            ((weekly_total(row["state"], payload["weekStart"], today.isoformat()), row["nickname"], row["user_id"])
             for row in rows),
            key=lambda score: (-score[0], score[1].casefold()),
        )
        last_score = None
        rank = None
        for position, (total, nickname, owner) in enumerate(scores, 1):
            if total != last_score:
                rank = position
                last_score = total
            is_mine = owner == user_id
            entry = {"nickname": nickname, "total": total, "rank": rank if total else None, "mine": is_mine}
            if total and position <= 10:
                payload["entries"].append(entry)
            if is_mine:
                payload["mine"] = entry
        self.reply(200, payload)

    def update_leaderboard(self, db, user_id, body):
        nickname = body.get("nickname")
        if nickname is not None and (not isinstance(nickname, str) or not NICKNAME.fullmatch(nickname)):
            return self.reply(400, {"error": "nickname"})
        try:
            with db:
                if nickname is None:
                    db.execute("DELETE FROM leaderboard_profiles WHERE user_id=?", (user_id,))
                else:
                    db.execute(
                        "INSERT INTO leaderboard_profiles VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET nickname=excluded.nickname",
                        (user_id, nickname),
                    )
        except sqlite3.IntegrityError:
            return self.reply(409, {"error": "nickname_taken"})
        self.leaderboard(db, user_id)

    def authenticate(self, db, body, register):
        username = body.get("username")
        password = body.get("password")
        if not isinstance(username, str) or not USERNAME.fullmatch(username) or not isinstance(password, str) or not 12 <= len(password) <= 128:
            return self.reply(400, {"error": "credentials"})
        if not self.server.allow_auth(self.client_address[0]) or not self.server.auth_lock.acquire(blocking=False):
            return self.reply(429, {"error": "rate"})
        try:
            row = db.execute("SELECT id, salt, password FROM users WHERE username = ?", (username,)).fetchone()
            salt = row["salt"] if row else secrets.token_bytes(16)
            try:
                hashed = password_hash(password, salt)
            except UnicodeEncodeError:
                return self.reply(400, {"error": "credentials"})
            if register and row:
                return self.reply(409, {"error": "username_taken"})
            if not register and (not row or not hmac.compare_digest(hashed, row["password"])):
                return self.reply(401, {"error": "credentials"})
            token = secrets.token_urlsafe(32)
            now = int(time.time())
            with db:
                if register:
                    user_id = db.execute(
                        "INSERT INTO users(username, salt, password) VALUES (?, ?, ?)", (username, salt, hashed)
                    ).lastrowid
                else:
                    user_id = row["id"]
                db.execute("DELETE FROM sessions WHERE token = ? OR expires <= ?", (self.session_digest(), now))
                db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (hashlib.sha256(token.encode()).digest(), user_id, now + SESSION_SECONDS))
            return self.reply(200, {"account": {"id": user_id, "username": username}, **self.snapshot(db, user_id)}, (token, SESSION_SECONDS))
        except sqlite3.IntegrityError:
            return self.reply(409, {"error": "username_taken"})
        finally:
            self.server.auth_lock.release()

    def upload(self, db, body):
        account = self.account(db)
        if not account:
            return self.reply(401, {"error": "sign_in"})
        revision, state = body.get("revision"), body.get("state")
        if (type(revision) is not int or not 0 <= revision < 2**53 or body.get("accountId") != account["id"]
                or not isinstance(state, dict) or state.get("v") != 1
                or any(not isinstance(state.get(field), dict) for field in ("settings", "cards", "wrong", "daily", "stats"))
                or not isinstance(state.get("mocks"), list)):
            return self.reply(400, {"error": "invalid"})
        data = json.dumps(state, ensure_ascii=True, separators=(",", ":"))
        with db:
            db.execute("BEGIN IMMEDIATE")
            current = self.snapshot(db, account["id"])
            if current["revision"] != revision:
                if current["state"] == state:
                    return self.reply(200, {"revision": current["revision"]})
                return self.reply(409, current)
            if current["state"] is not None:
                db.execute("INSERT INTO backup_history VALUES (?, ?, ?, ?)",
                           (account["id"], revision, json.dumps(current["state"]), int(time.time())))
                db.execute("DELETE FROM backup_history WHERE user_id = ? AND revision <= ?", (account["id"], revision - 10))
            db.execute(
                "INSERT INTO backups VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision, state=excluded.state",
                (account["id"], revision + 1, data),
            )
        self.reply(200, {"revision": revision + 1})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", required=True)
    parser.add_argument("--port", type=int, required=True)
    for name in ("db", "cert", "key"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    assets = Path(__file__).resolve().parents[1] / "pwa"
    if args.db.resolve().is_relative_to(assets):
        parser.error("SQLite must be outside the served directory")
    args.db.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect(args.db)) as db:
        db.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, password BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(token BLOB PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS backups(user_id INTEGER PRIMARY KEY REFERENCES users(id), revision INTEGER NOT NULL, state TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS backup_history(user_id INTEGER NOT NULL REFERENCES users(id), revision INTEGER NOT NULL, state TEXT NOT NULL,
                saved_at INTEGER NOT NULL, PRIMARY KEY(user_id, revision));
            CREATE TABLE IF NOT EXISTS leaderboard_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id), nickname TEXT NOT NULL COLLATE NOCASE UNIQUE);
            CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), rid TEXT NOT NULL,
                data TEXT NOT NULL, received_at INTEGER NOT NULL, done_at INTEGER, UNIQUE(user_id, rid));
        """)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(args.cert, args.key)
    with Server((args.bind, args.port), args.db, tls, str(assets)) as server:
        print(f"JLPT local sync: {server.origin}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
