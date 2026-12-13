import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CookieJar } from '../../src/http/cookie-jar.js';

const dirs: string[] = [];

function makeJar(): CookieJar {
  const dir = mkdtempSync(join(tmpdir(), 'meshok-cookie-'));
  dirs.push(dir);
  return new CookieJar(join(dir, 'cookies.json'));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('CookieJar', () => {
  it('импортирует заголовок Cookie из браузера', () => {
    const jar = makeJar();
    const imported = jar.importHeader(
      'sup_ses=abc123; PHPSESSID=def456; la=1700000000',
      'https://meshok.net/profile.php',
    );

    expect(imported).toBe(3);
    const header = jar.headerFor('https://meshok.net/api/command/auth/get-user');
    expect(header).toContain('sup_ses=abc123');
    expect(header).toContain('PHPSESSID=def456');
    expect(header).toContain('la=1700000000');
  });

  it('действует и на поддомены', () => {
    const jar = makeJar();
    jar.importHeader('sup_ses=abc', 'https://meshok.net/');
    expect(jar.headerFor('https://api.meshok.net/sAPIv1/x')).toContain('sup_ses=abc');
  });

  it('сохраняет импортированные cookies на диск', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meshok-cookie-'));
    dirs.push(dir);
    const path = join(dir, 'cookies.json');

    const jar = new CookieJar(path);
    jar.importHeader('sup_ses=abc', 'https://meshok.net/');
    jar.flush();

    const reloaded = new CookieJar(path);
    expect(reloaded.headerFor('https://meshok.net/')).toContain('sup_ses=abc');
  });

  it('пропускает мусор и пустые пары', () => {
    const jar = makeJar();
    expect(jar.importHeader(' ; = ; broken ; a=b', 'https://meshok.net/')).toBe(1);
  });
});
