import nodemailer from "nodemailer";

const to = process.argv[2] || process.env.TEST_EMAIL_TO || process.env.SMTP_USER;

if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
  console.error("Missing SMTP env. Required: SMTP_HOST, SMTP_USER, SMTP_PASS");
  process.exit(1);
}

if (!to) {
  console.error("Missing recipient. Pass an email as argv[2] or set TEST_EMAIL_TO.");
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587", 10),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function main() {
  await transporter.verify();
  const info = await transporter.sendMail({
    from: `"KAIZORA SMTP Test" <${process.env.SMTP_USER}>`,
    to,
    subject: "KAIZORA SMTP Test",
    text: "This is a direct SMTP test from Kaizora.",
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>KAIZORA SMTP Test</h2>
        <p>This is a direct SMTP delivery test from Kaizora.</p>
        <p>If you received this, SMTP auth and send are working.</p>
      </div>
    `,
  });

  console.log("SMTP verify: OK");
  console.log(`Message sent: ${info.messageId}`);
  console.log(`Recipient: ${to}`);
}

main().catch((error) => {
  console.error("SMTP test failed:");
  console.error(error);
  process.exit(1);
});
