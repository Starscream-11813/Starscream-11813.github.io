"""Place the 3D research brain's area hubs and recolor its circuit board.

assets/js/research-cortex.js carries a procedural brain (BRAIN_POINTS), the
circuit traces over it (BRAIN_TRACES), and the five area hubs (HUBS). Each hub
sits on the human brain region most often linked to its area's ability (see
docs/research-topics.md); the map is a metaphor. This script:

- writes the hubs below (positions on the model's surface; their normals lean
  upward so paper links bow over the brain rather than off its side);
- gives each board trace the area whose hub lies nearest its midpoint, within
  REACH, and leaves the rest neutral;
- replaces the buses with three lanes from each lateral hub to the chip,
  routed in straight runs and 45-degree bends (ROUTES, in the top view), and
  leaves out traces that would touch a bus or crowd a hub.

Coordinates: x toward the subject's left, y up, z toward the front. Run from
the repository root; without --write it only reports what it would change:

    python scripts/research-cortex-hubs.py --write

If a hub moves, update the phone label places in _sass/_research-cortex.scss.
Needs numpy and scipy.
"""
import argparse
import base64
import json
import math
import re
import struct
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

SCRIPT = Path(__file__).resolve().parent.parent / 'assets' / 'js' / 'research-cortex.js'
AREAS = ['reasoning', 'creativity', 'social', 'interpretability', 'agentic']   # the trace data's numbering
HUBS = {   # surface point, surface normal
    'reasoning': ((0.496, 0.489, 0.532), (0.525, 0.700, 0.484)),         # left dorsolateral prefrontal cortex
    'interpretability': ((-0.168, 0.266, 0.957), (-0.021, 0.927, 0.375)),  # right frontal pole
    'agentic': ((0.785, 0.343, -0.198), (0.609, 0.701, -0.371)),          # left inferior parietal lobule
    'social': ((-0.698, 0.343, -0.488), (-0.572, 0.776, -0.267)),         # right temporoparietal junction
    'creativity': ((0.0, 0.47, -0.58), (0.0, 0.92, -0.39)),               # precuneus, over the fissure
}
REACH = {'reasoning': 0.42, 'interpretability': 0.42, 'agentic': 0.42, 'social': 0.42, 'creativity': 0.44}
LANES = (-0.03, 0.0, 0.03)
ROUTES = {   # (x, z) waypoints from the hub to under the chip
    'reasoning': [(0.496, 0.532), (0.496, 0.395), (0.105, 0.004)],
    'interpretability': [(-0.168, 0.957), (-0.168, 0.06), (-0.105, -0.003)],
    'agentic': [(0.785, -0.198), (0.62, -0.033), (0.105, -0.033)],
    'social': [(-0.698, -0.488), (-0.24, -0.03), (-0.105, -0.03)],
}
BUS_CLEARANCE, HUB_CLEARANCE = 0.018, 0.035


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v) or 1)


def s8(x):
    return x - 256 if x > 127 else x


def oct_decode(u, v):
    x, y = u / 127, v / 127
    z = 1 - abs(x) - abs(y)
    if z < 0:
        x, y = (1 - abs(y)) * (1 if x >= 0 else -1), (1 - abs(x)) * (1 if y >= 0 else -1)
    return unit((x, y, z))


def oct_encode(n):
    n = unit(n)
    l1 = abs(n[0]) + abs(n[1]) + abs(n[2])
    x, y = n[0] / l1, n[1] / l1
    if n[2] < 0:
        x, y = (1 - abs(y)) * (1 if x >= 0 else -1), (1 - abs(x)) * (1 if y >= 0 else -1)
    return int(round(max(-1, min(1, x)) * 127)), int(round(max(-1, min(1, y)) * 127))


def read_data(text):
    out = {}
    for line in text.split('\n'):
        m = re.match(r'\s*var (HUBS|BRAIN_POINTS|BRAIN_TRACES) = (.*);\s*$', line)
        if m:
            out[m.group(1)] = json.loads(m.group(2))
    return out


