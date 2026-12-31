import type { ServiceHealth } from '@aquatrace/types';

const webHealth: ServiceHealth = {
  service: 'web',
  status: 'ok',
  version: '0.1.0',
  timestamp: 'Phase 1',
};

export default function HomePage() {
  return (
    <main>
      <h1>AquaTrace</h1>
      <p>Monorepo Foundation (Phase 1) is running.</p>
      <section style={{ marginTop: '1.5rem' }}>
        <h2>Workspace Services</h2>
        <ul style={{ marginTop: '0.5rem', paddingLeft: '1.25rem' }}>
          <li>
            <strong>apps/web</strong> — Next.js + TypeScript ({webHealth.status})
          </li>
          <li>
            <strong>apps/api</strong> — NestJS + TypeScript
          </li>
          <li>
            <strong>apps/ml-service</strong> — Python + FastAPI
          </li>
        </ul>
      </section>
    </main>
  );
}
