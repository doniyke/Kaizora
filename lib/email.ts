import nodemailer from "nodemailer";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://kaizora.com";
const FROM = `"KAIZORA" <${process.env.SMTP_USER || "info@KAIZORA.ai"}>`;
const BILLING_FROM = `"KAIZORA" <${process.env.BILLING_FROM_EMAIL || "billing@kaizora.ai"}>`;

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ─────────────────────────────────────────────────────────────
// Shared layout helpers
// ─────────────────────────────────────────────────────────────

function layout(opts: {
  subtitle: string;
  bodyHtml: string;
}): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; background: #f9f9f9; }
    .container { max-width: 600px; margin: 0 auto; }
    .header { background: #000; color: #fff; padding: 30px; text-align: center; }
    .content { background: #fff; padding: 30px; border-left: 1px solid #e5e5e5; border-right: 1px solid #e5e5e5; }
    .footer { text-align: center; padding: 20px; color: #666; font-size: 12px; background: #f9f9f9; border-top: 1px solid #e5e5e5; }
    .alert { background: #fff5f5; border-left: 4px solid #ef4444; padding: 16px; margin: 20px 0; }
    .info { background: #f5f7ff; border-left: 4px solid #4f46e5; padding: 16px; margin: 20px 0; }
    .success { background: #f0fdf4; border-left: 4px solid #22c55e; padding: 16px; margin: 20px 0; }
    .detail-row { padding: 12px 0; border-bottom: 1px solid #f0f0f0; display: flex; justify-content: space-between; }
    .label { font-weight: 600; color: #666; }
    .value { color: #000; }
    a.btn { display: inline-block; background: #000; color: #fff !important; text-decoration: none; padding: 12px 24px; border-radius: 4px; margin-top: 16px; font-size: 14px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1 style="margin:0;font-weight:300;font-size:28px;letter-spacing:4px;">KAIZORA</h1>
      <p style="margin:8px 0 0;opacity:0.7;font-size:13px;">${opts.subtitle}</p>
    </div>
    <div class="content">
      ${opts.bodyHtml}
    </div>
    <div class="footer">
      <p style="margin:5px 0;">Need help? Contact us at info@KAIZORA.ai</p>
      <p style="margin:5px 0;">© ${new Date().getFullYear()} KAIZORA. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function safeSend(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  logLabel?: string;
  attachments?: Array<{
    filename: string;
    content: string | Buffer;
    encoding?: string;
    contentType?: string;
  }>;
}): Promise<void> {
  if (!opts.to) {
    console.warn("[email] skipped — no recipient", opts.subject);
    return;
  }

  const from = opts.from || FROM;
  const logLabel = opts.logLabel || opts.subject;
  const recipientList = opts.to
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  console.log("[email] attempting send", {
    label: logLabel,
    subject: opts.subject,
    from,
    to: recipientList,
    smtpHost: process.env.SMTP_HOST || null,
    smtpPort: process.env.SMTP_PORT || "587",
    smtpUser: process.env.SMTP_USER || null,
    billingFromEmail: process.env.BILLING_FROM_EMAIL || null,
    attachmentCount: opts.attachments?.length || 0,
  });

  try {
    const info = await transporter.sendMail({
      from,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      attachments: opts.attachments,
    });
    console.log("[email] send succeeded", {
      label: logLabel,
      subject: opts.subject,
      from,
      to: recipientList,
      messageId: info.messageId,
      accepted: info.accepted || [],
      rejected: info.rejected || [],
      response: info.response || null,
      envelope: info.envelope || null,
    });
  } catch (err: any) {
    console.error("[email] send failed", {
      label: logLabel,
      subject: opts.subject,
      from,
      to: recipientList,
      smtpHost: process.env.SMTP_HOST || null,
      smtpPort: process.env.SMTP_PORT || "587",
      smtpUser: process.env.SMTP_USER || null,
      billingFromEmail: process.env.BILLING_FROM_EMAIL || null,
      errorMessage: err?.message || String(err),
      errorCode: err?.code || null,
      errorCommand: err?.command || null,
      errorResponse: err?.response || null,
      errorResponseCode: err?.responseCode || null,
      rejectedErrors: err?.rejectedErrors || null,
      stack: err?.stack || null,
    });
  }
}

function formatUsd(cents: number): string {
  return `$${(Math.max(0, cents || 0) / 100).toFixed(2)} USD`;
}

function renderInvoiceRows(
  rows: Array<{ label: string; value: string; emphasize?: boolean }>,
) {
  return rows
    .map(
      (row, index) => `
        <div class="detail-row" style="${index === rows.length - 1 ? "border:none;" : ""}">
          <span class="label">${escapeHtml(row.label)}</span>
          <span class="value" style="${row.emphasize ? "font-size:18px;font-weight:600;" : ""}">${escapeHtml(row.value)}</span>
        </div>
      `,
    )
    .join("");
}

// ─────────────────────────────────────────────────────────────
// 1) Content flagged (hidden pending admin review)
// ─────────────────────────────────────────────────────────────

export async function sendContentFlaggedEmail(params: {
  to: string;
  assetTitle: string;
  source: "ai_scan" | "user_report";
  reason: string;
}): Promise<void> {
  const { to, assetTitle, source, reason } = params;
  const sourceLabel =
    source === "ai_scan" ? "Automated AI content scan" : "User report";

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Your asset has been flagged for review</h2>
    <p style="color:#666;font-size:14px;">An issue has been raised against one of your assets on KAIZORA. The asset is temporarily hidden from the marketplace while our team reviews it.</p>

    <div class="alert">
      <strong style="font-size:14px;">Asset:</strong>
      <p style="margin:4px 0 0;font-size:14px;">${escapeHtml(assetTitle)}</p>
    </div>

    <div style="margin:20px 0;">
      <p style="font-size:14px;color:#333;"><strong>Source:</strong></p>
      <p style="font-size:14px;color:#555;">${escapeHtml(sourceLabel)}</p>
    </div>

    <div style="margin:20px 0;">
      <p style="font-size:14px;color:#333;"><strong>Reason:</strong></p>
      <p style="font-size:14px;color:#555;">${escapeHtml(reason)}</p>
    </div>

    <p style="font-size:14px;color:#666;margin-top:24px;">Our review team will assess the report and notify you of the outcome. No further action is required from you at this stage.</p>
    <p style="font-size:14px;color:#666;">Please review our <a href="${SITE_URL}/terms" style="color:#4f46e5;">Terms of Service</a> and content guidelines.</p>
  `;

  await safeSend({
    to,
    subject: "Your asset has been flagged for review",
    html: layout({ subtitle: "Content Review Notice", bodyHtml: body }),
  });
}

// ─────────────────────────────────────────────────────────────
// 2) Content removed (admin takedown)
// ─────────────────────────────────────────────────────────────

export async function sendContentRemovedEmail(params: {
  to: string;
  assetTitle: string;
  reason: string;
  adminNote?: string;
}): Promise<void> {
  const { to, assetTitle, reason, adminNote } = params;

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Asset Removed from Marketplace</h2>
    <p style="color:#666;font-size:14px;">Your asset has been removed from the Kaizora marketplace after a review by our team.</p>

    <div class="alert">
      <strong style="font-size:14px;">Asset:</strong>
      <p style="margin:4px 0 0;font-size:14px;">${escapeHtml(assetTitle)}</p>
    </div>

    <div style="margin:20px 0;">
      <p style="font-size:14px;color:#333;"><strong>Reason for removal:</strong></p>
      <p style="font-size:14px;color:#555;">${escapeHtml(reason)}</p>
    </div>

    ${
      adminNote
        ? `<div style="margin:20px 0;">
            <p style="font-size:14px;color:#333;"><strong>Note from review team:</strong></p>
            <p style="font-size:14px;color:#555;">${escapeHtml(adminNote)}</p>
          </div>`
        : ""
    }

    <p style="font-size:14px;color:#666;margin-top:24px;">If you believe this was a mistake or want to appeal this decision, please contact our support team by replying to this email.</p>
    <p style="font-size:14px;color:#666;">Please review our <a href="${SITE_URL}/terms" style="color:#ef4444;">Terms of Service</a> and <a href="${SITE_URL}/dmca-policy" style="color:#ef4444;">Content Policy</a> before re-uploading.</p>
  `;

  await safeSend({
    to,
    subject: `Important: Your asset "${assetTitle}" has been removed`,
    html: layout({ subtitle: "Content Policy Notice", bodyHtml: body }),
  });
}

// ─────────────────────────────────────────────────────────────
// 3) Auto-blocked by AI (high severity)
// ─────────────────────────────────────────────────────────────

export type ModerationCategories = {
  nudity?: number;
  violence?: number;
  explicit_content?: number;
  hate_speech?: number;
  celebrity_likeness?: number;
  brand_ip?: number;
};

export async function sendContentAutoBlockedEmail(params: {
  to: string;
  assetTitle: string;
  categories: ModerationCategories;
}): Promise<void> {
  const { to, assetTitle, categories } = params;

  const entries = Object.entries(categories || {}) as [
    keyof ModerationCategories,
    number | undefined
  ][];
  const top = entries
    .filter(([, v]) => typeof v === "number")
    .sort((a, b) => (b[1] || 0) - (a[1] || 0))[0];

  const labelMap: Record<string, string> = {
    nudity: "Nudity",
    violence: "Violence",
    explicit_content: "Explicit content",
    hate_speech: "Hate speech",
    celebrity_likeness: "Likeness of a real person",
    brand_ip: "Third-party brand or copyrighted work",
  };

  const topLabel = top ? labelMap[top[0]] || top[0] : "Policy violation";
  // Scores are already 0-100.
  const topScore = top ? Math.round(top[1] || 0) : 0;

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Your upload was blocked</h2>
    <p style="color:#666;font-size:14px;">Our automated content moderation detected high-risk content in your upload. The asset has been blocked and is not visible on the marketplace.</p>

    <div class="alert">
      <strong style="font-size:14px;">Asset:</strong>
      <p style="margin:4px 0 0;font-size:14px;">${escapeHtml(assetTitle)}</p>
    </div>

    <div style="margin:20px 0;">
      <p style="font-size:14px;color:#333;"><strong>Top detected category:</strong></p>
      <p style="font-size:14px;color:#555;">${escapeHtml(topLabel)} — confidence ${topScore}%</p>
    </div>

    <p style="font-size:14px;color:#666;margin-top:24px;">Please review our content guidelines before re-uploading. Repeated violations may result in account restrictions.</p>
    <p style="font-size:14px;color:#666;"><a href="${SITE_URL}/terms" style="color:#ef4444;">Terms of Service</a> · <a href="${SITE_URL}/dmca-policy" style="color:#ef4444;">Content Policy</a></p>
  `;

  await safeSend({
    to,
    subject: "Your upload was blocked",
    html: layout({ subtitle: "Automated Content Block", bodyHtml: body }),
  });
}

// ─────────────────────────────────────────────────────────────
// 4) New sale notification (to seller)
// ─────────────────────────────────────────────────────────────

export async function sendNewSaleEmail(params: {
  to: string;
  sellerName: string;
  assetTitle: string;
  buyerName: string;
  priceCents: number;
  licenseType: string;
}): Promise<void> {
  const { to, sellerName, assetTitle, buyerName, priceCents, licenseType } =
    params;

  const price = `$${(priceCents / 100).toFixed(2)} USD`;

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">🎉 You made a sale!</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(sellerName || "there")}, congratulations — someone just licensed your work on KAIZORA.</p>

    <div class="success">
      <strong style="font-size:14px;">${escapeHtml(assetTitle)}</strong>
      <p style="margin:4px 0 0;font-size:13px;color:#444;">licensed for <strong>${price}</strong></p>
    </div>

    <div style="margin: 24px 0;">
      <div class="detail-row">
        <span class="label">Asset</span>
        <span class="value">${escapeHtml(assetTitle)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Buyer</span>
        <span class="value">${escapeHtml(buyerName || "A KAIZORA user")}</span>
      </div>
      <div class="detail-row">
        <span class="label">License</span>
        <span class="value">${escapeHtml(licenseType)}</span>
      </div>
      <div class="detail-row" style="border:none;">
        <span class="label">Amount</span>
        <span class="value" style="font-size:18px;font-weight:600;">${price}</span>
      </div>
    </div>

    <p style="font-size:14px;color:#666;">Earnings will be reflected in your seller dashboard shortly.</p>
    <p><a class="btn" href="${SITE_URL}/creator/earnings">View earnings</a></p>
  `;

  await safeSend({
    to,
    subject: "🎉 You made a sale on KAIZORA",
    html: layout({ subtitle: "New Sale", bodyHtml: body }),
    logLabel: "seller-sale-notification",
  });
}

export async function sendSellerPayoutEmail(params: {
  to: string;
  sellerName: string;
  grossAmountCents: number;
  stripeFeeCents: number;
  netAfterStripeCents: number;
  netAfterRoyaltyCents: number;
  platformFeePercent: number;
  platformFeeCents: number;
  royaltyCents: number;
  payoutCents: number;
}): Promise<void> {
  const {
    to,
    sellerName,
    grossAmountCents,
    stripeFeeCents,
    netAfterStripeCents,
    netAfterRoyaltyCents,
    platformFeePercent,
    platformFeeCents,
    royaltyCents,
    payoutCents,
  } = params;

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">Your payout summary</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(sellerName || "there")}, here is the final breakdown for your latest KAIZORA marketplace payout.</p>

    <div style="margin: 24px 0;">
      <div class="detail-row">
        <span class="label">Customer paid</span>
        <span class="value">${formatUsd(grossAmountCents)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Stripe fee</span>
        <span class="value">-${formatUsd(stripeFeeCents)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Net after Stripe</span>
        <span class="value">${formatUsd(netAfterStripeCents)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Royalty</span>
        <span class="value">-${formatUsd(royaltyCents)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Net after royalty</span>
        <span class="value">${formatUsd(netAfterRoyaltyCents)}</span>
      </div>
      <div class="detail-row">
        <span class="label">KAIZORA fee (${platformFeePercent}%)</span>
        <span class="value">-${formatUsd(platformFeeCents)}</span>
      </div>
      <div class="detail-row" style="border:none;">
        <span class="label">Creator payout</span>
        <span class="value" style="font-size:18px;font-weight:600;">${formatUsd(payoutCents)}</span>
      </div>
    </div>

    <p style="font-size:14px;color:#666;">Formula used: creator payout = net after Stripe − royalty − KAIZORA fee.</p>
    <p><a class="btn" href="${SITE_URL}/creator/earnings">View earnings</a></p>
  `;

  const text = [
    "Your KAIZORA payout summary",
    `Customer paid: ${formatUsd(grossAmountCents)}`,
    `Stripe fee: -${formatUsd(stripeFeeCents)}`,
    `Net after Stripe: ${formatUsd(netAfterStripeCents)}`,
    `Royalty: -${formatUsd(royaltyCents)}`,
    `Net after royalty: ${formatUsd(netAfterRoyaltyCents)}`,
    `KAIZORA fee (${platformFeePercent}%): -${formatUsd(platformFeeCents)}`,
    `Creator payout: ${formatUsd(payoutCents)}`,
  ].join("\n");

  await safeSend({
    to,
    from: BILLING_FROM,
    subject: "Your KAIZORA payout summary",
    html: layout({ subtitle: "Marketplace Payout", bodyHtml: body }),
    text,
    logLabel: "seller-payout-summary",
  });
}

// ─────────────────────────────────────────────────────────────
// 4b) New purchase confirmation (to buyer)
// ─────────────────────────────────────────────────────────────

export async function sendPurchaseConfirmedEmail(params: {
  to: string;
  buyerName: string;
  assetTitle: string;
  sellerName: string;
  priceCents: number;
  licenseType: string;
}): Promise<void> {
  const { to, buyerName, assetTitle, sellerName, priceCents, licenseType } = params;
  const price = `$${(priceCents / 100).toFixed(2)} USD`;

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">✅ Purchase confirmed</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(buyerName || "there")}, thanks for your purchase. Your new license is ready in your library.</p>

    <div class="success">
      <strong style="font-size:14px;">${escapeHtml(assetTitle)}</strong>
      <p style="margin:4px 0 0;font-size:13px;color:#444;">licensed for <strong>${price}</strong></p>
    </div>

    <div style="margin: 24px 0;">
      <div class="detail-row">
        <span class="label">Asset</span>
        <span class="value">${escapeHtml(assetTitle)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Creator</span>
        <span class="value">${escapeHtml(sellerName || "A KAIZORA creator")}</span>
      </div>
      <div class="detail-row">
        <span class="label">License</span>
        <span class="value">${escapeHtml(licenseType)}</span>
      </div>
      <div class="detail-row" style="border:none;">
        <span class="label">Amount paid</span>
        <span class="value" style="font-size:18px;font-weight:600;">${price}</span>
      </div>
    </div>

    <p style="font-size:14px;color:#666;">A separate email with your license certificate (PDF) is on its way.</p>
    <p><a class="btn" href="${SITE_URL}/library">View your library</a></p>
  `;

  await safeSend({
    to,
    subject: `Your purchase: ${assetTitle}`,
    html: layout({ subtitle: "Purchase Confirmed", bodyHtml: body }),
    logLabel: "buyer-purchase-confirmation",
  });
}

export async function sendBuyerPurchaseInvoiceEmail(params: {
  to: string;
  buyerName: string;
  assetTitle: string;
  sellerName: string;
  priceCents: number;
  licenseType: string;
  licenseNumber: string;
  purchaseDate: string;
  certificatePdfBase64?: string;
}): Promise<void> {
  const {
    to,
    buyerName,
    assetTitle,
    sellerName,
    priceCents,
    licenseType,
    licenseNumber,
    purchaseDate,
    certificatePdfBase64,
  } = params;

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">KAIZORA Invoice</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(buyerName || "there")}, this is your KAIZORA invoice copy for the marketplace purchase below. Stripe may also send a separate payment receipt.</p>
    <div style="margin: 24px 0;">
      ${renderInvoiceRows([
        { label: "Asset", value: assetTitle },
        { label: "Seller", value: sellerName || "A KAIZORA creator" },
        { label: "License", value: licenseType },
        { label: "Invoice / License No.", value: licenseNumber },
        { label: "Purchase Date", value: new Date(purchaseDate).toLocaleDateString() },
        { label: "Amount Paid", value: formatUsd(priceCents), emphasize: true },
      ])}
    </div>
    <p style="font-size:14px;color:#666;">Your license certificate is attached when available, and your purchase is also available in your library.</p>
    <p><a class="btn" href="${SITE_URL}/library">View your library</a></p>
  `;

  await safeSend({
    to,
    subject: `KAIZORA Invoice - ${assetTitle}`,
    html: layout({ subtitle: "Buyer Invoice", bodyHtml: body }),
    text: [
      "KAIZORA Invoice",
      `Asset: ${assetTitle}`,
      `Seller: ${sellerName || "A KAIZORA creator"}`,
      `License: ${licenseType}`,
      `Invoice / License No.: ${licenseNumber}`,
      `Purchase Date: ${new Date(purchaseDate).toLocaleDateString()}`,
      `Amount Paid: ${formatUsd(priceCents)}`,
    ].join("\n"),
    attachments: certificatePdfBase64
      ? [
          {
            filename: `${licenseNumber}.pdf`,
            content: certificatePdfBase64,
            encoding: "base64",
            contentType: "application/pdf",
          },
        ]
      : undefined,
    logLabel: "buyer-invoice",
  });
}

export async function sendSellerSaleInvoiceEmail(params: {
  to: string;
  sellerName: string;
  buyerName: string;
  assetTitle: string;
  priceCents: number;
  licenseType: string;
  licenseNumber: string;
  purchaseDate: string;
  payoutBreakdown?: {
    grossAmountCents: number;
    stripeFeeCents: number;
    netAfterStripeCents: number;
    royaltyCents: number;
    netAfterRoyaltyCents: number;
    platformFeeCents: number;
    payoutCents: number;
  };
}): Promise<void> {
  const {
    to,
    sellerName,
    buyerName,
    assetTitle,
    priceCents,
    licenseType,
    licenseNumber,
    purchaseDate,
    payoutBreakdown,
  } = params;

  const invoiceRows: Array<{
    label: string;
    value: string;
    emphasize?: boolean;
  }> = [
    { label: "Asset", value: assetTitle },
    { label: "Buyer", value: buyerName || "A KAIZORA user" },
    { label: "License", value: licenseType },
    { label: "Invoice / License No.", value: licenseNumber },
    { label: "Purchase Date", value: new Date(purchaseDate).toLocaleDateString() },
  ];

  if (payoutBreakdown) {
    invoiceRows.push(
      { label: "Customer Paid", value: formatUsd(payoutBreakdown.grossAmountCents) },
      { label: "Stripe Fee", value: `-${formatUsd(payoutBreakdown.stripeFeeCents)}` },
      { label: "Net after Stripe", value: formatUsd(payoutBreakdown.netAfterStripeCents) },
      { label: "Royalty", value: `-${formatUsd(payoutBreakdown.royaltyCents)}` },
      { label: "Net after Royalty", value: formatUsd(payoutBreakdown.netAfterRoyaltyCents) },
      { label: "KAIZORA Fee", value: `-${formatUsd(payoutBreakdown.platformFeeCents)}` },
      { label: "Creator Payout", value: formatUsd(payoutBreakdown.payoutCents), emphasize: true },
    );
  } else {
    invoiceRows.push({
      label: "Gross Sale Amount",
      value: formatUsd(priceCents),
      emphasize: true,
    });
  }

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">KAIZORA Seller Invoice Copy</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(sellerName || "there")}, this is your KAIZORA invoice copy for a completed marketplace sale.${payoutBreakdown ? " The payout breakdown used for this sale is included below." : " Your separate payout email will include fee and royalty deductions."}</p>
    <div style="margin: 24px 0;">
      ${renderInvoiceRows(invoiceRows)}
    </div>
    <p><a class="btn" href="${SITE_URL}/creator/earnings">View earnings</a></p>
  `;

  await safeSend({
    to,
    from: BILLING_FROM,
    subject: `KAIZORA Seller Invoice - ${assetTitle}`,
    html: layout({ subtitle: "Seller Invoice", bodyHtml: body }),
    text: [
      "KAIZORA Seller Invoice Copy",
      `Asset: ${assetTitle}`,
      `Buyer: ${buyerName || "A KAIZORA user"}`,
      `License: ${licenseType}`,
      `Invoice / License No.: ${licenseNumber}`,
      `Purchase Date: ${new Date(purchaseDate).toLocaleDateString()}`,
      ...(payoutBreakdown
        ? [
            `Customer paid: ${formatUsd(payoutBreakdown.grossAmountCents)}`,
            `Stripe fee: -${formatUsd(payoutBreakdown.stripeFeeCents)}`,
            `Net after Stripe: ${formatUsd(payoutBreakdown.netAfterStripeCents)}`,
            `Royalty: -${formatUsd(payoutBreakdown.royaltyCents)}`,
            `Net after royalty: ${formatUsd(payoutBreakdown.netAfterRoyaltyCents)}`,
            `KAIZORA fee: -${formatUsd(payoutBreakdown.platformFeeCents)}`,
            `Creator payout: ${formatUsd(payoutBreakdown.payoutCents)}`,
          ]
        : [`Gross Sale Amount: ${formatUsd(priceCents)}`]),
    ].join("\n"),
    logLabel: "seller-invoice",
  });
}

export async function sendKaizoraMarketplaceInvoiceEmail(params: {
  assetTitle: string;
  buyerName: string;
  buyerEmail: string;
  sellerName: string;
  sellerEmail: string;
  priceCents: number;
  licenseType: string;
  licenseNumber: string;
  purchaseDate: string;
}): Promise<void> {
  const internalRecipient =
    process.env.KAIZORA_FINANCE_EMAIL ||
    process.env.BILLING_FROM_EMAIL ||
    process.env.SMTP_USER ||
    "";

  if (!internalRecipient) {
    console.warn("[email] skipped KAIZORA marketplace invoice — no internal recipient configured");
    return;
  }

  const {
    assetTitle,
    buyerName,
    buyerEmail,
    sellerName,
    sellerEmail,
    priceCents,
    licenseType,
    licenseNumber,
    purchaseDate,
  } = params;

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">Marketplace Invoice Copy</h2>
    <p style="color:#666;font-size:14px;">Internal KAIZORA invoice copy for a completed marketplace transaction.</p>
    <div style="margin: 24px 0;">
      ${renderInvoiceRows([
        { label: "Asset", value: assetTitle },
        { label: "Buyer", value: `${buyerName || "Unknown"} (${buyerEmail || "no email"})` },
        { label: "Seller", value: `${sellerName || "Unknown"} (${sellerEmail || "no email"})` },
        { label: "License", value: licenseType },
        { label: "Invoice / License No.", value: licenseNumber },
        { label: "Purchase Date", value: new Date(purchaseDate).toLocaleDateString() },
        { label: "Gross Sale Amount", value: formatUsd(priceCents), emphasize: true },
      ])}
    </div>
  `;

  await safeSend({
    to: internalRecipient,
    from: BILLING_FROM,
    subject: `KAIZORA Internal Invoice - ${assetTitle}`,
    html: layout({ subtitle: "Internal Invoice", bodyHtml: body }),
    text: [
      "KAIZORA Marketplace Invoice Copy",
      `Asset: ${assetTitle}`,
      `Buyer: ${buyerName || "Unknown"} (${buyerEmail || "no email"})`,
      `Seller: ${sellerName || "Unknown"} (${sellerEmail || "no email"})`,
      `License: ${licenseType}`,
      `Invoice / License No.: ${licenseNumber}`,
      `Purchase Date: ${new Date(purchaseDate).toLocaleDateString()}`,
      `Gross Sale Amount: ${formatUsd(priceCents)}`,
    ].join("\n"),
    logLabel: "kaizora-internal-invoice",
  });
}

// ─────────────────────────────────────────────────────────────
// 5) Report resolved (to reporter)
// ─────────────────────────────────────────────────────────────

export async function sendReportResolvedEmail(params: {
  to: string;
  reporterName: string;
  assetTitle: string;
  action: "removed" | "dismissed";
}): Promise<void> {
  const { to, reporterName, assetTitle, action } = params;

  const isRemoved = action === "removed";
  const message = isRemoved
    ? "Thanks for keeping the platform safe. The asset you reported has been reviewed and removed from the marketplace."
    : "We've reviewed your report and determined that no action was needed at this time. Thanks for helping us keep KAIZORA safe.";

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Update on your report</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(reporterName || "there")},</p>

    <div class="info">
      <strong style="font-size:14px;">Reported asset:</strong>
      <p style="margin:4px 0 0;font-size:14px;">${escapeHtml(assetTitle)}</p>
      <p style="margin:8px 0 0;font-size:13px;color:#444;">Outcome: <strong>${isRemoved ? "Removed" : "No action taken"}</strong></p>
    </div>

    <p style="font-size:14px;color:#444;">${message}</p>

    <p style="font-size:14px;color:#666;margin-top:24px;">If you have further concerns, you can submit another report or contact our support team.</p>
  `;

  await safeSend({
    to,
    subject: "Update on your report",
    html: layout({ subtitle: "Report Outcome", bodyHtml: body }),
  });
}

// ─────────────────────────────────────────────────────────────
// 7) DMCA takedown notice (sent to the designated DMCA agent)
// ─────────────────────────────────────────────────────────────

export async function sendDmcaNoticeEmail(params: {
  to: string;
  complainantName: string;
  complainantEmail: string;
  complainantPhone?: string;
  complainantAddress: string;
  copyrightedWork: string;
  infringingUrl: string;
  signature: string;
}): Promise<void> {
  const {
    to,
    complainantName,
    complainantEmail,
    complainantPhone,
    complainantAddress,
    copyrightedWork,
    infringingUrl,
    signature,
  } = params;

  const row = (label: string, value: string) => `
    <div class="detail-row">
      <span class="label">${escapeHtml(label)}</span>
      <span class="value">${escapeHtml(value)}</span>
    </div>`;

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">New DMCA Takedown Notice</h2>
    <p style="color:#666;font-size:14px;">A copyright owner has submitted a DMCA takedown notice via the website form.</p>

    <div class="alert">
      <strong style="font-size:14px;">Infringing URL</strong>
      <p style="margin:4px 0 0;font-size:14px;word-break:break-all;">${escapeHtml(infringingUrl)}</p>
    </div>

    ${row("Complainant", complainantName)}
    ${row("Email", complainantEmail)}
    ${complainantPhone ? row("Phone", complainantPhone) : ""}
    ${row("Address", complainantAddress)}

    <div style="margin:20px 0;">
      <p style="font-size:14px;color:#333;"><strong>Copyrighted work claimed:</strong></p>
      <p style="font-size:14px;color:#555;white-space:pre-wrap;">${escapeHtml(copyrightedWork)}</p>
    </div>

    <div class="info">
      <p style="margin:0;font-size:13px;">The complainant affirmed the good-faith and accuracy statements under penalty of perjury.</p>
      <p style="margin:8px 0 0;font-size:13px;">Electronic signature: <strong>${escapeHtml(signature)}</strong></p>
    </div>

    <p style="font-size:13px;color:#666;margin-top:24px;">Review and respond within 48 hours per 17 U.S.C. &sect; 512.</p>
  `;

  await safeSend({
    to,
    subject: `DMCA Takedown Notice — ${complainantName}`,
    html: layout({ subtitle: "DMCA Takedown Notice", bodyHtml: body }),
  });
}

// ─────────────────────────────────────────────────────────────
// 8) Credit top-up (one-time pack OR auto top-up) — to buyer
// ─────────────────────────────────────────────────────────────

export async function sendCreditTopUpEmail(params: {
  to: string;
  name?: string;
  credits: number;
  amount: number; // dollars
  auto?: boolean;
  newBalance?: number | null;
  durationDays?: number;
}): Promise<void> {
  const { to, name, credits, amount, auto, newBalance, durationDays } = params;
  const validityDays = durationDays || 30;
  const price = `$${Number(amount).toFixed(2)} USD`;
  const heading = auto ? "⚡ Auto top-up complete" : "✅ Credits added";

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">${heading}</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(name || "there")}, ${
      auto
        ? "your balance dropped below your threshold, so we automatically recharged your account."
        : "your credit top-up was successful."
    }</p>

    <div class="success">
      <strong style="font-size:14px;">${credits.toLocaleString()} credits added</strong>
      <p style="margin:4px 0 0;font-size:13px;color:#444;">charged <strong>${price}</strong></p>
    </div>

    <div style="margin: 24px 0;">
      <div class="detail-row">
        <span class="label">Credits added</span>
        <span class="value">${credits.toLocaleString()}</span>
      </div>
      ${
        typeof newBalance === "number"
          ? `<div class="detail-row">
              <span class="label">New balance</span>
              <span class="value">${newBalance.toLocaleString()} credits</span>
            </div>`
          : ""
      }
      <div class="detail-row" style="border:none;">
        <span class="label">Amount charged</span>
        <span class="value" style="font-size:18px;font-weight:600;">${price}</span>
      </div>
    </div>

    <p style="font-size:13px;color:#666;">Credits are valid for ${validityDays} days from purchase.</p>
    <p><a class="btn" href="${SITE_URL}/credits">View your credits</a></p>
  `;

  await safeSend({
    to,
    subject: auto
      ? "Auto top-up complete — KAIZORA"
      : "Your credits are ready — KAIZORA",
    html: layout({ subtitle: auto ? "Auto Top-up" : "Credits Added", bodyHtml: body }),
    from: BILLING_FROM,
  });
}

// ─────────────────────────────────────────────────────────────
// 9) Subscription activated / renewed — to subscriber
// ─────────────────────────────────────────────────────────────

export async function sendSubscriptionEmail(params: {
  to: string;
  name?: string;
  planName: string;
  credits: number;
  billingInterval: "month" | "year";
  amount?: number | null;
  renewal?: boolean;
}): Promise<void> {
  const { to, name, planName, credits, billingInterval, amount, renewal } =
    params;
  const cadence = billingInterval === "year" ? "year" : "month";
  const heading = renewal ? "🔄 Subscription renewed" : "🎉 Subscription activated";

  const body = `
    <h2 style="font-weight:400;font-size:22px;margin-bottom:8px;">${heading}</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(name || "there")}, ${
      renewal
        ? "your subscription renewed and fresh credits have been added."
        : "thanks for subscribing — your credits are ready to use."
    }</p>

    <div class="success">
      <strong style="font-size:14px;">${escapeHtml(planName)}</strong>
      <p style="margin:4px 0 0;font-size:13px;color:#444;">${credits.toLocaleString()} credits added</p>
    </div>

    <div style="margin: 24px 0;">
      <div class="detail-row">
        <span class="label">Plan</span>
        <span class="value">${escapeHtml(planName)}</span>
      </div>
      <div class="detail-row">
        <span class="label">Credits</span>
        <span class="value">${credits.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="label">Billing</span>
        <span class="value">Every ${cadence}</span>
      </div>
      ${
        typeof amount === "number"
          ? `<div class="detail-row" style="border:none;">
              <span class="label">Amount</span>
              <span class="value" style="font-size:18px;font-weight:600;">$${amount.toFixed(2)}/${cadence}</span>
            </div>`
          : ""
      }
    </div>

    <p style="font-size:13px;color:#666;">Your subscription credits refresh monthly. Annual plans only change billing frequency.</p>
    <p><a class="btn" href="${SITE_URL}/credits">Manage subscription</a></p>
  `;

  await safeSend({
    to,
    subject: renewal
      ? "Your KAIZORA subscription renewed"
      : "Welcome — your KAIZORA subscription is active",
    html: layout({
      subtitle: renewal ? "Subscription Renewed" : "Subscription Activated",
      bodyHtml: body,
    }),
    from: BILLING_FROM,
  });
}

// ─────────────────────────────────────────────────────────────
// 10) Subscription cancelled — to subscriber
// ─────────────────────────────────────────────────────────────

export async function sendSubscriptionCancelledEmail(params: {
  to: string;
  name?: string;
  planName: string;
  immediate: boolean;
  accessUntil?: string | null;
}): Promise<void> {
  const { to, name, planName, immediate, accessUntil } = params;
  const until = accessUntil
    ? new Date(accessUntil).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Subscription cancelled</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(name || "there")}, your <strong>${escapeHtml(planName)}</strong> subscription has been cancelled.</p>

    <div class="info">
      ${
        immediate
          ? `<p style="margin:0;font-size:14px;">Your subscription ended <strong>immediately</strong> and will not renew. Any remaining credits stay valid until their expiry.</p>`
          : `<p style="margin:0;font-size:14px;">Your subscription will not renew. You keep full access${
              until ? ` until <strong>${until}</strong>` : " until the end of your billing period"
            }.</p>`
      }
    </div>

    <p style="font-size:14px;color:#666;margin-top:24px;">Changed your mind? You can resubscribe anytime.</p>
    <p><a class="btn" href="${SITE_URL}/pricing">View plans</a></p>
  `;

  await safeSend({
    to,
    subject: "Your KAIZORA subscription was cancelled",
    html: layout({ subtitle: "Subscription Cancelled", bodyHtml: body }),
    from: BILLING_FROM,
  });
}

// ─────────────────────────────────────────────────────────────
// 11) Subscription payment failed — to subscriber
// ─────────────────────────────────────────────────────────────

export async function sendPaymentFailedEmail(params: {
  to: string;
  name?: string;
  planName: string;
}): Promise<void> {
  const { to, name, planName } = params;

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">Payment failed</h2>
    <p style="color:#666;font-size:14px;">Hi ${escapeHtml(name || "there")}, we couldn't process the payment for your <strong>${escapeHtml(planName)}</strong> subscription.</p>

    <div class="alert">
      <p style="margin:0;font-size:14px;">Please update your payment method to keep your credits and avoid losing access. We'll retry the charge automatically.</p>
    </div>

    <p style="font-size:14px;color:#666;margin-top:24px;">Update your card to keep your subscription active.</p>
    <p><a class="btn" href="${SITE_URL}/credits">Update payment method</a></p>
  `;

  await safeSend({
    to,
    subject: "Action needed: your KAIZORA payment failed",
    html: layout({ subtitle: "Payment Failed", bodyHtml: body }),
    from: BILLING_FROM,
  });
}

// ─────────────────────────────────────────────────────────────
// Agency Library access granted
// ─────────────────────────────────────────────────────────────

/** One shape for every campaign moment that needs someone to act. */
export async function sendCampaignEmail(params: {
  to: string;
  subject: string;
  heading: string;
  body: string;
  actionLabel: string;
  actionUrl: string;
}): Promise<void> {
  const paragraphs = params.body
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="color:#444;font-size:14px;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">${escapeHtml(params.heading)}</h2>
    ${paragraphs}
    <a class="btn" href="${escapeHtml(params.actionUrl)}">${escapeHtml(params.actionLabel)}</a>
  `;

  await safeSend({
    to: params.to,
    subject: params.subject,
    html: layout({ subtitle: "Campaigns", bodyHtml: body }),
    logLabel: `campaign: ${params.subject}`,
  });
}

export async function sendAgencyAccessGrantedEmail(params: {
  to: string;
  organizationName: string | null;
}): Promise<void> {
  const { to, organizationName } = params;
  const greeting = organizationName ? `${escapeHtml(organizationName)}'s` : "Your";

  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">${greeting} Enterprise workspace is ready</h2>
    <p style="color:#666;font-size:14px;">Your KAIZORA account now has the Enterprise workspace. Sign in with this email address and open Enterprise from the side panel.</p>

    <div class="info">
      <p style="margin:0 0 8px;font-size:14px;"><strong>1. Import your files.</strong> Upload folders or zip archives, or connect Google Drive, Dropbox or S3.</p>
      <p style="margin:0 0 8px;font-size:14px;"><strong>2. The agents get to work.</strong> Every file is tagged, checked for usage-rights risks, scored out of 100 and audited around the clock.</p>
      <p style="margin:0;font-size:14px;"><strong>3. You decide what's public.</strong> List the best on the marketplace, or turn on Private Vault and share files with clients through private links instead.</p>
    </div>

    <a class="btn" href="${SITE_URL}/agency">Open your Enterprise workspace</a>
    <p style="font-size:13px;color:#666;margin-top:24px;">Nothing is listed on the marketplace until you turn auto-list on or list a file yourself.</p>
  `;

  await safeSend({
    to,
    subject: "Your KAIZORA Enterprise workspace is ready",
    html: layout({ subtitle: "Enterprise", bodyHtml: body }),
  });
}

/** An invite to join an Enterprise workspace. The link carries a one-time token; the address must match. */
export async function sendWorkspaceInviteEmail(params: {
  to: string;
  organizationName: string | null;
  invitedBy: string | null;
  roleLabel: string;
  acceptUrl: string;
  expiresDays: number;
}): Promise<void> {
  const { to, organizationName, invitedBy, roleLabel, acceptUrl, expiresDays } = params;
  const org = escapeHtml(organizationName || "an Enterprise workspace");
  const body = `
    <h2 style="font-weight:400;font-size:20px;margin-bottom:8px;">You're invited to ${org} on KAIZORA</h2>
    <p style="color:#666;font-size:14px;">${invitedBy ? `${escapeHtml(invitedBy)} invited you` : "You've been invited"} to join as <strong>${escapeHtml(roleLabel)}</strong>.</p>
    <a class="btn" href="${acceptUrl}">Accept the invite</a>
    <p style="font-size:13px;color:#666;margin-top:24px;">Sign in, or create your KAIZORA account, with this email address (${escapeHtml(to)}). The invite works for ${expiresDays} days. If you weren't expecting it, you can ignore this email.</p>
  `;
  await safeSend({
    to,
    subject: `You're invited to ${organizationName || "an Enterprise workspace"} on KAIZORA`,
    html: layout({ subtitle: "Enterprise", bodyHtml: body }),
  });
}
