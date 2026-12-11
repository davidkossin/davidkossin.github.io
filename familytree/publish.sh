#!/usr/bin/env bash
# Publish the family tree data to https://dkossin.com/familytree/
#
#   familytree/publish.sh [--dry-run] [--no-push] [-m "commit message"]
#
# Reads   $FT_SRC/tree.json and $FT_SRC/photos/   (default FT_SRC=/workspace/familytree)
# Writes  <repo>/familytree/tree.json (index: structure), details.json (bio, facts, photos)
#         and <repo>/familytree/photos/
# Checks  JSON shape, unique ids, parent/spouse references (dangling refs warn; hard errors abort)
# Cleans  strips EXIF/metadata from photos, downsizes photos over 1600px (same file name and format)
# Privacy removes birth.date for every person with living:true from the published copy. In a living
#         person's own bio, fact text, photo captions and altNames, a full date is replaced by
#         "[date withheld]" only if it matches that person's own source birth date (any format), or if
#         it sits in an explicit birth context ("born", "B:", "birth", "Birthdate", "DOB" a few words
#         before it, same clause). Other dates (marriages, events, email attributions) stay.
#         A post-build check searches both published files for every living person's birth date in
#         any format and aborts if it is in that person's own record; hits in other records are warnings.
# Then    git commit + pull --rebase + push. Nothing is committed or pushed if validation fails.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DRY=0; PUSH=1; MSG=""; SUB=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; PUSH=0 ;;
    --no-push) PUSH=0 ;;
    --sub) shift; SUB="${1:-}" ;;
    -m|--message) shift; MSG="${1:-}" ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ -n "$SUB" ]; then
  [[ "$SUB" =~ ^[a-z0-9-]+$ ]] || { echo "Invalid --sub name: $SUB" >&2; exit 2; }
  SRC="${FT_SRC:-/workspace/familytree/$SUB}"
  REL="familytree/$SUB"
else
  SRC="${FT_SRC:-/workspace/familytree}"
  REL="familytree"
fi
DEST="$REPO/$REL"

command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }
[ -f "$SRC/tree.json" ] || { echo "Missing $SRC/tree.json" >&2; exit 1; }

# Stage into a temp dir first, so a validation failure leaves the repo untouched.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

python3 - "$SRC" "$STAGE" "$DEST" <<'PY'
import json, os, shutil, sys

src, stage, dest = sys.argv[1:4]
MAXPX = 1600
errors, warnings = [], []

# ---------- validate ----------
try:
    with open(os.path.join(src, "tree.json"), encoding="utf-8") as f:
        data = json.load(f)
except Exception as e:
    print("ERROR: tree.json is not valid JSON: %s" % e, file=sys.stderr); sys.exit(1)

people = data.get("people") if isinstance(data, dict) else None
if not isinstance(people, list):
    print("ERROR: tree.json must be an object with a 'people' array", file=sys.stderr); sys.exit(1)

ids = {}
for i, p in enumerate(people):
    if not isinstance(p, dict):
        errors.append("people[%d] is not an object" % i); continue
    pid = p.get("id")
    if pid is None or str(pid).strip() == "":
        errors.append("people[%d] (%s) has no id" % (i, p.get("name"))); continue
    pid = str(pid)
    if pid in ids:
        errors.append("duplicate id %r (people[%d] and people[%d])" % (pid, ids[pid], i))
    else:
        ids[pid] = i
    if not str(p.get("name") or "").strip():
        warnings.append("%s has no name" % pid)
    for key in ("parents", "spouses", "facts", "photos"):
        if p.get(key) is not None and not isinstance(p.get(key), list):
            errors.append("%s: %r must be an array" % (pid, key))

def refs(v):
    if not isinstance(v, list): return []
    return [str(x.get("id")) if isinstance(x, dict) else str(x) for x in v]

