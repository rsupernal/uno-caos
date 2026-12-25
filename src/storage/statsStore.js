const STATS_KEY = 'uno_caos_stats_v1';

const EMPTY_BUCKET = () => ({
  played: 0,
  wins: 0,
  losses: 0,
  currentStreak: 0,
  bestStreak: 0,
  tournamentWins: 0,
});

function createDefaultStats() {
  return {
    byDifficulty: {
      easy: EMPTY_BUCKET(),
      medium: EMPTY_BUCKET(),
      hard: EMPTY_BUCKET(),
      master: EMPTY_BUCKET(),
    },
    recentMatches: [],
  };
}

let memoryFallback = createDefaultStats();

export function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return createDefaultStats();
    const parsed = JSON.parse(raw);
    const base = createDefaultStats();
    if (parsed && parsed.byDifficulty) {
      for (const key of Object.keys(base.byDifficulty)) {
        if (parsed.byDifficulty[key]) {
          base.byDifficulty[key] = {
            ...EMPTY_BUCKET(),
            ...parsed.byDifficulty[key],
          };
        }
      }
    }
    if (parsed && Array.isArray(parsed.recentMatches)) {
      base.recentMatches = parsed.recentMatches.slice(0, 15);
    }
    return base;
  } catch {
    return memoryFallback;
  }
}

function saveStats(stats) {
  memoryFallback = stats;
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // fallback seguro em memória
  }
}

export function recordMatch({
  difficulty,
  botCount,
  mode,
  won,
  playerScore = 0,
  winnerName = 'Você',
  rounds = 1,
}) {
  const stats = loadStats();
  const bucketKey = stats.byDifficulty[difficulty] ? difficulty : 'medium';
  const bucket = stats.byDifficulty[bucketKey];

  bucket.played += 1;
  if (won) {
    bucket.wins += 1;
    bucket.currentStreak += 1;
    if (bucket.currentStreak > bucket.bestStreak) {
      bucket.bestStreak = bucket.currentStreak;
    }
    if (mode !== 'single') {
      bucket.tournamentWins += 1;
    }
  } else {
    bucket.losses += 1;
    bucket.currentStreak = 0;
  }

  stats.recentMatches.unshift({
    date: new Date().toISOString(),
    difficulty: bucketKey,
    botCount,
    mode,
    won,
    playerScore,
    winnerName,
    rounds,
  });
  stats.recentMatches = stats.recentMatches.slice(0, 15);

  saveStats(stats);
  return stats;
}

export function getOverallStats(stats = loadStats()) {
  let played = 0;
  let wins = 0;
  let losses = 0;
  let bestStreak = 0;
  let tournamentWins = 0;

  for (const key of Object.keys(stats.byDifficulty)) {
    const b = stats.byDifficulty[key];
    played += b.played;
    wins += b.wins;
    losses += b.losses;
    if (b.bestStreak > bestStreak) bestStreak = b.bestStreak;
    tournamentWins += b.tournamentWins;
  }

  return {
    played,
    wins,
    losses,
    winRate: played > 0 ? Math.round((wins / played) * 100) : 0,
    bestStreak,
    tournamentWins,
  };
}

export function resetStats() {
  const fresh = createDefaultStats();
  saveStats(fresh);
  return fresh;
}
