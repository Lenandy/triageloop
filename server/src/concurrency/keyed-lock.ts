export interface KeyedLock {
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
}

export class InMemoryKeyedLock implements KeyedLock {
  private readonly tails = new Map<string, Promise<void>>();

  async runExclusive<T>(
    key: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous
      .catch(() => undefined)
      .then(() => gate);
    this.tails.set(key, tail);

    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }
}
