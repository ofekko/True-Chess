#!/usr/bin/env python3
"""Build the sculpted chess set assets (board + 6 piece models, 4 finishes) from HQ's source files.

Usage:
  python3 scripts/build_sculpted_skins.py \
      --separated /path/hq-separated.glb \
      --full /path/hq-board-pieces.glb \
      --raw /path/raw-textures-dir \
      [--out public/assets/skins]

Inputs
- hq-separated.glb: Board + one mesh per piece type (these are the BLACK pieces of the original set;
  their UVs point at the dark islands of each atlas). Embedded 4K PNGs are ignored.
- hq-board-pieces.glb: the original 32-piece scene. Only used to read the WHITE pieces' UVs, which point
  at the light islands of the same atlas (the light/dark islands are not a constant offset apart, so
  a texture offset cannot do it). They are transferred onto the separated meshes by triangle and
  corner matching (same topology, white = black rotated 180 deg about Y).
- raw/: HQ's 17 textures (13 unique by hash). Mapping is by sha256 prefix below (see PROGRESS notes).

Outputs (geometry is shared by all four finishes; textures are per finish except the shared AO):
- sculpted-set.glb: geometry only (no images/materials). Nodes: Board, <type>_w, <type>_b.
  Each <type>_w / <type>_b pair shares POSITION/NORMAL/index accessors and differs only in TEXCOORD_0.
  Units are board squares (1.0 = one square). Pieces: base at y=0, centred on their square, facing +Z.
  Board: playing surface at y=0, the 8x8 grid centred on x=z=0, a1 (row 7, col 0 in engine terms) dark.
- <finish>/albedo.webp (2048), <finish>/normal.webp (1024/2048), <finish>/rough.webp (1024),
  ao.webp (1024, shared).
Requires Pillow, NumPy.
"""
import argparse, hashlib, json, os, struct, glob
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SQ = 6.35          # source square size (cm)
C0 = -22.225       # centre of the first source square
TOP = 1.0804599523544312  # source board surface height
TYPES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king']
# hq-separated.glb node holding each piece type's mesh. The nodes named 'King' and 'Queen' are reversed in
# HQ's file (confirmed by HQ): 'Queen' is the taller cross-topped king, 'King' the shorter coronet queen.
SEP_NAME = {'pawn': 'Pawn', 'rook': 'Rook', 'knight': 'Knight', 'bishop': 'Bishop', 'queen': 'King', 'king': 'Queen'}
# (source mesh index in hq-board-pieces.glb, file, rank) of a WHITE / BLACK piece of each type, by board
# position. hq-board-pieces.glb has the same swap: the cross-topped king stands on the d-file (queen's
# square) and the coronet queen on the e-file (king's square), so king/queen read from each other's square.
WHITE_SRC = {'pawn': (0, 0, 1), 'knight': (0, 1, 0), 'bishop': (0, 2, 0), 'queen': (0, 4, 0), 'king': (0, 3, 0), 'rook': (1, 0, 0)}
BLACK_SRC = {'pawn': (0, 0, 6), 'knight': (0, 1, 7), 'bishop': (0, 2, 7), 'queen': (0, 4, 7), 'king': (0, 3, 7), 'rook': (1, 0, 7)}

# sha256 prefixes of HQ's raw textures -> role
FINISHES = {
    'cream-marble':  {'albedo': '9b8772f6ce77', 'normal': 'abdea4cd8811', 'mr': '5458f1270907', 'normalSize': 2048},
    'copper-slate':  {'albedo': '1506589f526b', 'normal': '42b40adcd873', 'mr': '878457b7c203', 'normalSize': 2048},
    'walnut-oak':    {'albedo': '07f28bfea073', 'normal': '243dd54bff87', 'mr': '598b30981de3', 'normalSize': 2048},
    'carrara-green': {'albedo': '6f82ef50d391', 'normal': '41950f0900e7', 'mr': 'a7c0b6da5778', 'normalSize': 1024},
}
AO_HASH = '7ad055d19bdb'

CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


class GLB:
    def __init__(self, path):
        b = open(path, 'rb').read()
        self.b = b
        n = struct.unpack('<I', b[12:16])[0]
        self.js = json.loads(b[20:20 + n])
        self.bin0 = 20 + n + 8

    def acc(self, i):
        a = self.js['accessors'][i]
        bv = self.js['bufferViews'][a['bufferView']]
        off = self.bin0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = NC[a['type']]
        dt = np.dtype(CT[a['componentType']])
        stride = bv.get('byteStride', 0)
        if stride and stride != n * dt.itemsize:
            raw = np.frombuffer(self.b, dtype=np.uint8, count=stride * (a['count'] - 1) + n * dt.itemsize, offset=off)
            raw = np.lib.stride_tricks.as_strided(raw, (a['count'], n * dt.itemsize), (stride, 1))
            return raw.copy().view(dt).reshape(a['count'], n)
        return np.frombuffer(self.b, dtype=dt, count=a['count'] * n, offset=off).reshape(a['count'], n).copy()

    def prim(self, mi):
        p = self.js['meshes'][mi]['primitives'][0]
        d = {k: self.acc(v) for k, v in p['attributes'].items()}
        d['idx'] = self.acc(p['indices']).reshape(-1, 3).astype(np.int64)
        return d


