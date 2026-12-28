import type { NextConfig } from 'next'

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // Keeps Next from writing its own AGENTS.md into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
}
export default config
