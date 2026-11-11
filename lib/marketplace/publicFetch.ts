// Fetches a creator's public website safely (§13): public http(s) addresses
// only, every hop re-checked (no private/internal networks), robots.txt
// respected, size and time capped. Pure helpers are exported for tests.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
export const IMPORT_USER_AGENT = "KaizoraPortfolioImport/1.0 (+creator-requested import)";

export class PublicFetchError extends Error {}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") ||
    v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

/** Validates the address itself (scheme, port, host) before any network call. */
export function checkPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new PublicFetchError("That doesn't look like a website address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PublicFetchError("Only http and https websites can be imported.");
  if (url.username || url.password) throw new PublicFetchError("Website addresses with a login can't be imported.");
  if (url.port && !["80", "443"].includes(url.port)) throw new PublicFetchError("Only standard web ports can be imported.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) {
    throw new PublicFetchError("Only public websites can be imported.");
  }
  if (isIP(host) && isPrivateAddress(host)) throw new PublicFetchError("Only public websites can be imported.");
  url.hash = "";
  return url;
}

async function assertPublicHost(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => {
    throw new PublicFetchError("That website couldn't be found.");
  });
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new PublicFetchError("Only public websites can be imported.");
  }
}

async function getOnce(url: URL, accept: string): Promise<Response> {
  await assertPublicHost(url);
  return fetch(url, {
    redirect: "manual",
    headers: { "User-Agent": IMPORT_USER_AGENT, Accept: accept },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Follows at most 3 redirects, re-checking every hop. */
async function getFollowing(start: URL, accept: string): Promise<{ res: Response; url: URL }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await getOnce(url, accept);
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = checkPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    return { res, url };
  }
  throw new PublicFetchError("That website redirects too many times.");
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      break; // keep what fits; a portfolio page is useful even when truncated
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** robots.txt rules for "*" and our agent: is this path allowed? */
export function robotsAllows(robots: string, path: string): boolean {
  let applies = false;
  const rules: Array<{ allow: boolean; path: string }> = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const [k, ...rest] = line.split(":");
    const key = k?.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") applies = value === "*" || value.toLowerCase().startsWith("kaizoraportfolioimport");
    else if (applies && (key === "disallow" || key === "allow") && value) rules.push({ allow: key === "allow", path: value });
  }
  // Longest matching rule wins (standard behaviour).
  const match = rules.filter((r) => path.startsWith(r.path.replace(/\*$/, ""))).sort((a, b) => b.path.length - a.path.length)[0];
  return match ? match.allow : true;
}

/** Visible text, links and images from an HTML page. */
export function readHtml(html: string, base: URL) {
  const abs = (href: string) => {
    try {
      const u = new URL(href, base);
      return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
    } catch {
      return null;
    }
  };
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)].map((m) => abs(m[1])).filter((x): x is string => !!x);
  const images = [...html.matchAll(/<img\b[^>]*src=["']([^"']+)["']/gi)].map((m) => abs(m[1])).filter((x): x is string => !!x);
  const meta = [...html.matchAll(/<meta\b[^>]*(?:name|property)=["'](?:description|og:description|og:title)["'][^>]*content=["']([^"']*)["']/gi)].map((m) => m[1]);
  const text = html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return { text: [...meta, text].join("\n").slice(0, 60_000), links: [...new Set(links)].slice(0, 200), images: [...new Set(images)].slice(0, 60) };
}

/** Fetches the page if robots.txt allows it. */
export async function fetchPublicPage(raw: string) {
  const start = checkPublicUrl(raw);
  try {
    const robots = await getFollowing(new URL("/robots.txt", start), "text/plain");
    if (robots.res.ok && !robotsAllows(await readCapped(robots.res), start.pathname || "/")) {
      throw new PublicFetchError("This website asks automated tools not to read it (robots.txt), so it can't be imported.");
    }
  } catch (error) {
    if (error instanceof PublicFetchError && /robots/.test(error.message)) throw error;
    // No robots.txt (or unreachable): carry on to the page itself.
  }
  const { res, url } = await getFollowing(start, "text/html,application/xhtml+xml");
  if (!res.ok) throw new PublicFetchError(`The website answered with an error (${res.status}).`);
  const type = res.headers.get("content-type") || "";
  if (!/text\/html|application\/xhtml/.test(type)) throw new PublicFetchError("That address isn't a web page.");
  return { url, ...readHtml(await readCapped(res), url) };
}
