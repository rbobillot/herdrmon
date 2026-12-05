"""Build Luma Post, an original MIT-licensed cartridge for Herdrmon's HLE GBA.

The art below is static cartridge data (maps, tiles and sprites), not video
frames. All motion, scrolling, collisions and controls run on the emulated CPU.
Requires Pillow, ARM-capable clang and ld.lld (or Rust's bundled rust-lld).
The hardware boot logo is intentionally absent: this demo targets the emulator.
"""
import math
import random
import shutil
import struct
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw

SOURCE = Path(__file__).with_name("emulator_lumapost.c").resolve()
# 0: sky; 1: foreground; 2: HUD; 3: plane, seals; 4: HUD sprites
BANKS = [
    "486985 627e9e 7b96ac 99b4b6 abc8c4 c6d9c9 e0e1c0 f1dfba fce6b8 "
    "ffeac1 fff2ce 93acb0 7997a5 638594 8da7a8 b8c7b9",
    "000000 133448 214756 305b68 447480 578a89 74a396 8bb4a0 a5c4a4 "
    "dfcea0 f4dba3 e9a07c b96561 934e59 446578 41646c",
    "000000 193447 2a4c5a 426670 638984 97b7a3 a9d4b8 e9e6c6 fcf0ce "
    "f7bb80 e79166 ba6d55 7dd1bf 448d88 2a6365 203e50",
    "000000 212e45 364660 466272 608997 80bfb3 a6dfc9 e4edcc fff4ca "
    "ffd590 f7ab70 d96b57 ae4850 744354 629699 428480",
    "000000 193447 2a4c5a 426670 638984 97b7a3 a9d4b8 e9e6c6 fcf0ce "
    "f7bb80 e79166 ba6d55 7dd1bf 448d88 2a6365 203e50",
]
FONT = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/",
                "75755 65656 74447 65556 74647 74644 74557 55755 72227 11157 "
                "55655 44447 57755 57775 75557 75744 75573 75655 74317 72222 "
                "55557 55552 55575 55255 55222 71247 75557 26227 71747 71717 "
                "55711 74717 74757 71111 75757 75717 02720 11244".split()))


def label(d, x, y, text, col):
    for ch in text:
        for j, row in enumerate(FONT.get(ch, "00000")):
            for i in range(3):
                if int(row) & (4 >> i):
                    d.point((x+i, y+j), fill=col)
        x += 4


def far_scene():
    img = Image.new("L", (512, 160), 1)
    d = ImageDraw.Draw(img)
    for y, col in [(15, 2), (36, 3), (55, 4), (70, 5), (86, 6), (99, 7), (111, 8)]:
        d.rectangle((0, y, 511, 159), fill=col)
    for x in (132, 408):
        d.ellipse((x-13, 30, x+13, 56), fill=8)
        d.ellipse((x-10, 32, x+10, 54), fill=10)
        d.line((x-16, 49, x+17, 49), fill=3)
        d.line((x-14, 53, x+11, 53), fill=3)
    rng = random.Random(37)
    for x in range(-24, 530, 28):
        cy = rng.choice([22, 38, 51, 62, 66, 75])
        cx = x+rng.randrange(10)
        for dx in (-512, 0, 512):
            xx = cx+dx
            d.polygon([(xx-11,cy+3), (xx-8,cy), (xx-2,cy), (xx+1,cy-3),
                       (xx+8,cy-3), (xx+11,cy), (xx+16,cy), (xx+19,cy+3)], fill=6)
            d.line((xx-14,cy+5,xx+9,cy+5), fill=5)
    for j, col in enumerate([14, 12, 13]):
        base = 100+j*12
        peaks = [rng.randrange(base-22, base+9) for _ in range(16)]
        for n in range(16):
            x = n*32
            h, k = peaks[n], peaks[(n+1) % 16]
            d.polygon([(x,h),(x+32,k),(x+32,159),(x,159)], fill=col)
            if h+7 < k:
                d.polygon([(x,h),(x+32,k),(x+23,k-2),(x+14,h+9)], fill=15 if j==0 else 11)
    return img


