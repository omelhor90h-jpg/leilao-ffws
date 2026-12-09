# Gera versões leves (WebP, no tamanho em que aparecem na tela) de todas as imagens de public/.
# Os originais ficam onde estão; as leves vão para public/_leve/<mesmo caminho>.webp.
# O servidor (imagens-leves.js) entrega a versão leve no lugar do original, no mesmo endereço,
# para todo navegador que aceita WebP. Nenhum caminho no código ou nos JSON precisa mudar.
#
# Rodar depois de trocar ou adicionar imagens:   python tools/imagens-leves.py
# Precisa do Pillow:                             pip install pillow
import os
import sys
from PIL import Image

RAIZ = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
LEVE = os.path.join(RAIZ, "_leve")
EXT = (".png", ".jpg", ".jpeg", ".webp")
MIN_BYTES = 20_000      # arquivo pequeno já está bom
GANHO_MINIMO = 0.85     # só guarda a leve se ficar pelo menos 15% menor


def lado_maximo(rel):
    """Maior lado em pixels. A tela mostra logos com até 28 px e fotos com até 140 px:
    o dobro disso já cobre tela de celular com muita densidade."""
    r = rel.replace("\\", "/").lower()
    if any(p in r for p in ("/logos/", "/flags/", "/icons/")):
        return 256
    if any(p in r for p in ("portraits/", "photos/", "/staff/", "futury/")) and "mascote" not in r and "logo" not in r:
        return 400
    return 1600  # fundos, mascote, marca


def converter(origem, destino, lado):
    with Image.open(origem) as im:
        im.load()
        tem_alpha = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
        im = im.convert("RGBA" if tem_alpha else "RGB")
        if max(im.size) > lado:
            im.thumbnail((lado, lado), Image.LANCZOS)
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        im.save(destino, "WEBP", quality=82, method=6)


def main():
    antes = depois = feitos = 0
    for pasta, subpastas, arquivos in os.walk(RAIZ):
        if os.path.abspath(pasta).startswith(os.path.abspath(LEVE)):
            continue
        for nome in arquivos:
            if not nome.lower().endswith(EXT):
                continue
            origem = os.path.join(pasta, nome)
            rel = os.path.relpath(origem, RAIZ)
            destino = os.path.join(LEVE, rel + ".webp")
            tam = os.path.getsize(origem)
            if tam < MIN_BYTES:
                if os.path.exists(destino):
                    os.remove(destino)
                continue
            if os.path.exists(destino) and os.path.getmtime(destino) >= os.path.getmtime(origem):
                antes += tam
                depois += os.path.getsize(destino)
                continue
            converter(origem, destino, lado_maximo(rel))
            novo = os.path.getsize(destino)
            if novo > tam * GANHO_MINIMO:
                os.remove(destino)  # não compensa: o servidor entrega o original
                continue
            antes += tam
            depois += novo
            feitos += 1
    # leve cujo original sumiu: apaga
    for pasta, _, arquivos in os.walk(LEVE):
        for nome in arquivos:
            leve = os.path.join(pasta, nome)
            original = os.path.join(RAIZ, os.path.relpath(leve, LEVE))[: -len(".webp")]
            if not os.path.exists(original):
                os.remove(leve)
    print(f"{feitos} imagens convertidas agora")
    print(f"imagens com versão leve: {antes / 1e6:.1f} MB -> {depois / 1e6:.1f} MB")


if __name__ == "__main__":
    sys.exit(main())
