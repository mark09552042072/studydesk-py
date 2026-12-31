"""StudyDesk search service: Sturch's own search logic (routes/search.py), copied and run without Flask, accounts,
history logging or Smart search. Rules only; nothing here writes text with AI."""
import re
from concurrent.futures import ThreadPoolExecutor
from sturch.core import _safe_terms, hide_restricted_abstracts
from sturch.engine import (ALL_SOURCES, SOURCE_LABELS, read_filters, merge_dedupe, apply_filters_and_sort, search_sources,
                           term_in, rank_score, term_weights, sort_date)
from sturch.searchhelp import (synonym_terms, suggest_query, strong_terms, search_query, query_parts, parse_operators,
                               apply_operators)
try:
    from sturch import searchplus
except Exception:
    searchplus = None

def _hit(p, term, field):
    t, a = p.get("title") or "", p.get("abstract") or ""
    if field == "title":    return term_in(t, term)
    if field == "abstract": return term_in(a, term)
    return term_in(t, term) or term_in(a, term)

def _partial_matches(query, page, f, have_keys):
    """Google-style fallback: papers that contain SOME of the words, each tagged with
    the words it is missing. Rule-based only."""
    terms = strong_terms(_safe_terms(query))        # little and generic words (the, of, effect) are never 'missing'
    if len(terms) < 2 or f["field"] == "fulltext":     # we cannot check full text ourselves, so no "Missing" labels
        return []
    f2 = dict(f); f2["field"] = "both"      # let the filters pass; we check the field ourselves
    raw, _ = search_sources(query, page, f, loose=True)
    out = []
    for p in apply_filters_and_sort(merge_dedupe(raw), f2, query):
        key = (p.get("doi") or p.get("title") or "").lower()
        if key in have_keys:
            continue
        miss = [t for t in terms if not _hit(p, t, f["field"])]
        if not miss or len(miss) == len(terms):
            continue
        p["missing"] = miss
        out.append(p)
    w = term_weights(out, terms)             # missing a rare word costs more than missing a common one
    out.sort(key=lambda x: (sum(w.get(t, 1) for t in x["missing"]), -(x.get("citations") or 0)))
    return out

def _key(p):
    return (p.get("doi") or p.get("title") or "").lower()

def _safe_call(fn, *a):
    try:
        return fn(*a)
    except Exception:
        return []

_SRC_WORDS = {"timeout": "took too long to answer", "busy": "is busy right now and asked us to slow down",
              "unreachable": "could not be reached", "failed": "had a problem",
              "skipped": "was skipped to respect its one-request-every-3-seconds rule"}

def _source_notes(f):
    """Plain-language lines about sources that had trouble. Empty when everything answered."""
    st = f.get("src_status") or {}
    bad = {n: s["err"] for n, s in st.items() if s.get("err")}
    if not bad:
        return []
    if len(bad) == len(st):
        return ["None of the sources answered, which is usually a short outage. Wait a minute and search again."]
    got = [n for n, s in st.items() if n not in bad and s.get("n")]
    notes = []
    for n, e in bad.items():
        word = _SRC_WORDS.get(e) or ("had a problem (" + e + ")")
        notes.append("%s %s%s." % (n, word, (", so these results come from " + " and ".join(got)) if got else ""))
    return notes

def _synonym_matches(query, page, f, have_keys):
    """Papers that use a synonym instead of one of your words (student -> learner, ...).
    Each is tagged with the synonym that matched. arXiv is skipped here because it limits
    us to one request every 3 seconds."""
    terms = _safe_terms(query)
    variants = []
    for t in terms:
        for s in synonym_terms(t)[:1]:
            variants.append((s, " ".join(s if x == t else x for x in terms)))
    f2 = dict(f); f2["sources"] = [s for s in f["sources"] if s != "arxiv"]
    if not variants or not f2["sources"]:
        return []
    out = []
    for syn, q2 in variants[:2]:
        raw, _ = search_sources(q2, page, f2)
        for p in apply_filters_and_sort(merge_dedupe(raw), f2, q2):
            k = _key(p)
            if not k or k in have_keys:
                continue
            have_keys.add(k)
            p["via"] = syn
            out.append(p)
    out.sort(key=lambda x: -(x.get("score") or 0))
    return out

def _highlight_words(query, results):
    """Words the page should highlight: your search words plus any synonym that matched."""
    words = [w.lower() for w in strong_terms(_safe_terms(query))]      # generic words are not highlighted
    for p in results:
        if p.get("via"):
            words += [w.lower() for w in re.findall(r"[A-Za-z0-9\-]+", p["via"])]
    return [w for w in dict.fromkeys(words) if len(w) > 1]

