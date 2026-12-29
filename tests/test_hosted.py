"""Exercise the hosted app without sending emails or contacting Paddle."""

from datetime import datetime, timezone
import hashlib
import hmac
import json
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import Mock

from fastapi.testclient import TestClient

from churniq.billing import Paddle
from churniq.hosted import create_app

ORIGIN = "https://churn.test"
REPORT = dict(day="2020-08-01", currency="EGP", count=240, high=42, rate=.245,
              loss=57923, revenue=238500)


class HostedTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.outbox = {}
        self.cfg = dict(APP_ORIGIN=ORIGIN, CHURNIQ_DB=str(Path(directory.name)/"account.db"),
                        AUTH_SECRET=secrets.token_urlsafe(40), MAIL_FROM="auth@example.test",
                        SMTP_HOST="localhost", SMTP_USER="test", SMTP_PASSWORD="unused",
                        SUPPORT_EMAIL="support@example.test", OPERATOR_NAME="Test Store",
                        BILLING_MODE="sandbox", PADDLE_PRICE_ID="pri_example",
                        PADDLE_CLIENT_TOKEN="test_example", PADDLE_API_KEY="fake",
                        PADDLE_WEBHOOK_SECRET=secrets.token_urlsafe(40))
        self.provider = Paddle(self.cfg)
        self.provider.transaction = Mock(return_value="txn_one")
        self.app = create_app(self.cfg, lambda _, email, code: self.outbox.update({email:code}),
                              self.provider)
        self.client = self.browser()
        self.time = int(time.time())

    def browser(self):
        return TestClient(self.app, base_url=ORIGIN, headers={"Origin":ORIGIN, "X-ChurnIQ":"1"})

    def login(self, email="alex@example.test"):
        self.assertEqual(self.client.post("/api/auth/start", json={"email":email}).status_code, 200)
        payload = {"email":email, "code":self.outbox[email]}
        response = self.client.post("/api/auth/verify",json=payload)
        self.assertEqual(response.status_code,200)
        return response

    def open_checkout(self):
        self.login()
        return self.client.post("/api/checkout",json={})

    def event(self, stamp=0, state="active", price="pri_example", txn="txn_one", sid="sub_123",
              end=86400):
        def fmt(offset):
            return datetime.fromtimestamp(self.time+offset,timezone.utc).isoformat()
        return {"event_id":f"evt_{sid}_{stamp}", "occurred_at":fmt(stamp),
                "event_type":"subscription.updated" if stamp else "subscription.created",
                "data":{"id":sid,"customer_id":"ctm_1","transaction_id":txn,"status":state,
                        "items":[{"price":{"id":price},"status":"active"}],
                        "current_billing_period":{"ends_at":fmt(end)}}}

    def notify(self, event, delay=0, tamper=False):
        ts=str(int(time.time())-delay)
        data=json.dumps(event).encode()
        sig=hmac.new(self.provider.secret.encode(),ts.encode()+b":"+data,hashlib.sha256).hexdigest()
        return self.client.post("/api/paddle/webhook",content=data+(b" " if tamper else b""),
                                headers={"Paddle-Signature":f"ts={ts};h1={sig}",
                                         "Content-Type":"application/json"})

    def state(self):
        return self.client.get("/service.json").json()

    def test_off_requires_server_and_never_accepts_a_payment(self):
        app=create_app({**self.cfg,"BILLING_MODE":"off"})
        client=TestClient(app,base_url=ORIGIN,headers={"Origin":ORIGIN,"X-ChurnIQ":"1"})
        self.assertEqual(client.post("/api/checkout",json={}).status_code,503)
        self.assertEqual(client.post("/api/paddle/webhook",json={}).status_code,404)
        self.assertEqual(client.get("/health").json()["status"],"ok")
        self.assertEqual(client.get("/api/predict").status_code,404)
        self.assertEqual(client.get("/").status_code,200)

    def test_environment_and_secret_guards(self):
        for override in [dict(AUTH_SECRET=""),dict(APP_ORIGIN="http://localhost"),
                         dict(BILLING_MODE="live",PADDLE_CLIENT_TOKEN="live_dummy"),
                         dict(BILLING_MODE="live",PADDLE_CLIENT_TOKEN="live_dummy",
                              APPROVE_LIVE_BILLING="yes",POLICIES_APPROVED="yes"),
                         dict(PADDLE_CLIENT_TOKEN="live_wrong")]:
            with self.assertRaises(ValueError):
                create_app({**self.cfg,**override})

    def test_one_time_code_cookie_and_logout(self):
        result=self.login()
        cookie=result.headers["set-cookie"].lower()
        for item in ("httponly","secure","samesite=lax"):
            self.assertIn(item,cookie)
        self.assertTrue(self.state()["hosted"])
        self.assertFalse(self.state()["pro"])
        self.assertNotIn(self.provider.secret,str(self.state()))
        email="alex@example.test"
        self.assertEqual(self.client.post("/api/auth/verify",json={
            "email":email,"code":self.outbox[email]}).status_code,401)
        self.assertEqual(self.client.post("/api/auth/logout",json={}).status_code,200)
        self.assertIsNone(self.state()["email"])

    def test_wrong_codes_exhaust_attempts(self):
        email="alex@example.test"
        self.client.post("/api/auth/start",json={"email":email})
        actual=self.outbox[email]
        wrong="00000000" if actual!="00000000" else "00000001"
        for code in [wrong]*5+[actual]:
            result=self.client.post("/api/auth/verify",json={"email":email,"code":code})
            self.assertEqual(result.status_code,401)

    def test_throttling_and_boundary(self):
        route="/api/auth/start"
        body={"email":"a@example.test"}
        self.assertEqual(self.client.post(route,json=body,headers={"Origin":"https://other.test"}).status_code,403)
        self.assertEqual(self.client.post(route,json={"email":"x"*4100}).status_code,413)
        for _ in range(3):
            self.assertEqual(self.client.post(route,json=body).status_code,200)
        self.assertEqual(self.client.post(route,json=body).status_code,429)

    def test_checkout_does_not_grant_access(self):
        self.assertEqual(self.client.get("/api/history").status_code,401)
        first=self.open_checkout().json()["url"]
        self.assertEqual(self.client.post("/api/checkout",json={}).json()["url"],first)
        self.provider.transaction.assert_called_once()
        self.assertEqual(self.client.get(first).status_code,200)
        self.assertEqual(self.client.get("/checkout?_ptxn=txn_wrong").status_code,403)
        self.assertEqual(self.client.get("/api/history").status_code,403)
        self.assertEqual(self.client.post("/api/history",json=REPORT).status_code,403)

    def test_signature_and_linkage(self):
        self.open_checkout()
        self.assertEqual(self.notify(self.event(),tamper=True).status_code,401)
        self.assertEqual(self.notify(self.event(),delay=90).status_code,401)
        self.assertEqual(self.notify(self.event(txn="txn_unrelated",sid="sub_other")).status_code,200)
        self.assertFalse(self.state()["pro"])
        self.notify(self.event(price="pri_other"))
        self.assertFalse(self.state()["pro"])

    def test_lifecycle_cannot_reactivate_from_old_event(self):
        self.open_checkout()
        self.assertEqual(self.notify(self.event()).json()["result"],"applied")
        self.assertTrue(self.state()["pro"])
        self.assertEqual(self.notify(self.event()).json()["result"],"duplicate")
        self.assertEqual(self.client.post("/api/checkout",json={}).status_code,409)
        self.notify(self.event(1,state="past_due"))
        self.assertFalse(self.state()["pro"])
        self.notify(self.event(2))
        self.assertTrue(self.state()["pro"])
        self.notify(self.event(5,state="canceled"))
        self.notify(self.event(4))
        self.assertFalse(self.state()["pro"])

    def test_out_of_order_event_and_expiry(self):
        self.open_checkout()
        self.notify(self.event(2,state="paused"))
        self.notify(self.event())
        self.assertEqual(self.state()["subscription"],"paused")
        self.notify(self.event(3,end=-1))
        self.assertFalse(self.state()["pro"])

    def test_aggregate_storage_isolated_and_can_be_erased(self):
        self.open_checkout()
        self.notify(self.event())
        route="/api/history"
        self.assertEqual(self.client.post(route,json=REPORT).status_code,200)
        self.assertEqual(self.client.post(route,json={**REPORT,"customer_id":"X"}).status_code,422)
        self.assertEqual(self.client.post(route,json={**REPORT,"high":243}).status_code,422)
        self.assertEqual(self.client.get(route).json(),[REPORT])
        first=self.client
        self.client=self.browser()
        self.provider.transaction.return_value="txn_second"
        self.login("second@example.test")
        self.client.post("/api/checkout",json={})
        self.notify(self.event(txn="txn_second",sid="sub_B"))
        self.assertTrue(self.state()["pro"])
        self.assertEqual(self.client.get(route).json(),[])
        self.client.post(route+"/clear",json={})
        self.assertEqual(first.get(route).json(),[REPORT])
        self.client=first
        self.notify(self.event(2,state="canceled"))
        self.assertEqual(self.client.get(route).status_code,403)
        self.assertEqual(self.client.post(route+"/clear",json={}).status_code,200)
        self.notify(self.event(3))
        self.assertEqual(self.client.get(route).json(),[])

    def test_portal_verifies_billing_email(self):
        self.open_checkout()
        self.notify(self.event())
        self.provider.request=Mock(return_value={"email":"another@example.test"})
        self.assertEqual(self.client.post("/api/portal",json={}).status_code,403)
        target="https://customer-portal.paddle.com/example"
        self.provider.request.side_effect=[{"email":"alex@example.test"},
                                           {"urls":{"general":{"overview":target}}}]
        self.assertEqual(self.client.post("/api/portal",json={}).json()["url"],target)

    def test_price_guard_and_request(self):
        paddle=Paddle(self.cfg)
        price={"status":"active","billing_cycle":{"interval":"month","frequency":1},
               "unit_price":{"currency_code":"USD","amount":"1900"}}
        paddle.request=Mock(side_effect=[price,{"id":"txn_test"}])
        self.assertEqual(paddle.transaction(),"txn_test")
        self.assertEqual(paddle.request.call_args.args[2]["checkout"]["url"],ORIGIN+"/checkout")
        paddle.request=Mock(return_value={**price,"unit_price":{"amount":"1000"}})
        from fastapi import HTTPException
        with self.assertRaises(HTTPException):
            paddle.transaction()

