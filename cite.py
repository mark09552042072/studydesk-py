"""Citation and credit-line formatting. Mirrors the browser code in static/app.js so a paper
looks the same in the app, in a share page and in the study pack."""
import re


def _initials(given):
    return " ".join(x[0].upper() + "." for x in re.split(r"[\s-]+", given or "") if x)


def _end_dot(s):
    return s if re.search(r"[.?!]$", s) else s + "."


def doi_url(p):
    return "https://doi.org/" + p["doi"] if p.get("doi") else (p.get("url") or "")


def _authors(p):
    return [a for a in (p.get("authors") or []) if a.get("family")]


def _list_apa(a):
    n = [x["family"] + (", " + _initials(x.get("given")) if x.get("given") else "") for x in a]
    if not n:
        return ""
    if len(n) == 1:
        return n[0]
    if len(n) <= 20:
        return ", ".join(n[:-1]) + ", & " + n[-1]
    return ", ".join(n[:19]) + ", . . . " + n[-1]


def _list_mla(a):
    if not a:
        return ""
    f = a[0]["family"] + (", " + a[0]["given"] if a[0].get("given") else "")
    if len(a) == 1:
        return f
    if len(a) == 2:
        return f + ", and " + (a[1].get("given", "") + " " + a[1]["family"]).strip()
    return f + ", et al"


def _list_chicago(a):
    if not a:
        return ""
    first = a[0]["family"] + (", " + a[0]["given"] if a[0].get("given") else "")
    rest = [((x.get("given", "") + " ") if x.get("given") else "") + x["family"] for x in a[1:]]
    allv = [first] + rest
    if len(allv) == 1:
        return allv[0]
    return ", ".join(allv[:-1]) + ", and " + allv[-1]


def cite(p, style):
    au = _authors(p)
    t = p.get("title") or "Untitled"
    y = str(p.get("year") or "n.d.")
    v = p.get("venue") or ""
    u = doi_url(p)
    if style == "apa":
        la = _list_apa(au)
        parts = [_end_dot(la or t), "(" + y + ").", _end_dot(t) if la else "", v + "." if v else "", u]
        return re.sub(r"\s+", " ", " ".join(x for x in parts if x)).strip()
    if style == "mla":
        la = _list_mla(au)
        parts = [_end_dot(la) if la else "", "\u201c" + _end_dot(t) + "\u201d", v + "," if v else "",
                 y + "," if p.get("year") else "", re.sub(r"^https?://", "", u) + "." if u else ""]
        return re.sub(r"\s+", " ", re.sub(r",\s*\.", ".", " ".join(x for x in parts if x))).strip()
    if style == "chicago":
        la = _list_chicago(au)
        parts = [_end_dot(la) if la else "", "\u201c" + _end_dot(t) + "\u201d", v, "(" + y + ")." if p.get("year") else "", u + "." if u else ""]
        return re.sub(r"\.\.", ".", " ".join(x for x in parts if x))
    # bibtex
    first = re.sub(r"[^A-Za-z]", "", au[0]["family"]).lower() if au else "anon"
    word = re.sub(r"[^A-Za-z]", "", (t.split() or [""])[0]).lower()
    key = first + str(p.get("year") or "") + word
    bt = lambda s: re.sub(r"[{}\\]", "", str(s))
    names = " and ".join(x["family"] + (", " + x["given"] if x.get("given") else "") for x in au)
    lines = ["@article{" + key + ",", "  title = {" + bt(t) + "},"]
    if names:
        lines.append("  author = {" + bt(names) + "},")
    if p.get("year"):
        lines.append("  year = {" + str(p["year"]) + "},")
    if v:
        lines.append("  journal = {" + bt(v) + "},")
    if p.get("doi"):
        lines.append("  doi = {" + p["doi"] + "},")
    if u:
        lines.append("  url = {" + u + "}")
    else:
        lines[-1] = lines[-1].rstrip(",")
    lines.append("}")
    return "\n".join(lines)


def attribution(im):
    creator = im.get("creator") or ""
    s = "\u201c" + (im.get("title") or "Untitled") + "\u201d"
    if creator and creator != "Unknown":
        s += " by " + creator
    if im.get("year"):
        s += ", " + str(im["year"])
    s += ". " + (im.get("license") or "License unknown") + ". Source: " + (im.get("src") or "unknown")
    if im.get("page"):
        s += ". " + im["page"]
    return s + "."


def sort_key(p):
    au = _authors(p)
    return ((au[0]["family"] if au else p.get("title") or "")).lower()
