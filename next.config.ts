import type { NextConfig } from 'next'

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  output: 'standalone',
  async redirects() {
    return [{ source: '/workflow-preview.html', destination: '/app/workflows', permanent: false }]
  },
  // Keeps Next from writing its own AGENTS.md into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
}
export default config