def sq_centre(f, r):
    return np.array([C0 + SQ * f, C0 + SQ * r])


def region(prim, f, r):
    cen = prim['POSITION'][prim['idx']].mean(1)
    c = sq_centre(f, r)
    return (np.abs(cen[:, 0] - c[0]) < SQ / 2) & (np.abs(cen[:, 2] - c[1]) < SQ / 2)


def roty(p, k):
    a = k * np.pi / 2
    c, s = np.cos(a), np.sin(a)
    return p @ np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]).T


def match_uvs(sep, src_prim, f, r):
    """Per-corner UVs of the source piece on square (f, r), matched onto the separated mesh's corners."""
    spos = sep['POSITION'].astype(np.float64)
    sidx = sep['idx']
    sbc = (spos.min(0) + spos.max(0)) / 2
    scen = spos[sidx].mean(1)
    m = region(src_prim, f, r)
    pos = src_prim['POSITION'].astype(np.float64)
    idx = src_prim['idx'][m]
    uv = src_prim['TEXCOORD_0']
    P = pos[np.unique(idx)]
    bc = (P.min(0) + P.max(0)) / 2
    best = None
    for k in range(4):
        tcen = (roty(pos - bc, k) + sbc)[idx].mean(1)
        d = ((scen[:, None, :] - tcen[None, :, :]) ** 2).sum(-1)
        j = d.argmin(1)
        err = np.sqrt(d[np.arange(len(j)), j]).max()
        if best is None or err < best[0]:
            best = (err, k, j)
    err, k, j = best
    tp = roty(pos - bc, k) + sbc
    out = np.zeros((len(spos), 2), np.float32)
    cerr = np.zeros(len(spos))
    for ti, t in enumerate(sidx):
        ot = idx[j[ti]]
        for v in t:
            dd = ((tp[ot] - spos[v]) ** 2).sum(1)
            kk = dd.argmin()
            cerr[v] = np.sqrt(dd[kk])
            out[v] = uv[ot[kk]]
    return out, dict(rot=k, triErr=float(err), cornerErrMax=float(cerr.max()), cornersOver1mm=int((cerr > 0.1).sum()), bc=bc, sbc=sbc)


