import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { CONNECTOR_PUBLIC_COLUMNS } from "@/lib/agency/connectors";
import { dropboxConfigured } from "@/lib/agency/connectors/dropbox";
import { googleDriveConfigured } from "@/lib/agency/connectors/googleDrive";
import { verifyS3Access } from "@/lib/agency/connectors/s3";
import { encryptJson } from "@/lib/agency/secrets";

/** GET /api/agency/connectors — this account's storage connections (never their credentials). */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const { data } = await supabaseAdmin
    .from("library_connectors")
    .select(CONNECTOR_PUBLIC_COLUMNS)
    .eq("owner_id", auth.userId)
    .neq("status", "revoked")
    .order("created_at", { ascending: false });

  return NextResponse.json({
    connectors: data ?? [],
    available: { google_drive: googleDriveConfigured(), dropbox: dropboxConfigured(), s3: true },
  });
}

/**
 * POST /api/agency/connectors — connect an S3 (or S3-compatible) bucket.
 * The keys are checked with a real list call before anything is saved.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const bucket = String(body.bucket ?? "").trim();
  const region = String(body.region ?? "").trim() || "us-east-1";
  const endpoint = String(body.endpoint ?? "").trim() || null;
  const accessKeyId = String(body.access_key_id ?? "").trim();
  const secretAccessKey = String(body.secret_access_key ?? "").trim();

  if (!bucket || !accessKeyId || !secretAccessKey) {
    return NextResponse.json({ error: "Bucket, access key ID and secret are required." }, { status: 400 });
  }
  if (endpoint && !/^https:\/\//i.test(endpoint)) {
    return NextResponse.json({ error: "A custom endpoint must be an https:// URL." }, { status: 400 });
  }

  const credentials = { accessKeyId, secretAccessKey };
  const config = { bucket, region, endpoint };
  try {
    await verifyS3Access(credentials, config);
  } catch (error) {
    return NextResponse.json(
      { error: `Couldn't list that bucket with those keys: ${(error as Error).message}` },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("library_connectors")
    .insert({
      owner_id: auth.userId,
      provider: "s3",
      label: bucket,
      credentials_encrypted: encryptJson(credentials),
      config,
    })
    .select(CONNECTOR_PUBLIC_COLUMNS)
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ connector: data });
}

/** DELETE /api/agency/connectors?id= — disconnect and forget the credentials. */
export async function DELETE(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const id = new URL(req.url).searchParams.get("id");
  if (!isUuid(id)) return NextResponse.json({ error: "Connection not found." }, { status: 404 });

  // The row stays (imports refer to it) but the credentials are wiped.
  const { data } = await supabaseAdmin
    .from("library_connectors")
    .update({ status: "revoked", credentials_encrypted: "revoked" })
    .eq("id", id)
    .eq("owner_id", auth.userId)
    .select("id")
    .maybeSingle();
  return data ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Connection not found." }, { status: 404 });
}
