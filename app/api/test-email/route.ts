import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587", 10),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function sendTestEmail(to: string) {
  await transporter.verify();

  const info = await transporter.sendMail({
    from: `"KAIZORA SMTP Test" <${process.env.SMTP_USER}>`,
    to,
    subject: "KAIZORA SMTP Test",
    text: "This is a production SMTP test from Kaizora.",
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>KAIZORA SMTP Test</h2>
        <p>This is a production SMTP delivery test from Kaizora.</p>
        <p>If you received this, SMTP auth and send are working.</p>
      </div>
    `,
  });

  return info.messageId;
}

export async function GET(req: NextRequest) {
  try {
    const to =
      req.nextUrl.searchParams.get("to") ||
      process.env.TEST_EMAIL_TO ||
      process.env.SMTP_USER;

    if (!to) {
      return NextResponse.json(
        { error: "Missing recipient email" },
        { status: 400 },
      );
    }

    const messageId = await sendTestEmail(to);

    return NextResponse.json({
      success: true,
      messageId,
      recipient: to,
    });
  } catch (error: any) {
    console.error("[test-email] GET failed:", error);
    return NextResponse.json(
      { success: false, error: error.message || "SMTP test failed" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const to = body?.to || process.env.TEST_EMAIL_TO || process.env.SMTP_USER;

    if (!to) {
      return NextResponse.json(
        { error: "Missing recipient email" },
        { status: 400 },
      );
    }

    const messageId = await sendTestEmail(to);

    return NextResponse.json({
      success: true,
      messageId,
      recipient: to,
    });
  } catch (error: any) {
    console.error("[test-email] POST failed:", error);
    return NextResponse.json(
      { success: false, error: error.message || "SMTP test failed" },
      { status: 500 },
    );
  }
}
