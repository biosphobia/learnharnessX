// What "Attach board" means for one learner field, and how an attached image
// joins a submission. Pure: no DOM, no host calls.
import type { PluginSubmission, PluginSubmissionChannel, PluginSubmissionTarget } from "learnharness-plugin-api";
import { inkBounds, strokesInRegion, type BoardImage } from "./export.ts";
import type { BoardModel, Box, Stroke } from "./model.ts";

/** `new`: everything written since the last accepted submission, resolved when
 * the submission is sent. `region`: exactly this board area. */
export type Attachment = { kind: "new" } | { kind: "region"; box: Box };
export const OPTION_NEW = "new";
export const OPTION_REGION = "region";

type Occurrence = { messageId: string; contentIndex: number; toolCallId: string };
const occurrenceKey = (occurrence: Occurrence) => `${occurrence.messageId}:${occurrence.contentIndex}:${occurrence.toolCallId}`;
/** One learner field: a session, the exact thing being answered, one channel.
 * A new question or problem is a new field, so nothing attached carries over. */
export function fieldKey(target: PluginSubmissionTarget, channel: PluginSubmissionChannel): string {
  const subject = target.type === "text" ? "" : occurrenceKey("question" in target ? target.question.occurrence : target.problem.occurrence);
  return `${target.sessionId}|${target.type}|${subject}|${channel}`;
}

/** The ink an attachment covers right now, and the board area its image shows.
 * Undefined when there is nothing to send. */
export function resolveAttachment(model: BoardModel, attachment: Attachment): { strokes: Stroke[]; box: Box } | undefined {
  if (attachment.kind === "new") {
    const strokes = model.unsent(), box = inkBounds(strokes);
    return box ? { strokes, box } : undefined;
  }
  const strokes = strokesInRegion(model.strokes, attachment.box);
  return strokes.length ? { strokes, box: attachment.box } : undefined;
}

/** Whether a submission of this target may go out with no typed text because
 * one of these channels carries an image. Only fields whose text is the whole
 * answer qualify: a choice still has to be chosen, and plugin editors decide
 * their own readiness. */
export function allowsImageOnly(target: PluginSubmissionTarget, channel: PluginSubmissionChannel): boolean {
  if (target.type === "text" || target.type === "thinking") return channel === "content";
  return target.type === "answer" && target.question.mode === "text" && channel === "answer";
}

/** Append images to their native channels. Text, selections and plugin JSON are
 * never touched; a channel the submission does not have is ignored. */
export function appendImages(input: PluginSubmission, images: ReadonlyMap<PluginSubmissionChannel, BoardImage>): PluginSubmission {
  if (!images.size) return input;
  const add = <T extends { readonly images: readonly unknown[] }>(content: T, channel: PluginSubmissionChannel): T => {
    const image = images.get(channel);
    return image ? { ...content, images: [...content.images, image] } : content;
  };
  const list = <T>(current: readonly T[], channel: PluginSubmissionChannel): readonly T[] => {
    const image = images.get(channel);
    return image ? [...current, image as T] : current;
  };
  switch (input.type) {
    case "text": case "thinking": return { ...input, content: add(input.content, "content") };
    case "answer": return { ...input, answer: add(input.answer, "answer"), thinking: add(input.thinking, "thinking"), readingThinking: add(input.readingThinking, "readingThinking") };
    case "plugin-problem-submission": return { ...input, submissionImages: list(input.submissionImages, "submission"), thinking: add(input.thinking, "thinking") };
    case "plugin-question-answer": return { ...input, answerImages: list(input.answerImages, "answer"), thinking: add(input.thinking, "thinking"), readingThinking: add(input.readingThinking, "readingThinking") };
  }
}
