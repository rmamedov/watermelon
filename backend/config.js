import fs from 'node:fs';
import path from 'node:path';

function readJsonConfig(relativePath) {
  const absolutePath = path.resolve(process.cwd(), relativePath);
  return JSON.parse(fs.readFileSync(absolutePath, 'utf8'));
}

export function loadConfig(overrides = {}) {
  const gameplay = { ...readJsonConfig('config/gameplay.json'), ...(overrides.gameplay || {}) };
  const limits = { ...readJsonConfig('config/limits.json'), ...(overrides.limits || {}) };
  const balance = { ...readJsonConfig('config/balance.json'), ...(overrides.balance || {}) };
  const leaderboard = { ...readJsonConfig('config/leaderboard.json'), ...(overrides.leaderboard || {}) };
  const profile = { ...readJsonConfig('config/profile.json'), ...(overrides.profile || {}) };
  const analytics = { ...readJsonConfig('config/analytics.json'), ...(overrides.analytics || {}) };

  return { gameplay, limits, balance, leaderboard, profile, analytics };
}
