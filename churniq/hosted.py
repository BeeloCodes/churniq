"""Opt-in, single-node ChurnIQ service. No user records in the static tree."""

from contextlib import contextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import smtplib
import sqlite3
import ssl
import time
from datetime import date
from email.message import EmailMessage
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .billing import Paddle, verify_event

WEB = Path(__file__).resolve().parents[1] / "web"
COOKIE = "__Host-churniq"
TTL = 7 * 86400
DB_SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id)
    ON DELETE CASCADE, expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS challenges (email TEXT PRIMARY KEY, digest TEXT NOT NULL, expires REAL,
    attempts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY, count INTEGER, until REAL);
CREATE TABLE IF NOT EXISTS reports (owner TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    day TEXT NOT NULL, currency TEXT NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(owner,day,currency));
CREATE TABLE IF NOT EXISTS checkouts (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id)
    ON DELETE CASCADE, created REAL, closed INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, owner TEXT REFERENCES accounts(id)
    ON DELETE SET NULL, customer TEXT, state TEXT, eligible INTEGER, expires REAL, stamp REAL);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, received REAL);
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX IF NOT EXISTS subscriptions_user ON subscriptions(owner);
CREATE INDEX IF NOT EXISTS checkout_user ON checkouts(owner);
"""


class Email(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    email: str = Field(max_length=254, pattern=r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,63}$")


class Challenge(Email):
    code: str = Field(pattern=r"^[0-9]{8}$")


class Report(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    day: date
    currency: str = Field(pattern="^(USD|EGP|EUR|GBP|SEK|AED|SAR)$")
    count: int = Field(ge=1, le=5000, strict=True)
    high: int = Field(ge=0, le=5000, strict=True)
    rate: float = Field(ge=0, le=1)
    loss: float = Field(ge=0, le=50_000_000_000)
    revenue: float = Field(ge=0, le=50_000_000_000)

    @model_validator(mode="after")
    def consistent(self):
        if self.high > self.count or self.loss > self.revenue or self.day > date.today():
            raise ValueError("Inconsistent aggregate report")
        return self


def deliver(config, recipient, code):
    msg = EmailMessage()
    msg["From"], msg["To"] = config["MAIL_FROM"], recipient
    msg["Subject"] = "Your ChurnIQ sign-in code"
    msg.set_content(f"Your ChurnIQ code is {code}. It expires in 10 minutes. "
                    "Do not share it. Ignore this email if you didn't request it.")
    with smtplib.SMTP(config["SMTP_HOST"], int(config.get("SMTP_PORT", "587")), timeout=10) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        smtp.login(config["SMTP_USER"], config["SMTP_PASSWORD"])
        smtp.send_message(msg)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def allowed(sub):
    return bool(sub and sub["state"] == "active" and sub["eligible"]
                and sub["expires"] > time.time())


def subscription(db, owner):
    return db.execute("""SELECT * FROM subscriptions WHERE owner=?
                      ORDER BY (state='active' AND eligible AND expires>?) DESC,
                      (state!='canceled') DESC, stamp DESC LIMIT 1""", (owner, time.time())).fetchone()


def create_app(settings=None, send=deliver, provider=None):
    cfg = dict(os.environ if settings is None else settings)
    cfg.setdefault("BILLING_MODE", "off")
    required = ("APP_ORIGIN", "CHURNIQ_DB", "AUTH_SECRET", "MAIL_FROM", "SMTP_HOST",
                "SMTP_USER", "SMTP_PASSWORD", "SUPPORT_EMAIL", "OPERATOR_NAME")
    missing = [k for k in required if not cfg.get(k)]
    if missing:
        raise ValueError("Missing hosted settings: " + ", ".join(missing))
    origin = cfg["APP_ORIGIN"]
    url = urlsplit(origin)
    if url.scheme != "https" or not url.hostname or url.username or origin != "https://" + url.netloc:
        raise ValueError("Use a bare HTTPS origin without a trailing slash")
    if len(cfg["AUTH_SECRET"]) < 32:
        raise ValueError("Use a random secret with at least 32 characters")
    Email(email=cfg["SUPPORT_EMAIL"])
    Email(email=cfg["MAIL_FROM"])
    paddle = provider or Paddle(cfg)
    db_path = Path(cfg["CHURNIQ_DB"]).resolve()
    if db_path.is_relative_to(WEB.resolve()):
        raise ValueError("Keep the database outside the web directory")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if paddle.mode == "live" and cfg.get("POLICIES_APPROVED") != "yes":
        raise ValueError("Review and approve all customer policies before charging")
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[url.hostname])

    @contextmanager
    def database():
        db = sqlite3.connect(db_path, timeout=6)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    with database() as db:
        db.executescript(DB_SCHEMA)
        if paddle.mode != "off":
            db.execute("INSERT OR IGNORE INTO metadata VALUES('environment',?)", (paddle.mode,))
        mode = db.execute("SELECT value FROM metadata WHERE key='environment'").fetchone()
        if mode and paddle.mode not in ("off", mode[0]):
            raise ValueError("Use separate sandbox and live databases")

    def throttle(key, count, window):
        now = time.time()
        with database() as db:
            db.execute("DELETE FROM limits WHERE until<=?", (now,))
            db.execute("INSERT INTO limits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET count=count+1",
                       (digest(key), now + window))
            current = db.execute("SELECT count FROM limits WHERE k=?", (digest(key),)).fetchone()[0]
        if current > count:
            raise HTTPException(429, "Too many requests. Wait a few minutes and try again.")

    def identify(db, request, optional=False, pro=False):
        token = digest(request.cookies.get(COOKIE, ""))
        account = db.execute("""SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.owner
                                WHERE token=? AND expires>?""", (token, time.time())).fetchone()
        if not optional and not account:
            raise HTTPException(401, "Sign in to continue.")
        if pro and not allowed(subscription(db, account["id"])):
            raise HTTPException(403, "An active Pro subscription is required.")
        return account

    @app.middleware("http")
    async def boundaries(request, call_next):
        path = request.url.path
        webhook = path == "/api/paddle/webhook"
        if request.method not in ("GET", "HEAD"):
            if not webhook and (request.headers.get("origin") != origin or
                                request.headers.get("x-churniq") != "1"):
                return JSONResponse({"detail": "Invalid request origin."}, status_code=403)
            length = request.headers.get("content-length", "")
            if not re.fullmatch("[0-9]{1,8}", length) or int(length) > (262144 if webhook else 4096):
                return JSONResponse({"detail": "Invalid body length."}, status_code=413)
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                return JSONResponse({"detail": "JSON required."}, status_code=415)
        response = await call_next(request)
        response.headers.update({
            "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY", "Cache-Control": "private, no-store",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Strict-Transport-Security": "max-age=31536000",
            "Content-Security-Policy": (
                "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
                "form-action 'self'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; "
                + ("script-src 'self' https://cdn.paddle.com; frame-src https://*.paddle.com; "
                   "connect-src 'self' https://*.paddle.com" if path == "/checkout"
                   else "script-src 'self'; connect-src 'self'")
            )
        })
        return response

    @app.exception_handler(RequestValidationError)
    async def bad_input(_, exc):
        return JSONResponse({"detail": "Check your inputs and try again."}, status_code=422)

    @app.get("/health")
    def health():
        with database() as db:
            db.execute("SELECT count(*) FROM metadata").fetchone()
        return {"status": "ok"}

    @app.get("/service.json")
    def state(request: Request):
        with database() as db:
            user = identify(db, request, optional=True)
            sub = subscription(db, user["id"]) if user else None
            return {"hosted": True, "email": user["email"] if user else None,
                    "operator": cfg["OPERATOR_NAME"], "support": cfg["SUPPORT_EMAIL"],
                    "billing": paddle.mode, "pro": allowed(sub),
                    "subscription": sub["state"] if sub else None,
                    "periodEnd": sub["expires"] if sub else None}

    def code_digest(email, code):
        return hmac.new(cfg["AUTH_SECRET"].encode(), (email + ":" + code).encode(),
                        hashlib.sha256).hexdigest()

    @app.post("/api/auth/start")
    def start(payload: Email, request: Request):
        email = payload.email.lower()
        throttle("send:" + request.client.host, 12, 900)
        throttle("mail:" + email, 3, 600)
        throttle("total", 200, 3600)
        code = f"{secrets.randbelow(100_000_000):08d}"
        now = time.time()
        with database() as db:
            db.execute("DELETE FROM challenges WHERE expires<=?", (now,))
            db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
            db.execute("INSERT OR REPLACE INTO challenges VALUES(?,?,?,5)",
                       (email, code_digest(email, code), now + 600))
        try:
            send(cfg, email, code)
        except (OSError, smtplib.SMTPException):
            with database() as db:
                db.execute("DELETE FROM challenges WHERE email=? AND digest=?",
                           (email, code_digest(email, code)))
            raise HTTPException(503, "Email delivery failed. Please try again later.") from None
        return {"sent": True}

    @app.post("/api/auth/verify")
    def verify(payload: Challenge, request: Request, response: Response):
        email = payload.email.lower()
        throttle("verify:" + request.client.host, 40, 900)
        token = secrets.token_urlsafe(32)
        with database() as db:
            row = db.execute("SELECT * FROM challenges WHERE email=?", (email,)).fetchone()
            valid = (row and row["expires"] > time.time() and row["attempts"] > 0
                     and hmac.compare_digest(code_digest(email, payload.code), row["digest"]))
            if valid:
                db.execute("DELETE FROM challenges WHERE email=?", (email,))
                db.execute("INSERT OR IGNORE INTO accounts VALUES(?,?)",
                           (secrets.token_hex(16), email))
                owner = db.execute("SELECT id FROM accounts WHERE email=?", (email,)).fetchone()[0]
                db.execute("DELETE FROM sessions WHERE token=?", (digest(request.cookies.get(COOKIE, "")),))
                db.execute("INSERT INTO sessions VALUES(?,?,?)", (digest(token), owner, time.time()+TTL))
            elif row:
                db.execute("UPDATE challenges SET attempts=attempts-1 WHERE email=?", (email,))
        if not valid:
            raise HTTPException(401, "Invalid or expired code. Request another if needed.")
        response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, secure=True, samesite="lax")
        return {"ok": True}

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response):
        with database() as db:
            db.execute("DELETE FROM sessions WHERE token=?", (digest(request.cookies.get(COOKIE, "")),))
        response.delete_cookie(COOKIE, secure=True, httponly=True, samesite="lax")
        return {"ok": True}

    @app.get("/api/history")
    def history(request: Request):
        with database() as db:
            user = identify(db, request, pro=True)
            return [json.loads(row[0]) for row in db.execute(
                "SELECT summary FROM reports WHERE owner=? ORDER BY day DESC, currency",
                (user["id"],))]

    @app.post("/api/history")
    def save(payload: Report, request: Request):
        with database() as db:
            user = identify(db, request, pro=True)
            db.execute("INSERT OR REPLACE INTO reports VALUES(?,?,?,?)",
                       (user["id"], payload.day.isoformat(), payload.currency, payload.model_dump_json()))
        return {"ok": True}

    @app.post("/api/history/clear")
    def clear(request: Request):
        with database() as db:
            user = identify(db, request)
            db.execute("DELETE FROM reports WHERE owner=?", (user["id"],))
        return {"ok": True}

    @app.post("/api/checkout")
    def checkout(request: Request):
        if paddle.mode == "off":
            raise HTTPException(503, "Checkout is disabled")
        with database() as db:
            owner = identify(db, request)["id"]
            sub = subscription(db, owner)
            if sub and sub["state"] != "canceled":
                raise HTTPException(409, "Manage your existing subscription in the billing portal.")
        throttle("checkout:" + owner, 10, 600)
        # Claim a slot before talking to the provider. Repeat requests resume
        # the same transaction. Do not hold a write lock across the HTTP call.
        claim = "pending_" + secrets.token_hex(12)
        with database() as db:
            current = subscription(db, owner)
            if current and current["state"] != "canceled":
                raise HTTPException(409, "Manage your existing subscription in the billing portal.")
            pending = db.execute(
                "SELECT * FROM checkouts WHERE owner=? AND closed=0 ORDER BY created DESC LIMIT 1",
                (owner,)).fetchone()
            if pending:
                if pending["id"].startswith("txn_"):
                    return {"url": "/checkout?_ptxn=" + pending["id"]}
                if time.time() - pending["created"] < 60:
                    raise HTTPException(409, "Checkout is already starting. Try again shortly.")
                db.execute("DELETE FROM checkouts WHERE id=?", (pending["id"],))
            db.execute("INSERT INTO checkouts(id,owner,created) VALUES(?,?,?)",
                       (claim, owner, time.time()))
        try:
            txn = paddle.transaction()
        except Exception:
            with database() as db:
                db.execute("DELETE FROM checkouts WHERE id=?", (claim,))
            raise
        with database() as db:
            result = db.execute("UPDATE checkouts SET id=? WHERE id=?", (txn, claim))
            if result.rowcount != 1:
                raise HTTPException(409, "Checkout session expired. Please try again.")
        return {"url": "/checkout?_ptxn=" + txn}

    @app.get("/checkout", response_class=HTMLResponse)
    def checkout_page(request: Request):
        with database() as db:
            owner = identify(db, request)["id"]
            txn = request.query_params.get("_ptxn", "")
            row = db.execute("SELECT 1 FROM checkouts WHERE owner=? AND id=? AND closed=0",
                             (owner, txn)).fetchone()
        if paddle.mode == "off" or not row or not re.fullmatch(r"txn_[a-zA-Z0-9]+", txn):
            raise HTTPException(403, "Return to the app to start checkout.")
        from html import escape
        return f"""<!doctype html><html lang="en"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>ChurnIQ Pro checkout</title><link rel="stylesheet" href="/style.css">
        <body data-token="{escape(paddle.client)}" data-mode="{paddle.mode}">
        <main><h1>ChurnIQ Pro</h1><p id="message">Opening {paddle.mode} checkout…</p>
        <p>Use your ChurnIQ email to manage your billing later.</p>
        <a class="btn" href="/#workspace">Return to ChurnIQ</a></main>
        <script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
        <script type="module" src="/checkout.mjs"></script></body></html>"""

    @app.post("/api/portal")
    def billing_portal(request: Request):
        with database() as db:
            user = identify(db, request)
            sub = subscription(db, user["id"])
        if not sub:
            raise HTTPException(404, "No linked subscription.")
        throttle("portal:" + user["id"], 10, 600)
        return {"url": paddle.portal(sub, user["email"])}

    @app.post("/api/paddle/webhook")
    async def receive(request: Request):
        if paddle.mode == "off":
            raise HTTPException(404)
        event = verify_event(await request.body(), request.headers.get("paddle-signature", ""),
                             paddle.secret)
        with database() as db:
            return {"result": paddle.apply(db, event)}

    app.mount("/", StaticFiles(directory=WEB, html=True), name="dashboard")
    return app
