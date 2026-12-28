"""Writes the one page recommendation from the numbers, and saves it as a Word file.

The Word file is built with the standard library only: a .docx is a zip of XML.
"""
import base64
import io
import json
import zipfile
from xml.sax.saxutils import escape


def num(x):
    return f"{round(x):,}"


def money(x):
    a = abs(x)
    return "$" + (f"{round(a, -3):,.0f}" if a >= 10000 else f"{round(a, -2):,.0f}")


def wait(m):
    if m < 1:
        return "under a minute"
    if m < 1.5:
        return "1 minute"
    if m < 90:
        return f"{round(m)} minutes"
    h, r = divmod(round(m), 60)
    return f"{h} hr {r} min" if r else f"{h} hr"


def pct(x):
    return f"{round(100 * x)}%"


def per100(part, whole):
    return round(100 * part / whole) if whole else 0


def join(parts):
    if len(parts) < 2:
        return "".join(parts)
    return ", ".join(parts[:-1]) + (", and " if len(parts) > 2 else " and ") + parts[-1]


def actions(p, b):
    """The things a manager would do, in plain words."""
    out = []
    gap = p["agents"] - b["agents"]
    if gap:
        out.append(f"schedule {p['agents']} people each weekday, {abs(gap)} {'more' if gap > 0 else 'fewer'} than last season")
    if p["menu"] > b["menu"]:
        out.append(f"let the phone menu finish {pct(p['menu'])} of calls")
    if not p["callback"]:
        out.append("stop offering callbacks")
    else:
        if p["cb_after"] != b["cb_after"]:
            out.append(f"offer a callback once the wait passes {round(p['cb_after'])} minutes")
        if p["cb_rule"] != b["cb_rule"]:
            out.append("return callbacks only when nobody is holding")
    if p["meetings"] != b["meetings"]:
        out.append("pause meetings and coaching for the week" if p["meetings"] == 0
                   else f"hold meetings and coaching to {round(p['meetings'])} minutes a person each day")
    if p["out"] < b["out"]:
        out.append(f"keep the share of people out to {pct(p['out'])}")
    if p["aht"] < b["aht"]:
        out.append(f"bring time per call down to {p['aht']:g} minutes")
    return out


def conditions(p, b):
    out = []
    if p["volume"] != 1:
        d = round(100 * (p["volume"] - 1))
        out.append(f"calls run {abs(d)}% {'above' if d > 0 else 'below'} last season")
    if p["new_share"] > 0:
        out.append(f"{pct(p['new_share'])} of the team is new and takes {pct(p['new_extra'])} longer per call")
    if p["out"] > b["out"]:
        out.append(f"{pct(p['out'])} of the team is out on a given day")
    if p["aht"] > b["aht"]:
        out.append(f"calls take {p['aht']:g} minutes")
    return out


def compose(d):
    p, b, r, l = d["plan"], d["base"], d["now"], d["last"]
    week = d["week"]["long"]
    acts, conds = actions(p, b), conditions(p, b)
    hung_now, hung_last = per100(r["gone"] + r["missed"], r["calls"]), per100(l["gone"] + l["missed"], l["calls"])
    sl_now, sl_last = r["live5"] / max(r["live"], 1), l["live5"] / max(l["live"], 1)
    w_now, w_last = r["wait_live"] / max(r["live"], 1), l["wait_live"] / max(l["live"], 1)
    helped_now, helped_last = (x["live"] + x["callbacks"] + x["menu"] for x in (r, l))
    extra_cost = d["cost_now"] - d["cost_last"]
    extra_help = helped_now - helped_last
    ask = "Recommendation: " + join(acts) + "." if acts else \
        "No change has been set yet. Go back to the plan, change something, and this page will rewrite itself."
    better = hung_now < hung_last
    why = [f"In this week last season, about {hung_last} of every 100 callers hung up. "
           f"Callers who held for an answer waited {wait(w_last)} on average, and {pct(sl_last)} of the calls answered were answered within 5 minutes."]
    if acts or conds:
        why.append(f"With this plan about {hung_now} of every 100 hang up, the average hold is {wait(w_now)}, "
                   f"and {pct(sl_now)} are answered within 5 minutes." if better or hung_now != hung_last else
                   f"With this plan hang ups stay near {hung_now} of every 100 and the average hold is {wait(w_now)}.")
    if conds:
        why.append("This assumes " + join(conds) + ".")
    if abs(extra_cost) >= 500:
        line = f"It costs about {money(extra_cost)} {'more' if extra_cost > 0 else 'less'} for the week in pay and benefits"
        if extra_cost > 0 and extra_help > 50:
            line += f", or about ${extra_cost / extra_help:,.0f} for each of the {num(round(extra_help, -1))} extra callers helped"
        why.append(line + ".")
    head = ["", "Last season", "This plan"]
    table = [head,
             ["People scheduled each weekday", str(b["agents"]), str(p["agents"])],
             ["Answered within 5 minutes", pct(sl_last), pct(sl_now)],
             ["Average hold", wait(w_last), wait(w_now)],
             ["Hung up, of every 100 callers", str(hung_last), str(hung_now)],
             ["Callers helped", num(round(helped_last, -1)), num(round(helped_now, -1))],
             ["Cost of the week", money(d["cost_last"]), money(d["cost_now"])]]
    for o in d.get("others", [])[:2]:
        t, op = o["now"], o["plan"]
        vals = [o["name"], str(op["agents"]), pct(t["live5"] / max(t["live"], 1)), wait(t["wait_live"] / max(t["live"], 1)),
                str(per100(t["gone"] + t["missed"], t["calls"])), num(round(t["live"] + t["callbacks"] + t["menu"], -1)), money(o["cost"])]
        for row, v in zip(table, vals):
            row.append(v)
    risks = []
    for s in d.get("stress", []):
        t = s["now"]
        risks.append(f"{s['name']}: {pct(t['live5'] / max(t['live'], 1))} answered within 5 minutes, "
                     f"{per100(t['gone'] + t['missed'], t['calls'])} of every 100 hang up.")
    if d.get("needed"):
        risks.append(f"To answer {pct(d['target'])} within 5 minutes under these settings, schedule about {d['needed']} people.")
    steps = []
    if p["agents"] > b["agents"]:
        steps.append("Confirm headcount, start dates and training with team leads")
    if p["menu"] > b["menu"]:
        steps.append("Agree with the IT team which calls the phone menu will finish, and test it")
    if p["cb_after"] != b["cb_after"] or p["cb_rule"] != b["cb_rule"] or p["callback"] != b["callback"]:
        steps.append("Have the IT team change the callback settings and test them before the week starts")
    if p["meetings"] < b["meetings"]:
        steps.append("Move meetings and coaching to the week after")
    steps.append("Brief supervisors on the plan and the daily check")
    steps.append("Compare calls with the forecast every morning, and act if they run 10% over")
    return {"title": f"Staffing recommendation, week of {week}", "ask": ask, "why": why, "table": table,
            "risks": risks, "steps": steps,
            "basis": "Average of 16 simulated weeks, built from a state health insurance marketplace's published call reports. "
                     "Last season's team size is an estimate, because it is not published. Costs assume "
                     f"${p.get('rate', 35):g} an hour in pay and benefits."}


