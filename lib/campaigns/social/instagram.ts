// Instagram, through the Instagram API with Instagram Login (no Facebook
// Page needed): professional accounts, Reels, Stories and feed photos.
//
// Publishing is two steps: create a media container from a URL Instagram
// downloads, wait for it to finish processing, then publish it. Long-lived
// tokens last 60 days and are refreshed when they're within a week of it.
//
// Needs INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET, and Meta's approval of
// instagram_business_content_publish before anyone outside the app's own
// testers can connect.

import {
  fetchJson,
  sleep,
  socialRedirectUri,
  SocialRejectedError,
  StillProcessingError,
  type ConnectedAccount,
  type PublishInput,
  type PublishResult,
  type SocialCredentials,
  type SocialProvider,
  metricNumber,
} from "@/lib/campaigns/social/types";

const GRAPH = "https://graph.instagram.com";
const version = () => process.env.META_GRAPH_VERSION || "v23.0";
const SCOPES = ["instagram_business_basic", "instagram_business_content_publish"];
const REFRESH_WITHIN_MS = 7 * 86_400_000;
const PROCESSING_WAIT_MS = 4 * 60_000;

function credentials() {
  return { appId: process.env.INSTAGRAM_APP_ID ?? "", appSecret: process.env.INSTAGRAM_APP_SECRET ?? "" };
}

async function graph<T>(path: string, params: Record<string, string>, method: "GET" | "POST" = "GET"): Promise<T> {
  const url = new URL(`${GRAPH}/${version()}/${path}`);
  if (method === "GET") {
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return fetchJson<T>(url.toString());
  }
  return fetchJson<T>(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

export const instagram: SocialProvider = {
  // Likes and comments come with the basic permission; views, saves and shares need Meta's insights
  // permission (instagram_business_manage_insights), and are left empty without it.
  async metrics(credentials, externalId) {
    const base = await graph<{ like_count?: number; comments_count?: number }>(externalId, { fields: "like_count,comments_count", access_token: credentials.access_token });
    const out = { views: null as number | null, likes: metricNumber(base.like_count), comments: metricNumber(base.comments_count), shares: null as number | null, saves: null as number | null };
    try {
      const insights = await graph<{ data?: Array<{ name: string; values?: Array<{ value: number }>; total_value?: { value: number } }> }>(`${externalId}/insights`, {
        metric: "views,saved,shares",
        access_token: credentials.access_token,
      });
      for (const row of insights.data ?? []) {
        const value = metricNumber(row.total_value?.value ?? row.values?.[0]?.value);
        if (row.name === "views") out.views = value;
        if (row.name === "saved") out.saves = value;
        if (row.name === "shares") out.shares = value;
      }
    } catch {
      // No insights permission on this app: the basic numbers stand.
    }
    return out;
  },

  platform: "instagram",
  label: "Instagram",

  configured() {
    const { appId, appSecret } = credentials();
    return Boolean(appId && appSecret);
  },

  supports(modality) {
    return modality === "video" || modality === "image";
  },

  authorizeUrl(state) {
    const url = new URL("https://www.instagram.com/oauth/authorize");
    url.searchParams.set("client_id", credentials().appId);
    url.searchParams.set("redirect_uri", socialRedirectUri("instagram"));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("state", state);
    return url.toString();
  },

  async exchangeCode(code): Promise<ConnectedAccount> {
    const { appId, appSecret } = credentials();
    const short = await fetchJson<{ access_token?: string; user_id?: string | number; data?: Array<{ access_token: string; user_id: string | number }> }>(
      "https://api.instagram.com/oauth/access_token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: appId,
          client_secret: appSecret,
          grant_type: "authorization_code",
          redirect_uri: socialRedirectUri("instagram"),
          code,
        }).toString(),
      },
    );
    const shortToken = short.access_token ?? short.data?.[0]?.access_token;
    if (!shortToken) throw new Error("Instagram didn't return an access token.");

    const long = await fetchJson<{ access_token: string; expires_in: number }>(
      `${GRAPH}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: appSecret, access_token: shortToken })}`,
    );
    const profile = await graph<{ id: string; user_id?: string; username?: string; profile_picture_url?: string }>("me", {
      fields: "id,user_id,username,profile_picture_url",
      access_token: long.access_token,
    });

    return {
      external_id: String(profile.user_id ?? profile.id),
      account_name: profile.username ? `@${profile.username}` : "Instagram account",
      avatar_url: profile.profile_picture_url ?? null,
      credentials: {
        access_token: long.access_token,
        expires_at: Date.now() + Number(long.expires_in || 0) * 1000,
      },
    };
  },

  async refresh(current: SocialCredentials) {
    if (!current.expires_at || current.expires_at - Date.now() > REFRESH_WITHIN_MS) return null;
    const next = await fetchJson<{ access_token: string; expires_in: number }>(
      `${GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: current.access_token })}`,
    );
    return { access_token: next.access_token, expires_at: Date.now() + Number(next.expires_in || 0) * 1000 };
  },

  async publish(current, account, input: PublishInput): Promise<PublishResult> {
    const token = current.access_token;
    const story = input.format === "instagram_story";

    let containerId = input.resumeId;
    if (!containerId) {
      const params: Record<string, string> = { access_token: token };
      if (input.modality === "video") {
        params.media_type = story ? "STORIES" : "REELS";
        params.video_url = input.mediaUrl;
        if (!story) params.share_to_feed = "true";
      } else {
        if (story) params.media_type = "STORIES";
        params.image_url = input.mediaUrl;
      }
      // Stories carry no caption.
      if (!story && input.caption) params.caption = input.caption;
      const created = await graph<{ id: string }>(`${account.external_id}/media`, params, "POST");
      containerId = created.id;
    }

    // Instagram downloads and processes the file; videos take a while.
    const deadline = Date.now() + PROCESSING_WAIT_MS;
    for (;;) {
      const status = await graph<{ status_code?: string; status?: string }>(containerId, {
        fields: "status_code,status",
        access_token: token,
      });
      if (status.status_code === "FINISHED") break;
      if (status.status_code === "PUBLISHED") break;
      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") {
        throw new SocialRejectedError(`Instagram couldn't process the file: ${status.status ?? status.status_code}`);
      }
      if (Date.now() > deadline) throw new StillProcessingError(containerId);
      await sleep(input.modality === "video" ? 10_000 : 3_000);
    }

    const published = await graph<{ id: string }>(
      `${account.external_id}/media_publish`,
      { creation_id: containerId, access_token: token },
      "POST",
    );
    const media = await graph<{ permalink?: string }>(published.id, { fields: "permalink", access_token: token }).catch(
      () => ({ permalink: undefined }),
    );
    return { externalId: published.id, permalink: media.permalink ?? null, visibilityNote: null };
  },
};
