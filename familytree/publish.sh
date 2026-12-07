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
# Privacy removes birth.date for every person with living:true from the published copy
# Then    git commit + pull --rebase + push. Nothing is committed or pushed if validation fails.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${FT_SRC:-/workspace/familytree}"
DRY=0; PUSH=1; MSG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; PUSH=0 ;;
    --no-push) PUSH=0 ;;
    -m|--message) shift; MSG="${1:-}" ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }
[ -f "$SRC/tree.json" ] || { echo "Missing $SRC/tree.json" >&2; exit 1; }

# Stage into a temp dir first, so a validation failure leaves the repo untouched.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

python3 - "$SRC" "$STAGE" "$REPO/familytree" <<'PY'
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

# ---------- living privacy: birth dates quoted in the person's own bio/facts/captions ----------
MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|January|February|March|April|June|July|August|September|October|November|December"
def date_variants(dt):
    dt = dt.strip()
    core = re.sub(r"^(abt\.?|about|bef\.?|before|aft\.?|after|cal\.?|calculated|est\.?|estimated|circa|c\.?)\s+", "", dt, flags=re.I).strip()
    out = set()
    if len(re.sub(r"\D", "", core)) <= 4:
        return out  # year only: too ambiguous to scrub from free text
    out.add(core)
    m = re.match(r"^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})$", core)
    if m:
        d_, mon, y = m.groups()
        for mm in (mon, mon[:3]):
            out.add("%s %s %s" % (int(d_), mm, y)); out.add("%s %s %s" % (d_.zfill(2), mm, y))
    m = re.match(r"^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$", core)
    if m:
        mon, d_, y = m.groups()
        for mm in (mon, mon[:3]):
            out.add("%s %s %s" % (mm, int(d_), y)); out.add("%s %s, %s" % (mm, int(d_), y))
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", core)
    if m:
        y, mo, d_ = m.groups()
        mons = MONTHS.split("|")
        mon = mons[int(mo) - 1] if 1 <= int(mo) <= 12 else None
        if mon:
            out.add("%d %s %s" % (int(d_), mon, y)); out.add("%s %s %s" % (d_, mon, y))
    return {v for v in out if len(v) > 4}

import re
scrubbed_people = 0
living_dates = {}
for p in src_people_original:
    if isinstance(p, dict) and (p.get("living") is True or str(p.get("living")).lower() == "true"):
        b = p.get("birth")
        dt = b.get("date") if isinstance(b, dict) else b
        if isinstance(dt, str) and dt.strip():
            v = date_variants(dt)
            if v: living_dates[str(p.get("id"))] = v

def scrub_text(t, variants):
    for v in sorted(variants, key=len, reverse=True):
        t = re.sub(r"(?<![\w])" + re.escape(v) + r"(?![\w])", "", t)
    return t

def scrub_obj(o, variants):
    if isinstance(o, str): return scrub_text(o, variants)
    if isinstance(o, list): return [scrub_obj(x, variants) for x in o]
    if isinstance(o, dict): return {k: scrub_obj(v, variants) for k, v in o.items()}
    return o

# ---------- split: tree.json = index (structure), details.json = bio/facts/photos ----------
# The page draws the tree from the index and loads details.json in the background (or when a
# panel opens). Both are minified (no whitespace) so they gzip well on GitHub Pages.
DETAIL_KEYS = ("bio", "facts", "photos", "lines", "familySources")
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
index["details"] = "details.json"
details = {"sources": sources, "people": detail_people}

def dump_min(obj, path):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

for pid, variants in living_dates.items():
    changed = False
    for coll in (index_people_by_id, detail_people):
        if pid in coll:
            before = json.dumps(coll[pid], ensure_ascii=False)
            coll[pid] = scrub_obj(coll[pid], variants)
            if json.dumps(coll[pid], ensure_ascii=False) != before: changed = True
    if changed: scrubbed_people += 1
index["people"] = [index_people_by_id.get(str(p.get("id")), p) for p in index_people]
dump_min(index, os.path.join(stage, "tree.json"))
dump_min(details, os.path.join(stage, "details.json"))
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
if scrubbed_people: print("Removed %d living people's birth dates from their own bio, facts or photo captions." % scrubbed_people)
if total > 80 * 1048576: print("  warn:  photos exceed 80 MiB; consider smaller images (GitHub Pages limit is 1 GB total)")
for w in warnings: print("  warn:  " + w)
PY

if [ "$DRY" = 1 ]; then echo "Dry run: validated only; repo not modified."; exit 0; fi

DEST="$REPO/familytree"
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
git add -A familytree/tree.json familytree/details.json familytree/photos
if git diff --cached --quiet -- familytree/tree.json familytree/details.json familytree/photos; then
  echo "No changes to publish."; exit 0
fi
N="$(python3 -c "import json;print(len(json.load(open('familytree/tree.json'))['people']))")"
git commit -q -m "${MSG:-familytree: update data ($N people)}" -- familytree/tree.json familytree/details.json familytree/photos
git --no-pager log -1 --oneline
if [ "$PUSH" = 1 ]; then
  out="$(git pull --rebase --autostash 2>&1)" || { echo "$out"; echo "git pull --rebase failed; not pushed." >&2; exit 1; }
  out="$(git push 2>&1)" || { echo "$out"; echo "git push failed." >&2; exit 1; }
  echo "Pushed. Live in about a minute: https://dkossin.com/familytree/"
else
  echo "Committed locally; not pushed (--no-push)."
fi
