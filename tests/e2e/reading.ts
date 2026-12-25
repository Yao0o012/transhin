import type { Extension } from './extension';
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

export function mockTranslations(extension: Extension, translate: (input: TranslationRequest, request: Request) => Paragraph[] | Promise<Paragraph[]>) {
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.clone().json();
    const translations = await translate(JSON.parse(body.messages[1].content), request);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }] });
  });
}
