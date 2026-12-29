import json
import unittest

import numpy as np
from fastapi.testclient import TestClient

from churniq.api import app, MODEL, WEB
from churniq.predict import predict, sigmoid
from churniq.schema import Account, FEATURES
from churniq.synthetic import training_data
from churniq.train import split, train_model, validate

SAMPLE = json.loads((WEB / "demo.json").read_text())["rows"][0]


class TestTraining(unittest.TestCase):
    def test_splits_mature_before_next_window(self):
        parts = split(validate(training_data()))
        for prev, nxt in zip(parts, parts[1:]):
            self.assertGreaterEqual((nxt.snapshot_date.min() - prev.snapshot_date.max()).days, 30)
            self.assertFalse(set(prev.customer_id) & set(nxt.customer_id))

    def test_duplicate_rejected(self):
        frame = training_data()
        frame.loc[1, "customer_id"] = frame.loc[0, "customer_id"]
        with self.assertRaises(ValueError):
            validate(frame)

    def test_retrain_and_portability(self):
        # train_model compares all held-out predictions with native sklearn.
        model = train_model(training_data(), "synthetic")
        self.assertGreater(model["metrics"]["roc_auc"], .80)
        self.assertLess(model["metrics"]["brier"], model["baseline_brier"])
        for row in json.loads((WEB / "demo.json").read_text())["rows"][:12]:
            self.assertAlmostEqual(predict(model, row)["probability"],
                                   predict(MODEL, row)["probability"], places=4)

    def test_effects_reconstruct_score(self):
        r = predict(MODEL, SAMPLE)
        self.assertEqual(set(r["effects"]), set(FEATURES))
        self.assertAlmostEqual(sigmoid(MODEL["intercept"] + sum(r["effects"].values())),
                               r["probability"])

    def test_revenue_not_a_predictor(self):
        a = predict(MODEL, SAMPLE)
        b = predict(MODEL, dict(SAMPLE, monthly_revenue=0, customer_id="X"))
        self.assertEqual(a["probability"], b["probability"])
        self.assertEqual(b["expected_loss"], 0)

    def test_demo_scores_match_chart(self):
        demo = json.loads((WEB / "demo.json").read_text())
        probs = np.array([predict(MODEL, Account(**r).model_dump())["probability"] for r in demo["rows"]])
        last = demo["history"][-1]
        self.assertAlmostEqual(probs.mean(), last["rate"])
        self.assertEqual(sum(probs >= .6), last["high"])


class TestApi(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health(self):
        self.assertEqual(self.client.get("/health").json()["data"], "synthetic")

    def test_single_batch_parity(self):
        one = self.client.post("/api/predict", json=SAMPLE)
        batch = self.client.post("/api/batch", json={"customers": [SAMPLE]})
        self.assertEqual(one.status_code, 200)
        self.assertEqual(one.headers["cache-control"], "no-store")
        self.assertEqual(batch.json()["mean_risk"], one.json()["probability"])
        self.assertEqual(batch.json()["expected_loss"], one.json()["expected_loss"])

    def test_reject_invalid_accounts(self):
        for bad in [dict(annual_plan=2), dict(tickets_30d=-2), dict(monthly_revenue="NaN"),
                    dict(churn_30d=1), dict(customer_id="=secret"), dict(active_days_30d=31),
                    dict(active_days_30d=3, inactive_days=30), dict(inactive_days=0, active_days_30d=0)]:
            response = self.client.post("/api/predict", json={**SAMPLE, **bad})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("=secret", response.text)

    def test_reject_bad_batches(self):
        for rows in [[], [SAMPLE, SAMPLE], [SAMPLE] * 5001]:
            response = self.client.post("/api/batch", json={"customers": rows})
            self.assertEqual(response.status_code, 422)