# ---------- ft14: possible (unproven) links ----------
# possible: true on a person, parent_link {"status": "possible", "note": ..., "sources": ...} on a child
# whose parent link is unproven. Flags (possible, parent_link.status) stay in the index; notes and
# sources go to details.json.
for p in people:
    if not isinstance(p, dict) or p.get("id") is None: continue
    pid = str(p["id"])
    if "possible" in p and not isinstance(p.get("possible"), bool):
        warnings.append("%s: 'possible' should be true or false (got %r)" % (pid, p.get("possible")))
    pl = p.get("parent_link")
    if pl is not None:
        if not isinstance(pl, dict):
            warnings.append("%s: parent_link must be an object (ignored)" % pid)
        elif str(pl.get("status") or "").strip().lower() != "possible":
            warnings.append("%s: parent_link.status %r is not 'possible'" % (pid, pl.get("status")))

for p in people:
    if not isinstance(p, dict) or p.get("id") is None: continue
    pid = str(p["id"])
    for key in ("parents", "spouses", "children"):
        for r in refs(p.get(key)):
            if r not in ids:
                warnings.append("%s: %s reference %r does not resolve (ignored by the page)" % (pid, key, r))
            elif r == pid:
                warnings.append("%s lists itself in %s" % (pid, key))

# ---------- living privacy ----------
import copy
src_people_original = copy.deepcopy(people)
stripped = 0
for p in people:
    if isinstance(p, dict) and (p.get("living") is True or str(p.get("living")).lower() == "true"):
        b = p.get("birth")
        if isinstance(b, dict) and b.get("date"):
            b["date"] = ""; stripped += 1
        elif isinstance(b, str) and b.strip():
            p["birth"] = ""; stripped += 1

if errors:
    print("Validation FAILED:", file=sys.stderr)
    for e in errors: print("  ERROR: " + e, file=sys.stderr)
    for w in warnings: print("  warn:  " + w, file=sys.stderr)
    sys.exit(1)

# ---------- living privacy: full dates in a living person's own bio/facts/captions/altNames ----------
# In a living:true person's own bio, fact text, photo caption and altNames, a full date (day + month
# + year) is replaced by "[date withheld]" only when it matches that person's own source birth date,
# in any format ("13 May 1956", "May 13, 1956", "10th March 2021", "3/20/2004", "10/23/1931", ISO
# 2004-03-20, 2-digit years, malformed years such as 29 Nov 19344), or when it sits in an explicit
# birth context. All other dates stay. Deceased people's text is not changed (Family Tree's source
# cleanup already put "[date withheld]" in some deceased bios, and that is kept).
import re
REDACTED = "[date withheld]"
MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august",
               "september", "october", "november", "december"]
MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_MONTHW = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
_DAY = r"(\d{1,2})(?:st|nd|rd|th)?"

def month_num(s):
    s = s.lower().rstrip(".")
    for i, n in enumerate(MONTH_NAMES):
        if n == s or n[:3] == s or (s == "sept" and i == 8):
            return i + 1
    return None

def parse_birth(dt):
    """-> (day, month, year) for a full birth date, else None (year-only, month+year, empty)."""
    if not isinstance(dt, str):
        return None
    core = re.sub(r"^(abt\.?|about|bef\.?|before|aft\.?|after|cal\.?|calculated|est\.?|estimated|circa|c\.?)\s+", "", dt.strip(), flags=re.I).strip()
    m = re.match(r"^" + _DAY + r"\.?\s+(" + _MONTHW + r")\.?,?\s+(\d{3,5})$", core, re.I)
    if m and month_num(m.group(2)):
        return int(m.group(1)), month_num(m.group(2)), m.group(3)
    m = re.match(r"^(" + _MONTHW + r")\.?\s+" + _DAY + r",?\s+(\d{3,5})$", core, re.I)
    if m and month_num(m.group(1)):
        return int(m.group(2)), month_num(m.group(1)), m.group(3)
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", core)
    if m:
        return int(m.group(3)), int(m.group(2)), m.group(1)
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", core)
    if m:
        return int(m.group(2)), int(m.group(1)), m.group(3)
    return None

