import { InMemoryKeyedLock } from './keyed-lock';

function tick(ms = 5): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('InMemoryKeyedLock', () => {
  it('serializes tasks with the same key in invocation order', async () => {
    const lock = new InMemoryKeyedLock();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = lock.runExclusive('key-a', async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
      return 1;
    });
    const second = lock.runExclusive('key-a', async () => {
      events.push('second:start');
      return 2;
    });

    await tick();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(events).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('runs tasks with different keys in parallel', async () => {
    const lock = new InMemoryKeyedLock();
    const started: string[] = [];
    let releaseA!: () => void;
    let releaseB!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });

    const taskA = lock.runExclusive('key-a', async () => {
      started.push('a');
      await gateA;
      return 'a';
    });
    const taskB = lock.runExclusive('key-b', async () => {
      started.push('b');
      await gateB;
      return 'b';
    });

    await tick();
    expect(started).toEqual(['a', 'b']);
    releaseA();
    releaseB();
    await expect(Promise.all([taskA, taskB])).resolves.toEqual(['a', 'b']);
  });

  it('releases the key after a task throws', async () => {
    const lock = new InMemoryKeyedLock();
    const events: string[] = [];
    const failing = lock.runExclusive('key-a', async () => {
      events.push('failing:start');
      await tick();
      events.push('failing:throw');
      throw new Error('boom');
    });
    const following = lock.runExclusive('key-a', async () => {
      events.push('following:run');
      return 'ok';
    });

    await expect(failing).rejects.toThrow('boom');
    await expect(following).resolves.toBe('ok');
    expect(events).toEqual([
      'failing:start',
      'failing:throw',
      'following:run',
    ]);
  });
});
