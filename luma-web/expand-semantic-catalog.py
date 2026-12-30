"""Expand public TMDB metadata in disjoint, vote-defined strata; no playback data."""
import argparse
import concurrent.futures
import json
import os
import re
import threading
import time
from collections import Counter
from datetime import date
from pathlib import Path

import requests

parser = argparse.ArgumentParser()
parser.add_argument("--public", type=Path, default=Path("multiverso-local/public"))
parser.add_argument("--checkpoint", type=Path, required=True)
args = parser.parse_args()
token = os.environ.get("LUMA_TMDB_TOKEN")
if not token:
    raise SystemExit("LUMA_TMDB_TOKEN is required")
root = "https://api.themoviedb.org/3/"
today = date.today().isoformat()
western = set("en es fr de it pt nl sv no da fi is ga cy pl cs sk hu ro bg hr sr sl et lv lt uk el".split())
lock = threading.Lock()
next_request = 0.0

def fetch(path, query):
    global next_request
    for attempt in range(7):
        with lock:
            now = time.monotonic()
            delay = max(0, next_request - now)
            next_request = max(now, next_request) + 0.065
        time.sleep(delay)
        try:
            response = requests.get(root + path, headers={"Authorization": "Bearer " + token}, params=query, timeout=18)
            if response.status_code == 429:
                time.sleep(float(response.headers.get("Retry-After", 5)) + 1)
                continue
            if response.status_code in (404, 422):
                return {}
            response.raise_for_status()
            return response.json()
        except requests.RequestException:
            time.sleep(min(15, 1.5 ** attempt))
    raise RuntimeError("Metadata request failed after retries: " + path)

def key(row):
    return ("tv:" if row[0] else "movie:") + str(row[1])

source = args.public / "luma-title-index.v1.json"
existing = json.loads(source.read_text(encoding="utf-8")) if not args.checkpoint.exists() else None
state = json.loads(args.checkpoint.read_text(encoding="utf-8")) if args.checkpoint.exists() else {
    "original": existing, "added": [], "completed": {}, "stats": {},
}
original = state["original"]
added = state["added"]
seen = {key(row) for row in original + added}

