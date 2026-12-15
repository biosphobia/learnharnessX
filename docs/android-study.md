# Study plan for Android

Open **Study plan** above Activity in the Android sidebar. Under **Plan**, enter the goal, target mark, available minutes and any deadline. Choose a ChatGPT connection in Settings first. Study plan requests GPT-6.3 Astra only when the account exposes that exact model. Pick an available ChatGPT model explicitly if needed. Regular sessions retain their configured models and prompt options.

1. Link an existing session if you want Coach to see the last part of it. New turns in the linked session can record evidence in the plan. Earlier messages help diagnosis and carry no automatic mastery credit. Unlink in Plan to stop future updates.
2. Add a syllabus and example papers under **Plan**. A searchable PDF supplies text. Add important diagrams as JPEG or PNG files. Reserve unseen papers for mocks. Associate the matching answer key when starting a reserved paper. Keep answers out of practice files.
3. Tap **Begin** for a diagnostic. Explain a step, rate confidence and choose **Check my work**. Ask or Hint makes the current task assisted. Use Independent problem for an unaided check. The map shows evidence and the next recall date.
4. **Continue** mixes related old skills into new work. The default planned recall budget is 20% of the day's time, adjustable from 10% to 40%. **Extra review** deliberately goes beyond the planned queue. A miss returns after 30 minutes and assisted work after four hours. The first independent pass returns in a day. Later independent recall increases spacing, with a larger increase for transfer. Repetition on the same day cannot establish mastery.
5. **Exam** creates a timed paper. The clock continues while the app is closed. Let the saved indicator appear before leaving. Submit and then tap **Mark**. Verify AI marking against official solutions. Compare similar mocks over at least a week. The forecast is an estimate using recent performance, not a guarantee.

## Data and scope

The device stores the study record in its private data directory as android-study.json. Existing chats, sync formats and drawing tools stay unchanged. Use the full notebook handoff described in [Coach mobile](coach-mobile.md) for scheduling records and papers. Legacy Markdown exchange omits these fields. Keep the app installed. Removing it deletes private data.

The selected model receives relevant study history, practice documents and optionally up to 12,000 characters from the linked session during lessons. Exam generation gets either the selected reserved paper or practice documents. Only marking gets the matching key. Files are copied into the study record. Removing a file does not erase earlier responses or exam questions derived from it.

Budget estimates count time from task to response including pauses. Daily usage and review span subjects. Deadline capacity assumes the remaining study time goes to the current goal. Forecasting assumes comparable paper difficulty. Study plan uses the existing ChatGPT subscription transport and its usage limits. It adds no separate paid provider fallback.
