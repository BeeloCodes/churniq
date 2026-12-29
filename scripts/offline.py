"""Assemble a portable gym pilot with embedded sample data. No remote services."""

import base64
import json
from pathlib import Path
import re
import sys

WEB = Path(__file__).resolve().parents[1] / "web"


def uri(name, content_type):
    return "data:" + content_type + ";base64," + base64.b64encode((WEB/name).read_bytes()).decode()


def assemble():
    html = (WEB / "index.html").read_text()
    css = (WEB / "style.css").read_text()
    for name in ("DMSans_400Regular.ttf", "DMSans_700Bold.ttf"):
        css = css.replace("assets/" + name, uri("assets/"+name, "font/ttf"))
    samples = {}
    for name in ("model.json", "demo.json", "service.json", "gym-example.csv", "history-example.csv"):
        text = (WEB/name).read_text()
        samples[name] = json.loads(text) if name.endswith(".json") else text
    sources = ["globalThis.churniqBundle=" + json.dumps(samples, separators=(",", ":")) + ";"]
    for name in ("assets/icons.mjs", "config.mjs", "engine.mjs", "evidence.mjs", "pilot.mjs", "app.mjs"):
        code = (WEB/name).read_text()
        code = re.sub(r"^import .*?;$", "", code, flags=re.M)
        code = re.sub(r"^export ", "", code, flags=re.M)
        sources.append(code)
    js = "\n".join(sources).replace("./assets/mark.svg", uri("assets/mark.svg", "image/svg+xml"))
    assert "</script" not in js.lower()
    html = html.replace("./assets/mark.svg",uri("assets/mark.svg","image/svg+xml"))
    html = html.replace('<link rel="stylesheet" href="./style.css">', "<style>"+css+"</style>")
    html = html.replace('<script type="module" src="./app.mjs"></script>', "")
    csp = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
           "img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'")
    html = html.replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="'+csp+'">')
    credits = "\n".join((WEB/"assets"/name).read_text() for name in ("OFL.txt","lucide-LICENSE.txt"))
    return html.replace("</body>", "<script type=\"module\">"+js+"</script>\n</body>") + "\n<!--"+credits+"-->\n"


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(assemble(), encoding="utf8")
