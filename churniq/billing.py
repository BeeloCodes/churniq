"""Paddle Billing adapter. Keep API keys and notification secrets on the server."""

import hashlib
import hmac
import json
import re
import time
from datetime import datetime
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException


def timestamp(value):
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if moment.tzinfo is None:
            raise ValueError
        return moment.timestamp()
    except (ValueError, TypeError, AttributeError, OverflowError):
        raise HTTPException(400, "Invalid billing timestamp") from None


def verify_event(body, signature, secret):
    parts = [p.strip().partition("=") for p in signature.split(";")]
    times = [v for k, _, v in parts if k == "ts"]
    signatures = [v for k, _, v in parts if k == "h1" and re.fullmatch("[a-f0-9]{64}", v)]
    if len(times) == 1 and re.fullmatch(r"[0-9]{9,11}", times[0]):
        signed = times[0].encode() + b":" + body
        digest = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
        if abs(time.time() - int(times[0])) <= 5 and any(
            hmac.compare_digest(digest, s) for s in signatures
        ):
            try:
                event = json.loads(body)
                if isinstance(event, dict) and isinstance(event.get("data"), dict):
                    return event
            except (ValueError, UnicodeError):
                pass
            raise HTTPException(400, "Invalid notification payload")
    raise HTTPException(401, "Invalid notification signature")


class Paddle:
    """One store and one approved monthly price per installation."""

    def __init__(self, config):
        self.mode = config["BILLING_MODE"]
        self.origin = config["APP_ORIGIN"]
        self.price = config.get("PADDLE_PRICE_ID", "")
        self.client = config.get("PADDLE_CLIENT_TOKEN", "")
        self.secret = config.get("PADDLE_WEBHOOK_SECRET", "")
        self.key = config.get("PADDLE_API_KEY", "")
        if self.mode not in ("off", "sandbox", "live"):
            raise ValueError("BILLING_MODE must be off, sandbox or live")
        if self.mode == "off":
            return
        if not (self.key and self.secret and re.fullmatch(r"pri_[a-zA-Z0-9]+", self.price)
                and self.client.startswith("test_" if self.mode == "sandbox" else "live_")):
            raise ValueError("Missing Paddle settings or wrong client token environment")
        self.base = ("https://sandbox-api.paddle.com" if self.mode == "sandbox"
                     else "https://api.paddle.com")
        if self.mode == "live" and config.get("APPROVE_LIVE_BILLING") != "yes":
            raise ValueError("Explicit operator approval is required to enable live billing")

    def request(self, method, path, payload=None):
        if self.mode == "off":
            raise HTTPException(503, "Checkout is disabled")
        try:
            response = httpx.request(method, self.base + path,
                                     headers={"Authorization": "Bearer " + self.key,
                                              "Paddle-Version": "1"},
                                     json=payload, timeout=8)
            response.raise_for_status()
            data = response.json()["data"]
            if not isinstance(data, dict):
                raise ValueError
            return data
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            raise HTTPException(502, "Billing provider unavailable. Please try again.") from None

    def transaction(self):
        price = self.request("GET", "/prices/" + self.price)
        cycle, amount = price.get("billing_cycle") or {}, price.get("unit_price") or {}
        if (price.get("status") != "active" or cycle.get("interval") != "month"
                or cycle.get("frequency") != 1 or price.get("trial_period")
                or amount.get("currency_code") != "USD" or str(amount.get("amount")) != "1900"):
            raise HTTPException(503, "The configured price does not match the Pro plan")
        obj = self.request("POST", "/transactions", {
            "items": [{"price_id": self.price, "quantity": 1}],
            "collection_mode": "automatic",
            "checkout": {"url": self.origin + "/checkout"},
        })
        txn = obj.get("id", "")
        if not re.fullmatch(r"txn_[a-zA-Z0-9]+", txn):
            raise HTTPException(502, "Unable to start checkout")
        return txn

    def portal(self, sub, email):
        # Never return another payer's signed portal link if a checkout URL
        # was forwarded or if an unrelated billing email was used.
        customer = sub["customer"]
        customer_info = self.request("GET", "/customers/" + customer)
        if customer_info.get("email", "").strip().lower() != email.lower():
            raise HTTPException(403, "Use the billing link in your receipt or contact support.")
        info = self.request("POST", "/customers/" + customer + "/portal-sessions",
                            {"subscription_ids": [sub["id"]]})
        url = info.get("urls", {}).get("general", {}).get("overview", "")
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.hostname not in (
            "customer-portal.paddle.com", "sandbox-customer-portal.paddle.com"
        ):
            raise HTTPException(502, "Unable to open the billing portal")
        return url

    def apply(self, db, event):
        """Apply a signed subscription event in one serialized DB transaction.

        Only the server-created checkout transaction can establish ownership.
        Newer lifecycle events for unknown IDs remain pending until creation.
        """
        eid, kind, data = event.get("event_id"), event.get("event_type"), event["data"]
        if not isinstance(eid, str) or not eid or not isinstance(kind, str):
            raise HTTPException(400, "Missing event metadata")
        if not kind.startswith("subscription."):
            return "ignored"
        if db.execute("SELECT 1 FROM events WHERE id=?", (eid,)).fetchone():
            return "duplicate"
        stamp = timestamp(event.get("occurred_at"))
        sid, customer = data.get("id", ""), data.get("customer_id", "")
        if not (isinstance(sid, str) and isinstance(customer, str)
                and re.fullmatch(r"sub_[a-zA-Z0-9]+", sid)
                and re.fullmatch(r"ctm_[a-zA-Z0-9]+", customer)):
            raise HTTPException(400, "Invalid subscription identifiers")
        existing = db.execute("SELECT * FROM subscriptions WHERE id=?", (sid,)).fetchone()
        owner = existing["owner"] if existing else None
        if existing and existing["customer"] != customer:
            raise HTTPException(409, "Subscription owner mismatch")
        if kind == "subscription.created":
            txn = data.get("transaction_id")
            row = db.execute("SELECT owner FROM checkouts WHERE id=?", (txn,)).fetchone()
            if row:
                if owner and owner != row["owner"]:
                    raise HTTPException(409, "Already assigned")
                owner = row["owner"]
                db.execute("UPDATE checkouts SET closed=1 WHERE id=?", (txn,))
                db.execute("UPDATE subscriptions SET owner=? WHERE id=?", (owner, sid))
        if not existing or stamp > existing["stamp"]:
            items = data.get("items") or []
            if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
                raise HTTPException(400, "Invalid subscription items")
            entitled = any((i.get("price") or {}).get("id") == self.price
                           and i.get("status", "active") == "active" for i in items)
            status = data.get("status") or "unknown"
            period = data.get("current_billing_period") or {}
            end = timestamp(period["ends_at"]) if period.get("ends_at") else 0
            change = data.get("scheduled_change") or {}
            if change.get("action") in ("cancel", "pause") and change.get("effective_at"):
                end = min(end, timestamp(change["effective_at"]))
            db.execute("""INSERT INTO subscriptions(id,owner,customer,state,eligible,expires,stamp)
                          VALUES(?,?,?,?,?,?,?)
                          ON CONFLICT(id) DO UPDATE SET state=excluded.state,
                          eligible=excluded.eligible,expires=excluded.expires,stamp=excluded.stamp""",
                       (sid, owner, customer, status, int(entitled), end, stamp))
        db.execute("INSERT INTO events VALUES(?,?)", (eid, time.time()))
        return "applied"
