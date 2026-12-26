import { describe, expect, test } from 'vitest';
import { accessRemoved, normalizeBaseUrl } from './profile';

describe('model service addresses', () => {
  test.each([
    [' http://LOCALHOST:11434/v1/ ', 'http://localhost:11434/v1'],
    ['http://127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://127.20.0.2:8787/api/v1/', 'http://127.20.0.2:8787/api/v1'],
    ['http://[::1]:12345/v1/', 'http://[::1]:12345/v1'],
    ['https://model.test/proxy/v1/', 'https://model.test/proxy/v1'],
  ])('accepts %s, preserving the service path', (address, normalized) => {
    expect(normalizeBaseUrl(address)).toBe(normalized);
  });

  test.each([
    'http://localhost.example/v1',
    'http://localhost@model.test/v1',
    'http://127.0.0.1.example/v1',
    'http://127.example.test/v1',
    'http://192.168.0.1:11434/v1',
    'http://0.0.0.0:1234/v1',
    'http://[::]/v1',
    'http://[::10]:1234/v1',
    'http://[::ffff:192.168.1.1]/v1',
    'http://user:pass@localhost/v1',
    'http://localhost:65536/v1',
    'http://localhost/v1?key=secret',
    'ftp://localhost/v1',
  ])('rejects unsafe address %s', address => {
    expect(normalizeBaseUrl(address)).toBeUndefined();
  });
});

test('D36 · a revoked host may include the granted port, even when a different port shares that grant', () => {
  const removed = ['https://localhost:11434/*'];
  expect(accessRemoved('https://localhost:11434/v1', removed)).toBe(true);
  expect(accessRemoved('https://localhost:8000/v1', removed)).toBe(true);
  expect(accessRemoved('http://localhost:11434/v1', removed)).toBe(false);
  expect(accessRemoved('https://localhost.example:11434/v1', removed)).toBe(false);
});
