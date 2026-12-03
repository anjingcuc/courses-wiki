"""生成《蟒蛇远征》3D 大陆的手绘云层（2048×1024 RGBA WebP，透明底）+ 清单。

GDD §14「地图资产」：AI 生成的手绘云层（2048×1024）；ADR-0004 要求一切资产缺失时程序化兜底——与
make_materials.py 同一套两条路：
  generate    用 libtv CLI（Lib Image 2.6 Pro，2:1 文生图，2K）出图 → 下载 → 抠掉纯色天空 → 无缝化 → WebP；
              CLI 缺失 / 未登录 / 出图失败时自动落到 procedural（清单 source 字段如实记录）。
  procedural  纯 numpy 程序化手绘风积云（软体团 + 左上受光 + 平坦云底），同一套后处理与输出。

模型不会直接给透明通道，所以让它在纯色天蓝底上画云，再用「蓝度」色键抠图：
  色键     blueness = b − (r + g) / 2；云（白 / 奶油 / 蓝灰阴影）≈ 0，天蓝底 ≈ 0.24 → alpha = 1 − smoothstep(lo, hi, blueness)
  去溢色   c = (p − (1 − α)·key) / α，半透明边缘不会带蓝边
  无缝化   线性混合法（与材质同一函数，四通道一起混）：云层随视差漂移时左右拼接不断
  编码     2048×1024 RGBA WebP（quality 80 起，超预算时逐级下调），写 manifest.json 供渲染器懒加载

用法（仓库根目录； Pillow / numpy 不进 pyproject，只在生成时临时带上）：
    uv run --with pillow --with numpy python scripts/pyquest/make_sky.py [--mode auto|generate|procedural]
        [--out docs/pyquest/assets/sky] [--cache <原始 PNG 缓存目录>] [--project <libtv 画布 uuid>]
    uv run --with pillow --with numpy python scripts/pyquest/make_sky.py --check   # 校验清单、尺寸、alpha 与预算

体积：文件 ≤ 370 KB（全部美术资产 ≤ 2.5 MB 的总账里，材质之后只剩这么多）；运行时按清单 gpuSize 缩小后上传
（高配 512×256 = 0.5 MB 显存，低配再减半），显存总账（含 7 张手绘材质）仍 ≤ 6 MB。
缓存：模型原始 PNG 放在 --cache（默认 ~/.cache/pyquest-sky，不进仓库）；再跑时直接用缓存重新抠图 / 编码，
--regenerate 才重新出图。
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
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "docs" / "pyquest" / "assets" / "sky"
WIDTH, HEIGHT = 2048, 1024
GPU_SIZE = (512, 256)
TILE = 2048  # 运行时一张云图覆盖的大陆单位（与像素 1:1；云团 ≈ 200–500 单位宽）
DRIFT = (9.0, 1.5)  # 云层漂移速度（大陆单位 / 秒）：自西向东、略向南
BUDGET_BYTES = 370 * 1024  # 全部美术资产 ≤ 2.5 MB（GDD §14，test_13_assets 守卫）：材质 507 KB + 字体 / 皮肤后给云层留的份额（手绘底图已退出）
QUALITY = 80
KEY_HEX = "#7fb8d8"
PROMPT = (
    "Hand-painted cartoon game clouds seen from high above, for a fantasy strategy map: a dozen separate fluffy "
    "cumulus clouds with creamy white sunlit tops, warm peach highlights and soft blue-grey shaded undersides, "
    "bold painterly brush strokes, gentle dark outline on the shadow side. Clouds scattered evenly across the whole "
    "frame with wide gaps between them and no cloud touching another. Background is one completely flat, uniform, "
    "solid light sky-blue color #7fb8d8 with no gradient, no vignette, no texture, no ground, no horizon, no sun, "
    "no birds, no text, no frame, no border."
)


# ---------------------------------------------------------------- 后处理（共用）


def make_seamless(img: np.ndarray) -> np.ndarray:
    """线性混合法无缝化：中心取原图、边缘取半周期偏移图（= 原图中心），拼边连续（RGB 与 alpha 一起混）。"""
    h, w = img.shape[:2]
    rolled = np.roll(np.roll(img, h // 2, axis=0), w // 2, axis=1)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.maximum(np.abs(yy - h / 2) / (h / 2), np.abs(xx - w / 2) / (w / 2))  # 0 中心 → 1 边缘
    m = np.clip((d - 0.35) / 0.65, 0, 1)
    m = (m * m * (3 - 2 * m))[..., None]
    return img * (1 - m) + rolled * m


def chroma_key(rgb: np.ndarray, key_hex: str = KEY_HEX) -> np.ndarray:
    """纯色天蓝底 → RGBA：按「蓝度」求 alpha，再反溢色恢复云的原色。"""
    key = np.array([int(key_hex[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    blueness = b - (r + g) * 0.5 - (key[2] - (key[0] + key[1]) * 0.5) * 0.18  # 阴影里的一点蓝灰仍算云
    alpha = 1.0 - np.clip((blueness - 0.05) / 0.13, 0, 1)
    alpha = np.clip((alpha - 0.06) / 0.86, 0, 1)  # 去掉极淡的溢出色
    a = alpha[..., None]
    color = np.clip((rgb - (1 - a) * key) / np.maximum(a, 0.08), 0, 1)
    color = np.where(a > 0.02, color, 1.0)
    return np.concatenate([color, alpha[..., None]], axis=2).astype(np.float32)


def encode(rgba: np.ndarray, out: Path, quality: int) -> int:
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(out, "WEBP", quality=quality, method=6)
    return out.stat().st_size


# ---------------------------------------------------------------- 程序化兜底


def procedural(seed: int = 68) -> np.ndarray:
    """程序化手绘风积云：每朵 = 一簇软圆盘（扁平云底），场值阈值化成 alpha；
    受光按场值梯度的左上方向（高光奶油白 / 阴影蓝灰），云底再压暗一档。"""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float32)
    field = np.zeros((HEIGHT, WIDTH), np.float32)
    for _ in range(16):
        cx, cy = rng.uniform(0, WIDTH), rng.uniform(60, HEIGHT - 60)
        width = rng.uniform(160, 330)
        for k in range(rng.integers(5, 9)):
            ox = rng.uniform(-width, width) * 0.5
            oy = rng.uniform(-0.18, 0.12) * width * (1 - abs(ox / width))
            r = width * rng.uniform(0.32, 0.5) * (1 - 0.4 * abs(ox / width))
            # 周期回绕：圆盘越过画布边缘时在对侧补一份，噪声天然可拼贴
            for dx in (-WIDTH, 0, WIDTH):
                for dy in (-HEIGHT, 0, HEIGHT):
                    d2 = (xx - cx - ox - dx) ** 2 + (yy - cy - oy - dy) ** 2
                    field += np.exp(-d2 / (2 * (r * 0.62) ** 2)).astype(np.float32)
    alpha = np.clip((field - 0.42) / 0.2, 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    gy, gx = np.gradient(field)
    norm = np.sqrt(gx * gx + gy * gy) + 1e-6
    lit = np.clip(0.55 + (gx * 0.55 - gy * 0.75) / norm * 0.5, 0, 1)  # 左上受光：梯度指向左上（gx<0 / gy<0）的面更亮
    lit_c = np.array([1.0, 0.97, 0.92], np.float32)
    shade_c = np.array([0.70, 0.76, 0.86], np.float32)
    color = shade_c * (1 - lit[..., None]) + lit_c * lit[..., None]
    color = color * (1 - 0.18 * np.clip(-gy / norm, 0, 1))[..., None]  # 云底（场值向下仍向外扩展的一侧）压暗
    return np.concatenate([color, alpha[..., None]], axis=2).astype(np.float32)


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
    out = subprocess.run(["libtv", "project", "create", "蟒蛇远征 · 云层 #68", "-d", "courses-wiki pyquest issue 68: hand-painted cloud layer"], capture_output=True, text=True, encoding="utf-8", timeout=60)
    data = json.loads(out.stdout)
    return data["projectMeta"]["uuid"]


def generate(project: str, cache: Path) -> Path | None:
    """建图片节点 → 文生图（2:1，2K，阻塞到终态）→ 下载 PNG 到缓存。任何一步失败返回 None。"""
    node = "sky-clouds"
    subprocess.run(["libtv", "node", "delete", node, "-p", project], capture_output=True, text=True, encoding="utf-8", timeout=60)
    cmd = ["libtv", "node", "create", node, "-t", "image", "-p", project, "-s", "model=Lib Image 2.6 Pro", "-s", "ratio=2:1", "-s", "quality=high", "-s", "resolution=2K", "-s", "output_format=png", "--prompt", PROMPT, "--run"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=900)
    except (OSError, subprocess.TimeoutExpired) as error:
        print(f"  libtv 运行失败：{error}")
        return None
    frames = _parse_ndjson(out.stdout) if out.stdout.strip() else []
    url = next((f["data"]["url"][0] for f in reversed(frames) if f.get("data", {}).get("url")), None)
    if not url:
        print(f"  没有拿到出图地址（exit {out.returncode}）：{out.stderr.strip()[-200:]}")
        return None
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / "sky-clouds.png"
    try:
        urllib.request.urlretrieve(url, target)  # noqa: S310 - 出图地址来自 libtv 自己的返回
    except OSError as error:
        print(f"  下载失败：{error}")
        return None
    return target


# ---------------------------------------------------------------- 主流程


def write_manifest(out_dir: Path, size: int, source: str, quality: int, generated_at: str) -> None:
    manifest = {
        "version": 1, "source": source, "generatedAt": generated_at, "size": [WIDTH, HEIGHT], "quality": quality,
        "budgetBytes": BUDGET_BYTES, "totalBytes": size,
        "file": "clouds.webp", "bytes": size, "gpuSize": list(GPU_SIZE), "tile": TILE, "drift": list(DRIFT),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def run(mode: str, out_dir: Path, cache: Path, project: str | None, regenerate: bool = False) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    source = "procedural"
    rgba = None
    if mode == "procedural":
        rgba = procedural()
    else:
        cached = cache / "sky-clouds.png"
        if cached.is_file() and not regenerate:
            print(f"[sky] 用缓存的模型原图 {cached}（--regenerate 可重新出图）")
            rgba = chroma_key(np.asarray(Image.open(cached).convert("RGB").resize((WIDTH, HEIGHT), Image.LANCZOS), np.float32) / 255)
            source = "libtv"
        else:
            use_libtv = libtv_available()
            if not use_libtv:
                print("libtv CLI 不可用 → 程序化兜底")
            else:
                try:
                    project = ensure_project(project)
                    t0 = time.time()
                    print("[sky] libtv 生成中 …", flush=True)
                    path = generate(project, cache)
                    if path is None:
                        print("  生成失败 → 程序化兜底")
                    else:
                        img = Image.open(path).convert("RGB").resize((WIDTH, HEIGHT), Image.LANCZOS)
                        rgba = chroma_key(np.asarray(img, np.float32) / 255)
                        source = "libtv"
                        print(f"  {path.stat().st_size // 1024} KB，{time.time() - t0:.0f}s")
                except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
                    print(f"libtv 画布不可用（{error}）→ 程序化兜底")
        if rgba is None:
            rgba = procedural()
    processed = make_seamless(rgba)
    out = out_dir / "clouds.webp"
    quality = QUALITY
    size = encode(processed, out, quality)
    while size > BUDGET_BYTES and quality > 40:
        quality -= 8
        size = encode(processed, out, quality)
    write_manifest(out_dir, size, source, quality, time.strftime("%Y-%m-%dT%H:%M:%S%z"))
    print(f"{out_dir}: {size / 1024:.0f} KB, source={source}, quality={quality}")


def check(out_dir: Path) -> int:
    manifest_path = out_dir / "manifest.json"
    if not manifest_path.is_file():
        print("缺少 manifest.json"); return 1
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    path = out_dir / manifest["file"]
    if not path.is_file():
        print(f"缺少 {path.name}"); return 1
    data = path.read_bytes()
    bad = 0
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        print("不是 WebP 文件"); bad += 1
    elif data[12:16] == b"VP8X":  # 扩展格式：标志字节第 4 位 = 含 alpha；画布宽 −1 / 高 −1
        has_alpha = bool(data[20] & 0x10)
        w = int.from_bytes(data[24:27], "little") + 1
        h = int.from_bytes(data[27:30], "little") + 1
        if not has_alpha:
            print("云层没有 alpha 通道"); bad += 1
        if (w, h) != tuple(manifest["size"]):
            print(f"尺寸 {(w, h)} ≠ {manifest['size']}"); bad += 1
    else:
        print(f"未知 / 无 alpha 的 WebP 块 {data[12:16]!r}"); bad += 1
    if len(data) > manifest["budgetBytes"]:
        print(f"体积 {len(data)} 超预算 {manifest['budgetBytes']}"); bad += 1
    if manifest["totalBytes"] != len(data):
        print("清单字节数与文件不一致"); bad += 1
    print(f"{out_dir}: {len(data) / 1024:.0f} KB / {manifest['budgetBytes'] / 1024:.0f} KB，size={manifest['size']}，source={manifest['source']}")
    return 1 if bad else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=["auto", "generate", "procedural"], default="auto")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "pyquest-sky", help="模型原始 PNG 的缓存目录（不进仓库）")
    parser.add_argument("--project", help="libtv 画布 uuid（缺省新建一张）")
    parser.add_argument("--regenerate", action="store_true", help="忽略缓存的模型原图，重新用 libtv 出图")
    parser.add_argument("--check", action="store_true", help="只校验清单、尺寸、alpha 与预算")
    args = parser.parse_args()
    if args.check:
        raise SystemExit(check(args.out))
    run(args.mode, args.out, args.cache, args.project, args.regenerate)


if __name__ == "__main__":
    main()
