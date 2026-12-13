import type { Logger } from '../logger.js';

/** Последовательная очередь: один браузер — одна ставка за раз. */
export class TaskQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(private readonly logger: Logger) {}

  get size(): number {
    return this.pending;
  }

  enqueue(label: string, task: () => Promise<void>): void {
    this.pending += 1;
    const run = async (): Promise<void> => {
      try {
        await task();
      } catch (error) {
        this.logger.error({ err: error, label }, 'Задача очереди завершилась ошибкой');
      } finally {
        this.pending -= 1;
      }
    };
    this.tail = this.tail.then(run, run);
  }
}
