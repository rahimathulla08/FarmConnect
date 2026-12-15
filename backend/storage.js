// Signature storage. STORAGE=local (default, folder UPLOAD_DIR) or STORAGE=s3 (S3-compatible: AWS S3, Cloudflare R2, Backblaze B2).
const fs = require('fs');
const path = require('path');

const UP = process.env.VERCEL
  ? '/tmp/uploads'
  : path.resolve(process.env.UPLOAD_DIR || './uploads');

if (process.env.STORAGE === 's3') {
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const s3 = new S3Client({
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: !!process.env.S3_ENDPOINT,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
  });
  const Bucket = process.env.S3_BUCKET;
  module.exports = {
    save: async (name, buf) => {
      await s3.send(new PutObjectCommand({ Bucket, Key: name, Body: buf, ContentType: 'image/png' }));
    },
    read: async (name) => {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket, Key: name }));
        return Buffer.from(await r.Body.transformToByteArray());
      } catch {
        return null;
      }
    },
    remove: async (name) => {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket, Key: name }));
      } catch {}
    },
  };
} else {
  fs.mkdirSync(UP, { recursive: true });
  module.exports = {
    save: async (name, buf) => fs.writeFileSync(path.join(UP, path.basename(name)), buf),
    read: async (name) => {
      try {
        return fs.readFileSync(path.join(UP, path.basename(name)));
      } catch {
        return null;
      }
    },
    remove: async (name) => {
      try {
        fs.unlinkSync(path.join(UP, path.basename(name)));
      } catch {}
    },
  };
}
