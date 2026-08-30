import { supabaseAdmin } from "@/lib/supabaseServer";
import { generateLicenseCertificate } from "@/lib/generateCertificate";
import { getLicenseRule } from "@/lib/licenses";
import { transferToSeller } from "@/lib/transferToSeller";
import { createNotification } from "@/lib/notifications";
import {
  buildTransactionRoyaltySnapshot,
  validateAssetLicenseChange,
  type AssetLineageRecord,
  type LicenseTypeRecord,
} from "@/lib/licenseEnforcement";
import { getRoyaltyPercent } from "@/app/api/admin/royalty/route";
import {
  sendBuyerPurchaseInvoiceEmail,
  sendKaizoraMarketplaceInvoiceEmail,
  sendNewSaleEmail,
  sendSellerSaleInvoiceEmail,
} from "@/lib/email";

function allocateProportionalTotal(weights: number[], total: number) {
  if (weights.length === 0) return [];
  if (total <= 0) return weights.map(() => 0);

  const weightTotal = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (weightTotal <= 0) return weights.map(() => 0);

  const rawShares = weights.map((weight) => (Math.max(0, weight) * total) / weightTotal);
  const baseShares = rawShares.map((share) => Math.floor(share));
  let remainder = total - baseShares.reduce((sum, share) => sum + share, 0);

  const rankedIndexes = rawShares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction);

  for (const { index } of rankedIndexes) {
    if (remainder <= 0) break;
    baseShares[index] += 1;
    remainder -= 1;
  }

  return baseShares;
}

function generateLicenseNumber(txn: {
  id: string;
  asset_id?: string | null;
  buyer_id?: string | null;
}) {
  const txPart = (txn.id || "").replace(/-/g, "").slice(0, 8).toUpperCase();
  const assetPart = (txn.asset_id || "")
    .replace(/-/g, "")
    .slice(0, 4)
    .toUpperCase();
  const buyerPart = (txn.buyer_id || "")
    .replace(/-/g, "")
    .slice(0, 4)
    .toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase();

  return `KZR-${txPart}-${assetPart}${buyerPart}-${timePart}`;
}

async function loadTransactionsForPaymentIntent(paymentIntentId: string) {
  const { data: txns } = await supabaseAdmin
    .from("transactions")
    .select("*")
    .eq("stripe_payment_intent_id", paymentIntentId);

  return txns || [];
}

async function getCommercialLicenseTypeId() {
  const { data } = await supabaseAdmin
    .from("license_types")
    .select("id, slug, preserves_upstream_royalty")
    .eq("slug", "commercial")
    .maybeSingle();

  return data?.id || null;
}

async function loadSellerInvoiceBreakdown(transactionId: string) {
  const { data: payoutRow } = await supabaseAdmin
    .from("seller_payouts")
    .select(
      "gross_amount_cents, platform_fee_cents, royalty_cents, seller_payout_cents",
    )
    .eq("transaction_id", transactionId)
    .maybeSingle();

  if (!payoutRow) return null;

  const grossAmountCents = payoutRow.gross_amount_cents || 0;
  const platformFeeCents = payoutRow.platform_fee_cents || 0;
  const royaltyCents = payoutRow.royalty_cents || 0;
  const payoutCents = payoutRow.seller_payout_cents || 0;
  const stripeFeeCents = Math.max(
    0,
    grossAmountCents - platformFeeCents - royaltyCents - payoutCents,
  );
  const netAfterStripeCents = Math.max(0, grossAmountCents - stripeFeeCents);
  const netAfterRoyaltyCents = Math.max(0, netAfterStripeCents - royaltyCents);

  return {
    grossAmountCents,
    stripeFeeCents,
    netAfterStripeCents,
    royaltyCents,
    netAfterRoyaltyCents,
    platformFeeCents,
    payoutCents,
  };
}

