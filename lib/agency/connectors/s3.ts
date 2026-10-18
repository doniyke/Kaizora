// Amazon S3 (and S3-compatible stores such as Cloudflare R2 or MinIO, via a
// custom endpoint). Credentials are an access key pair the agency creates
// with read-only access to the bucket.

import { GetObjectCommand, ListObjectsV2Command, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import { baseNameOf, folderPathOf } from "@/lib/agency/media";
import {
  ConnectorAuthError,
  type ConnectorClient,
  type RemoteFile,
} from "@/lib/agency/connectors/types";

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string | null;
}

export function s3Client(credentials: S3Credentials, config: S3Config): S3Client {
  return new S3Client({
    region: config.region || "us-east-1",
    credentials,
    ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
  });
}

function rethrow(error: unknown): never {
  if (error instanceof S3ServiceException) {
    const status = error.$metadata?.httpStatusCode;
    if (status === 401 || status === 403 || error.name === "InvalidAccessKeyId" || error.name === "SignatureDoesNotMatch") {
      throw new ConnectorAuthError(`S3 refused the credentials: ${error.message}`);
    }
  }
  throw error;
}

export function s3Connector(credentials: S3Credentials, config: S3Config): ConnectorClient {
  const client = s3Client(credentials, config);

  return {
    async *list(sourceConfig) {
      const prefix = String(sourceConfig.prefix ?? "").replace(/^\/+/, "");
      let token: string | undefined;
      do {
        const page = await client
          .send(new ListObjectsV2Command({ Bucket: config.bucket, Prefix: prefix || undefined, ContinuationToken: token }))
          .catch(rethrow);
        for (const object of page.Contents ?? []) {
          if (!object.Key || object.Key.endsWith("/")) continue;
          const relative = prefix && object.Key.startsWith(prefix) ? object.Key.slice(prefix.length) : object.Key;
          const file: RemoteFile = {
            ref: object.Key,
            name: baseNameOf(object.Key),
            folderPath: folderPathOf(relative),
            size: object.Size ?? null,
            mimeType: null,
          };
          yield file;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    },

    async open(file) {
      const object = await client
        .send(new GetObjectCommand({ Bucket: config.bucket, Key: file.ref }))
        .catch(rethrow);
      if (!object.Body) throw new Error(`S3 returned no body for ${file.ref}`);
      return {
        stream: object.Body as Readable,
        size: object.ContentLength ?? file.size,
        mimeType: object.ContentType ?? null,
      };
    },
  };
}

/** A cheap call that proves the keys can list the bucket, before they are saved. */
export async function verifyS3Access(credentials: S3Credentials, config: S3Config): Promise<void> {
  const client = s3Client(credentials, config);
  await client
    .send(new ListObjectsV2Command({ Bucket: config.bucket, MaxKeys: 1 }))
    .catch(rethrow);
}
