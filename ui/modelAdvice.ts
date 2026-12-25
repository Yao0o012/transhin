export function modelAdvice(t: (en: string, zh: string) => string) {
  return {
    rate: t('Rate limit reached. Try again later.', '请求过于频繁，请稍后重试。'),
    quota: t('Check your balance and usage quota.', '请检查账户余额和使用额度。'),
    auth: t('Check your API key and model permissions.', '请检查 API 密钥和模型访问权限。'),
  };
}
