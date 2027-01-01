#!/usr/bin/env node
// Prepares the S3-compatible storage for `E2E_STORAGE=s3`: waits for it, creates the bucket and
// applies the public-read policy that the `configure-seaweedfs` service of docker-compose.yml sets.
// Uses the backend's AWS SDK, so no `aws` CLI is required.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '..', '..', 'worklenz-backend', 'package.json'));
const { CreateBucketCommand, HeadBucketCommand, PutBucketPolicyCommand, S3Client } = require('@aws-sdk/client-s3');

const Bucket = process.env.E2E_S3_BUCKET ?? 'worklenz-e2e';
const client = new S3Client({
  endpoint: process.env.E2E_S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.E2E_S3_ACCESS_KEY_ID ?? 'worklenz',
    secretAccessKey: process.env.E2E_S3_SECRET_ACCESS_KEY ?? 'e2e-s3-secret',
  },
});

async function ensureBucket() {
  try {
    await client.send(new CreateBucketCommand({ Bucket }));
  } catch {
    await client.send(new HeadBucketCommand({ Bucket }));
  }
}

const deadline = Date.now() + 60_000;
for (;;) {
  try {
    await ensureBucket();
    break;
  } catch (error) {
    if (Date.now() > deadline) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

await client.send(
  new PutBucketPolicyCommand({
    Bucket,
    Policy: JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: `arn:aws:s3:::${Bucket}/*` }],
    }),
  }),
);
console.log(`[setup-s3] bucket ${Bucket} is ready`);
