# Prints every Mach-O program or library under a folder (thin or universal, by its first four bytes), for
# scripts/sign.sh. Java class files share the universal magic, so a universal header must name a few architectures.
import os
import struct
import sys

THIN = {b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe"}
for folder, _, names in os.walk(sys.argv[1]):
    for name in sorted(names):
        path = os.path.join(folder, name)
        if os.path.islink(path):
            continue
        with open(path, "rb") as file:
            head = file.read(8)
        if head[:4] in THIN or (head[:4] == b"\xca\xfe\xba\xbe" and 0 < struct.unpack(">I", head[4:8])[0] < 20):
            print(path)
