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
    // The job forms upload photos straight to storage (0032). This limit only
    // matters for a photo sent inside the form, which Vercel caps at about 4.5 MB.
    serverActions: { bodySizeLimit: '16mb' },
  },
};

export default config;
