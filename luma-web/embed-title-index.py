import argparse
import base64
import json
import re
from collections import Counter
from pathlib import Path

import numpy as np
from fastembed import TextEmbedding
from tokenizers import Tokenizer

parser = argparse.ArgumentParser()
parser.add_argument("--public", type=Path, default=Path("multiverso-local/public"))
parser.add_argument("--cache", type=Path)
parser.add_argument("--audit", type=Path)
parser.add_argument("--original-count", type=int, default=3692)
args = parser.parse_args()
source = args.public / "luma-title-index.v1.json"
rows = json.loads(source.read_text(encoding="utf-8"))
genres = {16:"animation",18:"drama",35:"comedy",28:"action",10759:"action adventure",12:"adventure",10765:"science fiction fantasy",878:"science fiction",14:"fantasy",80:"crime",9648:"mystery",53:"thriller",27:"horror",10751:"family",10762:"children",10749:"romance",99:"documentary",36:"history",37:"western",10402:"music",10752:"war",10768:"war politics"}
model_name = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
model = TextEmbedding(model_name=model_name, cache_dir=str(args.cache) if args.cache else None, threads=6)
tokenizer = Tokenizer.from_file(str(Path(model.model._model_dir) / "tokenizer.json"))
if not hasattr(tokenizer, "no_truncation"):
    from fastembed.common._tokenizers_compat import _V1Tokenizer
    tokenizer = _V1Tokenizer(tokenizer)
limit = model.model.tokenizer.truncation["max_length"]
tokenizer.no_truncation()

def tokens(text):
    return len(tokenizer.encode(text, add_special_tokens=True).ids)

def trim_words(text, fits):
    """Keep the original string when it fits; otherwise retain a whole-sentence or whole-word prefix."""
    if not text or fits(text):
        return text
    boundaries = [match.end() for match in re.finditer(r"\S+(?:\s+|$)", text)]
    low, high = 0, len(boundaries)
    while low < high:
        middle = (low + high + 1) // 2
        if fits(text[:boundaries[middle-1]].rstrip()):
            low = middle
        else:
            high = middle - 1
    shortened = text[:boundaries[low-1]].rstrip() if low else ""
    sentences = list(re.finditer(r"[.!?。！？](?:\s|$)", shortened))
    if sentences and sentences[-1].start() >= len(shortened)*.72:
        shortened = shortened[:sentences[-1].end()].rstrip()
    return shortened

def joined(parts):
    return " | ".join(str(value) for value in parts if value)

def description(row):
    extra = row[10:] + [None] * 9
    synopsis = (extra[3] or "").strip()
    base = joined([row[2], row[3], "series" if row[0] else "film", row[4], row[8],
                   ", ".join(genres.get(g, "") for g in row[9])])
    # Preserve semantic synopsis space, but keep significant title and genre metadata.
    base = trim_words(base, lambda text: tokens(text) <= 56)
    optional = joined([", ".join(extra[0] or []), ", ".join(extra[1] or []), ", ".join(extra[2] or [])])
    if optional:
        allowance = min(68, max(tokens(base), limit - tokens(synopsis) - 4))
        optional = trim_words(optional, lambda text: tokens(joined([base,text])) <= allowance)
    metadata = joined([base,optional])
    full = joined([metadata, synopsis])
    short = trim_words(synopsis, lambda text: tokens(joined([metadata,text])) <= limit)
    prepared = joined([metadata,short])
    assert tokens(prepared)<=limit
    return prepared, {
        "source_tokens": tokens(full), "input_tokens": tokens(prepared),
        "synopsis_tokens": tokens(synopsis)-2 if synopsis else 0,
        "kept_synopsis_tokens": max(0,tokens(short)-2) if short else 0,
        "shortened": short != synopsis, "missing": not synopsis,
    }

rng = np.random.default_rng(2026)
projection, _ = np.linalg.qr(rng.standard_normal((384, 128)))
vectors = []
audit = []
descriptions = []
for index, row in enumerate(rows):
    text, measurement = description(row)
    audit.append({"key":("tv:" if row[0] else "movie:")+str(row[1]), **measurement})
    descriptions.append(text)
    if (index + 1) % 4000 == 0:
        print(f"Tokenizer audit {index+1}/{len(rows)}",flush=True)

for index, (row, embedding) in enumerate(zip(rows, model.embed(descriptions, batch_size=64)),1):
    vector = embedding @ projection
    vector /= max(np.linalg.norm(vector), 1e-8)
    quantized = np.rint(vector * 127).astype(np.int8)
    if not np.any(quantized):
        raise RuntimeError("Zero vector")
    vectors.append([("tv:" if row[0] else "movie:") + str(row[1]), base64.b64encode(quantized.tobytes()).decode("ascii")])
    if index%1000==0:
        print(f"Embedded {index}/{len(rows)}",flush=True)

def summarize(entries):
    if not entries:
        return {}
    return {"count":len(entries), "shortened":sum(e["shortened"] for e in entries),
        "missing_synopsis":sum(e["missing"] for e in entries), "max_input_tokens":max(e["input_tokens"] for e in entries),
        "max_source_tokens":max(e["source_tokens"] for e in entries)}

assert len(vectors)==len(rows)==len({row[0] for row in vectors})
report={"model":model_name,"model_token_limit":limit,"dimensions":128,
        "original":summarize(audit[:args.original_count]),"added":summarize(audit[args.original_count:]) if len(audit)>args.original_count else {},
        "new_tiers":dict(Counter(row[18] for row in rows[args.original_count:])), "entries":audit}
result = {"version":2,"encoding":"int8-base64","dimensions":128,"model":model_name,"rows":vectors}
target = args.public / "luma-title-vectors.v1.json"
temp=target.with_suffix(".tmp")
temp.write_text(json.dumps(result,separators=(",",":")), encoding="utf-8")
temp.replace(target)
if args.audit:
    args.audit.write_text(json.dumps(report,separators=(",",":")),encoding="utf-8")
print(json.dumps({key:value for key,value in report.items() if key!="entries"}),flush=True)
print(f"Generated {len(vectors)} valid 128-dimensional vectors",flush=True)
