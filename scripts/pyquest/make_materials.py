"""生成《蟒蛇远征》3D 大陆的手绘 tileable 材质（草地 / 岩壁 / 沙地 / 雪 / 木 / 石 / 水，1024² WebP）+ 清单。

GDD §14「地图资产」：AI 生成的 tileable 材质；ADR-0004 要求一切资产缺失时程序化兜底——所以本脚本有两条路：
  generate    用 libtv CLI（Lib Image 2.6 Pro，文生图，1K）出图 → 下载 → 无缝化 → 电平归一 → WebP；
              CLI 缺失 / 未登录 / 出图失败时自动落到 procedural（清单 source 字段如实记录）。
  procedural  纯 numpy 程序化手绘风（值噪声 + 调色板），同一套后处理与输出，用于兜底与离线开发。

后处理（两条路共用）：
  无缝化   线性混合法：原图与半周期偏移图按「中心取原图、边缘取偏移图」的平滑蒙版混合，边缘即原图中心，拼边连续；
  电平归一 把每张图的 RGB 均值拉到调色板目标值（refs/README §3），运行时替换程序化底色不偏色；
  编码     1024² WebP（quality 80 起，总体积超预算时逐级下调），写 manifest.json 供渲染器按清单懒加载。

用法（仓库根目录； Pillow / numpy 不进 pyproject，只在生成时临时带上）：
    uv run --with pillow --with numpy python scripts/pyquest/make_materials.py [--mode auto|generate|procedural]
        [--out docs/pyquest/assets/terrain] [--cache <原始 PNG 缓存目录>] [--project <libtv 画布 uuid>]
    uv run --with pillow --with numpy python scripts/pyquest/make_materials.py --check   # 校验清单与预算

体积：目录总体 ≤ 6 MB（与渲染器 state().textures.bytes 的预算同一口径的上限）。
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "docs" / "pyquest" / "assets" / "terrain"
SIZE = 1024
BUDGET_BYTES = 6 * 1024 * 1024
QUALITY = 80
STYLE = (
    "Hand-painted cartoon game texture, top-down flat view, seamless and perfectly tileable edge to edge, "
    "in the style of a hand-painted fantasy strategy map. Even flat lighting, no cast shadows, no directionality, "
    "no vignette, no border, no frame, no text, no objects, no characters. "
)

# name → (提示词补语, 电平目标 RGB 0..1, 运行时贴图边长, 运行时 1 贴图覆盖的大陆单位)
TEXTURES = {
    "grass": ("Lush meadow grassland: saturated green base around #5fa338 with soft painterly brush strokes, lighter yellow-green highlights and darker green shadow dabs, "
              "a few tiny painted grass tufts and two or three small white and yellow wildflowers scattered evenly.", (0.47, 0.72, 0.26), 512, 180),
    "rock": ("Grey cliff rock face: base around #6b6f78 with lighter #8a9099 highlights and darker #464a52 painted facets, "
             "angular hand-painted planes and a few thin dark crack lines.", (0.50, 0.52, 0.56), 512, 140),
    "sand": ("Warm beach sand: base around #d9b26a with lighter #e8cf95 grain speckles and subtle hand-painted ripple strokes.", (0.84, 0.74, 0.50), 256, 120),
    "snow": ("Snow field: near-white #f4f7fb with pale blue #c9d6e6 shadow dabs, soft painterly drifts and a few tiny sparkles.", (0.92, 0.95, 0.98), 256, 160),
    "wood": ("Wooden planks: warm brown around #c98a3a with darker #6b4a2c hand-painted grain lines and dark seams between horizontal planks.", (0.60, 0.40, 0.21), 256, 32),
    "stone": ("Cobblestone wall blocks: grey around #8a9099 with darker #464a52 mortar lines, rounded hand-painted blocks in offset rows.", (0.58, 0.57, 0.54), 256, 32),
    "water": ("Calm cartoon sea surface seen from above: blue around #3f8fb8 to #7cc6e3 with hand-painted white foam wave crests and lighter shallow streaks.", (0.40, 0.64, 0.76), 256, 220),
}
ORDER = ["grass", "rock", "sand", "snow", "wood", "stone", "water"]


# ---------------------------------------------------------------- 后处理（共用）


def make_seamless(img: np.ndarray) -> np.ndarray:
    """线性混合法无缝化：中心取原图、边缘取半周期偏移图（= 原图中心），拼边连续。"""
    h, w = img.shape[:2]
    rolled = np.roll(np.roll(img, h // 2, axis=0), w // 2, axis=1)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.maximum(np.abs(yy - h / 2) / (h / 2), np.abs(xx - w / 2) / (w / 2))  # 0 中心 → 1 边缘
    m = np.clip((d - 0.35) / 0.65, 0, 1)
    m = (m * m * (3 - 2 * m))[..., None]
    return img * (1 - m) + rolled * m


def normalize_levels(img: np.ndarray, target: tuple[float, float, float]) -> np.ndarray:
    """把 RGB 均值拉到目标值（逐通道增益，裁到 0..1）。"""
    mean = img.reshape(-1, 3).mean(axis=0)
    gain = np.array(target, dtype=np.float32) / np.maximum(mean, 1e-3)
    return np.clip(img * gain[None, None, :], 0, 1)


def encode(img: np.ndarray, out: Path, quality: int) -> int:
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB").save(out, "WEBP", quality=quality, method=6)
    return out.stat().st_size


# ---------------------------------------------------------------- 程序化兜底


def _value_noise(h: int, w: int, cells: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    grid = rng.random((cells + 1, cells + 1)).astype(np.float32)
    grid[-1] = grid[0]  # 周期网格：噪声本身可拼贴
    ys = np.linspace(0, cells, h, endpoint=False, dtype=np.float32)
    xs = np.linspace(0, cells, w, endpoint=False, dtype=np.float32)
    y0 = np.floor(ys).astype(int); x0 = np.floor(xs).astype(int)
    fy = ys - y0; fx = xs - x0
    fy = (fy * fy * (3 - 2 * fy))[:, None]; fx = (fx * fx * (3 - 2 * fx))[None, :]
    a = grid[y0][:, x0]; b = grid[y0][:, x0 + 1]; c = grid[y0 + 1][:, x0]; d = grid[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def _fbm(h: int, w: int, seed: int, octaves: int = 4, base: int = 4) -> np.ndarray:
    out = np.zeros((h, w), np.float32); amp = 0.5; cells = base
    for o in range(octaves):
        out += _value_noise(h, w, cells, seed + o * 17) * amp; amp *= 0.5; cells *= 2
    return (out / out.max()).astype(np.float32)


def _mix(a: np.ndarray, b: np.ndarray, t: np.ndarray) -> np.ndarray:
    return a * (1 - t[..., None]) + b * t[..., None]


def procedural(name: str) -> np.ndarray:
    """程序化手绘风：值噪声 + 调色板，硬边色块模拟笔触；所有函数都是周期性的，天然可拼贴。"""
    s = SIZE
    rgb = lambda hex_: np.array([int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)  # noqa: E731
    n1, n2, n3 = _fbm(s, s, 11), _fbm(s, s, 29, 3, 8), _fbm(s, s, 47, 2, 32)
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    if name == "grass":
        img = _mix(rgb("#5fa338"), rgb("#9ed65a"), np.clip((n1 - 0.35) / 0.4, 0, 1))
        img = _mix(img, rgb("#3f7d26"), (n2 > 0.62).astype(np.float32) * 0.7)
        tufts = (np.sin(xx * 0.9 + n3 * 9) * np.sin(yy * 0.9 + n3 * 7) > 0.75).astype(np.float32)
        return _mix(img, rgb("#2c5a1b"), tufts * 0.5)
    if name == "rock":
        img = _mix(rgb("#464a52"), rgb("#8a9099"), np.clip((n1 - 0.3) / 0.5, 0, 1))
        facet = (np.floor(n2 * 6) / 6)
        img = _mix(img, rgb("#6b6f78"), (np.abs(facet - 0.5) < 0.08).astype(np.float32) * 0.5)
        crack = (np.abs(n3 - 0.5) < 0.012).astype(np.float32)
        return _mix(img, rgb("#2a2d33"), crack * 0.8)
    if name == "sand":
        img = _mix(rgb("#d9b26a"), rgb("#efd9a0"), n3)
        ripple = (np.sin((yy + n1 * 40) * 0.35) * 0.5 + 0.5)
        return _mix(img, rgb("#c9a050"), (ripple > 0.8).astype(np.float32) * 0.35)
    if name == "snow":
        img = _mix(rgb("#f4f7fb"), rgb("#dde8f3"), n1)
        return _mix(img, rgb("#c9d6e6"), (n2 > 0.7).astype(np.float32) * 0.5)
    if name == "wood":
        plank = yy // (s / 6)
        seam = ((yy % (s / 6)) < 6).astype(np.float32)
        grain = (np.sin(xx * 0.05 + n1 * 14 + plank * 3) * 0.5 + 0.5)
        img = _mix(rgb("#6b4a2c"), rgb("#c98a3a"), 0.35 + grain * 0.5)
        return _mix(img, rgb("#3a2a1c"), seam)
    if name == "stone":
        row = yy // (s / 8); offset = (row % 2) * (s / 16)
        bx = ((xx + offset) % (s / 8)); by = yy % (s / 8)
        mortar = ((bx < 5) | (by < 5)).astype(np.float32)
        img = _mix(rgb("#6b6f78"), rgb("#9aa0a8"), 0.3 + n2 * 0.6)
        return _mix(img, rgb("#464a52"), mortar)
    if name == "water":
        img = _mix(rgb("#3f8fb8"), rgb("#7cc6e3"), n1)
        crest = (np.sin((xx + n2 * 60) * 0.06 + yy * 0.02) * 0.5 + 0.5)
        return _mix(img, rgb("#eaf7fb"), (crest > 0.9).astype(np.float32) * 0.7)
    raise KeyError(name)


# ---------------------------------------------------------------- libtv 生成


def _parse_ndjson(text: str) -> list[dict]:
    decoder = json.JSONDecoder(); out = []; pos = 0
    while pos < len(text):
        while pos < len(text) and text[pos].isspace(): pos += 1
        if pos >= len(text): break
        obj, pos = decoder.raw_decode(text, pos); out.append(obj)
    return out


def libtv_available() -> bool:
    try:
        return subprocess.run(["libtv", "--version"], capture_output=True, text=True, timeout=20).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def ensure_project(existing: str | None) -> str:
    if existing: return existing
    out = subprocess.run(["libtv", "project", "create", "蟒蛇远征 · 材质 #66", "-d", "courses-wiki pyquest issue 66: tileable hand-painted materials"], capture_output=True, text=True, encoding="utf-8", timeout=60)
    data = json.loads(out.stdout)
    return data["projectMeta"]["uuid"]


def generate_one(name: str, project: str, cache: Path) -> Path | None:
    """建图片节点 → 文生图（阻塞到终态）→ 下载 PNG 到缓存。任何一步失败返回 None。"""
    node = f"tex-{name}"
    subprocess.run(["libtv", "node", "delete", node, "-p", project], capture_output=True, text=True, encoding="utf-8", timeout=60)
    prompt = STYLE + TEXTURES[name][0]
    cmd = ["libtv", "node", "create", node, "-t", "image", "-p", project, "-s", "model=Lib Image 2.6 Pro", "-s", "ratio=1:1", "-s", "quality=high", "-s", "resolution=1K", "-s", "output_format=png", "--prompt", prompt, "--run"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=600)
    except (OSError, subprocess.TimeoutExpired) as error:
        print(f"  [{name}] libtv 运行失败：{error}")
        return None
    frames = _parse_ndjson(out.stdout) if out.stdout.strip() else []
    url = next((f["data"]["url"][0] for f in reversed(frames) if f.get("data", {}).get("url")), None)
    if not url:
        print(f"  [{name}] 没有拿到出图地址（exit {out.returncode}）：{out.stderr.strip()[-200:]}")
        return None
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / f"{name}.png"
    try:
        urllib.request.urlretrieve(url, target)  # noqa: S310 - 出图地址来自 libtv 自己的返回
    except OSError as error:
        print(f"  [{name}] 下载失败：{error}")
        return None
    return target


def load_cached(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255


# ---------------------------------------------------------------- 主流程


def write_manifest(out_dir: Path, files: dict[str, int], origins: dict[str, str], quality: int, generated_at: str) -> None:
    kinds = set(origins.values())
    overall = kinds.pop() if len(kinds) == 1 else "mixed"
    manifest = {
        "version": 1, "source": overall, "generatedAt": generated_at, "size": SIZE, "quality": quality, "budgetBytes": BUDGET_BYTES,
        "totalBytes": sum(files.values()),
        "files": {name: {"file": f"{name}.webp", "bytes": files[name], "source": origins[name], "gpuSize": TEXTURES[name][2], "tile": TEXTURES[name][3]} for name in ORDER},
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def run(mode: str, out_dir: Path, cache: Path, project: str | None) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    sources: dict[str, np.ndarray] = {}
    origins: dict[str, str] = {}
    use_libtv = mode in ("auto", "generate")
    if use_libtv and not libtv_available():
        print("libtv CLI 不可用 → 程序化兜底"); use_libtv = False
    if use_libtv:
        try:
            project = ensure_project(project)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            print(f"libtv 画布不可用（{error}）→ 程序化兜底"); use_libtv = False
    for name in ORDER:
        origin = "procedural"
        if use_libtv:
            t0 = time.time()
            print(f"[{name}] libtv 生成中 …", flush=True)
            path = generate_one(name, project, cache)
            if path is None:
                print(f"  [{name}] 生成失败 → 程序化兜底")
            else:
                sources[name] = load_cached(path); origin = "libtv"
                print(f"  [{name}] {path.stat().st_size // 1024} KB，{time.time() - t0:.0f}s")
        if name not in sources:
            sources[name] = procedural(name)
        origins[name] = origin
    processed = {name: normalize_levels(make_seamless(sources[name]), TEXTURES[name][1]) for name in ORDER}
    # 预算：逐级降质直到总体积达标
    quality = QUALITY
    for name in ORDER: encode(processed[name], out_dir / f"{name}.webp", quality)
    while sum(p.stat().st_size for p in out_dir.glob("*.webp")) > BUDGET_BYTES and quality > 40:
        quality -= 8
        for name in ORDER: encode(processed[name], out_dir / f"{name}.webp", quality)
    files = {name: (out_dir / f"{name}.webp").stat().st_size for name in ORDER}
    write_manifest(out_dir, files, origins, quality, time.strftime("%Y-%m-%dT%H:%M:%S%z"))
    print(f"{out_dir}: {sum(files.values()) / 1024:.0f} KB, source={set(origins.values())}, quality={quality}")


def check(out_dir: Path) -> int:
    manifest_path = out_dir / "manifest.json"
    if not manifest_path.is_file():
        print("缺少 manifest.json"); return 1
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    total = 0; bad = 0
    for name, meta in manifest["files"].items():
        p = out_dir / meta["file"]
        if not p.is_file(): print(f"缺少 {p.name}"); bad += 1; continue
        total += p.stat().st_size
        with Image.open(p) as im:
            if im.size != (manifest["size"], manifest["size"]): print(f"{p.name} 尺寸 {im.size}"); bad += 1
    if total > manifest["budgetBytes"]: print(f"总体积 {total} 超预算 {manifest['budgetBytes']}"); bad += 1
    print(f"{out_dir}: {len(manifest['files'])} 张，{total / 1024:.0f} KB / {manifest['budgetBytes'] / 1024:.0f} KB，source={manifest['source']}")
    return 1 if bad else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=["auto", "generate", "procedural"], default="auto")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "pyquest-materials", help="模型原始 PNG 的缓存目录（不进仓库）")
    parser.add_argument("--project", help="libtv 画布 uuid（缺省新建一张）")
    parser.add_argument("--check", action="store_true", help="只校验清单与预算")
    args = parser.parse_args()
    if args.check:
        raise SystemExit(check(args.out))
    run(args.mode, args.out, args.cache, args.project)


if __name__ == "__main__":
    main()
