"""Decodes QR codes in a PNG (stdin) with the system libzbar. Stdlib only: no PIL, no pip deps.
Prints one decoded payload per line (QR only). Used by the e2e receipt test."""
import ctypes
import struct
import sys
import zlib


def read_png_gray(buf):
    """8-bit, non-interlaced PNG (what Playwright screenshots are) -> (w, h, gray8 bytes)."""
    assert buf[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos, idat, w, h, ctype = 8, b"", 0, 0, 0
    while pos < len(buf):
        n, kind = struct.unpack(">I4s", buf[pos : pos + 8])
        body = buf[pos + 8 : pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, inter = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and inter == 0 and ctype in (0, 2, 6), "unsupported PNG"
        elif kind == b"IDAT":
            idat += body
        pos += 12 + n
    bpp = {0: 1, 2: 3, 6: 4}[ctype]
    raw = zlib.decompress(idat)
    stride = w * bpp
    prev = bytearray(stride)
    out = bytearray()
    p = 0
    for _ in range(h):
        f = raw[p]
        row = bytearray(raw[p + 1 : p + 1 + stride])
        p += 1 + stride
        for i in range(stride):
            a = row[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if f == 1:
                row[i] = (row[i] + a) & 255
            elif f == 2:
                row[i] = (row[i] + b) & 255
            elif f == 3:
                row[i] = (row[i] + ((a + b) >> 1)) & 255
            elif f == 4:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                row[i] = (row[i] + pr) & 255
        prev = row
        if bpp == 1:
            out += row
        else:
            for i in range(0, stride, bpp):
                out.append((299 * row[i] + 587 * row[i + 1] + 114 * row[i + 2]) // 1000)
    return w, h, bytes(out)


z = ctypes.CDLL("libzbar.so.0")
z.zbar_image_scanner_create.restype = ctypes.c_void_p
z.zbar_image_create.restype = ctypes.c_void_p
z.zbar_image_first_symbol.restype = ctypes.c_void_p
z.zbar_image_first_symbol.argtypes = [ctypes.c_void_p]
z.zbar_symbol_next.restype = ctypes.c_void_p
z.zbar_symbol_next.argtypes = [ctypes.c_void_p]
z.zbar_symbol_get_data.restype = ctypes.c_char_p
z.zbar_symbol_get_data.argtypes = [ctypes.c_void_p]
z.zbar_symbol_get_type.argtypes = [ctypes.c_void_p]
z.zbar_image_set_format.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
z.zbar_image_set_size.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint]
z.zbar_image_set_data.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_void_p]
z.zbar_scan_image.argtypes = [ctypes.c_void_p, ctypes.c_void_p]

w, h, data = read_png_gray(sys.stdin.buffer.read())
scanner = z.zbar_image_scanner_create()
img = z.zbar_image_create()
z.zbar_image_set_format(img, int.from_bytes(b"Y800", "little"))
z.zbar_image_set_size(img, w, h)
z.zbar_image_set_data(img, data, len(data), None)
z.zbar_scan_image(scanner, img)
sym = z.zbar_image_first_symbol(img)
QR = 64
while sym:
    if z.zbar_symbol_get_type(sym) == QR:
        print(z.zbar_symbol_get_data(sym).decode("ascii"))
    sym = z.zbar_symbol_next(sym)
