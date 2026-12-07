#!/usr/bin/env bash
# Publish the family tree data to https://dkossin.com/familytree/
#
#   familytree/publish.sh [--dry-run] [--no-push] [-m "commit message"]
#
# Reads   $FT_SRC/tree.json and $FT_SRC/photos/   (default FT_SRC=/workspace/familytree)
# Writes  <repo>/familytree/tree.json and <repo>/familytree/photos/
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

with open(os.path.join(stage, "tree.json"), "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=1); f.write("\n")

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
if total > 80 * 1048576: print("  warn:  photos exceed 80 MiB; consider smaller images (GitHub Pages limit is 1 GB total)")
for w in warnings: print("  warn:  " + w)
PY

if [ "$DRY" = 1 ]; then echo "Dry run: validated only; repo not modified."; exit 0; fi

DEST="$REPO/familytree"
mkdir -p "$DEST/photos"
cp "$STAGE/tree.json" "$DEST/tree.json"
# mirror photos (add/update/delete)
if command -v rsync >/dev/null; then
  rsync -a --delete "$STAGE/photos/" "$DEST/photos/"
else
  rm -rf "$DEST/photos"; cp -a "$STAGE/photos" "$DEST/photos"
fi

cd "$REPO"
git add -A familytree/tree.json familytree/photos
if git diff --cached --quiet -- familytree/tree.json familytree/photos; then
  echo "No changes to publish."; exit 0
fi
N="$(python3 -c "import json;print(len(json.load(open('familytree/tree.json'))['people']))")"
git commit -q -m "${MSG:-familytree: update data ($N people)}" -- familytree/tree.json familytree/photos
git --no-pager log -1 --oneline
if [ "$PUSH" = 1 ]; then
  out="$(git pull --rebase --autostash 2>&1)" || { echo "$out"; echo "git pull --rebase failed; not pushed." >&2; exit 1; }
  out="$(git push 2>&1)" || { echo "$out"; echo "git push failed." >&2; exit 1; }
  echo "Pushed. Live in about a minute: https://dkossin.com/familytree/"
else
  echo "Committed locally; not pushed (--no-push)."
fi
