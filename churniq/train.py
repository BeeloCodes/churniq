"""Run with python -m churniq.train. Keep private models outside web/."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss,
                             log_loss, roc_auc_score)
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .predict import contribution, predict
from .schema import Account, FEATURES
from .synthetic import demo_data, training_data

ROOT = Path(__file__).resolve().parents[1]


def validate(frame):
    required = [*Account.model_fields, "snapshot_date", "churn_30d"]
    if set(frame) != set(required) or frame.isna().any().any():
        raise ValueError("Expected complete account fields, snapshot_date and churn_30d")
    if frame.customer_id.duplicated().any():
        raise ValueError("Training requires one snapshot per unique customer")
    if not frame.churn_30d.isin([0, 1]).all():
        raise ValueError("churn_30d must be 0 or 1")
    for row in frame[list(Account.model_fields)].to_dict("records"):
        Account.model_validate(row)
    frame["snapshot_date"] = pd.to_datetime(frame.snapshot_date, format="%Y-%m-%d")
    return frame.sort_values("snapshot_date")


def split(frame):
    # Fit / model selection / sigmoid calibration / final test. Purge dates
    # whose labels would still be unknown when the next partition begins.
    dates = frame.snapshot_date.unique()
    if len(dates) < 8:
        raise ValueError("Supply at least eight distinct snapshot dates")
    starts = [dates[int(len(dates) * f)] for f in (0, .60, 11/15, 13/15)]
    parts = []
    for start, end in zip(starts, [*starts[1:], dates[-1] + pd.Timedelta(days=31)]):
        part = frame[(frame.snapshot_date >= start)
                     & (frame.snapshot_date + pd.Timedelta(days=30) <= end)]
        if len(part) < 50 or part.churn_30d.nunique() < 2:
            raise ValueError("Each split needs 50+ rows and both classes after 30-day purging")
        parts.append(part)
    return parts


def metrics(y, p):
    y = np.asarray(y)
    top = np.argsort(-p, kind="stable")[:max(1, len(y) // 10)]
    bands = []
    for i in range(10):
        mask = np.minimum((p * 10).astype(int), 9) == i
        if mask.any():
            bands.append(dict(n=int(mask.sum()), predicted=float(p[mask].mean()),
                              observed=float(y[mask].mean())))
    return dict(roc_auc=roc_auc_score(y, p), average_precision=average_precision_score(y, p),
                log_loss=log_loss(y, p), brier=brier_score_loss(y, p),
                prevalence=float(y.mean()), top_decile_lift=float(y[top].mean() / y.mean()),
                calibration=bands)


def export(estimator, calibration, train):
    """Fold scaling and calibration into a per-feature sum with an intercept."""
    slope = float(calibration.coef_[0, 0])
    offset = float(calibration.intercept_[0])
    if slope <= 0:
        raise ValueError("Calibration failed. Inspect data and chronological drift.")
    terms = {k: dict(weight=0., steps=[]) for k in FEATURES}
    zeros = np.zeros((1, len(FEATURES)))
    # Start at the prediction for an all-zero vector, then remove its contributions.
    bias = float(estimator.decision_function(zeros)[0]) * slope + offset
    if isinstance(estimator, GradientBoostingClassifier):
        for tree in estimator.estimators_.ravel():
            t = tree.tree_
            if t.node_count == 1:
                continue
            scale = estimator.learning_rate * slope
            left, right = (float(t.value[i, 0, 0]) * scale for i in (1, 2))
            terms[FEATURES[t.feature[0]]]["steps"].append([float(t.threshold[0]), left, right])
    else:
        weights = estimator[1].coef_[0] * slope / estimator[0].scale_
        for name, weight in zip(FEATURES, weights):
            terms[name]["weight"] = float(weight)
    for key, term in terms.items():
        values, counts = np.unique(train[key], return_counts=True)
        term["center"] = float(np.average([contribution(term, v) for v in values], weights=counts))
        bias += term["center"] - contribution(term, 0)
    return dict(intercept=bias, terms=terms)


def train_model(frame, source):
    fit, select, calibrate, test = parts = split(validate(frame))
    x, xs, xc, xt = [part[list(FEATURES)].to_numpy() for part in parts]
    models = {
        "Logistic regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=500)),
        "Boosted stumps": GradientBoostingClassifier(
            n_estimators=180, learning_rate=.09, max_depth=1, min_samples_leaf=50, random_state=42
        ),
    }
    selection = {}
    for name, estimator in models.items():
        estimator.fit(x, fit.churn_30d)
        selection[name] = log_loss(select.churn_30d, estimator.predict_proba(xs)[:, 1])
    winner = min(selection, key=selection.get)
    estimator = models[winner]
    cal = LogisticRegression(C=1000).fit(estimator.decision_function(xc)[:, None], calibrate.churn_30d)
    p = cal.predict_proba(estimator.decision_function(xt)[:, None])[:, 1]
    model = export(estimator, cal, fit)
    portable = [predict(model, r)["probability"] for r in test.to_dict("records")]
    np.testing.assert_allclose(portable, p, atol=1e-10, rtol=0)
    model.update(
        version=1, source=source, name=winner, selection=selection,
        splits=[dict(n=len(part), start=str(part.snapshot_date.min().date()),
                     end=str(part.snapshot_date.max().date())) for part in parts],
        metrics=metrics(test.churn_30d, p),
        baseline_brier=brier_score_loss(test.churn_30d, np.full(len(test), fit.churn_30d.mean())),
        reference={name: [float(fit[name].mean()), float(fit[name].std(ddof=0))]
                   for name in FEATURES},
    )
    return model


def write_demo(model):
    history = []
    for date, df in demo_data():
        rows = df.to_dict("records")
        scores = np.array([predict(model, row)["probability"] for row in rows])
        history.append(dict(date=date, count=len(rows), rate=float(scores.mean()),
                            high=int((scores >= .6).sum()), loss=float(scores @ df.monthly_revenue)))
    df.head(12).to_csv(ROOT / "examples/customers.csv", index=False)
    (ROOT / "web/demo.json").write_text(json.dumps(dict(history=history, rows=rows),
                                                   separators=(",", ":")) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, help="Local labeled history. Never published by this command.")
    parser.add_argument("--out", type=Path, help="Output JSON, required with --csv.")
    args = parser.parse_args()
    if args.csv and not args.out:
        parser.error("Set --out private/model.json for customer data")
    path = args.out or ROOT / "web/model.json"
    if args.csv and path.resolve().is_relative_to((ROOT / "web").resolve()):
        parser.error("Never put private training results in the public web folder")
    df = (pd.read_csv(args.csv, dtype={"customer_id": str}, keep_default_na=False)
          if args.csv else training_data())
    model = train_model(df, "custom" if args.csv else "synthetic")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(model, indent=2, allow_nan=False) + "\n")
    if not args.csv and not args.out:
        write_demo(model)
    print(json.dumps({k: v for k, v in model.items() if k not in ("terms", "reference")}, indent=2))


if __name__ == "__main__":
    main()
