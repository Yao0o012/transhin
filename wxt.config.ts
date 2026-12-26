import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()], build: { modulePreload: false } }),
  manifest: {
    name: 'Transhin',
    commands: {
      'toggle-page': {
        suggested_key: { default: 'Ctrl+Shift+Y', mac: 'Command+Shift+Y' },
        description: 'Translate this page or restore original',
      },
      'translate-selection': {
        suggested_key: { default: 'Ctrl+Shift+U', mac: 'Command+Shift+U' },
        description: 'Translate selected text',
      },
    },
    permissions: ['storage', 'activeTab', 'scripting', 'contextMenus'],
    // Chrome match patterns cannot express 127.0.0.0/8. Only request HTTP for a single validated loopback host.
    optional_host_permissions: ['https://*/*', 'http://*/*'],
  },
  hooks: {
    'build:publicAssets'({ config }, files) {
      files.push(
        { absoluteSrc: resolve('LICENSE'), relativeDest: 'LICENSE' },
        { absoluteSrc: resolve('node_modules/ohash/LICENSE'), relativeDest: 'ohash-license.txt' },
        { absoluteSrc: resolve('node_modules/react/LICENSE'), relativeDest: 'react-react-dom-scheduler-license.txt' },
        { absoluteSrc: resolve('node_modules/tailwindcss/LICENSE'), relativeDest: 'tailwindcss-license.txt' },
      );
      const svg = readFileSync('assets/mark.svg');
      for (const value of [16, 24, 32, 48, 128]) {
        const absoluteSrc = join(config.wxtDir, `icon-${value}.png`);
        const image = new Resvg(svg, { fitTo: { mode: 'width', value } });
        writeFileSync(absoluteSrc, image.render().asPng());
        files.push({ absoluteSrc, relativeDest: `icon/${value}.png` });
      }
    },
  },
});
