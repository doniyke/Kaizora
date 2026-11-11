// Which of the nine Remix Studio workflows a project is, from what the creator
// uploaded (Charles's scope §1: "The system should automatically identify the
// appropriate workflow based on what the creator uploads"). Pure.

export const REMIX_WORKFLOWS = {
  image_remix: "Image Remix",
  video_remix: "Video Remix",
  audio_remix: "Audio Remix",
  image_to_video: "Image → Video",
  video_to_video: "Video → Video",
  audio_to_video: "Audio → Video",
  image_audio_to_video: "Image + Audio → Video",
  video_audio_to_video: "Video + Audio → Video",
  multimodal: "Multimodal Remix",
} as const;
export type RemixWorkflow = keyof typeof REMIX_WORKFLOWS;
export type OutputType = "image" | "video" | "audio";

type WorkflowReference = { media_type?: string | null; role?: string | null };

function kinds(refs: WorkflowReference[]) {
  const count = (m: string) => refs.filter((r) => (r.media_type ?? "image") === m).length;
  return { images: count("image"), videos: count("video"), audios: count("audio") };
}

/**
 * The output a creator most likely wants from these references: a song alone
 * is remixed as audio; anything with a video, or sound plus a picture, becomes
 * a video; pictures alone stay an image. Null until something is uploaded.
 */
export function suggestOutputType(refs: WorkflowReference[]): OutputType | null {
  const { images, videos, audios } = kinds(refs);
  if (images + videos + audios === 0) return null;
  if (images + videos === 0) return "audio";
  if (videos > 0 || audios > 0) return "video";
  return "image";
}

/** The workflow these references and this output make. */
export function workflowFor(refs: WorkflowReference[], output: OutputType): RemixWorkflow {
  if (output === "image") return "image_remix";
  if (output === "audio") return "audio_remix";
  const { images, videos, audios } = kinds(refs);
  if (images > 0 && videos > 0) return "multimodal";
  if (videos > 0 && audios > 0) return "video_audio_to_video";
  if (images > 0 && audios > 0) return "image_audio_to_video";
  if (videos > 0) {
    // A video that only lends its movement drives a new video; otherwise the video itself is remixed.
    const videoRoles = refs.filter((r) => r.media_type === "video").map((r) => r.role);
    return videoRoles.every((role) => role === "motion") ? "video_to_video" : "video_remix";
  }
  if (audios > 0) return "audio_to_video";
  return "image_to_video";
}
