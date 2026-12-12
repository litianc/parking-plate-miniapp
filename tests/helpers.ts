import type { Env } from '../src/types';

export class MemoryKV {
  private store = new Map<string, { value: string; expiresAt?: number; ttlSeconds?: number }>();
  readCount = 0;
  writeCount = 0;

  resetCounts(): void {
    this.readCount = 0;
    this.writeCount = 0;
  }

  async get(key: string, type?: 'text' | 'json'): Promise<unknown> {
    this.readCount += 1;
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    if (type === 'json') {
      return JSON.parse(item.value) as unknown;
    }
    return item.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    this.writeCount += 1;
    const expiresAt = options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : undefined;
    this.store.set(key, {
      value: String(value),
      expiresAt,
      ttlSeconds: options?.expirationTtl,
    });
  }

  async delete(key: string): Promise<void> {
    this.writeCount += 1;
    this.store.delete(key);
  }

  async list(options?: {
    prefix?: string;
  }): Promise<{ keys: Array<{ name: string }>; list_complete: boolean; cacheStatus: null }> {
    this.readCount += 1;
    const prefix = options?.prefix ?? '';
    const now = Date.now();
    const keys: Array<{ name: string }> = [];
    for (const [k, v] of this.store.entries()) {
      if (v.expiresAt && v.expiresAt <= now) {
        this.store.delete(k);
        continue;
      }
      if (k.startsWith(prefix)) {
        keys.push({ name: k });
      }
    }
    return { keys, list_complete: true, cacheStatus: null };
  }

  inspectRawEntry(key: string): { value: string; expiresAt?: number; ttlSeconds?: number } | undefined {
    return this.store.get(key);
  }

  dumpAllValues(): string[] {
    return Array.from(this.store.values()).map((v) => v.value);
  }
}

export function createTestEnv(overrides: Partial<Env> = {}): {
  env: Env;
  kv: MemoryKV;
  feedbackKv: MemoryKV;
} {
  const kv = new MemoryKV();
  const feedbackKv = new MemoryKV();
  const env: Env = {
    MOVE_CAR_KV: kv as unknown as KVNamespace,
    FEEDBACK_KV: feedbackKv as unknown as KVNamespace,
    ADMIN_PASSWORD: 'test-super-secret-admin-pwd',
    EVOLUTION_API_TOKEN: 'test-evolution-bearer-token-2026',
    PUBLIC_BASE_URL: 'https://car.litianc.cn',
    DEFAULT_PLATE_TOKEN: 'i8_beijing_secret_plate_token_2026',
    FEISHU_WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-123',
    FEISHU_WEBHOOK_SECRET: 'feishu-sign-secret-xyz',
    PUSHPLUS_TOKEN: 'pushplus-secret-token-abc',
    PUSHPLUS_TOPIC: 'family_i8_group',
    ...overrides,
  };
  return { env, kv, feedbackKv };
}

export function createExecutionContext(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}
