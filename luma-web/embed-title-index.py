import argparse
import json
from pathlib import Path
import numpy as np
from fastembed import TextEmbedding

parser = argparse.ArgumentParser()
parser.add_argument("--public", type=Path, default=Path("multiverso-local/public"))
parser.add_argument("--cache", type=Path)
args = parser.parse_args()
source = args.public / "luma-title-index.v1.json"
rows = json.loads(source.read_text(encoding="utf-8"))
genres = {16:"animation",18:"drama",35:"comedy",28:"action",10759:"action adventure",12:"adventure",10765:"science fiction fantasy",878:"science fiction",14:"fantasy",80:"crime",9648:"mystery",53:"thriller",27:"horror",10751:"family",10762:"children",10749:"romance",99:"documentary",36:"history"}
def description(row):
    extra = row[10:] + [None] * 6
    return " ".join(str(value) for value in [row[2], row[3], "series" if row[0] else "film", row[4], row[8], ", ".join(genres.get(g, "") for g in row[9]), " ".join(extra[0] or []), " ".join(extra[1] or []), " ".join(extra[2] or []), extra[3] or ""] if value)
model_name = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
model = TextEmbedding(model_name=model_name, cache_dir=str(args.cache) if args.cache else None, threads=6)
rng = np.random.default_rng(2026)
projection, _ = np.linalg.qr(rng.standard_normal((384, 128)))
vectors = []
for row, embedding in zip(rows, model.embed(map(description, rows), batch_size=32)):
    vector = embedding @ projection
    vector /= max(np.linalg.norm(vector), 1e-8)
    quantized = np.rint(vector * 127).astype(np.int8).tolist()
    vectors.append([("tv:" if row[0] else "movie:") + str(row[1]), quantized])
result = {"version":1, "dimensions":128, "model":model_name, "rows":vectors}
(args.public / "luma-title-vectors.v1.json").write_text(json.dumps(result,separators=(",",":")), encoding="utf-8")
print(f"Generated {len(vectors)} 128-dimensional vectors")
