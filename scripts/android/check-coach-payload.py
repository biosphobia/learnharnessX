"""Check the actual APK contents before sending a Coach build to a phone."""
from hashlib import sha256
from io import BytesIO
import sys
from zipfile import ZipFile


def check(apk):
    with ZipFile(apk) as package:
        if package.getinfo("lib/arm64-v8a/libnode.so").file_size < 1_000_000:
            raise ValueError("Missing Android Node runtime")
        package.getinfo("assets/host-bridge.js")
        payload = package.read("assets/server.zip")
        if sha256(payload).hexdigest() != package.read("assets/server.stamp").decode().strip():
            raise ValueError("Embedded server checksum mismatch")
    with ZipFile(BytesIO(payload)) as server:
        for name in ["server.js", "links.json", ".next/server/app/study/page.js",
                     ".next/server/app/api/android-study/route.js"]:
            server.getinfo(name)
        if server.testzip():
            raise ValueError("Corrupt server archive")
        if any(n.startswith("data/") or n in ("auth.json", ".env", ".env.local")
               or n.endswith((".p12", ".jks", ".keystore")) for n in server.namelist()):
            raise ValueError("Unexpected private files in payload")


if __name__ == "__main__":
    check(sys.argv[1])
    print("Coach Study entry point, API, server checksum and ARM64 Node runtime verified")
