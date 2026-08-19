import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user || userData.user.email !== SUPERADMIN_EMAIL) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
      return NextResponse.json(
        {
          error: "SMTP environment variables are missing",
          smtp_host: process.env.SMTP_HOST || null,
          smtp_port: process.env.SMTP_PORT || "587",
          smtp_user: process.env.SMTP_USER || null,
        },
        { status: 500 },
      );
    }

    const { to } = await req.json().catch(() => ({ to: undefined }));
    const targetEmail = typeof to === "string" && to.trim() ? to.trim() : userData.user.email;

    await transporter.verify();

    const info = await transporter.sendMail({
      from: `"KAIZORA" <${process.env.BILLING_FROM_EMAIL || process.env.SMTP_USER}>`,
      to: targetEmail,
      subject: "KAIZORA staging email test",
      text: [
        "This is a KAIZORA test email.",
        "",
        `Sent at: ${new Date().toISOString()}`,
        `SMTP host: ${process.env.SMTP_HOST}`,
        `SMTP user: ${process.env.SMTP_USER}`,
      ].join("\n"),
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111">
          <h2>KAIZORA email test</h2>
          <p>This confirms the current SMTP configuration can send email from this environment.</p>
          <p><strong>Sent at:</strong> ${new Date().toISOString()}</p>
          <p><strong>SMTP host:</strong> ${process.env.SMTP_HOST}</p>
          <p><strong>SMTP user:</strong> ${process.env.SMTP_USER}</p>
        </div>
      `,
    });

    return NextResponse.json({
      success: true,
      message: `Test email sent to ${targetEmail}`,
      messageId: info.messageId,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Email test failed",
        code: error?.code || null,
        command: error?.command || null,
        response: error?.response || null,
      },
      { status: 500 },
    );
  }
}