class Writer:
    def __init__(self):
        self.bin = bytearray()
        self.js = {'asset': {'version': '2.0', 'generator': 'True Chess build_sculpted_skins.py'},
                   'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'accessors': [], 'bufferViews': []}

    def accessor(self, arr, target, kind):
        while len(self.bin) % 4:
            self.bin.append(0)
        data = np.ascontiguousarray(arr)
        bv = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': data.nbytes, 'target': target}
        self.bin += data.tobytes()
        self.js['bufferViews'].append(bv)
        a = {'bufferView': len(self.js['bufferViews']) - 1, 'count': int(data.shape[0]), 'type': kind,
             'componentType': {np.float32: 5126, np.uint16: 5123, np.uint32: 5125}[data.dtype.type]}
        if kind == 'VEC3' and data.dtype == np.float32:
            a['min'] = data.min(0).tolist()
            a['max'] = data.max(0).tolist()
        self.js['accessors'].append(a)
        return len(self.js['accessors']) - 1

    def mesh(self, name, attrs, indices):
        self.js['meshes'].append({'name': name, 'primitives': [{'attributes': attrs, 'indices': indices}]})
        self.js['nodes'].append({'name': name, 'mesh': len(self.js['meshes']) - 1})
        self.js['scenes'][0]['nodes'].append(len(self.js['nodes']) - 1)

    def write(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.js['buffers'] = [{'byteLength': len(self.bin)}]
        j = json.dumps(self.js, separators=(',', ':')).encode()
        j += b' ' * ((4 - len(j) % 4) % 4)
        total = 12 + 8 + len(j) + 8 + len(self.bin)
        with open(path, 'wb') as fh:
            fh.write(struct.pack('<III', 0x46546C67, 2, total))
            fh.write(struct.pack('<II', len(j), 0x4E4F534A) + j)
            fh.write(struct.pack('<II', len(self.bin), 0x004E4942) + bytes(self.bin))


def to_game(p, n=None):
    """Source -> game space: rotate 180 deg about Y (source White is at -Z, the engine's at +Z), square units."""
    q = p.copy()
    q[:, 0] *= -1
    q[:, 2] *= -1
    if n is None:
        return q / SQ
    m = n.copy()
    m[:, 0] *= -1
    m[:, 2] *= -1
    return q / SQ, m


def build_geometry(sep_path, full_path, out_path, report):
    sep = GLB(sep_path)
    full = GLB(full_path)
    sep_meshes = {n['name']: sep.prim(n['mesh']) for n in sep.js['nodes']}
    full_prims = [full.prim(0), full.prim(1)]
    w = Writer()
    # Board: playing surface to y = 0
    b = sep_meshes['Board']
    bp = b['POSITION'].astype(np.float64)
    bp[:, 1] -= TOP
    pos, nor = to_game(bp, b['NORMAL'].astype(np.float64))
    w.mesh('Board', {'POSITION': w.accessor(pos.astype(np.float32), 34962, 'VEC3'),
                     'NORMAL': w.accessor(nor.astype(np.float32), 34962, 'VEC3'),
                     'TEXCOORD_0': w.accessor(b['TEXCOORD_0'].astype(np.float32), 34962, 'VEC2')},
           w.accessor(b['idx'].astype(np.uint16).ravel(), 34963, 'SCALAR'))
    report['board'] = {'tris': int(len(b['idx'])), 'extentSquares': float(np.abs(pos[:, [0, 2]]).max()), 'bottomSquares': float(pos[:, 1].min())}
    report['pieces'] = {}
    for t in TYPES:
        s = sep_meshes[SEP_NAME[t]]
        bm, bf, br = BLACK_SRC[t]
        wm, wf, wr = WHITE_SRC[t]
        uv_b, info_b = match_uvs(s, full_prims[bm], bf, br)
        uv_w, info_w = match_uvs(s, full_prims[wm], wf, wr)
        if np.abs(uv_b - s['TEXCOORD_0']).max() > 2e-3:
            raise SystemExit(f'{t}: separated mesh is not the black source piece (UV mismatch)')
        # separated -> source world (black piece, rotation 0) -> relative to its square, base at y = 0
        p = s['POSITION'].astype(np.float64) - info_b['sbc'] + info_b['bc']
        c = sq_centre(bf, br)
        p[:, 0] -= c[0]
        p[:, 2] -= c[1]
        p[:, 1] -= TOP
        pos, nor = to_game(p, s['NORMAL'].astype(np.float64))
        pa = w.accessor(pos.astype(np.float32), 34962, 'VEC3')
        na = w.accessor(nor.astype(np.float32), 34962, 'VEC3')
        ia = w.accessor(s['idx'].astype(np.uint16).ravel(), 34963, 'SCALAR')
        w.mesh(f'{t}_w', {'POSITION': pa, 'NORMAL': na, 'TEXCOORD_0': w.accessor(uv_w, 34962, 'VEC2')}, ia)
        w.mesh(f'{t}_b', {'POSITION': pa, 'NORMAL': na, 'TEXCOORD_0': w.accessor(s['TEXCOORD_0'].astype(np.float32), 34962, 'VEC2')}, ia)
        ext = pos.max(0) - pos.min(0)
        report['pieces'][t] = {'tris': int(len(s['idx'])), 'height': round(float(pos[:, 1].max()), 4),
                               'footprint': round(float(max(ext[0], ext[2])), 4),
                               'whiteUvTransfer': {k: v for k, v in info_w.items() if k not in ('bc', 'sbc')}}
    w.write(out_path)


def save_webp(img, path, size, quality):
    img = img.resize((size, size), Image.LANCZOS)
    img.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def build_textures(raw_dir, out_dir, report):
    by_hash = {}
    for f in sorted(glob.glob(os.path.join(raw_dir, '*'))):
        h = hashlib.sha256(open(f, 'rb').read()).hexdigest()[:12]
        by_hash.setdefault(h, f)
    report['textures'] = {}
    ao = Image.open(by_hash[AO_HASH]).convert('L')
    report['textures']['ao.webp'] = save_webp(ao, os.path.join(out_dir, 'ao.webp'), 1024, 85)
    for name, spec in FINISHES.items():
        d = os.path.join(out_dir, name)
        os.makedirs(d, exist_ok=True)
        r = {}
        r['albedo'] = save_webp(Image.open(by_hash[spec['albedo']]).convert('RGB'), os.path.join(d, 'albedo.webp'), 2048, 85)
        r['normal'] = save_webp(Image.open(by_hash[spec['normal']]).convert('RGB'), os.path.join(d, 'normal.webp'), spec['normalSize'], 90)
        rough = Image.open(by_hash[spec['mr']]).convert('RGB').getchannel('G')
        r['rough'] = save_webp(rough, os.path.join(d, 'rough.webp'), 1024, 85)
        report['textures'][name] = r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--separated', required=True)
    ap.add_argument('--full', required=True)
    ap.add_argument('--raw', required=True)
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'skins'))
    ap.add_argument('--skip-textures', action='store_true')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    report = {}
    build_geometry(args.separated, args.full, os.path.join(args.out, 'sculpted-set.glb'), report)
    report['glbBytes'] = os.path.getsize(os.path.join(args.out, 'sculpted-set.glb'))
    if not args.skip_textures:
        build_textures(args.raw, args.out, report)
    print(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