def _mark_fulltext(results, query, f):
    """Full-text mode: OpenAlex looked inside the paper for your words. When a paper does not show them
    in its title or abstract, say so, so nobody wonders why it matched. We never read or store the text."""
    if f.get("field") != "fulltext":
        return
    terms = strong_terms(_safe_terms(query))
    for p in results:
        if not (p.get("data_source") or "").lower().startswith("openalex"):
            continue
        shown = (p.get("title") or "") + " " + (p.get("abstract") or "")
        if terms and not all(term_in(shown, t) for t in terms):
            p["fulltext_hit"] = True

def _rank(results, query, f, resort=True):
    """Score every paper against ALL the words you typed (generic and bracketed words count a
    little; rare words count more), then order by that score when 'Best match' is selected."""
    parts = query_parts(query)
    terms, optional = parts["all"], parts["optional"]
    if terms:
        main = [t for t in strong_terms(terms) if t not in optional]
        weights = term_weights(results, main)
        for p in results:
            p["score"] = round(rank_score(p, terms, f, weights, optional), 2)
        if resort and f["sort"] == "match":
            results.sort(key=lambda x: (x["score"], x.get("citations") or 0), reverse=True)
    return results


def _run_plain(query, page, f, post=None):
    sq = search_query(query)          # words that must match: little words (the, of, vs) are not required
    raw, total = search_sources(sq, page, f)
    results = _rank(apply_filters_and_sort(merge_dedupe(raw), f, sq), query, f)
    strict_count = len(results)
    _mark_fulltext(results, sq, f)
    relaxed = False
    if page == 1 and len(results) < 10:
        keys = {_key(p) for p in results}
        with ThreadPoolExecutor(max_workers=2) as ex2:
            fs = ex2.submit(_safe_call, _synonym_matches, sq, page, f, set(keys))
            fp = ex2.submit(_safe_call, _partial_matches, sq, page, f, set(keys))
            syn_raw, part_raw = fs.result() or [], fp.result() or []
        try:
            syn = _rank(syn_raw, query, f)[:10]
            if syn:
                results = results + syn
        except Exception:
            pass
        try:
            keys = {_key(p) for p in results}
            part_raw = [p for p in part_raw if _key(p) not in keys]
            extra = _rank(part_raw, query, f, resort=False)[:20 - len(results)]
            if extra:
                results = results + extra
                relaxed = True
        except Exception:
            pass
    if post:
        results = post(results)
    if searchplus:
        try:
            searchplus.annotate(results, query)
        except Exception:
            pass
    hide_restricted_abstracts(results)
    suggestion = ""
    if page == 1 and strict_count < 10:
        try:
            suggestion = suggest_query(query, results)
        except Exception:
            suggestion = ""
    return {"results": results, "total": max(total or 0, len(results)) if not relaxed else len(results), "query": query,
            "page": page, "relaxed": relaxed, "highlight": _highlight_words(query, results), "did_you_mean": suggestion,
            "source_notes": _source_notes(f), "sources_used": [SOURCE_LABELS[s] for s in f["sources"]]}


def run_search(query, page, args):
    """Search the way Sturch does, including "exact phrase", a OR b, -word, intitle:word and author:Name.
    `args` is a dict of the filter values (see engine.read_filters)."""
    f = read_filters(args.get)
    ops = parse_operators(query)
    if not ops["active"]:
        return _run_plain(query, page, f)
    base = {"query": query, "page": page, "relaxed": False, "highlight": [], "did_you_mean": "", "operators": ops["summary"],
            "sources_used": [SOURCE_LABELS[s] for s in f["sources"]], "source_notes": []}
    if not ops["variants"]:
        base.update({"results": [], "total": 0, "operators_note": "Add at least one topic word. author: and -word only narrow a search."})
        return base
    merged, seen, hl, relaxed, notes = [], set(), [], False, []
    for v in ops["variants"]:
        r = _run_plain(v, page, dict(f), post=lambda rs: apply_operators(rs, ops))
        relaxed = relaxed or r["relaxed"]
        notes += [n for n in r["source_notes"] if n not in notes]
        hl += [w for w in r["highlight"] if w not in hl]
        for p in r["results"]:
            k = _key(p)
            if k and k in seen:
                continue
            seen.add(k); merged.append(p)
    full = [p for p in merged if not p.get("missing")]
    part = [p for p in merged if p.get("missing")]
    if f["sort"] == "recent":   full.sort(key=lambda x: (sort_date(x), x.get("citations") or 0), reverse=True)
    elif f["sort"] == "cited":  full.sort(key=lambda x: x.get("citations") or 0, reverse=True)
    else:                       full.sort(key=lambda x: (x.get("score") or 0, x.get("citations") or 0), reverse=True)
    part.sort(key=lambda x: len(x["missing"]))
    base.update({"results": full + part, "total": len(merged), "relaxed": relaxed, "highlight": hl, "source_notes": notes})
    return base
