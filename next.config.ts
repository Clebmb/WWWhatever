import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Next 16 blocks dev resources (HMR socket, dev fonts) for origins other than
  // the dev server's own. The Freebuff preview and most remote setups reach the
  // server on 127.0.0.1 rather than localhost, so without this the page renders
  // but never hydrates — every button silently does nothing.
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default nextConfig;