async function sendSellerSaleEmail(params: {
  sellerId: string;
  buyerId: string;
  assetTitle: string;
  priceCents: number;
  licenseTypeId?: string | null;
}) {
  const { sellerId, buyerId, assetTitle, priceCents, licenseTypeId } = params;

  try {
    const [{ data: sellerAuth }, { data: sellerProfile }, { data: buyerProfile }] =
      await Promise.all([
        supabaseAdmin.auth.admin.getUserById(sellerId),
        supabaseAdmin
          .from("profiles")
          .select("display_name")
          .eq("id", sellerId)
          .maybeSingle(),
        supabaseAdmin
          .from("profiles")
          .select("display_name")
          .eq("id", buyerId)
          .maybeSingle(),
      ]);

    const sellerEmail = sellerAuth?.user?.email;
    if (!sellerEmail) return;

    let licenseTypeName = "License";
    if (licenseTypeId) {
      const { data: licenseType } = await supabaseAdmin
        .from("license_types")
        .select("name")
        .eq("id", licenseTypeId)
        .maybeSingle();
      if (licenseType?.name) {
        licenseTypeName = licenseType.name;
      }
    }

    await sendNewSaleEmail({
      to: sellerEmail,
      sellerName: sellerProfile?.display_name || "",
      assetTitle,
      buyerName: buyerProfile?.display_name || "A KAIZORA user",
      priceCents,
      licenseType: licenseTypeName,
    });
  } catch (error) {
    console.error("Seller sale email failed:", error);
  }
}

