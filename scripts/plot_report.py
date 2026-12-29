"""Draw a data-bound, dependency-free results figure for the README."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
model = json.loads((ROOT / "web/model.json").read_text())
m = model["metrics"]
points = [(570 + b["predicted"] * 390, 211 - b["observed"] * 167, b["n"])
          for b in m["calibration"]]
line = " ".join(f"{x:.1f},{y:.1f}" for x, y, n in points)
circles = "".join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4" fill="#112c2c" stroke="#87edc8" stroke-width="2.5"><title>{n} accounts</title></circle>' for x, y, n in points)
grid = "".join(f'<path d="M570 {211-i*41.75} h390 M{570+i*97.5} 44v167"/>' for i in range(5))
svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 270" role="img">
<title>ChurnIQ synthetic test results and calibration curve</title>
<rect width="1024" height="270" rx="18" fill="#112c2c"/>
<g font-family="Arial, sans-serif" fill="#f4fffb">
<g transform="translate(40 34)" stroke-width="5.3" stroke-linecap="round" fill="none" stroke="#65e6bc">
<path d="M32 8.9a16 16 0 1 0 0 22.2 M26 14.6a8 8 0 1 0 0 10.8 M22 20h14"/></g>
<text x="91" y="66" font-size="35" letter-spacing="-1.4" font-weight="bold">Churn<tspan fill="#87edc8">IQ</tspan></text>
<text x="43" y="106" font-size="20">30-day subscription churn prediction</text>
<path d="M43 132h420" stroke="#34514e"/>
<g fill="#87edc8" font-size="33" font-weight="bold">
<text x="43" y="181">{m['roc_auc']:.3f}</text><text x="188" y="181">{m['brier']:.3f}</text>
<text x="314" y="181">{m['top_decile_lift']:.2f}×</text></g>
<g font-size="15" fill="#cde0dc"><text x="43" y="205">ROC-AUC</text>
<text x="188" y="205">Brier score</text><text x="314" y="205">Top decile lift</text>
<text x="43" y="243">{model['splits'][-1]['n']:,} held-out synthetic accounts</text></g>
<g font-size="14" fill="#d3e9e4">
<text x="570" y="29">Observed churn</text><text x="555" y="50" text-anchor="end">100%</text>
<text x="555" y="133" text-anchor="end">50%</text><text x="555" y="215" text-anchor="end">0%</text>
<text x="570" y="235" text-anchor="middle">0%</text><text x="765" y="235" text-anchor="middle">50%</text>
<text x="960" y="235" text-anchor="middle">100%</text>
<text x="765" y="255" text-anchor="middle">Predicted risk</text></g>
<g stroke="#30504b" fill="none">{grid}</g>
<path d="M570 211L960 44" stroke="#b3cdc7" stroke-width="1.7" stroke-dasharray="6 5"/>
<polyline fill="none" stroke="#58deb4" stroke-width="3.5" points="{line}"/>{circles}
</g></svg>"""
(ROOT / "docs/results.svg").write_text(svg + "\n")