def decode_points(d):
    b = base64.b64decode(d['pts']); n = d['n']; lo, hi = d['lo'], d['hi']
    pos = np.zeros((n, 3)); nor = np.zeros((n, 3)); part = np.zeros(n, int)
    for i in range(n):
        p = b[4 * i] | (b[4 * i + 1] << 8) | (b[4 * i + 2] << 16) | (b[4 * i + 3] << 24)
        pos[i] = ((p & 2047) / 2047 * (hi[0] - lo[0]) + lo[0],
                  ((p >> 11) & 1023) / 1023 * (hi[1] - lo[1]) + lo[1],
                  ((p >> 21) & 2047) / 2047 * (hi[2] - lo[2]) + lo[2])
        nor[i] = oct_decode(s8(b[4 * n + i]), s8(b[5 * n + i]))
        part[i] = b[6 * n + i] & 3
    return pos, nor, part


def decode_traces(d):
    b = base64.b64decode(d['b']); n, count = d['n'], d['np']; lo, hi = d['lo'], d['hi']
    off = 3 * n; off_n = off + 6 * count; k = 0; out = []
    for i in range(n):
        c = struct.unpack_from('<H', b, 2 * i)[0]; meta = b[2 * n + i]; pts = []; nrm = []
        for _ in range(c):
            pts.append([struct.unpack_from('<H', b, off + 2 * (3 * k + a))[0] / 65535 * (hi[a] - lo[a]) + lo[a] for a in range(3)])
            nrm.append(oct_decode(s8(b[off_n + k]), s8(b[off_n + count + k])))
            k += 1
        out.append({'r': meta & 7, 'kind': (meta >> 3) & 1, 'pad': (meta >> 4) & 3, 'pts': np.array(pts), 'nrm': np.array(nrm)})
    return out


def encode_traces(traces, lo, hi):
    counts = b''.join(struct.pack('<H', len(t['pts'])) for t in traces)
    meta = bytes((t['r'] & 7) | ((t['kind'] & 1) << 3) | ((t['pad'] & 3) << 4) for t in traces)
    pts = [p for t in traces for p in t['pts']]
    pos = b''.join(struct.pack('<H', int(round((p[a] - lo[a]) / (hi[a] - lo[a]) * 65535))) for p in pts for a in range(3))
    enc = [oct_encode(q) for t in traces for q in t['nrm']]
    normals = bytes(u & 255 for u, _ in enc) + bytes(v & 255 for _, v in enc)
    return {'n': len(traces), 'np': len(pts), 'lo': lo, 'hi': hi,
            'b': base64.b64encode(counts + meta + pos + normals).decode('ascii')}


class Surface:
    """The cortex seen from above: its height and normal at (x, z)."""
    def __init__(self, pos, nor, part):
        keep = part < 2   # the hemispheres, not the cerebellum or brainstem
        self.pos, self.nor = pos[keep], nor[keep]
        self.tree = cKDTree(self.pos[:, [0, 2]])

    def at(self, x, z, r=0.035):
        idx = self.tree.query_ball_point([x, z], r) or [self.tree.query([x, z])[1]]
        p, n = self.pos[idx], self.nor[idx]
        top = p[:, 1] > p[:, 1].max() - 0.03
        w = np.exp(-((p[top, 0] - x) ** 2 + (p[top, 2] - z) ** 2) / (r * r * 0.5))
        return np.array([x, (p[top, 1] * w).sum() / w.sum(), z]), unit((n[top] * w[:, None]).sum(0))


