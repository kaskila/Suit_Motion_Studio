/**
 * Cloudflare R2 through its S3 API. The bucket is private: files are read
 * through signed links that expire (docs/decisions/0012).
 */
import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ProviderError } from './errors';
import { downloadBytes, kindForStatus, type FetchFn } from './http';
import type { FileStore, StoredFile } from './types';

export type R2Options = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Used to download provider outputs. */
  fetch?: FetchFn;
};

export class R2FileStore implements FileStore {
  private readonly s3: S3Client;

  constructor(private readonly opts: R2Options) {
    this.s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${opts.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    });
  }

  async put(key: string, body: Uint8Array, mime: string): Promise<StoredFile> {
    await this.run(
      () =>
        this.s3.send(
          new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, Body: body, ContentType: mime }),
        ),
      `put ${key}`,
    );
    return { key, bytes: body.byteLength, mime };
  }

  async putFromUrl(key: string, url: string, mimeHint?: string): Promise<StoredFile> {
    const { bytes, mime } = await downloadBytes(url, { provider: 'download', fetch: this.opts.fetch });
    return this.put(key, bytes, pickMime(mime, mimeHint, key));
  }

  async get(key: string): Promise<Uint8Array> {
    const res = await this.run(
      () => this.s3.send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: key })),
      `get ${key}`,
    );
    if (!res.Body) throw new ProviderError('r2', 'bad_response', `get ${key}: empty body`);
    return res.Body.transformToByteArray();
  }

  signedUrl(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  }

  signedUploadUrl(key: string, mime: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.s3,
      new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, ContentType: mime }),
      // Sign the type too, so the upload must send the same Content-Type.
      { expiresIn: ttlSeconds, signableHeaders: new Set(['content-type']) },
    );
  }

  async delete(key: string): Promise<void> {
    await this.run(
      () => this.s3.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key })),
      `delete ${key}`,
    );
  }

  private async run<T>(fn: () => Promise<T>, what: string): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof NoSuchKey) throw new ProviderError('r2', 'invalid_request', `${what}: no such file`);
      if (e instanceof S3ServiceException) {
        const status = e.$metadata.httpStatusCode ?? 500;
        throw new ProviderError('r2', kindForStatus(status), `${what}: ${e.name}`, { status });
      }
      throw new ProviderError('r2', 'network', `${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
};

export function mimeForKey(key: string): string | undefined {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext];
}

function pickMime(served: string | null, hint: string | undefined, key: string): string {
  const clean = served?.split(';')[0]?.trim();
  if (clean && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') return clean;
  return hint ?? mimeForKey(key) ?? 'application/octet-stream';
}
