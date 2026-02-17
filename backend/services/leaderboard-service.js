const METRIC_RESOLVERS = Object.freeze({
  daily_wins(user, period) {
    return user.dailyWinsByDate.get(period) || 0;
  },
  win_streak(user) {
    return user.winStreak;
  },
  total_currency(user) {
    return user.currency;
  },
});

export class LeaderboardService {
  constructor(config) {
    this.config = config;
  }

  getMetricResolver(metric) {
    return METRIC_RESOLVERS[metric] || METRIC_RESOLVERS[this.config.defaultMetric] || METRIC_RESOLVERS.daily_wins;
  }

  buildLeaderboard({ users, metric, period, getDisplayName, getShortId }) {
    const safeMetric = METRIC_RESOLVERS[metric] ? metric : this.config.defaultMetric;
    const resolver = this.getMetricResolver(safeMetric);

    const entries = [...users.values()]
      .map((user) => ({
        userId: user.userId,
        displayName: getDisplayName ? getDisplayName(user.userId) : user.userId,
        shortId: getShortId ? getShortId(user.userId) : user.userId.slice(-4),
        metricValue: resolver(user, period),
      }))
      .sort((entryA, entryB) => {
        if (entryB.metricValue !== entryA.metricValue) {
          return entryB.metricValue - entryA.metricValue;
        }

        return entryA.userId.localeCompare(entryB.userId);
      })
      .slice(0, this.config.maxEntries)
      .map((entry, index) => ({
        ...entry,
        rank: index + 1,
        period,
      }));

    return {
      metric: safeMetric,
      period,
      entries,
    };
  }
}
