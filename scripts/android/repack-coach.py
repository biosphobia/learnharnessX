"""Package the signed 0.9.11 shell with the Coach 0.9.12 study payload. Run from repo root, then zipalign and sign."""
import argparse
import hashlib
import pathlib
import struct
import zipfile
import zlib

SOURCE_SHA256 = "acebaea2c33fe62d1d97d9beae7e053cd7aa191cd896c17580a1ea6c1bb95ca6"
OLD_VERSION, NEW_VERSION = "0.9.11", "0.9.12"
OLD_CODE, NEW_CODE = 9011, 9012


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


def focus_identity(name, data):
    """Separate install for devices with an existing incompatible Coach package.

    Only for the exact shell pinned above. Keep the Kotlin namespace and launcher
    classes intact. The package in the resource table, provider authority and
    signature permission must all agree with the new application ID.
    """
    def replace(raw, original, updated, encoding, expected):
        old, new = original.encode(encoding), updated.encode(encoding)
        if len(old) != len(new) or raw.count(old) != expected or new in raw:
            raise ValueError(f"Unexpected identity in {name}")
        return raw.replace(old, new)

    old, new = "ai.learnharness.coach", "ai.learnharness.focus"
    if name == "AndroidManifest.xml":
        data = replace(data, old, new, "utf-16le", 3)
        return replace(data, "Coach Study", "Coach Focus", "utf-16le", 1)
    if name == "resources.arsc":
        return replace(data, old, new, "utf-16le", 1)
    if name == "classes.dex":
        # The single BuildConfig string retains its position in the sorted
        # DEX string table. Recompute both file integrity fields in order.
        data = bytearray(replace(data, old, new, "ascii", 1))
        data[12:32] = hashlib.sha1(data[32:]).digest()
        struct.pack_into("<I", data, 8, zlib.adler32(data[12:]))
        return data
    return data


def repack(src, dst, focus=False):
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
            if focus:
                data = focus_identity(name, data)
            info.extra = b""
            out.writestr(info, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=pathlib.Path)
    parser.add_argument("dst", type=pathlib.Path)
    parser.add_argument("--focus", action="store_true", help="Build a separate Coach Focus installation with its own storage")
    args = parser.parse_args()
    repack(args.src, args.dst, args.focus)
