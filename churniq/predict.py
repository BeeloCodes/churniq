"""Portable, additive model inference. All contributions are in log-odds."""

from math import exp, fsum


def sigmoid(z):
    e = exp(-abs(z))
    return 1 / (1 + e) if z >= 0 else e / (1 + e)


def contribution(term, value):
    return term["weight"] * value + fsum(
        left if value <= cut else right for cut, left, right in term["steps"]
    )


def predict(model, account):
    effects = {
        name: contribution(term, account[name]) - term["center"]
        for name, term in model["terms"].items()
    }
    p = sigmoid(model["intercept"] + fsum(effects.values()))
    return {
        "customer_id": account["customer_id"],
        "probability": p,
        "risk": "High" if p >= .6 else "Medium" if p >= .3 else "Low",
        "expected_loss": round(account["monthly_revenue"] * p, 2),
        "effects": effects,
    }
