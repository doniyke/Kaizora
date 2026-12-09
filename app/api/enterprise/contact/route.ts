import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { userIdFromAuthHeader } from "@/lib/decisionLayerHistory";

/**
 * POST /api/enterprise/contact
 *
 * The /enterprise "talk to sales" form. The lead is stored first and emailed
 * second, so a mail outage never loses one; superadmin works the pipeline
 * from /superadmin/enterprise.
 */

const INTERESTS: Record<string, string> = {
  campaigns: "Campaign management for our clients",
  bulk_library: "Bulk content import & organization",
  ai_audit: "24/7 audit & repair",
  decision_layer: "Decision Layer scoring at scale",
  auto_listing: "Auto-listing & licensing revenue",
  mcp: "MCP / API access for our agents",
  own_model: "Using our own AI model",
  private_vault: "Private client review links",
  teams_security: "Team seats, roles, SSO & audit log",
  approvals: "Approvals & client review",
  reporting: "Cost & output reports by client",
  paid_pilot: "A one-month paid pilot",
};

const COMPANY_SIZES = new Set(["1-49", "50-249", "250-999", "1000-4999", "5000+"]);
const LIBRARY_SIZES = new Set(["<10k", "10k-100k", "100k-1m", "1m+"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  // Honeypot: people never see this field; bots fill it in.
  if (text(body.website, 200)) {
    return NextResponse.json({ ok: true });
  }

  const name = text(body.name, 120);
  const email = text(body.email, 200).toLowerCase();
  const company = text(body.company, 160);
  const jobTitle = text(body.job_title, 120);
  const companySize = COMPANY_SIZES.has(String(body.company_size)) ? String(body.company_size) : null;
  const librarySize = LIBRARY_SIZES.has(String(body.library_size)) ? String(body.library_size) : null;
  const interests = Array.isArray(body.interests)
    ? body.interests.filter((interest): interest is string => typeof interest === "string" && interest in INTERESTS)
    : [];
  const message = text(body.message, 4000);

  if (!name || !company || !EMAIL_PATTERN.test(email)) {
    return NextResponse.json(
      { error: "Please give your name, a work email and your company." },
      { status: 400 },
    );
  }

  const userId = await userIdFromAuthHeader(req.headers.get("authorization")).catch(() => null);

  const { error: insertError } = await supabaseAdmin.from("enterprise_leads").insert({
    name,
    email,
    company,
    job_title: jobTitle || null,
    company_size: companySize,
    library_size: librarySize,
    interests,
    message: message || null,
    user_id: userId,
  });
  if (insertError) console.error("[enterprise/contact] lead insert failed", insertError);

  let emailed = false;
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: 587,
      secure: false,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });

    const interestList = interests.map((interest) => INTERESTS[interest]).join(", ") || "Not specified";
    const rows: Array<[string, string]> = [
      ["Name", name],
      ["Email", email],
      ["Company", company],
      ["Role", jobTitle || "—"],
      ["Company size", companySize ?? "—"],
      ["Library size", librarySize ?? "—"],
      ["Interested in", interestList],
    ];

    await transporter.sendMail({
      from: `"KAIZORA Enterprise" <${process.env.SMTP_USER}>`,
      to: process.env.ENTERPRISE_LEADS_EMAIL || process.env.SMTP_USER,
      replyTo: email,
      subject: `Enterprise inquiry: ${company}`,
      html: `
        <h2>New enterprise inquiry</h2>
        <table cellpadding="6" style="border-collapse: collapse;">
          ${rows.map(([label, value]) => `<tr><td><strong>${label}</strong></td><td>${escapeHtml(value)}</td></tr>`).join("")}
        </table>
        ${message ? `<p><strong>Message</strong></p><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>` : ""}
      `,
    });

    await transporter.sendMail({
      from: `"KAIZORA" <${process.env.SMTP_USER}>`,
      to: email,
      subject: "Thanks — KAIZORA Enterprise",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #ef4444;">Thanks for reaching out, ${escapeHtml(name)}</h2>
          <p>We've received your inquiry for ${escapeHtml(company)}. Someone from our team will get back to you within one business day to set up a walkthrough.</p>
          <p style="color: #6b7280; font-size: 14px;">The KAIZORA Team</p>
        </div>
      `,
    });
    emailed = true;
  } catch (error) {
    console.error("[enterprise/contact] email failed", error);
  }

  if (insertError && !emailed) {
    return NextResponse.json(
      { error: "We couldn't send your inquiry. Please try again or email us directly." },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true });
}
