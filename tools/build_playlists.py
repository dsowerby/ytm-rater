"""Build data/playlists.json (name, desc, tracks[{id, artist, title}]) from the
resolved playlist drafts made in the playlist session. This file is private:
it goes into the ratings gist, never into the public site.
Usage: python3 tools/build_playlists.py <dir with *_resolved.json> [out]"""
import json, sys, pathlib

src = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "data/playlists.json")
files = ["all_resolved.json", "pbchase_resolved.json", "discover_resolved.json"]

playlists = []
for f in files:
    p = src / f
    if not p.exists():
        continue
    for name, v in json.load(open(p)).items():
        tracks = []
        for t in v["tracks"]:
            label = t.get("found") or t.get("query") or ""
            artist, _, title = label.partition(" - ")
            tracks.append({"id": t.get("videoId"), "artist": artist.strip(), "title": title.strip()})
        playlists.append({"name": name, "desc": v.get("desc", ""), "tracks": tracks})

out.parent.mkdir(parents=True, exist_ok=True)
json.dump({"updated": __import__("datetime").date.today().isoformat(), "playlists": playlists},
          open(out, "w"), ensure_ascii=False, indent=1)
print(f"{len(playlists)} playlists, {sum(len(p['tracks']) for p in playlists)} tracks -> {out}")
