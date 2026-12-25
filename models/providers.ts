export const baseUrls = {
  custom: '',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
};

export type Provider = keyof typeof baseUrls;

// Model Studio's paged text catalog is available at the origin root for
// these official endpoints only. Keep every other compatible prefix intact.
export function usesModelStudio(provider: Provider, baseUrl: string) {
  if (provider !== 'qwen') return false;
  const { host, pathname } = new URL(baseUrl);
  return pathname === '/compatible-mode/v1' && (
    host === 'dashscope-us.aliyuncs.com'
    || /^[a-z0-9-]+\.(cn-beijing|ap-southeast-1|cn-hongkong|ap-northeast-1|eu-central-1)\.maas\.aliyuncs\.com$/.test(host)
  );
}