_DATE_PATTERNS = [
    ("dmy", re.compile(r"(?<![\w])" + _DAY + r"\.?\s+(?:of\s+)?(" + _MONTHW + r")\.?(?:\s*,\s*|\s+)(\d{2,5})(?!\d)", re.I)),
    ("mdy", re.compile(r"(?<![\w])(" + _MONTHW + r")\.?\s+" + _DAY + r"(?:\s*,\s*|\s+)(\d{2,5})(?!\d)", re.I)),
    ("iso", re.compile(r"(?<!\d)(\d{4})([/.\-])(\d{1,2})\2(\d{1,2})(?!\d)")),
    ("num", re.compile(r"(?<![\d/.\-])(\d{1,2})([/.\-])(\d{1,2})\2(\d{2,5})(?!\d)")),
]

def find_full_dates(t):
    """-> list of (start, end, [(day, month, year_str), ...]) ; numeric dates give both m/d and d/m readings."""
    spans = []
    for name, rx in _DATE_PATTERNS:
        for m in rx.finditer(t):
            if any(m.start() < e and m.end() > s for s, e, _ in spans):
                continue
            g = m.groups(); cands = []
            if name == "dmy":
                mo = month_num(g[1])
                if mo and 1 <= int(g[0]) <= 31:
                    cands.append((int(g[0]), mo, g[2]))
            elif name == "mdy":
                mo = month_num(g[0])
                if mo and 1 <= int(g[1]) <= 31:
                    cands.append((int(g[1]), mo, g[2]))
            elif name == "iso":
                if 1 <= int(g[2]) <= 12 and 1 <= int(g[3]) <= 31:
                    cands.append((int(g[3]), int(g[2]), g[0]))
            elif name == "num":
                a, b, y = int(g[0]), int(g[2]), g[3]
                if 1 <= a <= 12 and 1 <= b <= 31:
                    cands.append((b, a, y))          # m/d/y
                if 1 <= b <= 12 and 1 <= a <= 31 and a != b:
                    cands.append((a, b, y))          # d/m/y
            if cands:
                spans.append((m.start(), m.end(), cands))
    spans.sort()
    return spans

def year_matches(found, birth_year):
    if found == birth_year:
        return True
    if len(found) == 2 and len(birth_year) == 4 and birth_year.endswith(found):
        return True
    if abs(len(found) - len(birth_year)) == 1 and (found.startswith(birth_year) or birth_year.startswith(found)):
        return True   # malformed year such as 19344 for 1934
    return False

def is_own_birth(cands, birth):
    if not birth:
        return False
    return any(c[0] == birth[0] and c[1] == birth[1] and year_matches(c[2], birth[2]) for c in cands)

_URL_RX = re.compile(r"(?:https?://|www\.)\S*", re.I)
def in_url(t, start, end):
    return any(m.start() <= start and end <= m.end() for m in _URL_RX.finditer(t))

import re
BIRTH_KW = re.compile(r"(\bborn\b|\bB:|\bbirth(?:date|day)?\b|\bd\.?\s?o\.?\s?b\b\.?|(?<![\w.])b\.(?=\s*(?:\d|" + _MONTHW + r")))", re.I)
NONBIRTH_KW = re.compile(r"\b(email|e-mail|facebook|fb|post|contributed|married|marriage|divorced|wedding|naturali[sz]\w*|died|death|published|article)\b", re.I)
BOUND = re.compile(r"[.!?](?=\s|$)|\n|;|\(|\)")
def birth_context(t, start):
    """True if a birth keyword sits a few words before position `start`, in the same clause,
    with no other-event/attribution keyword in between."""
    before = t[max(0, start - 160):start]
    cuts = [m.end() for m in BOUND.finditer(before)]
    clause = before[max(cuts):] if cuts else before
    kws = list(BIRTH_KW.finditer(clause))
    if not kws: return False
    kw = kws[-1]
    between = clause[kw.end():]
    if NONBIRTH_KW.search(between): return False
    if len(re.findall(r"\S+", between)) > 8: return False
    return True

