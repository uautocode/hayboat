#!/usr/bin/env python3
"""Give a macOS program an ad-hoc signature, or check the one it has.

The Intel Bun runtime is signed by its makers. Building on it changes the file, so that signature no longer matches.
(For Apple silicon, Bun writes a new ad-hoc signature itself.) An ad-hoc signature holds only checksums of the file. It
names no developer, and macOS still blocks a downloaded copy until the user allows it.
Usage: macos-sign.py <program>            replace the signature
       macos-sign.py --check <program>    exit code 1 unless it is ad-hoc and matches the file
Handles 64-bit files for one processor, with the signature at the end, as Bun writes them.
"""
import hashlib, os, struct, sys

PAGE, ADHOC, LINKER_SIGNED = 4096, 0x2, 0x20000

def layout(d):
    if struct.unpack_from("<I", d)[0] != 0xFEEDFACF: sys.exit("not a 64-bit Mach-O file")
    found, at = {}, 32
    for _ in range(struct.unpack_from("<I", d, 16)[0]):
        command, size = struct.unpack_from("<II", d, at)
        if command == 0x1D: found["signature"] = at
        if command == 0x19: found[bytes(d[at + 8:at + 24]).rstrip(b"\0").decode()] = at
        at += size
    for name in ("signature", "__TEXT", "__LINKEDIT"):
        if name not in found: sys.exit(f"no {name} in the file")
    return found

def hashes(d, limit, page=PAGE):
    return [hashlib.sha256(d[i:min(i + page, limit)]).digest() for i in range(0, limit, page)]

def sign(path):
    d = bytearray(open(path, "rb").read()); found = layout(d)
    start, size = struct.unpack_from("<II", d, found["signature"] + 8)
    if start + size != len(d) or start % 16: sys.exit("the signature is not at the end of the file")
    name = os.path.basename(path).encode() + b"\0"
    slots = (start + PAGE - 1) // PAGE
    directory = 88 + len(name) + 32 * slots
    total = 20 + directory
    # The header is part of what is hashed, so it gets the new sizes first.
    struct.pack_into("<I", d, found["signature"] + 12, total)
    link = found["__LINKEDIT"]; offset = struct.unpack_from("<Q", d, link + 40)[0]
    length = start + total - offset
    struct.pack_into("<Q", d, link + 32, (length + PAGE - 1) // PAGE * PAGE)   # size in memory
    struct.pack_into("<Q", d, link + 48, length)                               # size in the file
    text = struct.unpack_from("<Q", d, found["__TEXT"] + 48)[0]
    blob = struct.pack(">IIIII", 0xFADE0CC0, total, 1, 0, 20)
    blob += struct.pack(">IIIIIIIII", 0xFADE0C02, directory, 0x20400, ADHOC | LINKER_SIGNED, 88 + len(name), 88, 0, slots, start)
    blob += struct.pack(">BBBBIIIIQQQQ", 32, 2, 0, 12, 0, 0, 0, 0, 0, 0, text, 1)
    blob += name + b"".join(hashes(d, start))
    assert len(blob) == total
    with open(path, "r+b") as f:
        f.write(d[:start] + blob); f.truncate()

def check(path):
    d = open(path, "rb").read(); found = layout(d)
    start, size = struct.unpack_from("<II", d, found["signature"] + 8)
    if start + size != len(d): return "the signature is not at the end of the file"
    magic, _, count = struct.unpack_from(">III", d, start)
    if magic != 0xFADE0CC0: return "unknown signature format"
    for i in range(count):
        kind, at = struct.unpack_from(">II", d, start + 12 + 8 * i)
        if kind != 0: continue
        at += start
        flags, table = struct.unpack_from(">II", d, at + 12)
        slots, limit = struct.unpack_from(">II", d, at + 28)
        length, algorithm, _, shift = struct.unpack_from(">BBBB", d, at + 36)
        if not flags & ADHOC: return "signed by someone else"
        if (length, algorithm, limit) != (32, 2, start): return "the signature does not cover the whole file"
        stored = [d[at + table + 32 * k:at + table + 32 * (k + 1)] for k in range(slots)]
        actual = hashes(d, limit, 1 << shift)
        wrong = sum(a != b for a, b in zip(stored, actual)) + abs(len(stored) - len(actual))
        return f"{wrong} of {slots} blocks do not match" if wrong else None
    return "no list of checksums in the signature"

if __name__ == "__main__":
    checking = sys.argv[1:2] == ["--check"]
    path = sys.argv[2 if checking else 1]
    if not checking: sign(path)
    problem = check(path)
    print(f"{'FAIL' if problem else 'PASS'} signature {path.split('/')[-3]}: {problem or 'ad-hoc, matches the file'}")
    sys.exit(1 if problem else 0)