def foreground():
    img = Image.new("L", (512, 160))
    d = ImageDraw.Draw(img)
    rng = random.Random(631)
    def shore(x):
        return int(139+7*math.sin(2*math.pi*x/256)+3*math.sin(2*math.pi*x/128))
    for x in range(512):
        y = shore(x)
        d.line((x,y,x,159),fill=2)
        d.point((x,y),fill=6)
        if x%33 < 18:
            d.point((x,y+2),fill=4)
    for x in range(3, 512, 7):
        h = rng.randrange(3, 16)
        for dx in (-512, 0, 512):
            xx = x+dx
            y = shore(x)
            d.polygon([(xx-h//3,y+1),(xx,y-h),(xx+h//3,y+1)],fill=3)
            d.line((xx-1,y-h+5,xx-3,y-1),fill=5)
    for x in (68, 327):
        y = shore(x)
        d.polygon([(x-7,y),(x-4,y-22),(x+3,y-22),(x+6,y)], fill=9)
        d.polygon([(x+3,y-22),(x+6,y),(x+2,y),(x,y-22)],fill=11)
        d.rectangle((x-5,y-19,x+4,y-16), fill=12)
        d.rectangle((x-4,y-27,x+3,y-23), fill=2)
        d.rectangle((x-2,y-26,x+1,y-24), fill=10)
        d.line((x-6,y-22,x+5,y-22),fill=2)
        d.polygon([(x-6,y-28),(x,y-32),(x+5,y-28)],fill=12)
        d.line((x,y-32,x,y-37),fill=2)
        d.polygon([(x+1,y-37),(x+8,y-36),(x+1,y-34)],fill=11)
        d.rectangle((x-16,y-7,x-7,y-1),fill=8)
        d.polygon([(x-18,y-8),(x-12,y-13),(x-5,y-8)],fill=12)
    d.line((0,155,511,155), fill=4)
    d.rectangle((0,156,511,159), fill=3)
    return img


def hud():
    img = Image.new("L", (256, 160))
    d = ImageDraw.Draw(img)
    def plate(x,y,w,h):
        d.polygon([(x+2,y),(x+w-1,y),(x+w,y+1),(x+w,y+h-3),(x+w-2,y+h),
                   (x+1,y+h),(x,y+h-1),(x,y+2)],fill=1)
        d.line((x+3,y+h-1,x+w-3,y+h-1),fill=3)
    plate(4,4,70,12)
    d.polygon([(8,8),(18,6),(15,12),(12,10),(10,12)], fill=9)
    label(d, 22, 7, "LUMA POST", 8)
    plate(185,4,49,12)
    label(d, 191,7, "MAIL", 6)
    plate(159,143,75,12)
    label(d, 165,146, "THROTTLE", 6)
    return img


def obj_art():
    def plane(blade):
        p = Image.new("L", (32,16))
        d = ImageDraw.Draw(p)
        # Scarlet courier biplane: broad pale wings, dark cockpit, gold cowling.
        d.polygon([(2,7),(0,3),(4,3),(9,7),(14,7),(14,5),(18,4),(21,5),
                   (22,7),(25,7),(28,8),(28,11),(23,13),(9,12),(4,10),(1,10)],fill=1)
        d.polygon([(3,7),(2,4),(4,4),(7,7)],fill=11)
        d.polygon([(4,8),(23,8),(26,9),(24,11),(10,11)],fill=11)
        d.line((9,9,23,9),fill=10)
        d.line((14,6,16,5),fill=6)
        d.line((17,5,20,6),fill=4)
        d.rectangle((24,8,26,10),fill=9)
        d.line((7,3,14,9), fill=2)
        d.line((20,3,16,9), fill=2)
        d.polygon([(4,3),(10,1),(24,1),(25,2),(22,4),(6,4)],fill=1)
        d.line((7,3,21,3),fill=5)
        d.line((10,2,23,2),fill=7)
        d.polygon([(10,11),(25,10),(24,12),(15,15),(10,14)],fill=2)
        d.polygon([(11,12),(22,11),(17,13),(12,14)],fill=6)
        d.line((28,4 if blade else 7,29,14 if blade else 11),fill=7)
        d.point((28,9),fill=1)
        return p
    result = [plane(0),plane(1)]
    jet = Image.new("L", (16,8)); j = ImageDraw.Draw(jet)
    j.line((0,4,4,4),fill=6); j.line((7,3,14,3),fill=8); j.line((9,5,13,5),fill=9)
    result.append(jet)
    for wide in (True,False):
        seal = Image.new("L",(16,16)); s = ImageDraw.Draw(seal)
        w = 6 if wide else 4
        s.polygon([(7,0),(7+w,4),(7+w,10),(7,15),(7-w,10),(7-w,4)],fill=13)
        s.polygon([(7,1),(6+w,4),(6+w,10),(7,13),(8-w,10),(8-w,4)],fill=9)
        s.polygon([(7,3),(5+w,5),(5+w,9),(7,11),(9-w,9),(9-w,5)],fill=11)
        s.line((5,7,9,7),fill=8); s.line((7,5,7,9),fill=8)
        result.append(seal)
    for i in range(10):
        p = Image.new("L",(8,8)); label(ImageDraw.Draw(p),1,1,str(i),8)
        result.append(p)
    p = Image.new("L",(16,8)); label(ImageDraw.Draw(p),1,1,"+1",8); result.append(p)
    for color in (3,9):
        p = Image.new("L",(8,8)); ImageDraw.Draw(p).rectangle((0,0,2,4), fill=color)
        result.append(p)
    return result


def tile(img, x, y):
    raw = img.crop((x,y,x+8,y+8)).tobytes()
    return bytes(a | (b << 4) for a,b in zip(raw[::2],raw[1::2]))


def tilemap(img, bank):
    bank_data = {bytes(32): 0}
    screen = bytearray()
    for block in range(img.width//256):
        for y in range(0,256,8):
            for x in range(block*256,(block+1)*256,8):
                data = tile(img,x,y) if y < img.height else bytes(32)
                index = bank_data.setdefault(data,len(bank_data))
                screen += struct.pack("<H", index | bank<<12)
    assert len(bank_data) <= 512, f"charblock overflow: {len(bank_data)}"
    return b"".join(bank_data),bytes(screen)


def build_cart(work):
    work = Path(work).resolve()
    data = {}
    for name, img, bank in [("far",far_scene(),0),("near",foreground(),1),("hud",hud(),2)]:
        data[name],data[name+"map"] = tilemap(img,bank)
    data["objects"] = b"".join(tile(p,x,y) for p in obj_art()
                               for y in range(0,p.height,8) for x in range(0,p.width,8))
    data["palette"] = b"".join(struct.pack("<H", sum((int(s[i:i+2],16)>>3) << (5*i//2)
                                                    for i in (0,2,4)))
                               for row in BANKS for s in row.split())
    # Freestanding ARM reset vector skips a blank (non-vendor) header.
    asm = [".arm",".section .entry,\"ax\"",".global _start","_start: b boot",
           ".space 0x9c",'.ascii "LUMA POST   HLPE00"',".byte 0x96",".space 13",
           "boot: ldr sp, =0x03007f00","b game",".ltorg",".section .rodata"]
    for name, blob in data.items():
        file = work / (name+".bin")
        file.write_bytes(blob)
        asm.extend([".balign 4",f".global {name}bytes",f"{name}bytes: .word {len(blob)}",
                    f".global {name}",f'{name}: .incbin "{file.name}"'])
    (work/"cart.s").write_text("\n".join(asm)+"\n")
    (work/"cart.ld").write_text("ENTRY(_start)\nSECTIONS { . = 0x08000000; "
                                ".text : { *(.entry) *(.text*) *(.rodata*) } "
                                "/DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.comment*) } }\n")
    clang = ["clang","--target=armv4t-none-eabi","-mcpu=arm7tdmi","-marm"]
    subprocess.run(clang + ["-c","cart.s","-o","start.o"],cwd=work,check=True)
    subprocess.run(clang + ["-O2","-ffreestanding","-fno-builtin","-c",SOURCE,"-o","game.o"],
                   cwd=work,check=True)
    if linker := shutil.which("ld.lld"):
        ld = [linker]
    else:
        sysroot = subprocess.check_output(["rustc","--print","sysroot"],text=True).strip()
        ld = [next(Path(sysroot).glob("lib/rustlib/*/bin/rust-lld")),"-flavor","gnu"]
    rom = work/"luma-post.gba"
    subprocess.run(ld + ["-m","armelf","-T","cart.ld","--oformat=binary","start.o","game.o",
                         "-o",rom],cwd=work,check=True)
    data = bytearray(rom.read_bytes())
    data[0xbd] = (-sum(data[0xa0:0xbd])-0x19) & 255
    rom.write_bytes(data)
    return rom
