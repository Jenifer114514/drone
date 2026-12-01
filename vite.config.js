import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    // プレビュー用のホスト（*.e2b.app）からのアクセスを許可する
    allowedHosts: true,
    // HMR はプレビュー環境で失敗しやすいので無効化（開発体験より安定性を優先）
    hmr: false,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    // three.js を含むため 500kB 警告は無視してよい（gzip で ~150kB）
    chunkSizeWarningLimit: 900,
  },
});
