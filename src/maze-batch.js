import { simulateMazeExperiment } from './object-bindings.js'

const rates = Array.from({ length: 21 }, (_, i) => i / 20)
export const grid = Object.freeze(Array.from({ length: 10 }, (_, i) => 2 * (i + 1))
  .flatMap(goalReward => [0.1, 0.5, 1, 2, 4].flatMap(stepPenalty =>
    rates.map(exploreRate => Object.freeze({ goalReward, stepPenalty, exploreRate })))))

export function accumulate(previous, start, count, simulate = simulateMazeExperiment) {
  const state = previous ? structuredClone(previous) : {
    strategies: { 稳健绕行: 0, 激进捷径: 0, 未抵达终点: 0 },
    buckets: rates.map(exploreRate => ({ exploreRate, count: 0, sum: 0 })),
    example: null
  }
  for (let i = start; i < Math.min(start + count, grid.length); i++) {
    const params = grid[i]
    const { strategyLabel, reachedGoal, successRate } = simulate(params)
    state.strategies[strategyLabel]++
    const bucket = state.buckets[i % rates.length]
    bucket.count++
    // The simulator reports probabilities to four decimal places.
    bucket.sum += Math.round(successRate * 10000)
    state.example ??= { params, strategyLabel, reachedGoal, successRate }
  }
  return state
}

export function summarize({ strategies, buckets, example }) {
  return {
    strategies, example,
    byExploreRate: buckets.filter(b => b.count).map(({ exploreRate, sum, count }) =>
      ({ exploreRate, successRate: sum / (count * 10000) }))
  }
}
