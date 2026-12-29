"""Generate separate fictitious monthly cohorts for the gym walkthrough."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from churniq.synthetic import sample


def gym(n, seed, prefix):
    frame = sample(n * 3, seed)
    frame = frame.loc[frame.annual_plan == 0].head(n).copy()
    frame["monthly_revenue"] = [600 + 150 * (int(v) % 6) for v in frame.monthly_revenue]
    frame["customer_id"] = [f"{prefix}-{i+1:04}" for i in range(n)]
    return frame


if __name__ == "__main__":
    current = gym(240, 388, "M")
    current.drop(columns="churn_30d").to_csv(ROOT / "web/gym-example.csv", index=False)
    history = gym(300, 499, "H")
    history.insert(8, "snapshot_date", "2026-08-01")
    history.to_csv(ROOT / "web/history-example.csv", index=False)