def brief(text):
    return json.dumps(compose(json.loads(text)))


# --- Word file -------------------------------------------------------------

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
NAVY = "1B3A5C"


def _run(text, bold=False, size=None, color=None):
    pr = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'
    if bold:
        pr += "<w:b/>"
    if color:
        pr += f'<w:color w:val="{color}"/>'
    if size:
        pr += f'<w:sz w:val="{size * 2}"/><w:szCs w:val="{size * 2}"/>'
    return f'<w:r><w:rPr>{pr}</w:rPr><w:t xml:space="preserve">{escape(text)}</w:t></w:r>'


def _para(runs, before=0, after=6, style=None, bullet=False):
    pr = f'<w:pStyle w:val="{style}"/>' if style else ""
    if bullet:
        pr += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
    pr += f'<w:spacing w:before="{before * 20}" w:after="{after * 20}"/>'
    return f"<w:p><w:pPr>{pr}</w:pPr>{runs}</w:p>"


def _table(rows, widths, numbers=False):
    border = "".join(f'<w:{s} w:val="single" w:sz="4" w:space="0" w:color="C3CADB"/>' for s in
                     ("top", "left", "bottom", "right", "insideH", "insideV"))
    x = f'<w:tbl><w:tblPr><w:tblW w:w="{sum(widths)}" w:type="dxa"/><w:tblBorders>{border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'
    x += "".join(f'<w:gridCol w:w="{w}"/>' for w in widths) + "</w:tblGrid>"
    for i, row in enumerate(rows):
        x += "<w:tr>" + ('<w:trPr><w:tblHeader/></w:trPr>' if i == 0 else "")
        for j, (c, w) in enumerate(zip(row, widths)):
            top = i == 0
            shade = f'<w:shd w:val="clear" w:color="auto" w:fill="{NAVY}"/>' if top else ""
            align = '<w:jc w:val="right"/>' if j and numbers else ""
            x += (f'<w:tc><w:tcPr><w:tcW w:w="{w}" w:type="dxa"/>{shade}<w:tcMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/>'
                  f'<w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tcMar></w:tcPr>'
                  f'<w:p><w:pPr><w:spacing w:before="0" w:after="0"/>{align}</w:pPr>{_run(c, bold=top or (j == 0 and numbers), size=10, color="FFFFFF" if top else None)}</w:p></w:tc>')
        x += "</w:tr>"
    return x + "</w:tbl>"


def word(text):
    """Return the brief as a base64 .docx."""
    d = json.loads(text)
    c = compose(d)
    body = _para(_run(c["title"], bold=True, size=18, color=NAVY), after=8, style="Title")
    body += _para(_run(c["ask"], bold=True, size=12), after=8)

    def h(t):
        return _para(_run(t, bold=True, size=13, color=NAVY), before=8, after=4, style="Heading1")

    body += h("Why") + "".join(_para(_run(t, size=11), after=4) for t in c["why"])
    n = len(c["table"][0]) - 1
    first = 3400
    body += h("What changes") + _table(c["table"], [first] + [(9360 - first) // n] * n, numbers=True)
    if c["risks"]:
        body += h("If things turn out differently") + "".join(_para(_run(t, size=11), after=3, bullet=True) for t in c["risks"])
    body += h("Next steps") + _table([["Step", "Owner", "Due"]] + [[s, "", ""] for s in c["steps"]], [5760, 2000, 1600])
    body += _para(_run(c["basis"], size=9, color="55607A"), before=10, after=0)
    doc = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{body}'
           '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1440" w:bottom="1080" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>')
    styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
              '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>')
    numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&#8226;"/><w:lvlJc w:val="left"/>'
                 '<w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')
    types = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
             '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
             '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
             '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    drels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
             '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in (("[Content_Types].xml", types), ("_rels/.rels", rels), ("word/document.xml", doc),
                           ("word/_rels/document.xml.rels", drels), ("word/styles.xml", styles), ("word/numbering.xml", numbering)):
            z.writestr(name, data)
    return base64.b64encode(buf.getvalue()).decode()
