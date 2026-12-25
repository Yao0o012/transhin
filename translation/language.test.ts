import { expect, test } from 'vitest';
import { filterUnits } from './language';

test('A06 · Simplified Chinese keeps foreign titles and traditional text, skipping Chinese prose with product names', async () => {
  const units = [
    { text: '用 React 和 TypeScript 构建应用。' },
    { text: 'Setup' },
    { text: '這篇技術文件介紹如何設定服務。' },
    { text: '中文示例' },
    { text: 'この設定を変更します。' },
    { text: 'Read the 中文版 for details.' },
    { text: 'Release notes（项目更新说明）' },
    { text: '查看更新说明（Release notes）。' },
  ];
  expect(await filterUnits(units, 'Simplified Chinese')).toEqual([units[1], units[2], units[4], units[5], units[6]]);
});

test('A06 · Traditional Chinese skips traditional and shared characters, keeping simplified prose', async () => {
  const units = [
    { text: '這是使用者的設定，請儲存。' },
    { text: '网页主题支持浅色和深色。' },
    { text: '示例' },
    { text: 'Release notes' },
  ];
  expect(await filterUnits(units, 'Traditional Chinese')).toEqual([units[1], units[3]]);
});

test('A06 · a short Kanji heading borrows context from adjacent Japanese text, a Chinese paragraph stays separate', async () => {
  const units = [
    { text: '使用方法' },
    { text: 'このページでは最初の設定を説明します。' },
    { text: '这份说明已经是简体中文。' },
    { text: 'FAQ' },
  ];
  expect(await filterUnits(units, 'Simplified Chinese')).toEqual([units[0], units[1], units[3]]);
  expect(await filterUnits(units, 'Japanese')).toEqual([units[2], units[3]]);
});

test('A06 · custom values accept localized names and BCP 47 tags while preserving unknown targets', async () => {
  const local = { text: '请查看安装说明。' };
  const other = { text: '請查看安裝說明。' };
  const units = [local, other];
  expect(await filterUnits(units, '繁体中文')).toEqual([local]);
  expect(await filterUnits(units, 'zh-CN')).toEqual([other]);
  expect(await filterUnits(units, 'Klingon')).toEqual(units);
});

test('A06/A07 · inline code tokens do not turn a brief Chinese instruction into English prose', async () => {
  const units = [{ text: '用 [[CODE_0]]' }, { text: 'Run [[CODE_0]]' }];
  expect(await filterUnits(units, 'Simplified Chinese')).toEqual([units[1]]);
});

test('A06 · recognizable simplified characters outweigh a neighboring Japanese sentence', async () => {
  const units = [{ text: '简体中文' }, { text: '日本語を選択します。' }];
  expect(await filterUnits(units, 'Simplified Chinese')).toEqual([units[1]]);
});