def redact_full_dates(t, birth=None):
    """Replace with REDACTED only the full dates in t that match `birth` (the person's own source
    birth date) or that sit in an explicit birth context. Returns (text, count)."""
    if not isinstance(t, str) or not t:
        return t, 0
    spans = find_full_dates(t)
    n = 0
    for s, e, cands in reversed(spans):
        if is_own_birth(cands, birth) or birth_context(t, s):
            t = t[:s] + REDACTED + t[e:]
            n += 1
    return t, n

# ---------- split: tree.json = index (structure), details.json = bio/facts/photos ----------
# The page draws the tree from the index and loads details.json in the background (or when a
# panel opens). Both are minified (no whitespace) so they gzip well on GitHub Pages.
# "lines" (family-line tags) stays in the index: the page filters by side before details.json loads.
DETAIL_KEYS = ("bio", "facts", "photos", "familySources")
index = {k: v for k, v in data.items() if k not in ("people", "details")}
index_people, detail_people, sources, src_idx = [], {}, [], {}
for p in people:
    if not isinstance(p, dict):
        continue
    index_people.append({k: v for k, v in p.items() if k not in DETAIL_KEYS})
    r = {}
    for k in DETAIL_KEYS:
        if k in ("lines", "familySources"):
            continue  # not displayed by the page
        v = p.get(k)
        if not v:
            continue
        if k == "facts" and isinstance(v, list):
            fs = []
            for f in v:
                if isinstance(f, dict) and isinstance(f.get("source"), str) and f.get("source"):
                    f = dict(f)
                    sname = f["source"]
                    if sname not in src_idx:
                        src_idx[sname] = len(sources); sources.append(sname)
                    f["source"] = src_idx[sname]
                fs.append(f)
            v = fs
        r[k] = v
    if r:
        detail_people[str(p.get("id"))] = r
index_people_by_id = {str(p.get("id")): p for p in index_people}
# ---------- spouseInfo (optional; ex-spouses) ----------
# Source shape, per person, keyed by spouse id:
#   "spouseInfo": {"<spouseId>": {"status": "married"|"divorced"|"separated"|"widowed"|"unknown",
#                                 "marriage": "24 Dec 1950", "divorce": "1978", "source": "..."}}
# Published shape: status, marriage and divorce stay in tree.json (the index, next to spouses);
# source goes to details.json under the same key:
#   tree.json    person.spouseInfo = {"<spouseId>": {"status": ..., "marriage": ..., "divorce": ...}}
#   details.json people[<id>].spouseInfo = {"<spouseId>": {"source": ...}}
# Keys must be ids of people in spouses[] (dangling keys are dropped with a warning). An entry that is
# missing or different on the other partner is reported as a warning (the page merges both sides).
SI_STATUSES = ("married", "divorced", "separated", "widowed", "unknown")
SI_INDEX_KEYS = ("status", "marriage", "divorce", "note")
src_by_id = {str(p.get("id")): p for p in people if isinstance(p, dict) and p.get("id") is not None}
si_count = 0
for pid, p in src_by_id.items():
    si = p.get("spouseInfo")
    ip = index_people_by_id.get(pid)
    if ip is not None and "spouseInfo" in ip:
        del ip["spouseInfo"]
    if si is None:
        continue
    if not isinstance(si, dict):
        warnings.append("%s: spouseInfo must be an object keyed by spouse id (ignored)" % pid); continue
    spouses = set(refs(p.get("spouses")))
    idx_si, det_si = {}, {}
    for sid, info in si.items():
        sid = str(sid)
        if sid not in ids:
            warnings.append("%s: spouseInfo key %r is not a person id (dropped)" % (pid, sid)); continue
        if sid not in spouses:
            warnings.append("%s: spouseInfo key %r is not listed in spouses (dropped)" % (pid, sid)); continue
        if not isinstance(info, dict):
            warnings.append("%s: spouseInfo[%s] must be an object (ignored)" % (pid, sid)); continue
        e = {}
        for k in SI_INDEX_KEYS:
            v = info.get(k)
            if isinstance(v, (str, int)) and str(v).strip():
                e[k] = str(v).strip()
        if "status" in e and e["status"].lower() not in SI_STATUSES:
            warnings.append("%s: spouseInfo[%s].status %r is not one of %s (kept)" % (pid, sid, e["status"], ", ".join(SI_STATUSES)))
        elif "status" in e:
            e["status"] = e["status"].lower()
        srcv = info.get("source")
        if isinstance(srcv, str) and srcv.strip():
            det_si[sid] = {"source": srcv.strip()}
        if e:
            idx_si[sid] = e
        # symmetry
        other = src_by_id.get(sid, {}).get("spouseInfo")
        oinfo = other.get(pid) if isinstance(other, dict) else None
        if not isinstance(oinfo, dict):
            warnings.append("%s: spouseInfo[%s] is not symmetric (%s has no entry for %s)" % (pid, sid, sid, pid))
        else:
            for k in SI_INDEX_KEYS:
                a = str(info.get(k) or "").strip().lower(); b = str(oinfo.get(k) or "").strip().lower()
                if a != b:
                    warnings.append("%s: spouseInfo[%s].%s %r differs from %s's entry %r" % (pid, sid, k, info.get(k), sid, oinfo.get(k)))
    if idx_si and ip is not None:
        ip["spouseInfo"] = idx_si; si_count += 1
    if det_si:
        detail_people.setdefault(pid, {})["spouseInfo"] = det_si
