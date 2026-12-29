"""Reproducible subscription snapshots. No customer records are used."""

import numpy as np
import pandas as pd


def sample(n, seed, stress=0.0):
    rng = np.random.default_rng(seed)
    disengaged = rng.normal(stress, 1, n)
    tenure = rng.integers(1, 61, n)
    annual = rng.binomial(1, 0.32, n)
    idle = np.clip(np.rint(rng.exponential(5, n) * np.exp(0.87 * disengaged)), 0, 90).astype(int)
    frequency = 1 / (1 + np.exp(0.35 + 0.8 * disengaged))
    active = np.where(idle >= 30, 0, 1 + rng.binomial(np.maximum(0, 29 - idle), frequency))
    tickets = rng.poisson(np.exp(-0.23 + 0.48 * disengaged))
    failures = rng.poisson(0.17 * np.exp(disengaged * 0.4))
    price = rng.choice([29, 49, 79, 99, 149, 199, 249, 399, 599], n,
                       p=[.16, .18, .14, .16, .10, .09, .08, .06, .03])
    df = pd.DataFrame(dict(
        customer_id=[f"C{seed}-{i:05}" for i in range(n)], monthly_revenue=price,
        tenure_months=tenure, inactive_days=idle, active_days_30d=active,
        tickets_30d=tickets, failed_payments_30d=failures, annual_plan=annual,
    ))
    # Probabilistic non-linear outcomes with unobserved noise.
    logit = (-2.8 + 1.1 * (idle >= 7) + 1.25 * (idle >= 18)
             + 1.15 * (active <= 4) - 0.5 * (active >= 16)
             + 0.85 * (tenure <= 6) + 0.42 * (tenure <= 15)
             + 0.5 * np.minimum(tickets, 4) + 1.6 * np.minimum(failures, 2)
             - 1.2 * annual + rng.normal(0, 0.6, n))
    df["churn_30d"] = rng.binomial(1, 1 / (1 + np.exp(-logit)))
    return df


def training_data():
    frames = []
    for i, date in enumerate(pd.date_range("2024-01-01", periods=15, freq="31D")):
        frame = sample(1000, 100 + i, i * .01)
        frame["snapshot_date"] = date
        frames.append(frame)
    return pd.concat(frames, ignore_index=True)


def demo_data():
    # Each week is a separate cross-section, not a longitudinal churn claim.
    dates = pd.date_range("2026-09-15", periods=16, freq="W-TUE")
    stress = [0.36, 0.54, 0.25, 0.44, 0.57, 0.23, 0.31, 0.49,
              0.17, 0.09, 0.23, 0.15, -0.09, 0.13, -0.03, -0.18]
    for i, date in enumerate(dates):
        df = sample(800 + i * 16, 760 + i, stress[i]).drop(columns="churn_30d")
        if i == len(dates) - 1:
            first = "North Arc Lumen Coral Indigo Nova Atlas Nimbus Ember Slate Cobalt Verve Beacon Juniper Halcyon Birch Ivory Ocean Ever Grove Coast Open Cloud Oak Copper Marble Urban Aero Sol Bright Mango Meridian Vector Orbit Willow Aurora Pine Fern Spark Maple".split()
            last = "Labs Works Studio Media Systems Digital Data Health Supply Capital Tech Design Group HQ Cloud Way Space Metrics Network Finance Logic Energy Analytics Market Motion Press".split()
            names = [f"{a} {b}" for a in first for b in last]
            df["customer_id"] = np.random.default_rng(44).permutation(names)[:len(df)]
        yield str(date.date()), df