export async function paySellersForAssetPurchase(
  paymentIntentId: string,
  sourceTransactionId?: string | null,
  transferGroup?: string | null,
  stripeProcessingFeeCents?: number | null,
) {
  const txns = await loadTransactionsForPaymentIntent(paymentIntentId);
  const eligible = txns.filter((txn) => txn.status === "paid");
  console.log("[marketplace payout] paySellersForAssetPurchase.start", {
    paymentIntentId,
    sourceTransactionId,
    transferGroup,
    stripeProcessingFeeCents,
    transactionCount: txns.length,
    eligibleCount: eligible.length,
    eligibleTransactionIds: eligible.map((txn) => txn.id),
  });
  if (eligible.length === 0) {
    console.log("[marketplace payout] paySellersForAssetPurchase.no_eligible_transactions", {
      paymentIntentId,
      transactionIds: txns.map((txn) => txn.id),
    });
    return { paidOut: 0, skipped: true };
  }

  const transactionIds = eligible.map((txn) => txn.id);
  const { data: payoutRows } = transactionIds.length
    ? await supabaseAdmin
        .from("seller_payouts")
        .select("transaction_id, status")
        .in("transaction_id", transactionIds)
    : { data: [] };

  const payoutStatusByTransactionId = new Map(
    (payoutRows || []).map((row) => [row.transaction_id, row.status]),
  );

  const bySeller = new Map<string, any[]>();
  for (const txn of eligible) {
    if (!txn.creator_id) {
      console.warn("[marketplace payout] paySellersForAssetPurchase.missing_creator_id", {
        paymentIntentId,
        transactionId: txn.id,
        assetId: txn.asset_id,
      });
      continue;
    }
    if (!bySeller.has(txn.creator_id)) bySeller.set(txn.creator_id, []);
    bySeller.get(txn.creator_id)!.push(txn);
  }

  const sellerIds = [...bySeller.keys()];
  const sellerTotals = sellerIds.map((sellerId) =>
    (bySeller.get(sellerId) || []).reduce(
      (sum, txn) => sum + (txn.amount_cents || 0),
      0,
    ),
  );
  const hasActualStripeFee =
    typeof stripeProcessingFeeCents === "number" &&
    Number.isFinite(stripeProcessingFeeCents);
  const sellerFeeShares = hasActualStripeFee
    ? allocateProportionalTotal(
        sellerTotals,
        Math.max(0, stripeProcessingFeeCents || 0),
      )
    : [];

  let paidOut = 0;

  for (const [sellerIndex, sellerId] of sellerIds.entries()) {
    const sellerTxns = bySeller.get(sellerId) || [];
    console.log("[marketplace payout] paySellersForAssetPurchase.seller_group", {
      paymentIntentId,
      sellerId,
      transactionIds: sellerTxns.map((txn) => txn.id),
      amountCents: sellerTxns.reduce((sum, txn) => sum + (txn.amount_cents || 0), 0),
      stripeProcessingFeeShareCents: sellerFeeShares[sellerIndex] || 0,
    });
    if (
      sellerTxns.length > 0 &&
      sellerTxns.every((txn) => payoutStatusByTransactionId.get(txn.id) === "paid")
    ) {
      console.log("[marketplace payout] paySellersForAssetPurchase.already_paid", {
        paymentIntentId,
        sellerId,
        transactionIds: sellerTxns.map((txn) => txn.id),
      });
      continue;
    }

    const amount = sellerTxns.reduce((sum, txn) => sum + (txn.amount_cents || 0), 0);
    try {
      const transferResult = await transferToSeller({
        seller_id: sellerId,
        amount_cents: amount,
        asset_id: sellerTxns[0]?.asset_id,
        source_transaction_id: sourceTransactionId,
        transfer_group: transferGroup,
        stripe_processing_fee_cents: hasActualStripeFee
          ? (sellerFeeShares[sellerIndex] || 0)
          : undefined,
        items: sellerTxns.map((txn) => ({
          transaction_id: txn.id,
          asset_id: txn.asset_id,
          price_cents: txn.amount_cents,
        })),
      });
      if (!transferResult.success) {
        console.error(
          "❌ transferToSeller did not create a transfer for",
          sellerId,
          transferResult.error || "Unknown payout error",
        );
        continue;
      }
      console.log("[marketplace payout] paySellersForAssetPurchase.transfer_created", {
        paymentIntentId,
        sellerId,
        transactionIds: sellerTxns.map((txn) => txn.id),
        transferId: transferResult.transfer_id || null,
        amountTransferred: transferResult.amount_transferred || null,
      });
      paidOut += 1;
    } catch (error) {
      console.error("❌ transferToSeller failed for", sellerId, error);
    }
  }

  console.log("[marketplace payout] paySellersForAssetPurchase.complete", {
    paymentIntentId,
    paidOut,
    sellerCount: sellerIds.length,
  });
  return { paidOut, skipped: false };
}

/**
 * Fulfills a marketplace asset purchase server-side.
 *
 * Triggered by the Stripe `payment_intent.succeeded` webhook so fulfillment no
 * longer depends on the buyer's browser staying open. Idempotent — only
 * `pending` transactions are processed, and each is flipped to `paid` once
 * done, so Stripe webhook retries are safe.
 *
 * Money-critical steps (ownership, license, seller payout + royalty) always
 * run. Certificate + email are best-effort — a failure there is logged but
 * never blocks the purchase.
 */
