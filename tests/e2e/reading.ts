import { expect, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';

export type Paragraph = { id: string; text: string; group?: number };
export type TranslationRequest = { target: string; paragraphs: Paragraph[] };

export async function openArticle(extension: Extension, html: string) {
  const page = extension.context.pages()[0]!;
  await page.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('https://reader.test/article?private-token');
  const settings = await openSettings(extension, page);
  await saveModel(settings);
  await settings.close();
  return page;
}

export async function modelInput<T>(request: Request): Promise<T> {
  const body = await request.clone().json();
  return JSON.parse(body.messages[1].content);
}

export async function translationRequest(request: Request) {
  const input = await modelInput<TranslationRequest>(request);
  const { paragraphs } = input;
  expect(paragraphs.length).toBeGreaterThan(0);
  expect(paragraphs.length).toBeLessThanOrEqual(10);
  expect(new Set(paragraphs.map(item => item.id)).size).toBe(paragraphs.length);
  const sizes = new Map<number, number>();
  for (const { id, text, group } of paragraphs) {
    if (paragraphs.length > 3 || paragraphs[0]!.group !== undefined) {
      expect(Number.isInteger(group)).toBe(true);
      expect(group).toBeGreaterThan(0);
      expect(group).toBeLessThanOrEqual(sizes.size + 1);
      expect(group).toBeGreaterThanOrEqual(sizes.size);
    } else expect(group).toBeUndefined();
    const number = group ?? 1;
    const size = (sizes.get(number) ?? 0) + 1;
    expect(size).toBeLessThanOrEqual(3);
    sizes.set(number, size);
    expect(id).toMatch(/\S/);
    expect(text).toMatch(/\S/);
  }
  return input;
}

// Tests for pauses, retries or revocation need a genuine single-item
// request. Never silently ignore other items sent in the same request.
export function singleParagraph(paragraphs: Paragraph[]) {
  expect(paragraphs).toHaveLength(1);
  return paragraphs[0]!;
}

export function completion(content: string) {
  return Response.json({ choices: [{ message: { content } }] });
}

export function translated(paragraphs: Paragraph[]) {
  return completion(JSON.stringify({ translations: paragraphs }));
}

export function mockTranslations(extension: Extension, translate: (input: TranslationRequest, request: Request) => Paragraph[] | Promise<Paragraph[]>) {
  extension.mockModel(customModel.baseUrl, async request => {
    return translated(await translate(await translationRequest(request), request));
  });
}
