import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    server: 'src/server.ts',
    seed: 'src/cli/seed.ts',
    'demo-reset': 'src/cli/demo-reset.ts',
    'platform-bootstrap': 'src/cli/platform-bootstrap.ts',
  },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  noExternal: [/^@diyaf\//],
});
