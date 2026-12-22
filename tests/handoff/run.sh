#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../.."
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
swiftc -parse-as-library Coach.swiftpm/StudyTimer.swift tests/handoff/timer.swift -o "$D/timer"
TZ=Asia/Tokyo "$D/timer"
swiftc -parse-as-library Coach.swiftpm/CoachText.swift tests/handoff/formatting.swift -o "$D/formatting"
"$D/formatting"
swiftc -parse-as-library Coach.swiftpm/{Stream,CoachFigure,CoachFigureEngine}.swift tests/handoff/figure-voice.swift -o "$D/figures"
"$D/figures"
sources=(Coach.swiftpm/{Study,StudyTimer,Stream,Learning,Assessments,Exchange,Handoff,PluginCore,Starter,UEC,UECData}.swift)
swiftc -parse-as-library "${sources[@]}" tests/handoff/offers.swift -o "$D/offers"
"$D/offers"
swiftc -parse-as-library "${sources[@]}" tests/handoff/quick-checks.swift -o "$D/quick-checks"
"$D/quick-checks"
swiftc -parse-as-library "${sources[@]}" Coach.swiftpm/StudyProgress.swift tests/handoff/progress.swift -o "$D/progress"
"$D/progress"
swiftc -parse-as-library "${sources[@]}" tests/handoff/photos.swift -o "$D/photos"
"$D/photos"
swiftc -parse-as-library "${sources[@]}" tests/handoff/adaptive.swift -o "$D/adaptive"
TZ=America/Los_Angeles "$D/adaptive"
swiftc "${sources[@]}" tests/handoff/main.swift -o "$D/swift"
TZ=Asia/Tokyo "$D/swift" "$D" send
export LH_DATA_DIR="$D" TZ=America/Los_Angeles
node --import tsx tests/handoff/phone.mjs
TZ=Asia/Tokyo "$D/swift" "$D" receive
node --import tsx tests/handoff/phone.mjs again
