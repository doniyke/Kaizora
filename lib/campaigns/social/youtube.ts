// YouTube, through the Data API's resumable upload, streamed from storage.
//
// Until Google verifies the app (an audit of the youtube.upload scope),
// uploads from it are locked private — the brand is told when that happens.
//
// Needs YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET (an OAuth web client; it
// can be the same Google Cloud project as Google Drive).

import { openUrlStream } from "@/lib/agency/storage";
import {
  fetchJson,
  socialRedirectUri,
  SocialAuthError,
  SocialRejectedError,
  type ConnectedAccount,
  type PublishInput,
  type PublishResult,
  type SocialCredentials,
  type SocialProvider,
  metricNumber,
} from "@/lib/campaigns/social/types";
import { youtubeTitle } from "@/lib/campaigns/posting";

const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const REFRESH_WITHIN_MS = 5 * 60_000;

function keys() {
  return { clientId: process.env.YOUTUBE_CLIENT_ID ?? "", clientSecret: process.env.YOUTUBE_CLIENT_SECRET ?? "" };
}

async function token(params: Record<string, string>) {
  const { clientId, clientSecret } = keys();
  return fetchJson<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string }>(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }).toString(),
    },
  );
}

export const youtube: SocialProvider = {
  async metrics(credentials, externalId) {
    const data = await fetchJson<{ items?: Array<{ statistics?: Record<string, string> }> }>(
      `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(externalId)}`,
      { headers: { Authorization: `Bearer ${credentials.access_token}` } },
    );
    const stats = data.items?.[0]?.statistics;
    if (!stats) throw new Error("YouTube doesn't return this video any more.");
    return { views: metricNumber(stats.viewCount), likes: metricNumber(stats.likeCount), comments: metricNumber(stats.commentCount), shares: null, saves: null };
  },

  platform: "youtube",
  label: "YouTube",

  configured() {
    const { clientId, clientSecret } = keys();
    return Boolean(clientId && clientSecret);
  },

  supports(modality) {
    return modality === "video";
  },

  authorizeUrl(state) {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", keys().clientId);
    url.searchParams.set("redirect_uri", socialRedirectUri("youtube"));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", state);
    return url.toString();
  },

  async exchangeCode(code): Promise<ConnectedAccount> {
    const granted = await token({ code, grant_type: "authorization_code", redirect_uri: socialRedirectUri("youtube") });
    if (!granted.refresh_token) throw new SocialAuthError("Google didn't grant offline access. Try connecting again.");
    const channels = await fetchJson<{ items?: Array<{ id: string; snippet?: { title?: string; thumbnails?: { default?: { url?: string } } } }> }>(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      { headers: { Authorization: `Bearer ${granted.access_token}` } },
    );
    const channel = channels.items?.[0];
    if (!channel) throw new SocialRejectedError("This Google account has no YouTube channel.");
    return {
      external_id: channel.id,
      account_name: channel.snippet?.title ?? "YouTube channel",
      avatar_url: channel.snippet?.thumbnails?.default?.url ?? null,
      credentials: {
        access_token: granted.access_token,
        refresh_token: granted.refresh_token,
        expires_at: Date.now() + granted.expires_in * 1000,
        scope: granted.scope ?? null,
      },
    };
  },

  async refresh(current: SocialCredentials) {
    if (current.expires_at && current.expires_at - Date.now() > REFRESH_WITHIN_MS) return null;
    if (!current.refresh_token) throw new SocialAuthError("YouTube needs to be reconnected.");
    try {
      const next = await token({ grant_type: "refresh_token", refresh_token: current.refresh_token });
      return { ...current, access_token: next.access_token, expires_at: Date.now() + next.expires_in * 1000 };
    } catch (error) {
      if (error instanceof SocialRejectedError) throw new SocialAuthError("YouTube access was revoked. Reconnect the channel.");
      throw error;
    }
  },

  async publish(current, _account, input: PublishInput): Promise<PublishResult> {
    if (input.modality !== "video") throw new SocialRejectedError("YouTube takes videos only.");
    const short = input.format === "youtube_short";
    const title = youtubeTitle(input.title, input.caption, "New video");
    const description = short && !/#shorts/i.test(input.caption) ? `${input.caption}\n\n#Shorts`.trim() : input.caption;

    const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${current.access_token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(input.sizeBytes),
        "X-Upload-Content-Type": input.mimeType || "video/*",
      },
      body: JSON.stringify({
        snippet: { title, description, categoryId: "22" },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (start.status === 401) throw new SocialAuthError("YouTube access expired. Reconnect the channel.");
    if (!start.ok) throw new SocialRejectedError(`YouTube refused the upload (${start.status}): ${(await start.text()).slice(0, 300)}`);
    const uploadUrl = start.headers.get("location");
    if (!uploadUrl) throw new Error("YouTube didn't return an upload address.");

    const { stream } = await openUrlStream(input.mediaUrl);
    const uploaded = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Length": String(input.sizeBytes), "Content-Type": input.mimeType || "video/*" },
      // Node's fetch streams an async-iterable body when duplex is "half".
      body: stream as unknown as BodyInit,
      duplex: "half",
      signal: AbortSignal.timeout(60 * 60_000),
    } as RequestInit & { duplex: "half" });
    if (!uploaded.ok) throw new Error(`YouTube upload failed (${uploaded.status}): ${(await uploaded.text()).slice(0, 300)}`);
    const video = (await uploaded.json()) as { id: string; status?: { privacyStatus?: string } };

    const locked = video.status?.privacyStatus && video.status.privacyStatus !== "public";
    return {
      externalId: video.id,
      permalink: short ? `https://youtube.com/shorts/${video.id}` : `https://youtu.be/${video.id}`,
      visibilityNote: locked
        ? "YouTube kept this upload private. Uploads become public once Google verifies KAIZORA's app — until then, publish it from YouTube Studio."
        : null,
    };
  },
};
