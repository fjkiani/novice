import json, glob, math

boxes = []
for f in glob.glob("public/geodata/corridor/chunk_*.json"):
    boxes.extend(json.load(open(f))["boxes"])

X0, X1, Z0, Z1, M = -1520, -1280, 2200, 2420, 2.6
W, H = int(X1-X0)+1, int(Z1-Z0)+1
blocked = bytearray(W*H)
for x0, z0, x1, z1 in boxes:
    if x1 < X0-M or x0 > X1+M or z1 < Z0-M or z0 > Z1+M: continue
    for xi in range(max(0, int(x0-M-X0)), min(W-1, int(x1+M-X0))+1):
        base = xi*H
        for zi in range(max(0, int(z0-M-Z0)), min(H-1, int(z1+M-Z0))+1):
            blocked[base+zi] = 1

def gap_ok(x, z):
    xi, zi = int(x-X0), int(z-Z0)
    return 0 <= xi < W and 0 <= zi < H and not blocked[xi*H+zi]

# transformed 5 Av centerline (child's road-center fit x_old=-0.5244*z_old+138.5, kx=1.317503, kz=0.998689)
A, B = -0.69207, 182.47
bearing = math.degrees(math.atan(0.69207/0.998689))  # = atan(-A/kz') ~ 34.7
ux, uz = math.sin(math.radians(bearing)), -math.cos(math.radians(bearing))
print(f"5 Av bearing {bearing:.1f} deg E of N")

def runway(x, z, s, maxm=80):
    m = 0
    while m < maxm and gap_ok(x+ux*m*s, z+uz*m*s): m += 1
    return m

# for each z, find the clear spot closest to the centerline with >=25m runway both ways
spots = []
z = Z0 + 1.0
while z < Z1:
    xc = A*z + B
    best = None
    for x in [xc + d for d in range(-18, 19)]:
        if gap_ok(x, z):
            rn, rs = runway(x, z, 1), runway(x, z, -1)
            if min(rn, rs) >= 25:
                d = abs(x - xc)
                if best is None or d < best[0]:
                    best = (d, round(x, 2), round(z, 2), rn, rs)
    if best:
        spots.append(best)
    z += 1.0
print(f"{len(spots)} avenue spots with >=25m runway both ways")
# pick 4 spaced >=26m apart in z, cab_0 at the SOUTH end (nearest the WSP spawn)
spots.sort(key=lambda s: -s[2])  # south (large z) first
picked = []
for s in spots:
    if all(abs(s[2]-p[2]) >= 26 for p in picked):
        picked.append(s)
    if len(picked) == 4: break
assert len(picked) == 4, f"only {len(picked)} spots"
for i, s in enumerate(picked):
    print(f"cab_{i}: [{s[1]}, {s[2]}] (centerline offset {s[0]:.0f} m) runway N {s[3]}m / S {s[4]}m")
json.dump({"bearing": round(bearing, 2), "cabs": [[s[1], s[2], s[3], s[4]] for s in picked]},
          open("/workspace/cab_placements.json", "w"))
print("saved")