if si_count:
    print("spouseInfo: carried for %d people." % si_count)

details = {"sources": sources, "people": detail_people}

def dump_min(obj, path):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

# living people and their source birth dates (before stripping)
def is_living(p):
    return isinstance(p, dict) and (p.get("living") is True or str(p.get("living")).lower() == "true")

living_birth = {}   # id -> (day, month, year) or None
for p in src_people_original:
    if is_living(p):
        b = p.get("birth")
        living_birth[str(p.get("id"))] = parse_birth(b.get("date") if isinstance(b, dict) else b)

redacted_people, redacted_dates = set(), 0
redacted_sources = 0

def redact_source_ref(f, birth):
    """Fact/photo source: shared source strings stay unless they contain this person's own birth date.
    In that case the fact gets its own redacted copy of the source string."""
    global redacted_sources
    src_ref = f.get("source")
    if not isinstance(src_ref, int) or not (0 <= src_ref < len(sources)) or not birth:
        return f
    s = sources[src_ref]
    hits = [sp for sp in find_full_dates(s) if is_own_birth(sp[2], birth)]
    if not hits:
        return f
    for a, b, _ in reversed(hits):
        s = s[:a] + REDACTED + s[b:]
    if s not in src_idx:
        src_idx[s] = len(sources); sources.append(s)
    f = dict(f); f["source"] = src_idx[s]
    redacted_sources += 1
    return f

for pid, birth in living_birth.items():
    n_person = 0
    ip = index_people_by_id.get(pid)
    if ip is not None and isinstance(ip.get("altNames"), list):
        alts = []
        for a in ip["altNames"]:
            if isinstance(a, str):
                a, n = redact_full_dates(a, birth); n_person += n
            alts.append(a)
        ip["altNames"] = alts
    dp = detail_people.get(pid)
    if dp is not None:
        if isinstance(dp.get("bio"), str):
            dp["bio"], n = redact_full_dates(dp["bio"], birth); n_person += n
        if isinstance(dp.get("facts"), list):
            fs = []
            for f in dp["facts"]:
                if isinstance(f, dict):
                    f = dict(f)
                    if isinstance(f.get("text"), str):
                        f["text"], n = redact_full_dates(f["text"], birth); n_person += n
                    before = redacted_sources
                    f = redact_source_ref(f, birth)
                    n_person += redacted_sources - before
                fs.append(f)
            dp["facts"] = fs
        if isinstance(dp.get("photos"), list):
            phs = []
            for ph in dp["photos"]:
                if isinstance(ph, dict):
                    ph = dict(ph)
                    if isinstance(ph.get("caption"), str):
                        ph["caption"], n = redact_full_dates(ph["caption"], birth); n_person += n
                    before = redacted_sources
                    ph = redact_source_ref(ph, birth)
                    n_person += redacted_sources - before
                phs.append(ph)
            dp["photos"] = phs
    if n_person:
        redacted_people.add(pid); redacted_dates += n_person
