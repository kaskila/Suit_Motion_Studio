import type { NextConfig } from 'next';

// Settings: the scripts in package.json load the repository's root .env, shared
// with the worker (docs/decisions/0031). Hosting sets them in its dashboard.

const config: NextConfig = {
  // The shared packages are TypeScript source; Next compiles them with the app.
  transpilePackages: [
    '@sms/config',
    '@sms/db',
    '@sms/pipeline',
    '@sms/providers',
    '@sms/queue',
    '@sms/prompts',
  ],
  // Database drivers and the queue run as plain Node modules on the server.
  serverExternalPackages: ['pg', 'pg-boss', '@neondatabase/serverless', 'ws'],
  experimental: {
    // Suit photos may be up to 15 MB (UPLOAD.maxBytes). See 0031 for the Vercel limit.
    serverActions: { bodySizeLimit: '16mb' },
  },
};

export default config;
