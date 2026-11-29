// TikTok, through the Content Posting API (Direct Post, file upload).
//
// The file is sent in chunks straight from storage, so no domain has to be
// verified with TikTok. Posts are marked as the brand promoting its own
// business. Until TikTok audits the app, it only allows private posts —
// the post goes up "only me" and the brand is told so.
//
// Needs TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET with the video.publish scope.

import { fetchRange } from "@/lib/agency/storage";
import {
  fetchJson,
  sleep,
  socialRedirectUri,
  SocialAuthError,
  SocialRejectedError,
  StillProcessingError,
  type ConnectedAccount,
  type PublishInput,
  type PublishResult,
  type SocialCredentials,
  type SocialProvider,
  metricNumber,
} from "@/lib/campaigns/social/types";

const API = "https://open.tiktokapis.com/v2";
const SCOPES = ["user.info.basic", "video.publish"];
const REFRESH_WITHIN_MS = 60 * 60_000;
const CHUNK_BYTES = 32 * 1024 * 1024;
const SINGLE_CHUNK_MAX = 64 * 1024 * 1024;
const PROCESSING_WAIT_MS = 3 * 60_000;

function keys() {
  return { clientKey: process.env.TIKTOK_CLIENT_KEY ?? "", clientSecret: process.env.TIKTOK_CLIENT_SECRET ?? "" };
}

interface TikTokEnvelope<T> {
  data: T;
  error?: { code?: string; message?: string };
}

async function tiktok<T>(path: string, token: string, body: unknown): Promise<T> {
  const reply = await fetchJson<TikTokEnvelope<T>>(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body ?? {}),
  });
  const code = reply.error?.code;
  if (code && code !== "ok") {
    if (code === "access_token_invalid" || code === "scope_not_authorized") throw new SocialAuthError(reply.error?.message ?? code);
    throw new SocialRejectedError(reply.error?.message ?? code);
  }
  return reply.data;
}

async function tokenRequest(params: Record<string, string>) {
  const { clientKey, clientSecret } = keys();
  const token = await fetchJson<{
    access_token?: string;
    expires_in?: number;
    open_id?: string;
    refresh_token?: string;
    refresh_expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  }>(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, ...params }).toString(),
  });
  if (!token.access_token) throw new SocialAuthError(token.error_description || token.error || "TikTok didn't return a token.");
  return token;
}

/** TikTok's chunk rules: 5–64 MB chunks, the last one takes the remainder. */
export function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= SINGLE_CHUNK_MAX) return { chunkSize: size, count: 1 };
  return { chunkSize: CHUNK_BYTES, count: Math.floor(size / CHUNK_BYTES) };
}

