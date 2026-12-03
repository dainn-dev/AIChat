import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig } from 'wxt';

/** MyJavis pages and scripts are plain JS, copied as is (not bundled). */
const MYJAVIS = join(import.meta.dirname, 'myjavis');
const MYJAVIS_SKIP = new Set(['background.js', 'tests', 'README.md']);

function myjavisFiles(dir = MYJAVIS): { absoluteSrc: string; relativeDest: string }[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = relative(MYJAVIS, path).split(sep).join('/');
    if (MYJAVIS_SKIP.has(rel)) return [];
    if (statSync(path).isDirectory()) return myjavisFiles(path);
    return [{ absoluteSrc: path, relativeDest: rel }];
  });
}

export default defineConfig({
  // Not the default `.output`: hidden folders do not show in "Load unpacked".
  outDir: 'dist',
  manifest: () => {
    return {
      name: 'Chippi Assistant',
      description:
        'Translate chat messages, suggest replies, and live subtitles with a copilot for tab audio.',
      // 123: CSS light-dark() in the popup. MyJavis needs 116.
      minimum_chrome_version: '123',
      permissions: [
        'storage', 'activeTab', 'offscreen', 'scripting', 'sidePanel', 'tabCapture', 'unlimitedStorage',
      ],
      // Asked for at run time: the LLM endpoint (Settings → Grant access).
      optional_host_permissions: ['https://*/*', 'http://*/*'],
      action: {
        default_title: 'Chippi Assistant',
        default_icon: { 16: 'icons/16.png', 32: 'icons/32.png' },
      },
      icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
      side_panel: { default_path: 'sidepanel/panel.html' },
      options_ui: { page: 'options/options.html', open_in_tab: true },
      commands: {
        'open-panel': {
          suggested_key: { default: 'Alt+Shift+J' },
          description: 'Open live subtitles & copilot',
        },
      },
    };
  },
  hooks: {
    'build:publicAssets': (_wxt, files) => {
      files.push(...myjavisFiles());
    },
  },
  vite: () => ({
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  }),
});
