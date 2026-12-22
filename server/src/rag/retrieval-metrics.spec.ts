import { computeRetrievalMetrics } from './retrieval-metrics';

describe('computeRetrievalMetrics', () => {
  it('computes hit-style Recall@5 and MRR while skipping cases without labels', () => {
    const metrics = computeRetrievalMetrics([
      {
        id: 'rank-1',
        relevantDocIds: ['A'],
        retrievedDocIds: ['A', 'X'],
      },
      {
        id: 'rank-2',
        relevantDocIds: ['A', 'B'],
        retrievedDocIds: ['X', 'B', 'A'],
      },
      {
        id: 'miss',
        relevantDocIds: ['C'],
        retrievedDocIds: ['X', 'Y', 'Z'],
      },
      {
        id: 'no-labels',
        relevantDocIds: [],
        retrievedDocIds: ['A'],
      },
    ]);

    expect(metrics).toEqual({
      evaluatedCases: 3,
      skippedCases: 1,
      recallAt5: 0.6667,
      mrr: 0.5,
    });
  });

  it('respects topK when computing rank and hits', () => {
    const cases = [
      { relevantDocIds: ['A'], retrievedDocIds: ['A'] },
      {
        relevantDocIds: ['B'],
        retrievedDocIds: ['X', 'B', 'A'],
      },
      { relevantDocIds: ['C'], retrievedDocIds: ['X', 'Y'] },
    ];
    expect(computeRetrievalMetrics(cases, 1)).toEqual({
      evaluatedCases: 3,
      skippedCases: 0,
      recallAt5: 0.3333,
      mrr: 0.3333,
    });
    expect(computeRetrievalMetrics(cases, 2)).toEqual({
      evaluatedCases: 3,
      skippedCases: 0,
      recallAt5: 0.6667,
      mrr: 0.5,
    });
  });

  it('deduplicates retrieved doc ids before taking the top-K window', () => {
    const metrics = computeRetrievalMetrics(
      [
        {
          relevantDocIds: ['A'],
          retrievedDocIds: ['X', 'X', 'A'],
        },
      ],
      2,
    );
    expect(metrics).toEqual({
      evaluatedCases: 1,
      skippedCases: 0,
      recallAt5: 1,
      mrr: 0.5,
    });
  });

  it('returns zero metrics when every case is skipped and rejects invalid topK', () => {
    expect(
      computeRetrievalMetrics([
        { relevantDocIds: [], retrievedDocIds: [] },
      ]),
    ).toEqual({
      evaluatedCases: 0,
      skippedCases: 1,
      recallAt5: 0,
      mrr: 0,
    });
    expect(() => computeRetrievalMetrics([], 0)).toThrow(
      'topK must be a positive integer',
    );
  });
});