export async function fulfillAssetPurchase(
  paymentIntentId: string,
  origin: string,
  sourceTransactionId?: string | null,
  options?: {
    skipSellerPayout?: boolean;
    transferGroup?: string | null;
    stripeProcessingFeeCents?: number | null;
  },
): Promise<{ fulfilled: number; skipped: boolean }> {
  const txns = await loadTransactionsForPaymentIntent(paymentIntentId);
  const pending = txns.filter((t) => t.status === "pending");
  if (pending.length === 0) {
    if (!options?.skipSellerPayout) {
      await paySellersForAssetPurchase(
        paymentIntentId,
        sourceTransactionId,
        options?.transferGroup,
        options?.stripeProcessingFeeCents,
      );
    }
    return { fulfilled: 0, skipped: true };
  }

  const createdLicenses: any[] = [];
  const invoiceJobs: Array<{
    transactionId: string;
    buyerId: string;
    sellerId: string | null;
    assetTitle: string;
    priceCents: number;
    licenseTypeName: string;
    purchaseDate: string;
    licenseNumber: string;
  }> = [];
  const royaltyPercent = await getRoyaltyPercent();
  const commercialLicenseTypeId = await getCommercialLicenseTypeId();

  for (const txn of pending) {
    if (!txn.asset_id) {
      console.error("⚠️ transaction missing asset_id, skipping:", txn.id);
      continue;
    }

    // 1. Ownership — idempotent upsert on (buyer_id, asset_id).
    await supabaseAdmin.from("purchased_assets").upsert(
      {
        buyer_id: txn.buyer_id,
        seller_id: txn.creator_id || null,
        asset_id: txn.asset_id,
        listing_id: txn.listing_id || null,
        purchase_price: txn.amount_cents,
        purchased_at: new Date().toISOString(),
      },
      { onConflict: "buyer_id,asset_id", ignoreDuplicates: true },
    );

    const { data: assetLineage } = await supabaseAdmin
      .from("assets")
      .select(
        "id, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required, title, content_type",
      )
      .eq("id", txn.asset_id)
      .maybeSingle();

    if (!assetLineage) {
      console.error("⚠️ missing asset lineage for transaction:", txn.id);
      continue;
    }

    let invoiceLicenseNumber = generateLicenseNumber(txn);
    let invoicePurchaseDate = new Date().toISOString();
    let invoiceLicenseTypeName = "License pending";
    let resolvedLicenseTypeId = txn.license_type_id;
    let resolvedLicenseType:
      | (LicenseTypeRecord & { description?: string | null })
      | null = null;

    if (resolvedLicenseTypeId) {
      const { data: licenseType } = await supabaseAdmin
        .from("license_types")
        .select("id, slug, name, description, preserves_upstream_royalty")
        .eq("id", resolvedLicenseTypeId)
        .maybeSingle();
      resolvedLicenseType =
        (licenseType as LicenseTypeRecord & { description?: string | null }) || null;
    }

    const validation = validateAssetLicenseChange({
      asset: assetLineage as AssetLineageRecord,
      requestedLicense: resolvedLicenseType,
    });

    if (!validation.allowed) {
      if (!commercialLicenseTypeId) {
        throw new Error(
          "Commercial-derived purchase could not be repaired because the Commercial license type is missing.",
        );
      }

      const { data: fallbackLicenseType } = await supabaseAdmin
        .from("license_types")
        .select("id, slug, name, description, preserves_upstream_royalty")
        .eq("id", commercialLicenseTypeId)
        .maybeSingle();

      if (!fallbackLicenseType) {
        throw new Error(
          "Commercial-derived purchase could not be repaired because the Commercial license type is unavailable.",
        );
      }

      resolvedLicenseTypeId = fallbackLicenseType.id;
      resolvedLicenseType = fallbackLicenseType as LicenseTypeRecord & {
        description?: string | null;
      };

      await supabaseAdmin
        .from("transactions")
        .update({
          license_type_id: resolvedLicenseTypeId,
          ...buildTransactionRoyaltySnapshot({
            asset: assetLineage as AssetLineageRecord,
            royaltyPercent,
          }),
        })
        .eq("id", txn.id);
    }

    if (resolvedLicenseTypeId) {
      const { data: licenseType } = await supabaseAdmin
        .from("license_types")
        .select("name")
        .eq("id", resolvedLicenseTypeId)
        .maybeSingle();
      if (licenseType?.name) {
        invoiceLicenseTypeName = licenseType.name;
      }
    }

    // 2. License — insert only if not already recorded (idempotency).
    if (resolvedLicenseTypeId) {
      const { data: existing } = await supabaseAdmin
        .from("purchased_licenses")
        .select("id")
        .eq("buyer_id", txn.buyer_id)
        .eq("asset_id", txn.asset_id)
        .eq("license_type_id", resolvedLicenseTypeId)
        .maybeSingle();

      if (!existing) {
        const { data: lic, error: licErr } = await supabaseAdmin
          .from("purchased_licenses")
          .insert({
            license_number: invoiceLicenseNumber,
            buyer_id: txn.buyer_id,
            asset_id: txn.asset_id,
            seller_id: txn.creator_id || null,
            license_type_id: resolvedLicenseTypeId,
            purchase_price: txn.amount_cents,
            purchased_at: new Date().toISOString(),
          })
          .select(
            "*, license_type:license_types(*), asset:assets(title, content_type)",
          )
          .single();
        if (licErr) console.error("❌ purchased_licenses insert:", licErr);
        if (lic) {
          invoiceLicenseNumber = lic.license_number || invoiceLicenseNumber;
          invoicePurchaseDate = lic.purchased_at || invoicePurchaseDate;
          invoiceLicenseTypeName =
            lic.license_type?.name || invoiceLicenseTypeName;
          createdLicenses.push({
            ...lic,
            buyer_id: txn.buyer_id,
            transaction_id: txn.id,
          });
        }
      }
    }

    // 3. Mark the transaction paid.
    await supabaseAdmin
      .from("transactions")
      .update({
        status: "paid",
        ...buildTransactionRoyaltySnapshot({
          asset: assetLineage as AssetLineageRecord,
          royaltyPercent,
        }),
      })
      .eq("id", txn.id);

    // 4. In-app notifications — buyer + seller.
    const { data: assetRow } = await supabaseAdmin
      .from("assets")
      .select("title")
      .eq("id", txn.asset_id)
      .single();
    const assetTitle = assetRow?.title || assetLineage.title || "an asset";

    createNotification({
      user_id: txn.buyer_id,
      type: "purchase_confirmed",
      title: "Purchase confirmed",
      body: `You purchased "${assetTitle}"`,
      link: "/my-assets",
      metadata: { asset_id: txn.asset_id, price_cents: txn.amount_cents },
    });

    if (txn.creator_id) {
      createNotification({
        user_id: txn.creator_id,
        type: "new_sale",
        title: "🎉 New sale!",
        body: `Someone bought "${assetTitle}"`,
        link: "/creator/earnings",
        metadata: { asset_id: txn.asset_id, price_cents: txn.amount_cents },
      });

      sendSellerSaleEmail({
        sellerId: txn.creator_id,
        buyerId: txn.buyer_id,
        assetTitle,
        priceCents: txn.amount_cents || 0,
        licenseTypeId: txn.license_type_id,
      }).catch(() => {});
    }

    invoiceJobs.push({
      transactionId: txn.id,
      buyerId: txn.buyer_id,
      sellerId: txn.creator_id || null,
      assetTitle,
      priceCents: txn.amount_cents || 0,
      licenseTypeName: invoiceLicenseTypeName,
      purchaseDate: invoicePurchaseDate,
      licenseNumber: invoiceLicenseNumber,
    });
  }

  if (!options?.skipSellerPayout) {
    await paySellersForAssetPurchase(
      paymentIntentId,
      sourceTransactionId,
      options?.transferGroup,
      options?.stripeProcessingFeeCents,
    );
  }

  const invoiceSentTransactionIds = new Set<string>();

  // 5. Certificate + confirmation email — best-effort, never blocks the sale.
  for (const lic of createdLicenses) {
    try {
      const licRule = getLicenseRule(lic.license_type?.slug);
      const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(
        lic.buyer_id,
      );
      const buyerEmail = authUser?.user?.email || "";

      const pdf = await generateLicenseCertificate({
        license_number: lic.license_number,
        asset_title: lic.asset?.title,
        asset_type: lic.asset?.content_type,
        license_type_name: licRule?.name || lic.license_type?.name,
        license_type_description:
          lic.license_type?.description,
        buyer_email: buyerEmail,
        purchase_date: lic.purchased_at,
        purchase_price: lic.purchase_price,
        allows_commercial_use: licRule ? licRule.slug !== "personal" : false,
        can_modify: !!licRule?.canRemix,
        can_resell: !!licRule?.canResell,
      });

      const arrayBuffer = pdf.output("arraybuffer");
      const pdfBuffer = Buffer.from(arrayBuffer);
      const fileName = `${lic.license_number}.pdf`;

      const { error: uploadErr } = await supabaseAdmin.storage
        .from("certificates")
        .upload(fileName, pdfBuffer, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (!uploadErr) {
        const { data: urlData } = supabaseAdmin.storage
          .from("certificates")
          .getPublicUrl(fileName);
        await supabaseAdmin
          .from("purchased_licenses")
          .update({
            certificate_url: urlData.publicUrl,
            certificate_generated_at: new Date().toISOString(),
          })
          .eq("id", lic.id);
      }

      const pdfBase64 = Buffer.from(arrayBuffer).toString("base64");
      const [{ data: sellerAuth }, { data: sellerProfile }, { data: buyerProfile }] =
        await Promise.all([
          lic.seller_id
            ? supabaseAdmin.auth.admin.getUserById(lic.seller_id)
            : Promise.resolve({ data: { user: null } } as any),
          lic.seller_id
            ? supabaseAdmin
                .from("profiles")
                .select("display_name")
                .eq("id", lic.seller_id)
                .maybeSingle()
            : Promise.resolve({ data: null } as any),
          supabaseAdmin
            .from("profiles")
            .select("display_name")
            .eq("id", lic.buyer_id)
            .maybeSingle(),
        ]);

      const sellerEmail = sellerAuth?.user?.email || "";
      const sellerName = sellerProfile?.display_name || "A KAIZORA creator";
      const buyerName = buyerProfile?.display_name || buyerEmail.split("@")[0] || "there";
      const assetTitle = lic.asset?.title || "KAIZORA asset";
      const licenseType = lic.license_type?.name || "License";
      const transactionId = lic.transaction_id || null;
      const payoutBreakdown = transactionId
        ? await loadSellerInvoiceBreakdown(transactionId)
        : null;

      console.log("[invoice] dispatch starting", {
        licenseNumber: lic.license_number,
        assetTitle,
        purchaseDate: lic.purchased_at,
        buyerName,
        buyerEmail: buyerEmail || null,
        sellerName,
        sellerEmail: sellerEmail || null,
        kaizoraRecipient:
          process.env.KAIZORA_FINANCE_EMAIL ||
          process.env.BILLING_FROM_EMAIL ||
          process.env.SMTP_USER ||
          null,
        billingFromEmail: process.env.BILLING_FROM_EMAIL || null,
        smtpUser: process.env.SMTP_USER || null,
      });

      if (buyerEmail) {
        await sendBuyerPurchaseInvoiceEmail({
          to: buyerEmail,
          buyerName,
          assetTitle,
          sellerName,
          priceCents: lic.purchase_price,
          licenseType,
          licenseNumber: lic.license_number,
          purchaseDate: lic.purchased_at,
          certificatePdfBase64: pdfBase64,
        });
      } else {
        console.warn("[invoice] buyer invoice skipped — missing buyer email", {
          licenseNumber: lic.license_number,
          assetTitle,
          buyerId: lic.buyer_id,
        });
      }

      if (sellerEmail) {
        await sendSellerSaleInvoiceEmail({
          to: sellerEmail,
          sellerName,
          buyerName,
          assetTitle,
          priceCents: lic.purchase_price,
          licenseType,
          licenseNumber: lic.license_number,
          purchaseDate: lic.purchased_at,
          payoutBreakdown: payoutBreakdown || undefined,
        });
      } else {
        console.warn("[invoice] seller invoice skipped — missing seller email", {
          licenseNumber: lic.license_number,
          assetTitle,
          sellerId: lic.seller_id || null,
        });
      }

      await sendKaizoraMarketplaceInvoiceEmail({
        assetTitle,
        buyerName,
        buyerEmail,
        sellerName,
        sellerEmail,
        priceCents: lic.purchase_price,
        licenseType,
        licenseNumber: lic.license_number,
        purchaseDate: lic.purchased_at,
      });

      if (transactionId) {
        invoiceSentTransactionIds.add(transactionId);
      }

      console.log("[invoice] dispatch completed", {
        licenseNumber: lic.license_number,
        assetTitle,
        buyerEmail: buyerEmail || null,
        sellerEmail: sellerEmail || null,
      });
    } catch (e) {
      console.error("Certificate/email step failed (non-blocking):", e);
    }
  }

  // 6. Fallback invoices — if a transaction was paid but no purchased_licenses
  // row was created, still send invoice copies from the transaction data.
  for (const job of invoiceJobs) {
    if (invoiceSentTransactionIds.has(job.transactionId)) continue;

    try {
      const [{ data: buyerAuth }, { data: sellerAuth }, { data: buyerProfile }, { data: sellerProfile }] =
        await Promise.all([
          supabaseAdmin.auth.admin.getUserById(job.buyerId),
          job.sellerId
            ? supabaseAdmin.auth.admin.getUserById(job.sellerId)
            : Promise.resolve({ data: { user: null } } as any),
          supabaseAdmin
            .from("profiles")
            .select("display_name")
            .eq("id", job.buyerId)
            .maybeSingle(),
          job.sellerId
            ? supabaseAdmin
                .from("profiles")
                .select("display_name")
                .eq("id", job.sellerId)
                .maybeSingle()
            : Promise.resolve({ data: null } as any),
        ]);

      const buyerEmail = buyerAuth?.user?.email || "";
      const sellerEmail = sellerAuth?.user?.email || "";
      const buyerName = buyerProfile?.display_name || buyerEmail.split("@")[0] || "there";
      const sellerName = sellerProfile?.display_name || "A KAIZORA creator";
      const payoutBreakdown = await loadSellerInvoiceBreakdown(job.transactionId);

      console.warn("[invoice] fallback dispatch triggered", {
        transactionId: job.transactionId,
        licenseNumber: job.licenseNumber,
        assetTitle: job.assetTitle,
        buyerEmail: buyerEmail || null,
        sellerEmail: sellerEmail || null,
        reason: "No purchased_licenses row created for paid transaction",
      });

      if (buyerEmail) {
        await sendBuyerPurchaseInvoiceEmail({
          to: buyerEmail,
          buyerName,
          assetTitle: job.assetTitle,
          sellerName,
          priceCents: job.priceCents,
          licenseType: job.licenseTypeName,
          licenseNumber: job.licenseNumber,
          purchaseDate: job.purchaseDate,
        });
      }

      if (sellerEmail) {
        await sendSellerSaleInvoiceEmail({
          to: sellerEmail,
          sellerName,
          buyerName,
          assetTitle: job.assetTitle,
          priceCents: job.priceCents,
          licenseType: job.licenseTypeName,
          licenseNumber: job.licenseNumber,
          purchaseDate: job.purchaseDate,
          payoutBreakdown: payoutBreakdown || undefined,
        });
      }

      await sendKaizoraMarketplaceInvoiceEmail({
        assetTitle: job.assetTitle,
        buyerName,
        buyerEmail,
        sellerName,
        sellerEmail,
        priceCents: job.priceCents,
        licenseType: job.licenseTypeName,
        licenseNumber: job.licenseNumber,
        purchaseDate: job.purchaseDate,
      });
    } catch (error) {
      console.error("[invoice] fallback dispatch failed", {
        transactionId: job.transactionId,
        error,
      });
    }
  }

  return { fulfilled: pending.length, skipped: false };
}
