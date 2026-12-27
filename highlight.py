"""Key-sentence picker. Plain scoring by wording, no AI. Same rules as static/app.js."""
import re

MARKERS = [
    (r"\b(we (found|show|demonstrate|conclude|propose|present|find))\b", 3),
    (r"\b(results?|findings?)\b", 2),
    (r"\b(demonstrate[sd]?|reveal(s|ed)?|indicate[sd]?|suggest(s|ed)?)\b", 2),
    (r"\b(conclude[sd]?|conclusions?|in summary|overall)\b", 3),
    (r"\bsignificant(ly)?\b", 2),
    (r"\b(increase[sd]?|decrease[sd]?|reduce[sd]?|improve[sd]?|higher|lower)\b", 1),
    (r"\b(aim|objective|purpose)s?\b", 1),
    (r"\d+(\.\d+)?\s?%|\bp\s?[<=]\s?0?\.\d+", 2),
    (r"\b(this (study|paper|work|review))\b", 1),
]
_RE = [(re.compile(p, re.I), w) for p, w in MARKERS]


def sentences(text):
    t = re.sub(r"\s+", " ", text or "")
    return [s.strip() for s in re.findall(r"[^.!?]+(?:[.!?]+[\"')\]]*|$)", t) if len(s.strip()) > 20]


def score(s):
    n = sum(w for rx, w in _RE if rx.search(s))
    return n - 1 if len(s) > 280 else n


def pick_keys(sents, k=3):
    sc = [(i, score(s) + (0.5 if i == len(sents) - 1 else 0)) for i, s in enumerate(sents)]
    sc = [x for x in sc if x[1] >= 2]
    sc.sort(key=lambda x: (-x[1], x[0]))
    return {i for i, _ in sc[:k]}
