#!/usr/bin/env python3
"""Optimiza los iconos PNG (PWA + launcher Android) sin cambiar tamaños.

Cuantiza a paleta de 256 colores con libimagequant (Pillow) y
recomprime con optimize=True. Medido el 2026-12-22 (SIMPLIFICAR 16):
PSNR >= 58 dB en los iconos PWA y alfa exacto en los de Android, es
decir, sin pérdida visible; los píxeles (192/512/maskable/apple-touch
y cada densidad mipmap) quedan como estaban.

Uso (desde la raíz del repo, con Pillow instalado):
    python3 scripts/optimizar-iconos.py

Solo reescribe un archivo si el resultado es más pequeño. Imprime el
antes/después de cada icono y el total. No toca las capturas del
manifiesto ni los splash de Android (no son iconos; fuera de alcance).
"""
import glob
import io
import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Falta Pillow: pip install Pillow (o el paquete del sistema)")

PATRONES = [
    "public/icons/icon-192.png",
    "public/icons/icon-512.png",
    "public/icons/icon-maskable-512.png",
    "public/apple-touch-icon.png",
    "android/app/src/main/res/mipmap-*/ic_launcher*.png",
]


def optimizar(ruta: str) -> tuple[int, int]:
    antes = os.path.getsize(ruta)
    with Image.open(ruta) as im:
        tamano = im.size
        # RGBA siempre: libimagequant conserva el alfa exacto en los
        # launcher y en los PWA (RGB) no introduce transparencia.
        cuantizada = im.convert("RGBA").quantize(
            colors=256, method=Image.LIBIMAGEQUANT, dither=Image.NONE
        )
        assert cuantizada.size == tamano
        buf = io.BytesIO()
        cuantizada.save(buf, format="PNG", optimize=True)
    despues = buf.tell()
    if despues < antes:
        with open(ruta, "wb") as f:
            f.write(buf.getvalue())
        return antes, despues
    return antes, antes


def main() -> None:
    rutas = sorted({r for patron in PATRONES for r in glob.glob(patron)})
    if not rutas:
        sys.exit("Sin iconos: ejecuta el script desde la raíz del repo")
    total_antes = total_despues = 0
    for ruta in rutas:
        antes, despues = optimizar(ruta)
        total_antes += antes
        total_despues += despues
        print(f"{ruta}: {antes} -> {despues} bytes")
    print(f"TOTAL: {total_antes} -> {total_despues} bytes")


if __name__ == "__main__":
    main()
