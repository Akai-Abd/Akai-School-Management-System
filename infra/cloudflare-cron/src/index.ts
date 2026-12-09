interface CronEnv {
  API_BASE_URL: string;
  CRON_SECRET: string;
}

export default {
  async scheduled(_controller: unknown, env: CronEnv): Promise<void> {
    const base = env.API_BASE_URL.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/v1/internal/cron/run`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.CRON_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Cron trigger failed (${res.status}): ${text}`);
    }
  },
};
