# Coach for iPad

A standalone Swift Playground learning app derived from the teaching approach of [biosphobia/learnharnessX](https://github.com/biosphobia/learnharnessX/tree/793b3deb355af0397268783cff6d08af948288a2), based on LearnHarness. See START-HERE.txt for setup, limits and privacy.

The lesson design adapts the teaching methodology, probe doctrine, teacher method and prediction cycle, practice doctrine and thinking-field guidance from docs/teaching-methodology.md and src/agent/prompts in that revision. The iPad implementation replaces the desktop runtime and plugin tools with a SwiftUI workspace and an editable set of focused instructions. Distributed under AGPL-3.0, see LICENSE. Changes dated December 17, 2026.

Run portable tests from this folder with a Swift 6 toolchain.

```sh
swiftc Coach.swiftpm/Study.swift Coach.swiftpm/StudyTimer.swift Coach.swiftpm/UEC.swift Coach.swiftpm/UECData.swift Coach.swiftpm/Handoff.swift Coach.swiftpm/Stream.swift Coach.swiftpm/Exchange.swift Coach.swiftpm/SpeechArchive.swift Coach.swiftpm/PluginCore.swift Coach.swiftpm/Starter.swift Coach.swiftpm/PluginPage.swift Coach.swiftpm/Learning.swift Coach.swiftpm/Assessments.swift Coach.swiftpm/Polynomial.swift Verification/main.swift -o /tmp/coach-check
/tmp/coach-check
```

For device validation, use the offline lab before enabling network features. Verify that a new page preserves the previous drawing on return. Connect an eligible account, check the selected model, and ask Coach to describe a handwritten equation. Change a sign while a live observation is pending and verify the stale reply is discarded. Test speech with and without headphones. Verify that putting the app in the background stops the mic. Test two-device sync with a disposable folder first.

[OpenAI sign-in contract](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [Model and request contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

## 0.2 exchange tests

Run the command above from the Coach folder. The fixtures use synthetic work. The Android fixture came from the anchorless sessionMarkdown function in the referenced revision. The 0.1 fixture was encoded by the original Swift model. The Android notes importer accepts Markdown and runs its own model extraction. The package does not modify Android or require access to private Android storage.

## 0.4 plugin runtime

PluginCore.swift handles ranking, offers, source parsing and versioning. PluginHub.swift owns generation, independent of the lesson stream. A suggestion can stage a prompt but cannot call the builder. WebKit runs the generated function in a sandboxed srcdoc frame with a nonpersistent store, network filtering, navigation restrictions and no native script handlers. JavaScriptCore checks the function body for syntax before saving on iPad. Syntax checks do not establish correctness or guarantee that a plugin will behave well.

On iPad verify the built-in Vector studio first. Then issue an explicit build, close the viewer and reopen the saved item in airplane mode. Reconnect to test a prompt edit and rollback. Test cancelling an in-progress build and declining a suggestion. Confirm the Pencil and microphone still work after closing the viewer.

## 0.5 study engine

Learning.swift adds a shared concept ledger, per-lesson prerequisite routes, review prioritization, time budgeting and model context. Assessments.swift stores timed tests and validates model grading. Materials.swift handles local reading and OCR. ExamService.swift separates exam prompts from tutoring. Polynomial.swift provides bounded arithmetic and symbolic operations.

The portable tests exercise 1,000 overdue records across ten subjects, daily time rollover, delayed success, hint use, missed recall, cyclic prerequisites, exclusion of held-out documents, blank questions, invalid marks, expiration and persistence. The interval multipliers and workload estimates are heuristics. Names returned by the model are normalized for case and whitespace. Synonyms or ambiguous names can still split or conflate skills.

Additional iPad checks include testing portrait and split view, importing a scanned formula and comparing the OCR to the original, completing a five-minute exam with Pencil answers, allowing an exam to expire in the background, checking the post-exam feedback against the scheme, and reopening a synchronized 0.4 notebook using a backup.