index["people"] = [index_people_by_id.get(str(p.get("id")), p) for p in index_people]
# ft14: move possible_note and parent_link note/sources into details.json; index keeps parent_link.status
_poss_notes = 0
for ip in index_people:
    if not isinstance(ip, dict): continue
    pid = str(ip.get("id"))
    if "possible_note" in ip:
        v = ip.pop("possible_note")
        if v: detail_people.setdefault(pid, {})["possible_note"] = v; _poss_notes += 1
    pl = ip.get("parent_link")
    if isinstance(pl, dict):
        rest = {k: v for k, v in pl.items() if k != "status" and v}
        ip["parent_link"] = {"status": pl.get("status")}
        if rest: detail_people.setdefault(pid, {})["parent_link"] = rest; _poss_notes += 1
    elif pl is not None:
        del ip["parent_link"]
if _poss_notes: print("Possible-link notes moved to details.json: %d" % _poss_notes)


# ---------- private records (ft13) ----------
# A person with "private": true publishes as name only: id + name, the structural links
# (parents, spouses, children) and the family-line tags ("lines", needed so the person stays in
# their family section). Everything else (sex, dates, places, living flag, alt names, birth/married
# names, bio, facts, photos, sources, spouseInfo) is removed from both published files, and nothing
# else in the data may mention the person beyond those structural links.
PRIVATE_KEEP = ("id", "name", "parents", "spouses", "children", "lines")
private_ids = {str(p.get("id")) for p in people if isinstance(p, dict) and (p.get("private") is True or str(p.get("private")).lower() == "true")}
if private_ids:
    new_index = []
    for p in index["people"]:
        if isinstance(p, dict) and str(p.get("id")) in private_ids:
            p = {k: p[k] for k in PRIVATE_KEEP if k in p}
        new_index.append(p)
    index["people"] = new_index
    for pid in private_ids:
        detail_people.pop(pid, None)
    print("Private records published as name only: %d (%s)" % (len(private_ids), ", ".join(sorted(private_ids))))

dump_min(details, os.path.join(stage, "details.json"))
# Version the details URL with a short content hash so browsers (details.json: max-age=600) fetch the
# new file right after a publish instead of a cached copy.
import hashlib
_dh = hashlib.sha256(open(os.path.join(stage, "details.json"), "rb").read()).hexdigest()[:10]
index["details"] = "details.json?v=" + _dh
dump_min(index, os.path.join(stage, "tree.json"))
import gzip
for fn in ("tree.json", "details.json"):
    b = open(os.path.join(stage, fn), "rb").read()
    print("  %-13s %8.0f KB raw, %6.0f KB gzip" % (fn, len(b) / 1024.0, len(gzip.compress(b, 9)) / 1024.0))

