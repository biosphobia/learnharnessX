#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../.."
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
swiftc Coach.swiftpm/{Study,Stream,Learning,Assessments,Exchange,Handoff}.swift tests/handoff/main.swift -o "$D/swift"
TZ=Asia/Tokyo "$D/swift" "$D" send
export LH_DATA_DIR="$D" TZ=America/Los_Angeles
node --import tsx tests/handoff/phone.mjs
TZ=Asia/Tokyo "$D/swift" "$D" receive
node --import tsx tests/handoff/phone.mjs again
