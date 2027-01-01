"""Build site/data/geography.json: county outlines and measured physical geography.

Why this is separate from etl/: none of it changes month to month (coastlines,
mountains, tree cover and county lines do not move between builds), none of it
needs an API key, and it pulls raster tiles the monthly job has no reason to
fetch. Run it by hand when county lines change or a measure is improved, commit
the output, and the page joins it to places.json on FIPS.

What it replaces: the page used to fill ocean, mountain, forest and city access
from the ring when the pipeline published nothing. Every rural county got the
same "mountains" score and every county the same "ocean" score, so those
controls either did nothing or quietly meant "more rural".

Inputs, all public and keyless. Download once into a work directory:
  npm i --ignore-scripts @severo_bo/us-atlas-2023 world-atlas
  ne_10m_populated_places.geojson, ne_10m_lakes.geojson  (Natural Earth, GitHub)
Elevation and land-cover tiles are read from their public buckets and cached.

Needs, beyond requirements.txt: numpy pillow rasterio shapely pyproj
Usage: python scripts/build_geography.py WORKDIR
"""
import collections
import io
import json
import math
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer
from rasterio.windows import Window
from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from etl.spine import haversine_mi, straight_line_to_drive_minutes  # noqa: E402

WORK = Path(sys.argv[1])
CACHE = WORK / "cache"
CACHE.mkdir(exist_ok=True)
OUT = ROOT / "site" / "data" / "geography.json"

STATE = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California",
    "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware", "DC": "District of Columbia",
    "FL": "Florida", "GA": "Georgia", "HI": "Hawaii", "ID": "Idaho", "IL": "Illinois",
    "IN": "Indiana", "IA": "Iowa", "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana",
    "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota",
    "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
    "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota",
    "TN": "Tennessee", "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia",
    "WA": "Washington", "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming",
}
ALIAS = {"Urban Honolulu": "Honolulu", "Louisville/Jefferson County": "Louisville",
         "Washington": "Washington,  D.C."}


def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def decode(topo):
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)
    return arcs


def ring_points(arcs, idxs):
    pts = []
    for i in idxs:
        a = arcs[i] if i >= 0 else arcs[~i][::-1]
        pts += a[1:] if pts else a
    return pts


def polys(geom):
    return [geom["arcs"]] if geom["type"] == "Polygon" else geom["arcs"]


def to_shape(arcs, geom):
    out = []
    for p in polys(geom):
        # Quantizing the source collapses a few tiny islands to a line.
        rs = [r for r in (ring_points(arcs, h) for h in p) if len(r) >= 4]
        if rs:
            out.append(Polygon(rs[0], rs[1:]))
    return MultiPolygon(out).buffer(0)


# ---------------------------------------------------------------- places
places = load(ROOT / "data" / "dist" / "places.json")["places"]
mods = WORK / "npm" / "node_modules"
topo = load(mods / "@severo_bo/us-atlas-2023/counties-10m.json")
arcs = decode(topo)
geoms = {g["id"]: g for g in topo["objects"]["counties"]["geometries"]}
shp = {p["fips"]: to_shape(arcs, geoms[p["fips"]]) for p in places}
for f, g in shp.items():
    if g.is_empty:
        print("outline collapsed, using its points:", f)
        shp[f] = Point(ring_points(arcs, polys(geoms[f])[0][0])[0]).buffer(0.01)

towns = []
for f in load(WORK / "pp.geojson")["features"]:
    q = f["properties"]
    if q["ADM0_A3"] == "USA":
        towns.append((q["NAME"], q["ADM1NAME"], q["POP_MAX"], f["geometry"]["coordinates"]))
by_name = {(n, s): c for n, s, _, c in sorted(towns, key=lambda t: t[2])}

# Where people actually are in a county, as far as a city list can say: its
# largest listed city, or the middle of the county when it has none.
tree = STRtree([Point(t[3]) for t in towns])
spot, city_of = {}, {}
for f, g in shp.items():
    inside = [towns[i] for i in tree.query(g, predicate="contains")]
    if inside:
        city_of[f] = max(inside, key=lambda t: t[2])[0].replace("Washington,  D.C.", "Washington")
    spot[f] = tuple(max(inside, key=lambda t: t[2])[3]) if inside else \
        (g.centroid if g.contains(g.centroid) else g.representative_point()).coords[0]


