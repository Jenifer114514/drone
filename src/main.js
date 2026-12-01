import { Game } from './core/Game.js';

/**
 * エントリポイント。
 * DOM が揃ってから Game を起動する（index.html の HUD 要素を参照するため）。
 */
const container = document.getElementById('app');

try {
  const game = new Game(container);
  // 開発時にコンソールから触れるようにしておく
  if (import.meta.env.DEV) window.__game = game;
} catch (err) {
  console.error('[DRONE STRIKE] 起動に失敗しました', err);
  container.innerHTML = `
    <div style="position:fixed;inset:0;display:grid;place-items:center;padding:32px;
                font-family:ui-monospace,monospace;color:#ff4d5e;background:#060d12;text-align:center">
      <div>
        <p style="font-size:20px;margin:0 0 12px">WebGL を初期化できませんでした</p>
        <p style="font-size:13px;color:#8fa9b5;max-width:520px;line-height:1.8;margin:0">
          WebGL2 に対応したブラウザ（Chrome / Edge / Firefox / Safari の最新版）で開いてください。<br />
          ハードウェア アクセラレーションが無効になっている場合は有効化が必要です。
        </p>
        <pre style="font-size:11px;color:#5d7a86;text-align:left;margin-top:18px;white-space:pre-wrap">${String(err?.message ?? err)}</pre>
      </div>
    </div>`;
}