# ---------- photos ----------
from PIL import Image, ImageOps
IMG_EXT = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
psrc = os.path.join(src, "photos"); pstage = os.path.join(stage, "photos")
os.makedirs(pstage, exist_ok=True)
count = resized = cleaned = 0
if os.path.isdir(psrc):
    for root, _, files in os.walk(psrc):
        for fn in sorted(files):
            if fn.startswith("."): continue
            full = os.path.join(root, fn); rel = os.path.relpath(full, psrc)
            ext = os.path.splitext(fn)[1].lower()
            out = os.path.join(pstage, rel); os.makedirs(os.path.dirname(out), exist_ok=True)
            if ext not in IMG_EXT:
                warnings.append("photos/%s is not jpg/png/webp, skipped" % rel); continue
            try:
                im = Image.open(full); im.load()
            except Exception as e:
                warnings.append("photos/%s unreadable (%s), skipped" % (rel, e)); continue
            had_meta = bool(im.getexif()) or "exif" in im.info or "xmp" in im.info or "XML:com.adobe.xmp" in im.info
            fmt = IMG_EXT[ext]
            if had_meta:  # bake the EXIF orientation into pixels before dropping EXIF
                im = ImageOps.exif_transpose(im)
            w, h = im.size
            big = max(w, h) > MAXPX
            if not big and not had_meta:
                shutil.copy2(full, out)
            else:
                if big:
                    s = MAXPX / max(w, h)
                    im = im.resize((max(1, round(w * s)), max(1, round(h * s))), Image.LANCZOS)
                    resized += 1
                else:
                    cleaned += 1
                kw = {}
                icc = im.info.get("icc_profile")
                if icc: kw["icc_profile"] = icc
                if fmt == "JPEG":
                    if im.mode not in ("RGB", "L"): im = im.convert("RGB")
                    kw.update(quality=88, optimize=True)
                elif fmt == "WEBP": kw.update(quality=85, method=4)
                elif fmt == "PNG": kw.update(optimize=True)
                im.save(out, fmt, **kw)   # no exif= argument: metadata is not written
            count += 1
    # references to missing photo files
    have = {os.path.relpath(os.path.join(r, f), pstage) for r, _, fs in os.walk(pstage) for f in fs}
    for p in people:
        for ph in (p.get("photos") or []) if isinstance(p, dict) else []:
            fn = ph.get("file") if isinstance(ph, dict) else ph
            if fn and not str(fn).startswith("http") and os.path.normpath(str(fn)) not in have:
                warnings.append("%s: photo %r not found in photos/" % (p.get("id"), fn))

total = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(pstage) for f in fs)
print("Validated %d people; %d photos (%d downsized, %d metadata-stripped), %.1f MiB" % (len(people), count, resized, cleaned, total / 1048576.0))
if stripped: print("Removed birth dates for %d living people from the published copy." % stripped)
if redacted_people: print("Redacted %d full dates in the bio, facts, photo captions or altNames of %d living people." % (redacted_dates, len(redacted_people)))
# ---------- post-build privacy verification ----------
# For every living person with a full source birth date, look for that date in every string of the
# published tree.json and details.json, in any format the date finder knows (day/month/year in any
# order, month names and abbreviations, ordinals, zero-padded or not, / - . separators, ISO,
# 2-digit years, malformed 3- or 5-digit years). A hit in that person's own record fails the build
# (nothing is copied, committed or pushed). A hit in another record is reported as a warning.
def _strings(o, path=""):
    if isinstance(o, str):
        yield path, o
    elif isinstance(o, list):
        for i, x in enumerate(o):
            yield from _strings(x, "%s[%d]" % (path, i))
    elif isinstance(o, dict):
        for k, x in o.items():
            yield from _strings(x, "%s.%s" % (path, k))

pub_index = json.load(open(os.path.join(stage, "tree.json"), encoding="utf-8"))
pub_details = json.load(open(os.path.join(stage, "details.json"), encoding="utf-8"))
owned = []   # (owner, where, path, text)
for p in pub_index.get("people", []):
    for path, s in _strings(p):
        owned.append((str(p.get("id")), "tree.json", path, s))
for k, v in pub_index.items():
    if k != "people":
        for path, s in _strings(v, "." + k):
            owned.append((None, "tree.json", path, s))
for pid, r in (pub_details.get("people") or {}).items():
    for path, s in _strings(r):
        owned.append((str(pid), "details.json", path, s))
for k, v in pub_details.items():
    if k != "people":
        for path, s in _strings(v, "." + k):
            owned.append((None, "details.json", path, s))

full_births = {pid: b for pid, b in living_birth.items() if b}
verify_fail, verify_warn = [], []
for owner, where, path, s in owned:
    spans = find_full_dates(s)
    if not spans:
        continue
    for pid, birth in full_births.items():
        for a, b, cands in spans:
            if is_own_birth(cands, birth):
                snippet = s[max(0, a - 40):b + 15].replace("\n", " ")
                hit = "%s birth %02d/%02d/%s found in %s %s%s: ...%s..." % (
                    pid, birth[1], birth[0], birth[2], where, ("record " + owner) if owner else "(shared/meta)", path, snippet)
                (verify_fail if owner == pid else verify_warn).append(hit)