def downtown(metro):
    city, sts = metro.rsplit(", ", 1)
    first = city.split("-")[0]
    first = ALIAS.get(first, first)
    st = STATE.get(sts.split("-")[0], "")
    return first, by_name.get((first, st))


def miles(a, b):
    return haversine_mi(a[1], a[0], b[1], b[0])


majors = {}
for m in sorted({p["cbsa_name"] for p in places if p["rucc"] == 1 and p.get("cbsa")}):
    name, pt = downtown(m)
    if pt is None:
        print("no downtown point for major metro:", m)
    else:
        majors[name.replace(",  D.C.", " DC")] = pt

# ---------------------------------------------------------------- water
land = load(mods / "world-atlas/land-10m.json")
land_arcs = decode(land)
parts = []
for g in land["objects"]["land"]["geometries"]:
    for p in polys(g):
        poly = Polygon(ring_points(land_arcs, p[0]), [ring_points(land_arcs, h) for h in p[1:]])
        x0, y0, x1, y1 = poly.bounds
        if y1 > 15 and (x0 < -60 or x1 > 170):
            parts.append(poly.buffer(0))
# Close water narrower than about 2.5 miles. The coastline follows tidal rivers
# far inland, which would put Washington, DC a mile from the sea.
shore = unary_union([q.buffer(0.02) for q in parts]).buffer(-0.02)


def vertices(lines):
    """Every line as points about a mile apart or closer, as an (n, 2) array."""
    return np.vstack([np.asarray(ln.segmentize(0.015).coords) for ln in lines])


rings = [r for poly in getattr(shore, "geoms", [shore]) for r in [poly.exterior, *poly.interiors]]
coast = vertices(rings)
coast = coast[((coast[:, 0] < -60) | (coast[:, 0] > 170)) & (coast[:, 1] > 15)
              # the antimeridian and the clip box are not beaches
              & (np.abs(coast[:, 0]) < 179.99)]
GREAT = ("Lake Superior", "Lake Michigan", "Lake Huron", "Lake Erie", "Lake Ontario", "Lake Saint Clair")
lakes = vertices([ring for f in load(WORK / "lakes.geojson")["features"]
                  if f["properties"]["name"] in GREAT
                  for poly in getattr(shape(f["geometry"]), "geoms", [shape(f["geometry"])])
                  for ring in [poly.exterior]])


def nearest_mi(pt, pts):
    la1, la2 = math.radians(pt[1]), np.radians(pts[:, 1])
    dlo = np.radians(pts[:, 0] - pt[0])
    h = np.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * np.cos(la2) * np.sin(dlo / 2) ** 2
    return float(2 * 3958.8 * np.arcsin(np.sqrt(h.min())))


# ---------------------------------------------------------------- terrain
Z = 8


def fetch(url, name):
    f = CACHE / name
    if not f.exists():
        with urllib.request.urlopen(url, timeout=60) as r:
            f.write_bytes(r.read())
    return f.read_bytes()


