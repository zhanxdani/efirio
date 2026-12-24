"""Всё объёмное на лендинге. Собирает и снимает Blender (модуль bpy 5.x), без ручной работы.

Запуск:  python models/build.py <папка для картинок> [имя …]
  папка — готовые картинки с прозрачным фоном (PNG); в WebP их переводит models/pack.py.
  имя … — перерисовать только эти картинки (cup, heart_a…), список — в таблице SHOTS.
Каждая модель — пустышка с именем (cup, plate, sun_dawn…) в начале координат, радиус 1.
"""
import math
import os
import random
import sys

import bpy  # первым: он подключает bmesh и mathutils
import bmesh
from mathutils import Matrix, Vector

random.seed(7)
STILLS = sys.argv[1]
ONLY = set(sys.argv[2:])
DRAFT = bool(os.environ.get("DRAFT"))  # DRAFT=1 — мелкие быстрые картинки, чтобы выбрать позу

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection


# ---------- материалы ----------
def srgb(hex_: str):
    h = hex_.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1.0]


MATS = {}


def mat(name, color, rough=0.45, metal=0.0, emit=None, emit_k=1.0, coat=0.0, vertex_color=False, sss=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = srgb(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if coat and b.inputs.get("Coat Weight"):
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.08
    if emit:
        b.inputs["Emission Color"].default_value = srgb(emit)
        b.inputs["Emission Strength"].default_value = emit_k
    if sss:  # свет чуть проходит внутрь: облако и солнце мягкие, а не пластмассовые
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = (0.5, 0.3, 0.2)
        b.inputs["Subsurface Scale"].default_value = 0.25
    if vertex_color:
        n = m.node_tree.nodes.new("ShaderNodeVertexColor")
        n.layer_name = "Color"
        m.node_tree.links.new(n.outputs["Color"], b.inputs["Base Color"])
    MATS[name] = m
    return m


INK = "#1C1530"
PINK = "#FF3D8B"
ROSE = "#FFB8D2"
CREAM = "#FFF6EC"
GOLD = "#FFC53D"


# ---------- помощники ----------
def new_obj(name, mesh, material=None, parent=None, smooth=True):
    o = bpy.data.objects.new(name, mesh)
    coll.objects.link(o)
    if material:
        mesh.materials.append(material)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    if parent:
        o.parent = parent
    return o


def empty(name):
    e = bpy.data.objects.new(name, None)
    coll.objects.link(e)
    return e


def bake(o, sharp_deg=None):
    """Применяет модификаторы и трансформацию: в файл уходит готовая сетка."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o.modifiers.clear()
    old = o.data
    o.data = me
    bpy.data.meshes.remove(old)
    if sharp_deg is not None:
        me.set_sharp_from_angle(angle=math.radians(sharp_deg))
    return o


def bm_mesh(name, build):
    bm = bmesh.new()
    build(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def sphere(name, r=1.0, loc=(0, 0, 0), scale=(1, 1, 1), sub=3, material=None, parent=None):
    me = bm_mesh(name, lambda bm: bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r))
    o = new_obj(name, me, material, parent)
    o.location, o.scale = loc, scale
    return o


def box(name, size, loc=(0, 0, 0), bevel=0.04, material=None, parent=None, rot=(0, 0, 0), segs=3):
    def build(bm):
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=size, verts=bm.verts)

    o = new_obj(name, bm_mesh(name, build), material, parent)
    o.location, o.rotation_euler = loc, rot
    if bevel:
        b = o.modifiers.new("b", "BEVEL")
        b.width, b.segments = bevel, segs
        w = o.modifiers.new("w", "WEIGHTED_NORMAL")
        w.keep_sharp = True
        bake(o, 50)
    return o


def cyl(name, r1, r2, depth, loc=(0, 0, 0), rot=(0, 0, 0), segs=32, material=None, parent=None, bevel=0.0):
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r1, radius2=r2, depth=depth)

    o = new_obj(name, bm_mesh(name, build), material, parent)
    o.location, o.rotation_euler = loc, rot
    if bevel:
        b = o.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, 3, "ANGLE", math.radians(40)
        o.modifiers.new("w", "WEIGHTED_NORMAL").keep_sharp = True
        bake(o, 50)
    else:
        o.data.set_sharp_from_angle(angle=math.radians(50))
    return o


def lathe(name, profile, segs=48, material=None, parent=None, sub=1):
    """Тело вращения вокруг Z по точкам (радиус, высота). Точки с радиусом 0 закрывают дно и верх."""

    def build(bm):
        rings = []
        for r, z in profile:
            if r <= 1e-6:
                rings.append([bm.verts.new((0, 0, z))])
            else:
                rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
        for a, b in zip(rings, rings[1:]):
            for i in range(segs):
                j = (i + 1) % segs
                if len(a) == 1 and len(b) == 1:
                    continue
                if len(a) == 1:
                    bm.faces.new((a[0], b[i], b[j]))
                elif len(b) == 1:
                    bm.faces.new((a[i], b[0], a[j]))
                else:
                    bm.faces.new((a[i], b[i], b[j], a[j]))

    o = new_obj(name, bm_mesh(name, build), material, parent)
    if sub:
        o.modifiers.new("s", "SUBSURF").levels = sub
        bake(o)
    return o


def blob(name, balls, voxel=0.07, smooth=12, tris=2600, material=None, parent=None):
    """Пухлая форма из слипшихся шаров: объединение, новая сетка, сглаживание, упрощение."""

    def build(bm):
        for (x, y, z), r in balls:
            ret = bmesh.ops.create_icosphere(bm, subdivisions=3, radius=r)
            bmesh.ops.translate(bm, vec=(x, y, z), verts=ret["verts"])

    o = new_obj(name, bm_mesh(name, build), material, parent)
    rm = o.modifiers.new("r", "REMESH")
    rm.mode, rm.voxel_size, rm.use_smooth_shade = "VOXEL", voxel, True
    sm = o.modifiers.new("s", "SMOOTH")
    sm.factor, sm.iterations = 0.6, smooth
    bake(o)
    faces = len(o.data.polygons) * 2
    d = o.modifiers.new("d", "DECIMATE")
    d.ratio = min(1.0, tris / max(faces, 1))
    bake(o)
    o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    return o


def fit(root, radius=1.0):
    """Ставит модель в начало координат и приводит к общему размеру."""
    bpy.context.view_layer.update()
    pts = []
    for o in root.children_recursive:
        if o.type == "MESH":
            pts += [o.matrix_world @ Vector(c) for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    c, r = (lo + hi) / 2, (hi - lo).length / 2
    k = radius / r
    for o in root.children:
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Scale(k, 4) @ Matrix.Translation(-c) @ o.matrix_basis
    bpy.context.view_layer.update()


MODELS = []


def model(name):
    e = empty(name)
    MODELS.append(e)
    return e


# ---------- облака ----------
def cloud(name, puffs):
    root = model(name)
    balls = [((x, dy, z), r) for x, z, r, dy in puffs]
    blob(name + "_m", balls, voxel=0.035, smooth=26, tris=90000, material=mat("cloud", "#FFFFFF", rough=0.9, sss=0.35), parent=root)
    fit(root)


cloud("cloud_a", [(-1.15, 0.0, 0.50, 0), (-0.45, 0.12, 0.66, 0.05), (0.35, 0.34, 0.86, -0.04), (1.15, 0.05, 0.56, 0.03), (0.0, -0.18, 0.62, 0.1), (0.75, -0.2, 0.5, -0.08), (-0.75, -0.2, 0.48, 0.06)])
cloud("cloud_b", [(-0.9, 0.0, 0.52, 0), (-0.15, 0.3, 0.78, 0.04), (0.7, 0.1, 0.6, -0.05), (0.1, -0.2, 0.55, 0.08), (-0.55, -0.2, 0.45, -0.06), (1.2, -0.1, 0.38, 0.02)])
cloud("cloud_c", [(-1.5, -0.05, 0.42, 0), (-0.85, 0.1, 0.6, 0.06), (-0.05, 0.22, 0.74, -0.03), (0.75, 0.3, 0.8, 0.05), (1.5, 0.0, 0.5, -0.04), (0.3, -0.22, 0.55, 0.1), (-0.5, -0.22, 0.5, -0.08), (1.0, -0.22, 0.46, 0.04)])


# ---------- солнце: утреннее, полуденное, закатное ----------
def sun(name, ball, ray):
    root = model(name)
    sphere(name + "_ball", 0.62, sub=6, scale=(1, 0.8, 1), material=mat(name + "_ball", ball, rough=0.28, coat=1.0, sss=0.25, emit=ball, emit_k=0.12), parent=root)
    m = mat(name + "_ray", ray, rough=0.3, coat=1.0, sss=0.2, emit=ray, emit_k=0.1)
    for i in range(12):
        a, long = 2 * math.pi * i / 12, i % 2 == 1
        h, r = (0.2, 0.095) if long else (0.14, 0.08)

        def capsule(bm):
            bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=24, radius=r)
            for v in bm.verts:
                v.co.z += h / 2 if v.co.z > 0 else -h / 2

        o = new_obj(f"{name}_ray{i}", bm_mesh(f"{name}_ray{i}", capsule), m, root)
        d = 0.82 + h / 2
        o.location, o.rotation_euler = (math.sin(a) * d, 0, math.cos(a) * d), (0, a, 0)
        o.visible_shadow = o.visible_glossy = False  # лучи не пачкают шар своими тенями
    fit(root, 1.4)  # плоская и широкая: так лучи доходят почти до края кадра


sun("sun_dawn", "#FFC22E", "#FF9F1C")
sun("sun_noon", "#FFD93B", "#FFB81F")
sun("sun_set", "#FF8A3C", "#FF5E57")


# ---------- луна ----------
def moon():
    root = model("moon")

    def build(bm):
        bmesh.ops.create_icosphere(bm, subdivisions=7, radius=1.0)
        col = bm.loops.layers.color.new("Color")
        craters = []
        rnd = random.Random(3)
        while len(craters) < 15:
            c = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 0.25), rnd.uniform(-1, 1))).normalized()  # больше на видимой стороне (−Y)
            r = rnd.choice([0.34, 0.26, 0.2, 0.16, 0.13, 0.1])
            if all(c.angle(c2) > (r + r2) * 1.05 for c2, r2 in craters):
                craters.append((c, r))
        shade = {}
        for v in bm.verts:
            n = v.co.normalized()
            d, tone = 0.0, 1.0
            for c, r in craters:
                t = n.angle(c) / r
                if t < 1.35:
                    bowl = -0.34 * r * max(0.0, 1 - t * t) if t < 1 else 0.0
                    rim = 0.1 * r * math.exp(-((t - 1.0) ** 2) / 0.02)
                    d += bowl + rim
                    if t < 0.95:
                        tone = min(tone, 0.8 + 0.12 * t)
            v.co = n * (1.0 + d)
            shade[v.index] = tone
        for f in bm.faces:
            for loop in f.loops:
                t = shade[loop.vert.index]
                loop[col] = (t, t, t, 1.0)

    o = new_obj("moon_m", bm_mesh("moon_m", build), mat("moon", "#F2ECFF", rough=0.9, vertex_color=True), root)
    fit(root)


moon()


# ---------- сердце и звезда ----------
def heart_mesh(name, k=1.0, sub=6):
    """Сердце — поверхность (x² + 9/4·y² + z² − 1)³ − x²z³ − 9/80·y²z³ = 0: по каждому лучу из центра ищем, где она проходит."""

    def f(p):
        x, y, z = p
        return (x * x + 2.25 * y * y + z * z - 1) ** 3 - x * x * z**3 - 0.1125 * y * y * z**3

    def build(bm):
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
        for v in bm.verts:
            d = v.co.normalized()
            lo, hi = 0.0, 2.0
            for _ in range(28):
                mid = (lo + hi) / 2
                if f(d * mid) < 0:
                    lo = mid
                else:
                    hi = mid
            v.co = d * lo * k

    return bm_mesh(name, build)


def heart():
    root = model("heart")
    new_obj("heart_m", heart_mesh("heart_m"), mat("heart", PINK, rough=0.22, coat=1.0), root)
    fit(root)


def star():
    root = model("star")

    def build(bm):
        rim = [bm.verts.new((math.sin(math.pi * i / 5) * (1.0 if i % 2 == 0 else 0.48), 0, math.cos(math.pi * i / 5) * (1.0 if i % 2 == 0 else 0.48))) for i in range(10)]
        front, back = bm.verts.new((0, -0.42, 0)), bm.verts.new((0, 0.42, 0))
        for i in range(10):
            a, b = rim[i], rim[(i + 1) % 10]
            bm.faces.new((front, a, b))
            bm.faces.new((back, b, a))

    o = new_obj("star_m", bm_mesh("star_m", build), mat("star", GOLD, rough=0.25, coat=1.0, emit=GOLD, emit_k=0.35), root)
    o.modifiers.new("s", "SUBSURF").levels = 3
    bake(o)
    fit(root)


heart()
star()


# ---------- 08:00 — чашка кофе ----------
def cup():
    root = model("cup")
    china = mat("china", "#FFFFFF", rough=0.18, coat=1.0)
    pink = mat("china_pink", PINK, rough=0.2, coat=1.0)
    lathe("saucer", [(0, -0.02), (0.5, -0.02), (0.98, 0.1), (1.02, 0.16), (0.94, 0.17), (0.5, 0.07), (0.44, 0.09), (0, 0.09)], material=pink, parent=root)
    lathe(
        "cup_body",
        [(0, 0.1), (0.3, 0.1), (0.4, 0.14), (0.56, 0.42), (0.64, 0.86), (0.66, 0.98), (0.63, 1.01), (0.59, 0.98), (0.57, 0.86), (0.5, 0.46), (0.36, 0.24), (0, 0.22)],
        material=china,
        parent=root,
    )
    lathe("coffee", [(0, 0.875), (0.3, 0.875), (0.585, 0.87), (0.585, 0.8), (0, 0.8)], material=mat("coffee", "#6B3B22", rough=0.12, coat=1.0), parent=root, sub=0)
    lathe("crema", [(0, 0.88), (0.16, 0.882), (0.3, 0.878), (0, 0.87)], material=mat("crema", "#F4D9B0", rough=0.5), parent=root, sub=0, segs=24)

    def handle(bm):
        n, m, R, r = 20, 12, 0.27, 0.07
        rings = []
        for i in range(n + 1):
            a = math.radians(-112 + 224 * i / n)
            c = Vector((math.cos(a) * R, 0, math.sin(a) * R))
            out = Vector((math.cos(a), 0, math.sin(a)))
            rings.append([bm.verts.new(c + out * (math.cos(2 * math.pi * j / m) * r * 0.8) + Vector((0, math.sin(2 * math.pi * j / m) * r * 1.15, 0))) for j in range(m)])
        for p, q in zip(rings, rings[1:]):
            for j in range(m):
                bm.faces.new((p[j], q[j], q[(j + 1) % m], p[(j + 1) % m]))

    h = new_obj("cup_handle", bm_mesh("cup_handle", handle), china, root)
    h.location = (0.6, 0, 0.58)
    steam = mat("steam", "#FFFFFF", rough=0.6, emit="#FFD3E4", emit_k=0.12)
    for i, (x, z, k, tilt) in enumerate([(-0.14, 1.36, 0.14, 0.25), (0.16, 1.72, 0.18, -0.3), (-0.06, 2.12, 0.12, 0.15)]):
        st = new_obj(f"steam{i + 1}", heart_mesh(f"steam{i + 1}", k, sub=4), steam, root)
        st.location, st.rotation_euler = (x, 0, z), (0, tilt, 0)
    fit(root)


cup()


# ---------- 11:30 — тарелка ----------
def plate():
    root = model("plate")
    lathe("dish", [(0, 0.0), (0.55, 0.0), (0.72, 0.03), (1.02, 0.17), (1.06, 0.22), (1.0, 0.235), (0.7, 0.1), (0.58, 0.07), (0, 0.07)], segs=56, material=mat("china", "#FFFFFF"), parent=root)
    lathe("dish_rim", [(1.0, 0.232), (1.03, 0.245), (1.065, 0.225), (1.03, 0.205)], segs=56, material=mat("china_pink", PINK), parent=root, sub=0)

    def white(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=14, radius=1.0)
        for v in bm.verts:
            a = math.atan2(v.co.y, v.co.x)
            k = 0.5 + 0.06 * math.sin(3 * a + 0.5) + 0.05 * math.sin(5 * a + 2.0) + 0.03 * math.sin(2 * a)
            v.co = (v.co.x * k, v.co.y * k, v.co.z * 0.05 + 0.03 * max(0.0, 1 - (v.co.x**2 + v.co.y**2)))

    egg = new_obj("egg_white", bm_mesh("egg_white", white), mat("egg_white", "#FFFDF8", rough=0.3, coat=0.6), root)
    egg.location = (-0.12, 0.06, 0.115)
    sphere("yolk", 0.2, loc=(-0.16, 0.02, 0.15), scale=(1, 1, 0.62), sub=3, material=mat("yolk", "#FFB300", rough=0.12, coat=1.0), parent=root)
    tom = mat("tomato", "#FF3B4E", rough=0.15, coat=1.0)
    leaf = mat("leaf", "#3FBF6B", rough=0.4)
    for i, (x, y, r) in enumerate([(0.5, -0.28, 0.14), (0.62, 0.0, 0.12), (0.4, 0.3, 0.13)]):
        sphere(f"tomato{i}", r, loc=(x, y, 0.085 + r * 0.9), scale=(1, 1, 0.92), sub=3, material=tom, parent=root)
        sphere(f"cap{i}", r * 0.34, loc=(x, y, 0.085 + r * 1.78), scale=(1, 1, 0.3), sub=1, material=leaf, parent=root)
    for i, (x, y, a) in enumerate([(-0.5, -0.52, 0.6), (-0.22, -0.66, -0.3), (0.1, 0.62, 1.4)]):
        lf = sphere(f"leaf{i}", 0.2, loc=(x, y, 0.13), scale=(1, 0.46, 0.1), sub=2, material=leaf, parent=root)
        lf.rotation_euler = (0.15, -0.1, a)
    fit(root)


plate()


# ---------- 15:00 — хлопушка ----------
def clapper():
    root = model("clapper")
    dark = mat("slate", INK, rough=0.35, coat=0.6)
    white = mat("slate_white", "#FFFFFF", rough=0.3, coat=0.6)
    W, H, D = 2.0, 1.25, 0.2
    box("slate_body", (W, D, H), loc=(0, 0, 0), bevel=0.07, material=dark, parent=root)
    for i, (z, w) in enumerate([(0.22, 1.5), (-0.08, 1.5), (-0.36, 0.9)]):
        box(f"slate_line{i}", (w, 0.03, 0.05), loc=(-(1.5 - w) / 2, -D / 2 - 0.004, z), bevel=0.012, material=mat("slate_line", "#8E86A8", rough=0.5), parent=root)
    cyl("slate_dot", 0.11, 0.11, 0.035, loc=(0.62, -D / 2 - 0.012, -0.36), rot=(math.pi / 2, 0, 0), material=mat("rec", PINK, rough=0.2, emit=PINK, emit_k=0.6), parent=root, bevel=0.012)

    def bar(name, parent, loc):
        hold = empty(name)
        hold.parent, hold.location = parent, loc
        box(name + "_base", (W, D + 0.02, 0.27), loc=(W / 2, 0, 0.135), bevel=0.05, material=dark, parent=hold)

        def stripes(bm):
            n, sk, t = 5, 0.2, D / 2 + 0.024
            step = W / n
            for k in range(n):
                x0, x1 = k * step + 0.1, k * step + 0.1 + step * 0.5
                pts = [(x0, 0.03), (x1, 0.03), (x1 + sk, 0.24), (x0 + sk, 0.24)]
                pts = [(min(max(x, 0.035), W - 0.035), z) for x, z in pts]
                f = [bm.verts.new((x, -t, z)) for x, z in pts]
                b = [bm.verts.new((x, t, z)) for x, z in pts]
                bm.faces.new(f)
                bm.faces.new(b[::-1])
                for i in range(4):
                    j = (i + 1) % 4
                    bm.faces.new((f[j], f[i], b[i], b[j]))

        new_obj(name + "_stripes", bm_mesh(name + "_stripes", stripes), white, hold, smooth=False)
        return hold

    bar("clap_low", root, (-W / 2, 0, H / 2 + 0.02))
    arm = bar("clap_arm", root, (-W / 2, 0, H / 2 + 0.31))
    arm.rotation_euler = (0, math.radians(-24), 0)
    cyl("clap_hinge", 0.13, 0.13, D + 0.1, loc=(-W / 2 + 0.02, 0, H / 2 + 0.3), rot=(math.pi / 2, 0, 0), material=mat("hinge", PINK, rough=0.25, coat=1.0), parent=root, bevel=0.03)
    fit(root)


clapper()


# ---------- 19:00 — бумажный самолётик ----------
def plane():
    root = model("plane")

    def build(bm):
        N = bm.verts.new((0, 1.25, 0.0))
        WL, WR = bm.verts.new((-0.95, -0.95, 0.16)), bm.verts.new((0.95, -0.95, 0.16))
        FL, FR = bm.verts.new((-0.13, -0.95, 0.1)), bm.verts.new((0.13, -0.95, 0.1))
        K = bm.verts.new((0, -0.95, -0.42))
        bm.faces.new((N, WL, FL)).material_index = 0
        bm.faces.new((N, FR, WR)).material_index = 0
        bm.faces.new((N, FL, K)).material_index = 1
        bm.faces.new((N, K, FR)).material_index = 1

    me = bm_mesh("plane_m", build)
    o = new_obj("plane_m", me, mat("paper", "#FFFFFF", rough=0.55), root, smooth=False)
    me.materials.append(mat("paper_pink", ROSE, rough=0.55))
    s = o.modifiers.new("s", "SOLIDIFY")
    s.thickness, s.offset = 0.035, 0.0
    bake(o)
    fit(root)


plane()


# ---------- 03:00 — телескоп ----------
def telescope():
    root = model("telescope")
    body = mat("tube", PINK, rough=0.25, coat=1.0)
    ring = mat("tube_ring", CREAM, rough=0.25, coat=1.0)
    dark = mat("slate", INK)
    gold = mat("gold", GOLD, rough=0.25, metal=0.6, coat=0.5)
    tube = empty("tube")
    tube.parent, tube.location, tube.rotation_euler = root, (0, 0, 1.0), (math.radians(-36), 0, math.radians(-38))  # смотрит вверх и вбок
    ax = (math.pi / 2, 0, 0)  # цилиндр вдоль Y
    cyl("tube_main", 0.17, 0.24, 1.9, loc=(0, 0.1, 0), rot=ax, material=body, parent=tube, bevel=0.02)
    cyl("tube_front", 0.285, 0.285, 0.22, loc=(0, -0.9, 0), rot=ax, material=ring, parent=tube, bevel=0.03)
    cyl("tube_lens", 0.235, 0.235, 0.03, loc=(0, -1.015, 0), rot=ax, material=mat("lens", "#7FD4FF", rough=0.05, metal=0.3, coat=1.0, emit="#3BA7FF", emit_k=0.5), parent=tube)
    cyl("tube_mid", 0.225, 0.235, 0.12, loc=(0, -0.25, 0), rot=ax, material=ring, parent=tube, bevel=0.02)
    cyl("tube_back", 0.2, 0.2, 0.14, loc=(0, 1.06, 0), rot=ax, material=ring, parent=tube, bevel=0.02)
    cyl("eyepiece", 0.09, 0.11, 0.26, loc=(0, 1.24, 0), rot=ax, material=dark, parent=tube, bevel=0.02)
    cyl("finder", 0.06, 0.075, 0.6, loc=(0, 0.1, 0.3), rot=ax, material=gold, parent=tube, bevel=0.015)
    box("finder_leg", (0.05, 0.1, 0.12), loc=(0, 0.1, 0.23), bevel=0.01, material=dark, parent=tube)
    sphere("joint", 0.17, loc=(0, 0, 0.82), sub=3, material=gold, parent=root)
    cyl("mount", 0.08, 0.1, 0.24, loc=(0, 0, 0.92), material=dark, parent=root, bevel=0.015)
    for i in range(3):
        a = math.radians(90 + 120 * i)
        top, foot = Vector((0, 0, 0.8)), Vector((math.cos(a) * 0.72, math.sin(a) * 0.72, -0.85))
        mid, d = (top + foot) / 2, foot - top
        leg = cyl(f"leg{i}", 0.05, 0.035, d.length, material=dark, parent=root)
        leg.location = mid
        leg.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        sphere(f"foot{i}", 0.075, loc=foot, sub=2, material=body, parent=root)
    fit(root)


telescope()

# ---------- 08:00 — будильник ----------
def alarm():
    root = model("alarm")
    pink, gold, ink = mat("clock_pink", PINK, rough=0.22, coat=1.0), mat("clock_gold", GOLD, rough=0.2, coat=1.0), mat("clock_ink", INK, rough=0.35)
    ax = (math.pi / 2, 0, 0)
    cyl("clock_body", 0.72, 0.72, 0.46, rot=ax, segs=96, material=pink, parent=root, bevel=0.12)
    cyl("clock_face", 0.57, 0.57, 0.04, loc=(0, -0.235, 0), rot=ax, segs=96, material=mat("clock_face", CREAM, rough=0.4), parent=root, bevel=0.015)
    for i in range(12):
        a = math.pi * i / 6
        big = i % 3 == 0
        box(f"tick{i}", (0.05 if big else 0.03, 0.02, 0.11 if big else 0.06), loc=(math.sin(a) * 0.47, -0.262, math.cos(a) * 0.47), bevel=0.008, material=ink, parent=root, rot=(0, a, 0))
    for nm, deg, length, w in (("hour", 240, 0.27, 0.075), ("minute", 0, 0.39, 0.055)):  # ровно 08:00
        a = math.radians(deg)
        box(nm, (w, 0.03, length), loc=(math.sin(a) * length / 2, -0.285, math.cos(a) * length / 2), bevel=0.012, material=ink, parent=root, rot=(0, a, 0))
    sphere("clock_pin", 0.06, loc=(0, -0.3, 0), scale=(1, 0.6, 1), sub=4, material=pink, parent=root)
    for sgn in (-1, 1):
        a = math.radians(34 * sgn)
        bell = lathe(f"bell{sgn}", [(0, 0.2), (0.12, 0.19), (0.23, 0.12), (0.29, 0.0), (0.27, -0.02), (0, -0.02)], segs=64, material=gold, parent=root)
        bell.location, bell.rotation_euler = (math.sin(a) * 0.8, 0, math.cos(a) * 0.8), (0, a, 0)
        sphere(f"bell_knob{sgn}", 0.055, loc=(math.sin(a) * 1.03, 0, math.cos(a) * 1.03), sub=4, material=pink, parent=root)
        f = math.radians(180 - 32 * sgn)
        leg = cyl(f"clock_leg{sgn}", 0.075, 0.055, 0.28, loc=(math.sin(f) * 0.8, 0, math.cos(f) * 0.8), rot=(0, f, 0), material=gold, parent=root, bevel=0.03)
        leg.name = f"clock_leg{sgn}"
    cyl("hammer_rod", 0.025, 0.025, 0.22, loc=(0, 0, 0.8), material=ink, parent=root)
    sphere("hammer", 0.085, loc=(0, 0, 0.94), scale=(1.2, 1, 0.8), sub=4, material=pink, parent=root)
    fit(root)


alarm()


# ---------- 11:30 — яблоко ----------
def apple():
    root = model("apple")
    lathe("apple_m", [(0, -0.62), (0.2, -0.7), (0.45, -0.62), (0.68, -0.25), (0.76, 0.12), (0.66, 0.46), (0.42, 0.62), (0.18, 0.58), (0.05, 0.42), (0, 0.38)], segs=96, material=mat("apple", "#FF3B4E", rough=0.18, coat=1.0, sss=0.1), parent=root, sub=2)
    stem = cyl("apple_stem", 0.035, 0.05, 0.42, loc=(0.03, 0, 0.62), rot=(0, 0.16, 0), material=mat("stem", "#6B3B22", rough=0.6), parent=root, bevel=0.01)
    stem.name = "apple_stem"
    lf = sphere("apple_leaf", 0.3, loc=(0.32, 0, 0.8), scale=(1, 0.42, 0.12), sub=4, material=mat("apple_leaf", "#3FBF6B", rough=0.3, coat=0.6), parent=root)
    lf.rotation_euler = (0.5, -0.45, 0.1)
    fit(root)


apple()


# ---------- 15:00 — кнопка «плей» ----------
def play():
    root = model("play")
    box("play_body", (1.7, 0.56, 1.25), bevel=0.27, segs=12, material=mat("play_pink", PINK, rough=0.2, coat=1.0, sss=0.1), parent=root)
    box("play_edge", (1.9, 0.4, 1.45), loc=(0, 0.12, 0), bevel=0.19, segs=12, material=mat("play_white", "#FFFFFF", rough=0.25, coat=1.0), parent=root)

    def tri(bm):
        pts = [(-0.24, 0.34), (-0.24, -0.34), (0.38, 0.0)]
        f = bm.faces.new([bm.verts.new((x, -0.36, z)) for x, z in pts])
        ret = bmesh.ops.extrude_face_region(bm, geom=[f])
        bmesh.ops.translate(bm, vec=(0, 0.2, 0), verts=[v for v in ret["geom"] if isinstance(v, bmesh.types.BMVert)])

    t = new_obj("play_tri", bm_mesh("play_tri", tri), mat("play_white", "#FFFFFF"), root)
    b = t.modifiers.new("b", "BEVEL")
    b.width, b.segments = 0.07, 6
    t.modifiers.new("w", "WEIGHTED_NORMAL").keep_sharp = True
    bake(t, 50)
    fit(root)


play()


# ---------- 19:00 — сообщение ----------
def bubble():
    root = model("bubble")
    m = mat("bubble", "#FFFFFF", rough=0.25, coat=1.0, sss=0.15)
    box("bubble_m", (1.75, 0.6, 1.15), bevel=0.29, segs=12, material=m, parent=root)
    tail = cyl("bubble_tail", 0.24, 0.03, 0.62, loc=(-0.56, 0, -0.62), rot=(0, math.radians(212), 0), segs=48, material=m, parent=root, bevel=0.028)
    tail.scale = (1, 0.7, 1)
    for i, x in enumerate((-0.42, 0.0, 0.42)):
        sphere(f"bubble_dot{i}", 0.13, loc=(x, -0.29, 0.02), scale=(1, 0.7, 1), sub=4, material=mat("bubble_dot", PINK, rough=0.18, coat=1.0), parent=root)
    fit(root)


bubble()


# ---------- 03:00 — «zzz» ----------
def zzz():
    root = model("zzz")
    for i, (x, z, size, tilt, col) in enumerate([(-0.75, -0.6, 0.95, -0.12, "#B49BFF"), (0.0, -0.02, 0.72, 0.1, "#FF7DB2"), (0.55, 0.5, 0.5, -0.08, "#FFD45C")]):
        c = bpy.data.curves.new(f"z{i}", "FONT")
        c.body, c.size, c.extrude, c.offset, c.bevel_depth, c.bevel_resolution, c.resolution_u = "Z", size, 0.07 * size, 0.035 * size, 0.06 * size, 6, 12
        tmp = bpy.data.objects.new(f"z{i}_c", c)
        coll.objects.link(tmp)
        me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(tmp)
        o = new_obj(f"z{i}", me, None, root)
        me.materials.clear()
        me.materials.append(mat(f"z{i}", col, rough=0.2, coat=1.0, emit=col, emit_k=0.15))
        me.set_sharp_from_angle(angle=math.radians(40))
        o.location, o.rotation_euler = (x, 0, z), (math.pi / 2, tilt, 0)
    fit(root)


zzz()


# ---------- 04:00 — планета ----------
def planet():
    root = model("planet")
    sphere("planet_m", 0.62, sub=6, material=mat("planet", "#8A63FF", rough=0.3, coat=0.8, sss=0.15), parent=root)
    ring = lathe("planet_ring", [(0.8, 0.0), (0.84, 0.028), (1.12, 0.028), (1.16, 0.0), (1.12, -0.028), (0.84, -0.028), (0.8, 0.0)], segs=128, material=mat("planet_ring", "#FF7DB2", rough=0.25, coat=1.0), parent=root)
    ring.rotation_euler = (0.42, -0.3, 0)
    for i, (x, z, r) in enumerate([(-0.24, 0.26, 0.13), (0.2, 0.34, 0.08), (-0.05, -0.3, 0.1)]):
        y = -math.sqrt(max(0.0, 0.62**2 - x * x - z * z))
        d = sphere(f"planet_spot{i}", r, loc=(x, y * 0.985, z), sub=4, material=mat("planet_spot", "#B49BFF", rough=0.3, coat=0.8), parent=root)
        d.scale, d.rotation_mode = (1, 1, 0.14), "QUATERNION"
        d.rotation_quaternion = Vector((x, y, z)).to_track_quat("Z", "Y")
    fit(root)


planet()


# ---------- 07:00 — ключ: личный код ----------
def key():
    root = model("key")
    gold = mat("key_gold", GOLD, rough=0.2, metal=0.25, coat=1.0)
    new_obj("key_bow", heart_mesh("key_bow", 0.46), mat("key_heart", PINK, rough=0.2, coat=1.0), root).location = (0, 0, 0.72)
    cyl("key_neck", 0.17, 0.17, 0.14, loc=(0, 0, 0.2), segs=64, material=gold, parent=root, bevel=0.045)
    cyl("key_shaft", 0.095, 0.095, 1.35, loc=(0, 0, -0.45), segs=64, material=gold, parent=root, bevel=0.04)
    box("key_tooth1", (0.36, 0.14, 0.17), loc=(0.2, 0, -0.98), bevel=0.045, material=gold, parent=root)
    box("key_tooth2", (0.26, 0.14, 0.15), loc=(0.16, 0, -0.68), bevel=0.045, material=gold, parent=root)
    fit(root)


key()

# ---------- Эфи: бело-розовая зефирка с завитком ----------
# Лицо Lefiria. Тело одно на все позы, у каждого экрана свои руки, взгляд, рот и предмет в руках.
LOBES = 8
PROFILE = [(0.0, -0.66), (0.40, -0.665), (0.66, -0.62), (0.82, -0.47), (0.88, -0.22), (0.85, 0.04), (0.73, 0.29), (0.53, 0.51), (0.33, 0.68), (0.19, 0.82), (0.10, 0.94), (0.045, 1.04), (0.0, 1.08)]
_len = [0.0]
for _a, _b in zip(PROFILE, PROFILE[1:]):
    _len.append(_len[-1] + math.dist(_a, _b))
PROFILE_T = [v / _len[-1] for v in _len]


def efi_profile(t):
    """Гладкая кривая через точки профиля (Catmull-Rom): t 0 — низ, 1 — кончик завитка."""
    i = 0
    while i < len(PROFILE) - 2 and t >= PROFILE_T[i + 1]:
        i += 1
    u = (t - PROFILE_T[i]) / (PROFILE_T[i + 1] - PROFILE_T[i])
    p = [PROFILE[min(max(k, 0), len(PROFILE) - 1)] for k in (i - 1, i, i + 1, i + 2)]
    return [0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u**3) for a, b, c, d in zip(*p)]


def efi_surface(t, th):
    """Точка тела; th = 0 — лицо. Возвращает ещё высоту складки и близость к лицу (там складки сглажены)."""
    r, z = efi_profile(t)
    r = max(r, 0.0)
    lobe = abs(math.cos(LOBES * (th + 1.05 * max(z + 0.66, 0.0) ** 1.25) / 2)) ** 0.75
    env = min(1, r / 0.35) * min(1, (z + 0.70) / 0.25)
    face = math.exp(-((th / 0.74) ** 4)) * math.exp(-(((z + 0.07) / 0.40) ** 4))
    rr = r * (1 + 0.17 * env * (1 - 0.93 * face) * (lobe - 0.72) + 0.03 * face)
    k = max(0.0, z - 0.52) / 0.56
    return Vector((rr * math.sin(th) + 0.34 * k**2.2, -rr * math.cos(th), z - 0.16 * k**3.2)), lobe * (1 - face) + 0.8 * face, face


def efi_at(z, th):
    """Точка и нормаль на лице на высоте z: сюда ставим глаза, рот и брови."""
    lo, hi = 0.15, 1.0
    for _ in range(40):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if efi_profile(m)[1] < z else (lo, m)
    p, e = efi_surface(lo, th)[0], 1e-3
    n = (efi_surface(lo, th + e)[0] - p).cross(efi_surface(lo + e, th)[0] - p).normalized()
    return p, (n if n.dot(Vector((p.x, p.y, 0))) > 0 else -n)


def efi_body_mesh():
    rows, cols, verts, colors = 190, 420, [], []
    peak, valley, cream, blush = (srgb(c)[:3] for c in ("#FF9DC4", "#FF7FB2", "#FFF7F2", "#FF4F92"))
    blend = lambda a, b, w: [x + (y - x) * w for x, y in zip(a, b)]
    for i in range(rows):
        t = min(max(i / (rows - 1), 1e-4), 1 - 1e-4)
        for j in range(cols):
            th = 2 * math.pi * j / cols - math.pi
            p, lobe, face = efi_surface(t, th)
            c = blend(valley, peak, min(1, max(0, (lobe - 0.25) / 0.55)))
            w = 0.5 + 0.5 * math.cos(LOBES * (th + 1.05 * (max(p.z, -0.659) + 0.66) ** 1.25) / 2)
            c = blend(c, cream, w * w * (3 - 2 * w) * (1 - face))
            for sg in (-1, 1):
                c = blend(c, blush, 0.72 * math.exp(-(((th - sg * 0.52) / 0.15) ** 2 + ((p.z + 0.2) / 0.085) ** 2)))
            verts.append(p)
            colors += [*c, 1.0]
    faces = [(i * cols + j, i * cols + (j + 1) % cols, (i + 1) * cols + (j + 1) % cols, (i + 1) * cols + j) for i in range(rows - 1) for j in range(cols)]
    me = bpy.data.meshes.new("efi_body")
    me.from_pydata(verts, [], faces)
    me.update()
    me.color_attributes.new("Color", "FLOAT_COLOR", "POINT").data.foreach_set("color", colors)
    o = new_obj("efi_body", me, mat("efi", "#FF9DC4", rough=0.62, vertex_color=True, sss=0.4, coat=0.12))
    s = o.modifiers.new("s", "SMOOTH")
    s.factor, s.iterations = 0.5, 6
    bake(o)
    me = o.data
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    bpy.data.objects.remove(o)
    return me


EFI_BODY = None


def on_face(z, th, lift=0.0):
    p, n = efi_at(z, th)
    return p + n * lift


def stick(name, z, th, r, scale, material, root, lift=0.0):
    """Эллипсоид, прижатый к лицу: ось Z — наружу, X — вбок."""
    p, n = efi_at(z, th)
    o = sphere(name, r, loc=p + n * lift, scale=scale, sub=5, material=material, parent=root)
    x = Vector((0, 0, 1)).cross(n).normalized()
    o.rotation_mode, o.rotation_quaternion = "QUATERNION", Matrix((x, n.cross(x), n)).transposed().to_quaternion()
    return o


def tube(name, pts, r, material, root):
    c = bpy.data.curves.new(name, "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.use_fill_caps = "3D", r, 8, True
    s = c.splines.new("NURBS")
    s.points.add(len(pts) - 1)
    s.use_endpoint_u, s.order_u = True, 4
    for q, p in zip(s.points, pts):
        q.co = (*p, 1)
    o = bpy.data.objects.new(name, c)
    coll.objects.link(o)
    o.data.materials.append(material)
    o.parent = root
    for p in (pts[0], pts[-1]):
        sphere(name + "_end", r, loc=p, sub=3, material=material, parent=root)
    return o


def prop(name, root, loc, rot=(0, 0, 0), scale=1.0):
    """Копия готового предмета (чашка, ключ…) в руках у Эфи."""
    src = next(m for m in MODELS if m.name == name)
    bpy.context.view_layer.update()
    e = empty(f"{root.name}_{name}")
    e.parent, e.location, e.rotation_euler, e.scale = root, loc, rot, (scale,) * 3
    for o in src.children_recursive:
        if o.type != "EMPTY":
            c = o.copy()
            coll.objects.link(c)
            c.parent, c.matrix_parent_inverse, c.matrix_basis = e, Matrix.Identity(4), o.matrix_world.copy()
    return e


def span(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def efi(name, arms, mouth="smile", look=(0.0, 0.0), wink=False, brows=False, headset=False):
    """arms — ((x, y, z), наклон вбок, наклон вперёд) для левой и правой на картинке; look — куда смотрит (вбок, вверх)."""
    global EFI_BODY
    EFI_BODY = EFI_BODY or efi_body_mesh()
    root = model(name)
    b = bpy.data.objects.new(name + "_body", EFI_BODY)
    coll.objects.link(b)
    b.parent = root
    ink = mat("efi_eye", "#2A1430", rough=0.08, coat=1.0)
    spark = mat("efi_spark", "#FFFFFF", rough=0.2, emit="#FFFFFF", emit_k=0.6)
    limb = mat("efi_limb", "#FF9DC4", rough=0.6, sss=0.4, coat=0.12)
    dx, dz = look
    for sg in (-1, 1):
        z, th, r = 0.01 + dz, 0.30 * sg + dx, 0.108
        if wink and sg > 0:
            tube("wink", [on_face(z - 0.01 + 0.05 * (1 - u * u), th + 0.1 * u, 0.006) for u in span(-1, 1, 9)], 0.022, ink, root)
        else:
            stick(f"eye{sg}", z, th, r, (0.86, 1.3, 0.42), ink, root)
            stick(f"spark{sg}", z + r * 0.52, th - 0.035, r * 0.34, (1, 1.1, 0.4), spark, root, lift=r * 0.36)
            stick(f"glint{sg}", z - r * 0.5, th + 0.035, r * 0.16, (1, 1, 0.4), spark, root, lift=r * 0.36)
        if brows:
            up = 0.05 if sg > 0 else 0.0
            tube(f"brow{sg}", [on_face(z + 0.20 + up + 0.028 * (1 - u * u), th + 0.085 * u, 0.012) for u in span(-1, 1, 7)], 0.017, ink, root)
        if not arms:  # только голова: значок сайта
            continue
        sphere(f"foot{sg}", 0.17, loc=(0.30 * sg, -0.44, -0.66), scale=(1, 1.15, 0.72), sub=5, material=limb, parent=root)
        loc, side, fwd = arms[(sg + 1) // 2]
        sphere(f"arm{sg}", 0.15, loc=loc, scale=(0.78, 0.8, 1.45), sub=5, material=limb, parent=root).rotation_euler = (fwd, side, 0)
    if mouth == "smile":
        tube("smile", [on_face(-0.17 + dz - 0.055 * (1 - u * u), 0.12 * u + dx, 0.004) for u in span(-1, 1, 13)], 0.02, ink, root)
    elif mouth == "o":
        stick("mouth_o", -0.21 + dz, dx, 0.062, (0.85, 1.1, 0.3), mat("efi_mouth", "#8E1246", rough=0.35), root)
    else:
        wine, tongue = mat("efi_mouth", "#8E1246", rough=0.35), mat("efi_tongue", "#FF6F9E", rough=0.3, coat=0.6, sss=0.2)
        z0, w, d, rows, cols, vs = -0.19 + dz, 0.155, 0.15, 22, 40, []
        for i in range(rows + 1):
            for j in range(cols + 1):
                u = -1 + 2 * j / cols
                vs.append(on_face(z0 - 0.02 * (1 - u * u) - i / rows * d * math.sqrt(max(0, 1 - abs(u) ** 2.3)), w * u + dx, 0.006))
        me = bpy.data.meshes.new("mouth")
        me.from_pydata(vs, [], [(i * (cols + 1) + j, i * (cols + 1) + j + 1, (i + 1) * (cols + 1) + j + 1, (i + 1) * (cols + 1) + j) for i in range(rows) for j in range(cols)])
        me.update()
        new_obj("mouth", me, wine, root)
        stick("tongue", z0 - d * 0.8, dx, 0.085, (1.0, 0.55, 0.14), tongue, root, lift=0.004)
        tube("lip", [vs[j] for j in range(0, cols + 1, 4)], 0.011, wine, root)
    if headset:
        dark, pink = mat("headset", "#241B3D", rough=0.25, coat=1.0), mat("headset_pink", PINK, rough=0.2, coat=1.0)
        side = lambda sg: [on_face(z, sg * (math.pi / 2 + 0.12), 0.05) for z in (0.02, 0.14, 0.26, 0.38, 0.50)]
        tube("band", side(-1) + [Vector((-0.24, 0.26, 0.76)), Vector((0.02, 0.30, 0.84)), Vector((0.26, 0.26, 0.76))] + side(1)[::-1], 0.05, dark, root)
        for sg in (-1, 1):
            cyl(f"ear{sg}", 0.25, 0.25, 0.17, loc=(0.90 * sg, 0.06, 0.0), rot=(0, math.pi / 2, 0), segs=96, material=dark, parent=root, bevel=0.05)
            cyl(f"ear_cap{sg}", 0.17, 0.17, 0.05, loc=(1.00 * sg, 0.06, 0.0), rot=(0, math.pi / 2, 0), segs=96, material=pink, parent=root, bevel=0.02)
        tube("boom", [(-0.95, -0.08, -0.14), (-0.95, -0.40, -0.28), (-0.80, -0.72, -0.38), (-0.52, -0.93, -0.38), (-0.36, -0.98, -0.36)], 0.02, dark, root)
        sphere("mic", 0.065, loc=(-0.33, -0.985, -0.355), scale=(1.25, 0.9, 0.9), sub=4, material=pink, parent=root)
    return root


DOWN_L, DOWN_R = ((-0.90, -0.2, -0.26), 0.5, 0.25), ((0.90, -0.2, -0.26), -0.5, 0.25)
UP_R = ((0.90, -0.22, 0.10), 0.62, 0.25)

e = efi("efi_wave", (DOWN_L, UP_R), "open")
fit(e)

e = efi("efi_icon", None)
fit(e)

e = efi("efi_coffee", (DOWN_L, ((0.80, -0.62, -0.30), -0.9, 0.6)))
prop("cup", e, (0.50, -1.10, -0.40), (0.16, 0, -0.45), 0.56)
fit(e)

e = efi("efi_plate", (((-0.74, -0.70, -0.36), 0.9, 0.7), ((0.74, -0.70, -0.36), -0.9, 0.7)), "open", look=(0.0, -0.02))
prop("plate", e, (0.0, -1.18, -0.64), (0.62, 0, 0.3), 0.72)
fit(e)

e = efi("efi_shoot", (DOWN_L, ((0.86, -0.50, -0.20), -0.9, 0.5)), "smile", brows=True, headset=True)
prop("clapper", e, (0.92, -0.98, -0.24), (0.08, 0.10, -0.25), 0.62)
fit(e)

e = efi("efi_plane", (((-0.90, -0.2, 0.08), -0.7, 0.2), UP_R), "open")
prop("plane", e, (0.10, -0.12, -0.86), (0.20, 0.42, -math.pi / 2 - 0.25), 1.75)
fit(e)

e = efi("efi_night", (((-0.80, -0.55, -0.02), 0.9, 0.9), DOWN_R), "smile", look=(-0.20, 0.08))
prop("telescope", e, (-1.10, -0.62, -0.02), (0, 0, 0.1), 0.95)
fit(e)

e = efi("efi_star", (((-0.90, -0.2, -0.34), 0.75, 0.2), ((0.90, -0.2, -0.34), -0.75, 0.2)), "smile", look=(0.08, 0.05))
prop("star", e, (0.0, 0.05, -1.04), (0, 0, 0), 1.35)
fit(e)

e = efi("efi_key", (DOWN_L, ((0.86, -0.50, -0.12), -1.0, 0.7)), "open", wink=True)
prop("key", e, (0.98, -0.92, -0.10), (0.1, 0.55, -0.2), 0.62)
fit(e)

e = efi("efi_ask", (DOWN_L, ((0.44, -0.86, -0.42), -0.5, 0.5)), "o", look=(0.06, 0.05), brows=True)
_c = bpy.data.curves.new("ask", "FONT")
_c.body, _c.size, _c.extrude, _c.offset, _c.bevel_depth, _c.bevel_resolution, _c.resolution_u = "?", 0.95, 0.07, 0.035, 0.055, 6, 12
_q = bpy.data.objects.new("ask", _c)
coll.objects.link(_q)
_c.materials.append(mat("ask", GOLD, rough=0.2, coat=1.0))
_q.parent, _q.location, _q.rotation_euler = e, (0.72, -0.35, 0.42), (math.pi / 2, 0.2, 0)
fit(e)

# ---------- съёмка: каждая картинка со светом своего экрана ----------
ROSE_SKY, BLUE_SKY, GOLD_SKY, DUSK_SKY, NIGHT_SKY = "#FFC4DC", "#BBD6FF", "#FFE3A0", "#FFB49A", "#6A5CC8"
WARM, NOON, HONEY, SUNSET, MOONLIGHT = "#FFF1D6", "#FFF6E0", "#FFF3D0", "#FFD9B0", "#D9D2FF"
# имя картинки: (модель, наклон, поворот, крен, размер в точках, цвет неба, цвет света, сила света)
SHOTS = {
    "sun_dawn": ("sun_dawn", 0.28, 0.0, 0.0, 720, "#FFC7A8", WARM, 2.4),
    "sun_noon": ("sun_noon", 0.2, 0.0, 0.26, 640, "#FFE9A8", NOON, 2.6),
    "sun_set": ("sun_set", 0.16, 0.0, 0.13, 720, "#FFA58F", SUNSET, 2.2),
    "moon": ("moon", 0.1, -0.25, 0.2, 640, "#5B4DB5", "#F1ECFF", 3.4),
    "cloud_rose_a": ("cloud_a", 0.05, -0.25, 0.0, 640, "#F7B9D6", WARM, 2.4),
    "cloud_rose_b": ("cloud_b", 0.05, 0.3, 0.0, 560, "#F7B9D6", WARM, 2.4),
    "cloud_blue_a": ("cloud_c", 0.05, 0.2, 0.0, 640, "#A9CBFF", NOON, 2.4),
    "cloud_blue_b": ("cloud_b", 0.05, -0.35, 0.0, 560, "#A9CBFF", NOON, 2.4),
    "cloud_gold": ("cloud_a", 0.05, 0.3, 0.0, 640, "#FFD98A", HONEY, 2.2),
    "cloud_dusk_a": ("cloud_c", 0.05, -0.2, 0.0, 640, "#FF9C8E", SUNSET, 2.1),
    "cloud_dusk_b": ("cloud_b", 0.05, 0.3, 0.0, 560, "#FF9C8E", SUNSET, 2.1),
    "cloud_night_a": ("cloud_a", 0.05, -0.25, 0.0, 640, "#3A2A8C", "#A99BFF", 0.8),
    "cloud_night_b": ("cloud_c", 0.05, 0.25, 0.0, 640, "#3A2A8C", "#A99BFF", 0.8),
    "alarm": ("alarm", 0.12, 0.42, 0.1, 640, ROSE_SKY, WARM, 2.6),
    "apple": ("apple", 0.25, 0.3, -0.16, 480, BLUE_SKY, NOON, 2.8),
    "play": ("play", 0.12, 0.45, -0.12, 560, "#FFE9C0", WARM, 2.6),
    "bubble": ("bubble", 0.12, -0.4, 0.1, 560, "#FFC9BC", WARM, 2.4),
    "zzz": ("zzz", 0.08, 0.35, 0.0, 480, NIGHT_SKY, MOONLIGHT, 2.4),
    "planet": ("planet", 0.05, -0.1, 0.12, 560, NIGHT_SKY, MOONLIGHT, 2.6),
    "heart_a": ("heart", 0.05, 0.38, 0.14, 420, ROSE_SKY, WARM, 3.0),
    "heart_b": ("heart", 0.1, -0.5, -0.2, 420, ROSE_SKY, WARM, 3.0),
    "star_a": ("star", 0.1, 0.42, 0.16, 420, GOLD_SKY, HONEY, 2.6),
    "star_b": ("star", 0.05, -0.45, -0.22, 420, "#8F82E0", "#E6E0FF", 2.6),
    "efi_wave": ("efi_wave", 0.10, 0.20, 0.0, 760, "#FFD3E4", WARM, 1.9),
    "efi_icon": ("efi_icon", 0.06, 0.12, 0.0, 512, "#FFD3E4", WARM, 1.9),
    "efi_coffee": ("efi_coffee", 0.10, 0.16, 0.0, 760, "#FFD3E4", WARM, 1.9),
    "efi_plate": ("efi_plate", 0.14, 0.0, 0.0, 760, "#DCE4FF", NOON, 1.9),
    "efi_shoot": ("efi_shoot", 0.10, 0.10, 0.0, 760, "#FFE6C8", HONEY, 1.9),
    "efi_plane": ("efi_plane", 0.30, 0.10, 0.10, 760, "#FFC4C0", SUNSET, 1.9),
    "efi_night": ("efi_night", 0.12, -0.10, 0.0, 760, "#C3B4F6", "#F6F0FF", 1.9),
    "efi_star": ("efi_star", 0.10, -0.12, 0.05, 760, "#C3B4F6", "#F6F0FF", 1.9),
    "efi_key": ("efi_key", 0.10, 0.10, 0.0, 760, "#FFD3E4", WARM, 1.9),
    "efi_ask": ("efi_ask", 0.10, -0.12, 0.0, 760, "#E9B6E6", "#FFEFFA", 1.8),
}


def zoom(cam, root, dist, fill=0.98):
    """Наводит кадр ровно на то, что видно: Эфи с предметом занимает всю картинку и нигде не обрезана."""
    bpy.context.view_layer.update()
    dg, lo, hi = bpy.context.evaluated_depsgraph_get(), [9.0, 9.0], [-9.0, -9.0]
    for o in root.children_recursive:
        if o.type == "EMPTY":
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        for v in me.vertices:
            p = o.matrix_world @ v.co
            for k, c in enumerate((p.x / (p.y + dist), p.z / (p.y + dist))):
                lo[k], hi[k] = min(lo[k], c), max(hi[k], c)
        ev.to_mesh_clear()
    half = max(hi[0] - lo[0], hi[1] - lo[1]) / 2 / fill
    cam.data.angle = 2 * math.atan(half)
    cam.data.shift_x, cam.data.shift_y = (lo[0] + hi[0]) / 4 / half, (lo[1] + hi[1]) / 4 / half


def stills():
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16 if DRAFT else 64
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    scene.world = world
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.angle, dist = math.radians(18), 0.0
    dist = 1.06 / math.tan(math.radians(9))  # в кадр входит ±1.06: модель радиуса 1 целиком
    cam.location, cam.rotation_euler = (0, -dist, 0), (math.pi / 2, 0, 0)
    coll.objects.link(cam)
    scene.camera = cam

    def light(kind, loc, energy, size=1.0):
        data = bpy.data.lights.new("l", kind)
        data.energy = energy
        if kind == "AREA":
            data.size = size
        else:
            data.angle = 0.25
        o = bpy.data.objects.new("l", data)
        o.location = loc
        o.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        coll.objects.link(o)
        return o

    key = light("SUN", (-3, -4, 5), 3.0)
    light("AREA", (-2.2, -3.2, 2.6), 60, 1.6)  # мягкий блик, как от окна
    rim = light("AREA", (3.2, 2.0, -0.6), 130, 2.8)  # тёплый контур сзади отделяет предмет от фона
    for m in MODELS:
        for o in m.children_recursive:
            o.hide_render = True
    for name, (src, rx, ry, rz, px, sky, sun, power) in SHOTS.items():
        if ONLY and name not in ONLY:
            continue
        root = next(m for m in MODELS if m.name == src)
        root.matrix_world = Matrix.Rotation(rx, 4, "X") @ Matrix.Rotation(ry, 4, "Z") @ Matrix.Rotation(-rz, 4, "Y")
        for o in root.children_recursive:
            o.hide_render = False
        bg.inputs[0].default_value, bg.inputs[1].default_value = srgb(sky), 0.75
        key.data.color, key.data.energy = srgb(sun)[:3], power
        rim.data.color = srgb("#FF9CC4")[:3]
        cam.data.angle, cam.data.shift_x, cam.data.shift_y = math.radians(18), 0, 0
        if name.startswith("efi_"):
            zoom(cam, root, dist)
        scene.render.resolution_x = scene.render.resolution_y = px // 3 if DRAFT else px
        scene.render.filepath = f"{STILLS}/{name}.png"
        bpy.ops.render.render(write_still=True)
        for o in root.children_recursive:
            o.hide_render = True


stills()
