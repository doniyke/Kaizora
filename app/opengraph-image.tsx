import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

// The picture a link to kaizora.ai shows on X, LinkedIn, WhatsApp, Slack… (it had none). Drawn once at build time.
export const alt = "KAIZORA: AI video studio, marketplace and creator campaigns";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const logo = `data:image/png;base64,${(await readFile(join(process.cwd(), "public/logo.png"))).toString("base64")}`;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "0 96px",
          background: "radial-gradient(circle at 85% 20%, rgba(225,29,72,0.35), transparent 55%), radial-gradient(circle at 10% 90%, rgba(217,70,239,0.18), transparent 50%), #0a0a0b",
          color: "white",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <img src={logo} width={112} height={111} alt="" />
          <div style={{ fontSize: 96, fontWeight: 700, letterSpacing: -3 }}>KAIZORA</div>
        </div>
        <div style={{ marginTop: 36, fontSize: 44, fontWeight: 600, lineHeight: 1.2, maxWidth: 1010 }}>Describe a video. The Kaizora Agent makes it.</div>
        <div style={{ marginTop: 20, fontSize: 28, color: "#a1a1aa" }}>AI video studio · Marketplace · Creator campaigns for brands</div>
        <div style={{ marginTop: 56, fontSize: 26, color: "#fb7185" }}>kaizora.ai</div>
      </div>
    ),
    size,
  );
}