def px(lon, lat):
    n = 256 * 2 ** Z
    return ((lon + 180) / 360 * n,
            (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def elev_tile(t):
    x, y = t
    b = fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png", f"e{Z}_{x}_{y}.png")
    a = np.asarray(Image.open(io.BytesIO(b)).convert("RGB")).astype(float)
    return t, a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


RELIEF_MI, FOREST_MI = 25, 15
need = set()
boxes = {}
for f, (lon, lat) in spot.items():
    cx, cy = px(lon, lat)
    r = RELIEF_MI * 1609.34 / (156543.03 * math.cos(math.radians(lat)) / 2 ** Z)
    boxes[f] = (cx, cy, r)
    for x in range(int((cx - r) // 256), int((cx + r) // 256) + 1):
        for y in range(int((cy - r) // 256), int((cy + r) // 256) + 1):
            need.add((x % 2 ** Z, y))
with ThreadPoolExecutor(24) as ex:
    etiles = dict(ex.map(elev_tile, need))
print("elevation tiles", len(etiles))


def relief_m(f):
    """High ground minus low ground within 25 miles, in meters."""
    cx, cy, r = boxes[f]
    ys, xs = np.mgrid[-r:r:60j, -r:r:60j]
    keep = xs ** 2 + ys ** 2 <= r * r
    X, Y = (cx + xs[keep]).astype(int), (cy + ys[keep]).astype(int)
    v = np.array([etiles[((x // 256) % 2 ** Z, y // 256)][y % 256, x % 256] for x, y in zip(X, Y)])
    v = np.maximum(v, 0)          # the sea floor is not a valley
    return float(np.percentile(v, 97) - np.percentile(v, 3))


# ---------------------------------------------------------------- tree cover
STEP = 64                          # 36,000 px tiles read at about 640 m


def cover_tile(t):
    lo, la = t
    f = CACHE / f"wc_{lo}_{la}.npy"
    if f.exists():
        return t, np.load(f)
    nm = f"{'N' if la >= 0 else 'S'}{abs(la):02d}{'W' if lo < 0 else 'E'}{abs(lo):03d}"
    url = ("/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
           f"ESA_WorldCover_10m_2021_v200_{nm}_Map.tif")
    try:
        with rasterio.open(url) as d:
            a = d.read(1, window=Window(0, 0, 36000, 36000), out_shape=(36000 // STEP, 36000 // STEP))
    except rasterio.errors.RasterioIOError as e:
        if "404" not in str(e) and "does not exist" not in str(e):
            raise
        a = np.full((36000 // STEP,) * 2, 80, "uint8")   # no tile: open water
    np.save(f, a)
    return t, a


def circle(pt, mi, n=40):
    dlat = mi / 69.0
    dlon = dlat / math.cos(math.radians(pt[1]))
    ys, xs = np.mgrid[-1:1:n * 1j, -1:1:n * 1j]
    k = xs ** 2 + ys ** 2 <= 1
    return pt[0] + xs[k] * dlon, pt[1] + ys[k] * dlat


wneed = set()
for pt in spot.values():
    X, Y = circle(pt, FOREST_MI, 7)
    wneed |= {(int(math.floor(x / 3) * 3), int(math.floor(y / 3) * 3)) for x, y in zip(X, Y)}
    X, Y = circle(pt, FOREST_MI)
    wneed |= {(int(math.floor(x / 3) * 3), int(math.floor(y / 3) * 3)) for x, y in zip(X, Y)}
with ThreadPoolExecutor(12) as ex:
    wtiles = dict(ex.map(cover_tile, wneed))
print("land cover tiles", len(wtiles))


def forest_pct(pt):
    """Share of land within 15 miles that is tree cover."""
    X, Y = circle(pt, FOREST_MI)
    vals = []
    for x, y in zip(X, Y):
        lo, la = int(math.floor(x / 3) * 3), int(math.floor(y / 3) * 3)
        a = wtiles[(lo, la)]
        n = a.shape[0]
        vals.append(a[min(n - 1, int((la + 3 - y) / 3 * n)), min(n - 1, int((x - lo) / 3 * n))])
    v = np.array(vals)
    dry = v[(v != 80) & (v != 0)]
    return float((dry == 10).mean() * 100) if len(dry) else 0.0


# ---------------------------------------------------------------- map
# Three projections on one 960 x 600 sheet: the lower 48, then Alaska and
# Hawaii as insets along the bottom.
def sheet(epsg, k, ox, oy):
    tr = Transformer.from_crs(4326, epsg, always_xy=True)

    def go(pt):
        x, y = tr.transform(*pt)
        return ox + x * k, oy - y * k
    return go


PROJ = {"02": sheet(3338, 0.000072, 118, 612), "15": sheet("ESRI:102007", 0.00021, 288, 700)}
MAIN = sheet(5070, 0.00019, 470, 612)
DRAWN = {f[:2] for f in shp}       # leaves out territories with no places at all
owner = collections.defaultdict(set)
for g in topo["objects"]["counties"]["geometries"]:
    if g["id"][:2] in DRAWN:
        for p in polys(g):
            for r in p:
                for i in r:
                    owner[i if i >= 0 else ~i].add(g["id"])
new_id, packed, borders = {}, [], []
for i in sorted(owner):
    st = {o[:2] for o in owner[i]}
    go = PROJ.get(next(iter(st)), MAIN)
    pts = [go(q) for q in arcs[i]]
    closed = len(pts) > 2 and math.dist(pts[0], pts[-1]) < 1e-6
    if closed:
        half = len(pts) // 2
        s = list(LineString(pts[:half + 1]).simplify(0.45).coords) + \
            list(LineString(pts[half:]).simplify(0.45).coords)[1:]
    else:
        s = list(LineString(pts).simplify(0.45).coords)
    q = [(round(x * 10), round(y * 10)) for x, y in s]
    flat, prev = [], (0, 0)
    for p in q:
        if flat and p == prev and not closed:
            continue
        flat += [p[0] - prev[0], p[1] - prev[1]]
        prev = p
    new_id[i] = len(packed)
    packed.append(flat)
    if len(st) > 1 or len(owner[i]) == 1:
        borders.append(new_id[i])


def outline(f):
    out = []
    for p in polys(geoms[f]):
        for r in p:
            out.append([new_id[i] if i >= 0 else ~new_id[~i] for i in r])
    return out


# ---------------------------------------------------------------- join
pops = [(spot[p["fips"]], p["population"]) for p in places]
P_lon = np.array([a[0][0] for a in pops])
P_lat = np.array([a[0][1] for a in pops])
P_pop = np.array([a[1] for a in pops], float)
result, unmatched = {}, set()
for p in places:
    f, pt = p["fips"], spot[p["fips"]]
    rec = {"g": outline(f)}
    if f in city_of:
        rec["city"] = city_of[f]
    go = PROJ.get(f[:2], MAIN)
    rec["c"] = [round(v) for v in go(pt)]
    rec["ocean_mi"] = round(nearest_mi(pt, coast))
    gl = nearest_mi(pt, lakes)
    if gl < 200:
        rec["lake_mi"] = round(gl)
    rec["relief_ft"] = round(relief_m(f) * 3.28084 / 10) * 10
    rec["forest_pct"] = round(forest_pct(pt))
    # People in reach, with nearby people counting for more: everyone at the
    # doorstep, half at 25 miles, a fifth at 50.
    d = np.hypot((P_lon - pt[0]) * 69.17 * math.cos(math.radians(pt[1])), (P_lat - pt[1]) * 69.0)
    rec["reach_k"] = round(float((P_pop / (1 + (d / 25) ** 2))[d < 150].sum()) / 1000)
    city, mi = min(((n, miles(pt, c)) for n, c in majors.items()), key=lambda t: t[1])
    rec["big"] = [city, round(mi)]
    if p.get("cbsa"):
        _, c = downtown(p["anchor_name"])
        if c is None:
            unmatched.add(p["anchor_name"])
        else:
            rec["drive_min"] = straight_line_to_drive_minutes(miles(pt, c), p["ring"])[0]
    result[f] = rec
print("metros without a downtown point (page keeps the pipeline's estimate):", len(unmatched))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    "version": 1, "width": 960, "height": 600, "arcs": packed, "borders": borders,
    "sources": [
        {"name": "Census county boundaries (us-atlas, 2023)", "cadence": "when county lines change", "license": "Public domain"},
        {"name": "Natural Earth: coastline, Great Lakes, city locations", "cadence": "static", "license": "Public domain"},
        {"name": "Terrain Tiles on AWS (USGS 3DEP, SRTM and others)", "cadence": "static", "license": "Open, attribution"},
        {"name": "ESA WorldCover 2021: tree cover (contains modified Copernicus Sentinel data)", "cadence": "static", "license": "CC BY 4.0"},
    ],
    "places": result,
    # Counties the pipeline withheld: drawn empty so the map has no holes.
    "blank": [outline(f) for f in geoms if f[:2] in DRAWN and f not in result],
}, separators=(",", ":")), encoding="utf-8")
print(OUT, round(OUT.stat().st_size / 1024), "KB")
