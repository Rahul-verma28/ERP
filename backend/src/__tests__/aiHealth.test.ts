import { beforeEach, describe, expect, it } from 'vitest';
import { ProviderError } from '../modules/ai/providers/openaiCompatible';
import { aiHealth, classify, clearProblems, noteProblem, resetProblems } from '../modules/ai/health';

describe('AI provider and model failures', () => {
  beforeEach(() => resetProblems());

  it('tells a provider-wide failure from a missing model and a passing one', () => {
    expect(classify(new ProviderError('openrouter answered 402: Insufficient credits', 402))).toEqual({ scope: 'provider', problem: 'no_balance' });
    expect(classify(new ProviderError('openrouter answered 401: No auth credentials found', 401))).toEqual({ scope: 'provider', problem: 'bad_key' });
    expect(classify(new ProviderError('No key set for openrouter (OPENROUTER_API_KEY)'))).toEqual({ scope: 'provider', problem: 'bad_key' });
    expect(classify(new ProviderError('Could not reach openrouter'))).toEqual({ scope: 'provider', problem: 'unreachable' });
    expect(classify(new ProviderError('openrouter answered 404: No endpoints found for x/y', 404))).toEqual({ scope: 'model', problem: 'model_gone' });
    expect(classify(new ProviderError('openrouter answered 400: x/y is not a valid model ID', 400))).toEqual({ scope: 'model', problem: 'model_gone' });
    // Busy, a server error, a bad request that is not about the model, or not a provider error: try the next model
    expect(classify(new ProviderError('openrouter answered 429: Rate limited', 429)).scope).toBe('attempt');
    expect(classify(new ProviderError('openrouter answered 502: Bad gateway', 502)).scope).toBe('attempt');
    expect(classify(new ProviderError('openrouter answered 400: messages too long', 400)).scope).toBe('attempt');
    expect(classify(new Error('timeout')).scope).toBe('attempt');
  });

  it('keeps one entry per provider or model, counts repeats, and clears on the next answer', () => {
    const t = new Date('2026-12-19T10:00:00Z');
    noteProblem('provider', 'openrouter', 'no_balance', '402', t);
    noteProblem('provider', 'openrouter', 'no_balance', '402', new Date(t.getTime() + 60_000));
    noteProblem('model', 'or/old', 'model_gone', '404', t);
    expect(aiHealth(t.getTime() + 120_000)).toEqual([
      expect.objectContaining({ kind: 'provider', key: 'openrouter', count: 2, firstAt: t.toISOString() }),
      expect.objectContaining({ kind: 'model', key: 'or/old', count: 1 }),
    ]);
    clearProblems('or/other', 'openrouter');
    expect(aiHealth(t.getTime() + 120_000).map((p) => p.key)).toEqual(['or/old']);
    // Not seen for two hours: no longer shown
    expect(aiHealth(t.getTime() + 3 * 3_600_000)).toEqual([]);
  });
});
