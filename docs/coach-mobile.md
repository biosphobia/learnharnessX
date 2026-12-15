# Coach Study for Android and iPad

This preview installs as **Coach Study** (ai.learnharness.coach) beside LearnHarness. Keep the original app installed. The two apps have separate storage and signing keys. This preview has no automatic updates. For an in-place upgrade, use the same standalone signing key and a higher version code.

## First session

- On iPad, unzip Coach-iPad-0.6.zip in Files and open Coach.swiftpm in Swift Playgrounds. Keep the old project and its notebook backup until you verify your data. The bundle identifier is unchanged.
- On Android, open the ARM64 APK and install it. Open Settings to connect ChatGPT, then open **Study plan** in the sidebar. For a new phone installation, import your notebook **before saving a different plan**. Reconnect accounts separately on each device.
- Older LearnHarness sessions are sandboxed. Export the wanted sessions as Markdown from the original app. Import those first on the iPad under **Settings → LearnHarnessX transfer**. They supply discussion history. Markdown cannot recreate missing dates, private graph state or time logs. Keep the original installation.

## Switch devices

Use a private folder visible to both devices or send the file directly to your other device. No PC is needed. The transfer is a manual snapshot and contains personal notes, answer keys, images and history in readable JSON. Never publish notebook files with the source code.

1. Finish an ordinary response or save your plan. For a timed mock, make sure the latest answer is saved. On iPad use **Switch** in the exam and go back to Study. Time keeps running during the transfer.
2. Choose **Study → Switch devices → Export notebook** on iPad or **Study plan → Switch devices → Export notebook** on Android. Android saves to Downloads. Use the newest file.
3. On the receiving device choose **Switch devices** and import the JSON. Verify the goal, study minutes and exam before continuing. On iPad resume under **Mock exams and results**. On Android a running mock opens automatically.
4. Work on one device. Repeat the export and import in reverse before using the other device again. A duplicate is ignored. Older or divergent copies are refused. Save both exports if this happens. There is no automatic branch merge. A local backup is written before replacing a saved notebook.

The limit is 100 MB per transfer. Study times and review due dates are absolute instants. Today follows the receiving device’s time zone, so work near midnight may move to another calendar day. Deadlines keep their calendar date. Keep automatic date and time enabled. The app measures question-to-response elapsed time, including pauses. Unsent drafts, provider credentials, raw local speech archives, native plugin installations and unrelated chats are outside the transfer. Submitted discussion can contain transcribed speech.

On Android, solve on paper and take a picture with the Camera app. Select the image under **Photograph your working**. Use **Check my work** or attach the picture to a mock question. Check the saved indicator. A new photo replaces the previous photo for that question. iPad ink travels with the notebook. Android preserves the ink and can show a rendered preview of pending exam work. Blackboard editing remains on iPad.

## Rebuild

Use the tools in docs/android.md. A standalone release requires the standalone signing identity in the four LH_ANDROID signing environment variables described there. Keep keys outside the checkout.

```sh
npm ci
npm run plugins:setup
npm run build
node scripts/build-server.mjs
node scripts/android/prepare-node-runtime.mjs arm64-v8a
node scripts/android/build-payload.mjs
(cd android && ./gradlew -PcoachStandalone :app:assembleArm64Release)
```

The regular Android release remains a separate app. Do not submit the standalone APK to its update feed. The pinned ARM64 runtime was refreshed against the Termux repository for this build.

## Regression tests

```sh
node --import tsx --test tests/{android-study,android-host-access,plugin-inference,web-subscriptions,plugin-document-proxy}.test.ts
bash tests/handoff/run.sh
```

The second command requires Swift. It sends data between compiled Swift and TypeScript with separate time zones and exercises a second import, duplicate handling, stale copies and a divergent edit.
