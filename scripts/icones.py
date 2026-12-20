# Gera o ícone próprio do Vai e Volta (marinho + turquesa) em todos os tamanhos:
# marca do app (src/img), ícones da versão web e do Android, e as telas de abertura (splash).
# Uso: python3 scripts/icones.py   (precisa de: pip install cairocffi pillow)
import math
import os
import cairocffi as cairo
from PIL import Image

AQUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(AQUI, 'android/app/src/main/res')

MAR0 = (0x00 / 255, 0x02 / 255, 0x47 / 255)
ROYAL = (0x05 / 255, 0x06 / 255, 0x85 / 255)
TURQ = (0x1F / 255, 0xA2 / 255, 0xAE / 255)
TURQ_CL = (0x4F / 255, 0xD1 / 255, 0xDC / 255)


def caminho_arred(c, x, y, w, h, r):
    c.new_sub_path()
    c.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    c.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    c.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    c.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    c.close_path()


def fundo(c, s, forma):
    g = cairo.LinearGradient(0, 0, s, s)
    g.add_color_stop_rgb(0, *MAR0)
    g.add_color_stop_rgb(1, *ROYAL)
    if forma == 'arred':
        caminho_arred(c, 0, 0, s, s, s * 0.22)
    elif forma == 'circulo':
        c.arc(s / 2, s / 2, s / 2, 0, 2 * math.pi)
    else:
        c.rectangle(0, 0, s, s)
    c.set_source(g)
    c.fill_preserve()
    # brilho turquesa no canto (como o cabeçalho do app)
    r = cairo.RadialGradient(s, 0, 0, s, 0, s * 0.9)
    r.add_color_stop_rgba(0, *TURQ, 0.45)
    r.add_color_stop_rgba(1, *TURQ, 0)
    c.set_source(r)
    c.fill()


def onibus(c, cx, cy, lado):
    """Ônibus de frente, em turquesa, dentro de um quadrado de 'lado' centrado em (cx, cy)."""
    x0, y0 = cx - lado / 2, cy - lado / 2
    u = lado
    g = cairo.LinearGradient(x0, y0, x0 + u, y0 + u)
    g.add_color_stop_rgb(0, *TURQ_CL)
    g.add_color_stop_rgb(1, *TURQ)
    # rodas
    for rx in (0.22, 0.62):
        caminho_arred(c, x0 + rx * u, y0 + 0.80 * u, 0.16 * u, 0.14 * u, 0.04 * u)
        c.set_source(g)
        c.fill()
    # retrovisores
    for rx in (0.04, 0.88):
        caminho_arred(c, x0 + rx * u, y0 + 0.20 * u, 0.08 * u, 0.16 * u, 0.03 * u)
        c.set_source(g)
        c.fill()
    # carroceria
    caminho_arred(c, x0 + 0.14 * u, y0 + 0.06 * u, 0.72 * u, 0.80 * u, 0.12 * u)
    c.set_source(g)
    c.fill()
    # letreiro e para-brisa (recortes em marinho)
    c.set_source_rgb(*MAR0)
    caminho_arred(c, x0 + 0.30 * u, y0 + 0.12 * u, 0.40 * u, 0.06 * u, 0.03 * u)
    c.fill()
    caminho_arred(c, x0 + 0.22 * u, y0 + 0.24 * u, 0.56 * u, 0.30 * u, 0.06 * u)
    c.fill()
    # faróis
    for fx in (0.30, 0.70):
        c.arc(x0 + fx * u, y0 + 0.70 * u, 0.055 * u, 0, 2 * math.pi)
        c.fill()


def desenhar(caminho, s, forma='arred', escala=0.62, com_fundo=True):
    sup = cairo.ImageSurface(cairo.FORMAT_ARGB32, s, s)
    c = cairo.Context(sup)
    c.set_antialias(cairo.ANTIALIAS_BEST)
    if com_fundo:
        fundo(c, s, forma)
    onibus(c, s / 2, s / 2, s * escala)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    sup.write_to_png(caminho)
    if forma == 'quadrado':  # ícones da web sem transparência
        Image.open(caminho).convert('RGB').save(caminho)


def splash(caminho, w, h):
    sup = cairo.ImageSurface(cairo.FORMAT_RGB24, w, h)
    c = cairo.Context(sup)
    g = cairo.LinearGradient(0, 0, w, h)
    g.add_color_stop_rgb(0, *MAR0)
    g.add_color_stop_rgb(1, *ROYAL)
    c.rectangle(0, 0, w, h)
    c.set_source(g)
    c.fill()
    lado = min(w, h) * 0.30
    c.save()
    c.translate((w - lado) / 2, (h - lado) / 2)
    caminho_arred(c, 0, 0, lado, lado, lado * 0.22)
    c.set_source_rgba(*TURQ, 0.18)
    c.fill()
    c.restore()
    onibus(c, w / 2, h / 2, lado * 0.66)
    sup.write_to_png(caminho)


if __name__ == '__main__':
    img = os.path.join(AQUI, 'src/img')
    desenhar(f'{img}/marca.png', 192, 'arred')
    for n in (180, 192, 512):
        desenhar(f'{img}/icone-{n}.png', n, 'quadrado')
    for pasta, n in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
        desenhar(f'{RES}/mipmap-{pasta}/ic_launcher.png', n, 'arred')
        desenhar(f'{RES}/mipmap-{pasta}/ic_launcher_round.png', n, 'circulo', escala=0.56)
        # ícone adaptativo: só o ônibus, dentro da área segura (66 de 108)
        desenhar(f'{RES}/mipmap-{pasta}/ic_launcher_foreground.png', round(n * 108 / 48), escala=0.40, com_fundo=False)
    for raiz, _, arqs in os.walk(RES):
        if 'splash.png' in arqs:
            p = os.path.join(raiz, 'splash.png')
            w, h = Image.open(p).size
            splash(p, w, h)
    print('ícones prontos')