# living birth.date fields must be empty in the index
for p in pub_index.get("people", []):
    if str(p.get("id")) in living_birth:
        b = p.get("birth")
        dt = b.get("date") if isinstance(b, dict) else b
        if isinstance(dt, str) and dt.strip():
            verify_fail.append("living person %s still has birth.date %r in tree.json" % (p.get("id"), dt))

for w in verify_warn:
    print("  warn:  privacy: " + w)
if verify_fail:
    print("Privacy verification FAILED (%d problem%s):" % (len(verify_fail), "" if len(verify_fail) == 1 else "s"), file=sys.stderr)
    for e in verify_fail:
        print("  ERROR: " + e, file=sys.stderr)
    sys.exit(1)
print("Privacy verification passed: 0 living birth dates in the living people's own records (%d living people checked, %d with a full birth date; %d hits in other records reported as warnings)." % (
    len(living_birth), len(full_births), len(verify_warn)))

# ft13: private records must be name only in the staged output
if private_ids:
    priv_fail = []
    _idx = {str(p.get("id")): p for p in json.load(open(os.path.join(stage, "tree.json"), encoding="utf-8"))["people"]}
    _det = json.load(open(os.path.join(stage, "details.json"), encoding="utf-8"))["people"]
    for pid in sorted(private_ids):
        rec = _idx.get(pid)
        if rec is None:
            priv_fail.append("private person %s missing from tree.json" % pid); continue
        extra = sorted(set(rec) - set(PRIVATE_KEEP))
        if extra: priv_fail.append("private person %s still has %s in tree.json" % (pid, ", ".join(extra)))
        if pid in _det: priv_fail.append("private person %s still has details in details.json" % pid)
    if priv_fail:
        for m in priv_fail: print("  ERROR: " + m)
        raise SystemExit("Private-record verification failed; nothing published.")
    print("Private-record verification passed: %d private record(s) are name + structural links + lines only." % len(private_ids))

if total > 80 * 1048576: print("  warn:  photos exceed 80 MiB; consider smaller images (GitHub Pages limit is 1 GB total)")
for w in warnings: print("  warn:  " + w)
PY

if [ "$DRY" = 1 ]; then echo "Dry run: validated only; repo not modified."; exit 0; fi

mkdir -p "$DEST/photos"
cp "$STAGE/tree.json" "$DEST/tree.json"
cp "$STAGE/details.json" "$DEST/details.json"
# mirror photos (add/update/delete)
if command -v rsync >/dev/null; then
  rsync -a --delete "$STAGE/photos/" "$DEST/photos/"
else
  rm -rf "$DEST/photos"; cp -a "$STAGE/photos" "$DEST/photos"
fi

cd "$REPO"
PATHS=("$REL/tree.json" "$REL/details.json")
if [ -n "$(find "$DEST/photos" -mindepth 1 -print -quit 2>/dev/null)" ] || [ -n "$(git ls-files "$REL/photos")" ]; then
  PATHS+=("$REL/photos")
fi
git add -A "${PATHS[@]}"
if git diff --cached --quiet -- "${PATHS[@]}"; then
  echo "No changes to publish."; exit 0
fi
N="$(python3 -c "import json,sys;print(len(json.load(open(sys.argv[1]))['people']))" "$REL/tree.json")"
git commit -q -m "${MSG:-$REL: update data ($N people)}" -- "${PATHS[@]}"
git --no-pager log -1 --oneline
if [ "$PUSH" = 1 ]; then
  out="$(git pull --rebase --autostash 2>&1)" || { echo "$out"; echo "git pull --rebase failed; not pushed." >&2; exit 1; }
  out="$(git push 2>&1)" || { echo "$out"; echo "git push failed." >&2; exit 1; }
  echo "Pushed. Live in about a minute: https://dkossin.com/$REL/"
else
  echo "Committed locally; not pushed (--no-push)."
fi
