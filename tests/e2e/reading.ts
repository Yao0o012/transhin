import { expect, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';

export type Paragraph = { id: string; text: string };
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
  expect(paragraphs.length).toBeLessThanOrEqual(3);
  expect(new Set(paragraphs.map(item => item.id)).size).toBe(paragraphs.length);
  for (const { id, text } of paragraphs) {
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