export const tiktokProvider: SocialProvider = {
  // Needs TikTok's video.list permission on the app; without it the post keeps a note instead of numbers.
  async metrics(credentials, externalId) {
    const data = await tiktok<{ videos?: Array<{ view_count?: number; like_count?: number; comment_count?: number; share_count?: number }> }>(
      "/video/query/?fields=id,view_count,like_count,comment_count,share_count",
      credentials.access_token,
      { filters: { video_ids: [externalId] } },
    );
    const video = data.videos?.[0];
    if (!video) throw new Error("TikTok doesn't return this video (it may still be private).");
    return { views: metricNumber(video.view_count), likes: metricNumber(video.like_count), comments: metricNumber(video.comment_count), shares: metricNumber(video.share_count), saves: null };
  },

  platform: "tiktok",
  label: "TikTok",

  configured() {
    const { clientKey, clientSecret } = keys();
    return Boolean(clientKey && clientSecret);
  },

  supports(modality) {
    // Photo posts need a verified pull domain; videos upload directly.
    return modality === "video";
  },

  authorizeUrl(state) {
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
    url.searchParams.set("client_key", keys().clientKey);
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", socialRedirectUri("tiktok"));
    url.searchParams.set("state", state);
    return url.toString();
  },

  async exchangeCode(code): Promise<ConnectedAccount> {
    const token = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: socialRedirectUri("tiktok") });
    const info = await fetchJson<TikTokEnvelope<{ user?: { open_id?: string; display_name?: string; avatar_url?: string } }>>(
      `${API}/user/info/?fields=open_id,display_name,avatar_url`,
      { headers: { Authorization: `Bearer ${token.access_token}` } },
    ).catch(() => null);
    const user = info?.data?.user;
    return {
      external_id: user?.open_id ?? token.open_id ?? "tiktok",
      account_name: user?.display_name ?? "TikTok account",
      avatar_url: user?.avatar_url ?? null,
      credentials: {
        access_token: token.access_token!,
        refresh_token: token.refresh_token ?? null,
        expires_at: Date.now() + Number(token.expires_in ?? 0) * 1000,
        refresh_expires_at: token.refresh_expires_in ? Date.now() + token.refresh_expires_in * 1000 : null,
        scope: token.scope ?? null,
      },
    };
  },

  async refresh(current: SocialCredentials) {
    if (current.expires_at && current.expires_at - Date.now() > REFRESH_WITHIN_MS) return null;
    if (!current.refresh_token) throw new SocialAuthError("TikTok needs to be reconnected.");
    const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: current.refresh_token });
    return {
      access_token: token.access_token!,
      refresh_token: token.refresh_token ?? current.refresh_token,
      expires_at: Date.now() + Number(token.expires_in ?? 0) * 1000,
      refresh_expires_at: token.refresh_expires_in ? Date.now() + token.refresh_expires_in * 1000 : current.refresh_expires_at,
      scope: token.scope ?? current.scope,
    };
  },

  async publish(current, _account, input: PublishInput): Promise<PublishResult> {
    if (input.modality !== "video") throw new SocialRejectedError("TikTok posting here takes videos only.");
    const token = current.access_token;

    const creator = await tiktok<{
      creator_username?: string;
      privacy_level_options?: string[];
      max_video_post_duration_sec?: number;
    }>("/post/publish/creator_info/query/", token, {});
    const options = creator.privacy_level_options ?? [];
    const privacy = options.includes("PUBLIC_TO_EVERYONE") ? "PUBLIC_TO_EVERYONE" : options[0] ?? "SELF_ONLY";
    const visibilityNote = privacy === "PUBLIC_TO_EVERYONE"
      ? null
      : "TikTok only allowed a private post. It becomes public posting once TikTok approves KAIZORA's app.";

    let publishId = input.resumeId;
    if (!publishId) {
      const { chunkSize, count } = chunkPlan(input.sizeBytes);
      const init = await tiktok<{ publish_id: string; upload_url: string }>("/post/publish/video/init/", token, {
        post_info: {
          title: input.caption,
          privacy_level: privacy,
          disable_comment: false,
          disable_duet: false,
          disable_stitch: false,
          video_cover_timestamp_ms: 1000,
          // The brand promoting its own business on its own account.
          brand_organic_toggle: true,
        },
        source_info: { source: "FILE_UPLOAD", video_size: input.sizeBytes, chunk_size: chunkSize, total_chunk_count: count },
      });
      publishId = init.publish_id;

      for (let index = 0; index < count; index += 1) {
        const start = index * chunkSize;
        const end = index === count - 1 ? input.sizeBytes - 1 : start + chunkSize - 1;
        const chunk = await fetchRange(input.mediaUrl, start, end);
        const response = await fetch(init.upload_url, {
          method: "PUT",
          headers: {
            "Content-Type": input.mimeType || "video/mp4",
            "Content-Length": String(chunk.length),
            "Content-Range": `bytes ${start}-${end}/${input.sizeBytes}`,
          },
          body: new Uint8Array(chunk),
          signal: AbortSignal.timeout(10 * 60_000),
        });
        if (!response.ok) throw new Error(`TikTok upload failed at chunk ${index + 1} of ${count} (${response.status}).`);
      }
    }

    const deadline = Date.now() + PROCESSING_WAIT_MS;
    for (;;) {
      const status = await tiktok<{ status?: string; fail_reason?: string; publicaly_available_post_id?: Array<string | number> }>(
        "/post/publish/status/fetch/",
        token,
        { publish_id: publishId },
      );
      if (status.status === "PUBLISH_COMPLETE" || status.status === "SEND_TO_USER_INBOX") {
        const postId = status.publicaly_available_post_id?.[0];
        const permalink = postId && creator.creator_username
          ? `https://www.tiktok.com/@${creator.creator_username}/video/${postId}`
          : null;
        return { externalId: String(postId ?? publishId), permalink, visibilityNote };
      }
      if (status.status === "FAILED") throw new SocialRejectedError(`TikTok couldn't post it: ${status.fail_reason ?? "unknown reason"}`);
      if (Date.now() > deadline) throw new StillProcessingError(publishId!);
      await sleep(8_000);
    }
  },
};
