"""Package the signed 0.9.10 shell with the Coach 0.9.11 study payload. Run from repo root, then zipalign and sign."""
import hashlib
import pathlib
import struct
import sys
import zipfile

SOURCE_SHA256 = "c1ab3fd496fe2a5dfbe1eb6c936b0a5e9b575c59ce63140e1c3fc5a1b25da18b"
OLD_VERSION, NEW_VERSION = "0.9.10", "0.9.11"
OLD_CODE, NEW_CODE = 9010, 9011


def manifest(raw):
    # This fixed shell uses a UTF-16 Android binary XML string pool without styles.
    # Version strings are length-prefixed. Growing one changes all later offsets,
    # and the next binary XML chunk must still begin on a four-byte boundary.
    xml_type, pool, total = struct.unpack_from("<HHI", raw)
    kind, header, size, count, styles, flags, strings, style_start = struct.unpack_from(
        "<HHIIIIII", raw, pool
    )
    if (xml_type, pool, total, kind, header, styles, flags, style_start) != (
        3, 8, len(raw), 1, 28, 0, 0, 0
    ):
        raise ValueError("Unexpected manifest structure")
    offsets = struct.unpack_from(f"<{count}I", raw, pool + header)
    first = pool + strings
    end = pool + size
    last = first + max(offsets)
    units, = struct.unpack_from("<H", raw, last)
    used = last + 2 + 2 * units + 2
    if used > end or end - used > 3 or any(raw[used:end]):
        raise ValueError("Unexpected string pool alignment")

    def entry(text):
        utf16 = text.encode("utf-16le")
        return struct.pack("<H", len(utf16) // 2) + utf16 + b"\0\0"

    before, after = entry(OLD_VERSION), entry(NEW_VERSION)
    matches = [o for o in offsets if raw.startswith(before, first + o)]
    code = struct.pack("<I", OLD_CODE)
    if len(matches) != 1 or raw.count(code, end) != 1:
        raise ValueError("Unexpected Android version")
    offset = matches[0]
    start = first + offset
    delta = len(after) - len(before)
    data = bytearray(raw[:start] + after + raw[start + len(before):used])
    data.extend(b"\0" * (-len(data) % 4))
    struct.pack_into("<I", data, pool + 4, len(data) - pool)
    for index, old in enumerate(offsets):
        if old > offset:
            struct.pack_into("<I", data, pool + header + 4 * index, old + delta)
    data.extend(raw[end:].replace(code, struct.pack("<I", NEW_CODE)))
    struct.pack_into("<I", data, 4, len(data))
    return bytes(data)


def repack(src, dst):
    if src.resolve() == dst.resolve() or hashlib.sha256(src.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError(f"Expected the original {OLD_VERSION} APK and a separate output path")
    with zipfile.ZipFile(src) as old, zipfile.ZipFile(dst, "w") as out:
        for info in old.infolist():
            name = info.filename
            if name.startswith("META-INF/") and name.endswith((".RSA", ".SF", ".MF", ".EC")):
                continue
            if name in ("assets/server.zip", "assets/server.stamp", "assets/host-bridge.js"):
                data = pathlib.Path("android/app/src/main", name).read_bytes()
            elif name == "AndroidManifest.xml":
                data = manifest(old.read(info))
            else:
                data = old.read(info)
            info.extra = b""
            out.writestr(info, data)


if __name__ == "__main__":
    src, dst = sys.argv[1:]
    repack(pathlib.Path(src), pathlib.Path(dst))