def save():
    temp = args.checkpoint.with_suffix(".tmp")
    temp.write_text(json.dumps(state,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    temp.replace(args.checkpoint)

def category(item, kind):
    lang = item.get("original_language") or ""
    genres = item.get("genre_ids") or []
    if kind == "movie":
        return "movie" if lang in western or lang in {"ja","ko"} else ""
    if lang == "ja" and 16 in genres:
        return "anime"
    if lang == "ko" and 18 in genres and 10766 not in genres:
        return "kdrama"
    if lang in western and not set(genres).intersection({10763,10764,10766,10767}):
        return "tv"
    return ""

def make_row(item,kind,tier):
    title = item.get("name") or item.get("title")
    original_title = item.get("original_name") or item.get("original_title") or ""
    release = item.get("first_air_date") or item.get("release_date") or ""
    overview = (item.get("overview") or "").strip()
    poster = item.get("poster_path")
    if not title or not poster or not overview or len(overview)<25 or item.get("adult") or not release or release > today:
        return None
    if not isinstance(item.get("id"),int):
        return None
    return [int(kind=="tv"),item["id"],title,original_title if original_title!=title else "",
            release[:4],round((item.get("vote_average") or 0)*10),poster,item.get("backdrop_path") or "",
            item.get("original_language") or "",item.get("genre_ids") or [],[],[],[],overview,"",
            item.get("vote_count") or 0,item.get("popularity") or 0,release,tier]

# Each allocation is exact. Movie, Western TV, anime and K-drama have their own
# votes ranges because typical vote counts vary considerably between formats.
plans = [
 ("popular","movie",6800,100,None,0),("popular","tv",2300,18,None,0),
 ("popular","anime",800,16,None,0),("popular","kdrama",300,12,None,0),
 ("niche","movie",3100,20,99,0),("niche","tv",1290,5,17,0),
 ("niche","anime",500,6,15,0),("niche","kdrama",210,5,11,0),
 ("gem","movie",1000,5,19,7.2),("gem","tv",410,2,4,7.2),
 ("gem","anime",200,3,5,7.0),("gem","kdrama",90,2,4,7.0),
]

def enrich(row):
    while len(row)<19: row.append(None)
    old_synopsis=row[13]
    if old_synopsis and len(old_synopsis.strip())>=25 and row[15] is not None:
        return False
    kind="tv" if row[0] else "movie"
    data=fetch(kind+"/"+str(row[1]),{"language":"es-MX"})
    synopsis=(data.get("overview") or "").strip()
    if not synopsis:
        fallback=fetch(kind+"/"+str(row[1]),{"language":"en-US"})
        synopsis=(fallback.get("overview") or "").strip()
    if synopsis:
        row[13]=synopsis
    row[15]=data.get("vote_count",row[15])
    row[16]=data.get("popularity",row[16])
    row[17]=data.get("first_air_date") or data.get("release_date") or row[17]
    return bool(synopsis and not old_synopsis)

with concurrent.futures.ThreadPoolExecutor(max_workers=12) as executor:
    for tier,bucket,target,min_votes,max_votes,min_rating in plans:
        label=tier+":"+bucket
        count=sum(row[18]==tier and category({"original_language":row[8],"genre_ids":row[9]},"tv" if row[0] else "movie")==bucket for row in added)
        kind="movie" if bucket=="movie" else "tv"
        filters={"language":"es-MX","include_adult":"false","sort_by":"vote_count.desc" if tier!="gem" else "vote_average.desc",
                 "vote_count.gte":min_votes,("primary_release_date.lte" if kind=="movie" else "first_air_date.lte"):today}
        if max_votes is not None: filters["vote_count.lte"]=max_votes
        if min_rating: filters["vote_average.gte"]=min_rating
        if bucket=="anime": filters.update(with_original_language="ja",with_genres="16")
        if bucket=="kdrama": filters.update(with_original_language="ko",with_genres="18",without_genres="10766")
        if bucket=="tv": filters.update(without_genres="10763,10764,10766,10767")
        # Supplement the broad discovery query using language-specific / English-localized pages.
        variants=[{},{"language":"en-US"}]
        if bucket in {"movie","tv"}:
            variants += [{"with_original_language":lang,"language":"en-US"} for lang in ("en","es","fr","de","it","pt","ja","ko","nl","sv")]
        for variant_index,variant in enumerate(variants):
            if count>=target: break
            q={**filters,**variant}
            start=int(state["completed"].get(label+":"+str(variant_index),0))+1
            if start>500: continue
            page=start
            limit=500
            while page<=limit and count<target:
                pages=list(range(page,min(page+12,limit+1)))
                replies=executor.map(lambda n:fetch("discover/"+kind,{**q,"page":n}),pages)
                for n,data in zip(pages,replies):
                    limit=min(limit,int(data.get("total_pages") or 0))
                    for item in data.get("results",[]):
                        if count>=target: break
                        if category(item,kind)!=bucket: continue
                        votes=item.get("vote_count") or 0
                        if votes<min_votes or (max_votes is not None and votes>max_votes): continue
                        row=make_row(item,kind,tier)
                        if row is None or key(row) in seen: continue
                        seen.add(key(row));added.append(row);count+=1
                    state["completed"][label+":"+str(variant_index)]=n
                    if count>=target: break
                page+=len(pages)
                if page%60<12 or count>=target:
                    save()
                    print(f"{label}: {count}/{target}; total new {len(added)}/17000",flush=True)
        if count != target:
            save()
            raise RuntimeError(f"Quota not met: {label}: {count}/{target}")
    if not state.get("audited"):
        missing=[row for row in original if len(row)<16 or not row[13] or len(row[13].strip())<25 or row[15] is None]
        print(f"Auditing {len(missing)} existing incomplete entries",flush=True)
        restored=0
        for i,result in enumerate(executor.map(enrich,missing),1):
            restored+=int(result)
            if i%100==0:
                save();print(f"Audit: {i}/{len(missing)}",flush=True)
        state["stats"]["restored_synopses"]=restored
        state["audited"]=True
        save()
assert len(added)==17000 and len(seen)==20692
assert Counter(row[18] for row in added)=={"popular":10200,"niche":5100,"gem":1700}
source.write_text(json.dumps(original+added,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
print(f"Catalog complete: {len(original)} original + {len(added)} new; {state['stats']}",flush=True)