def lane(route, d):
    """A route shifted sideways by d, with mitered corners."""
    pts = [np.array(p, float) for p in route]
    segs = []
    for a, b in zip(pts, pts[1:]):
        u = unit(b - a)
        segs.append((a + np.array([-u[1], u[0]]) * d, b + np.array([-u[1], u[0]]) * d, u))
    out = [segs[0][0]]
    for (p, p_end, u), (q, _, v) in zip(segs, segs[1:]):
        cross = u[0] * v[1] - u[1] * v[0]
        if abs(cross) < 1e-9:
            out.append(p_end)
            continue
        out.append(p + u * (((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / cross))
    return out + [segs[-1][1]]


def sample(route, step=0.0095):
    out = [np.array(route[0], float)]
    for a, b in zip(route, route[1:]):
        a, b = np.array(a, float), np.array(b, float)
        n = max(1, int(round(np.linalg.norm(b - a) / step)))
        out += [a + (b - a) * i / n for i in range(1, n + 1)]
    return out


def midpoint(p):
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    half, acc = seg.sum() / 2, 0
    for i, s in enumerate(seg):
        if acc + s >= half:
            return p[i] + (p[i + 1] - p[i]) * ((half - acc) / (s or 1))
        acc += s
    return p[-1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='update assets/js/research-cortex.js')
    args = parser.parse_args()
    text = SCRIPT.read_text(encoding='utf-8')
    data = read_data(text)
    surface = Surface(*decode_points(data['BRAIN_POINTS']))
    old = decode_traces(data['BRAIN_TRACES'])
    hubs = {k: np.array(p) for k, (p, _) in HUBS.items()}
    lanes_xz = cKDTree(np.array([q for route in ROUTES.values() for d in LANES for q in sample(lane(route, d), 0.004)]))
    traces, counts, dropped = [], {k: 0 for k in AREAS}, 0
    for t in old:
        if t['kind']:
            continue   # buses are rebuilt below
        if (lanes_xz.query(t['pts'][:, [0, 2]])[0].min() < BUS_CLEARANCE or
                min(np.linalg.norm(t['pts'] - h, axis=1).min() for h in hubs.values()) < HUB_CLEARANCE):
            dropped += 1
            continue
        m = midpoint(t['pts'])
        near = sorted((np.linalg.norm(m - h), k) for k, h in hubs.items() if np.linalg.norm(m - h) < REACH[k])
        if near:
            counts[near[0][1]] += 1
        traces.append(dict(t, r=AREAS.index(near[0][1]) if near else 7))
    for key, route in ROUTES.items():
        for d in LANES:
            pts, nrm = zip(*(surface.at(x, z) for x, z in sample(lane(route, d))))
            traces.append({'r': AREAS.index(key), 'kind': 1, 'pad': 0, 'pts': np.array(pts), 'nrm': np.array(nrm)})
    print('area traces:', counts, '| neutral:', sum(t['r'] == 7 for t in traces),
          '| buses:', sum(t['kind'] for t in traces), '| left out:', dropped)
    tight = lambda o: json.dumps(o, separators=(',', ':'))
    hub_data = {k: {'p': [round(v, 4) for v in HUBS[k][0]],
                    'n': [round(float(v), 4) for v in unit(unit(HUBS[k][1]) + np.array([0, 1.0, 0]))]} for k in AREAS}
    trace_data = encode_traces(traces, data['BRAIN_TRACES']['lo'], data['BRAIN_TRACES']['hi'])
    lines, replaced = text.split('\n'), 0
    for i, line in enumerate(lines):
        if line.lstrip().startswith('var HUBS = '):
            lines[i] = '  var HUBS = ' + tight(hub_data) + ';'; replaced += 1
        elif line.lstrip().startswith('var BRAIN_TRACES = '):
            lines[i] = '  var BRAIN_TRACES = ' + tight(trace_data) + ';'; replaced += 1
    if replaced != 2:
        raise SystemExit('HUBS or BRAIN_TRACES not found in ' + str(SCRIPT))
    updated = '\n'.join(lines)
    if updated == text:
        print('research-cortex.js is already up to date')
    elif args.write:
        SCRIPT.write_text(updated, encoding='utf-8', newline='\n')
        print('updated', SCRIPT.relative_to(SCRIPT.parent.parent.parent))
    else:
        print('research-cortex.js would change; run with --write')


if __name__ == '__main__':
    main()
