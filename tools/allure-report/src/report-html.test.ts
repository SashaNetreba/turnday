import { describe, expect, it } from 'vitest';

import { externalResources, nonTextFiles, removeAnalytics } from './report-html.ts';

// The same shape as Allure 3.34.1 writes; build.test.ts checks the real output.
const analytics = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>
    <script>
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('config', 'G-X', {"report": "awesome"});
    </script>`;

const base64 = (content: string | Buffer): string => Buffer.from(content).toString('base64');
const page = (files: Record<string, string | Buffer>, extra = ''): string =>
  `<html><head><link rel="stylesheet" href="data:text/css;base64,YQ=="></head><body>${extra}
    <script defer>
      Promise.allSettled([${Object.entries(files)
        .map(([name, content]) => `d(${JSON.stringify(name)},"${base64(content)}")`)
        .join(',')}])
        .then(function(){})
    </script></body></html>`;
const tree = { 'widgets/tree.json': '{}' };

describe('removeAnalytics', () => {
  it('removes both analytics scripts and nothing else', () => {
    expect(removeAnalytics(page(tree, `<p>a</p>${analytics}<p>b</p>`))).toBe(
      page(tree, '<p>a</p><p>b</p>'),
    );
  });

  it('leaves a page without analytics as it is', () => {
    expect(removeAnalytics(page(tree))).toBe(page(tree));
  });
});

describe('externalResources', () => {
  it('finds nothing in a self-contained page', () => {
    expect(externalResources(page(tree))).toEqual([]);
  });

  it.each([
    '<script async src="https://example.com/a.js"></script>',
    "<script src='//example.com/a.js'></script>",
    '<script src=http://example.com/a.js></script>',
    '<link rel="stylesheet" href="https://example.com/a.css">',
    '<img alt="" src="https://example.com/a.png">',
    '<iframe src="https://example.com/"></iframe>',
  ])('finds %s', (tag) => {
    expect(externalResources(page(tree, tag))).toHaveLength(1);
  });

  it('finds analytics that removeAnalytics no longer recognises', () => {
    const changed = `<script>load("https://www.googletagmanager.com/gtag/js")</script>`;
    expect(externalResources(removeAnalytics(page(tree, changed)))).toEqual([
      'googletagmanager.com',
    ]);
  });
});

describe('nonTextFiles', () => {
  it('accepts report data and text attachments', () => {
    const files = { ...tree, 'data/attachments/a.md': 'Fri 13 Nov – cottage 5' };
    expect(nonTextFiles(page(files))).toEqual([]);
  });

  it.each(['a.zip', 'a.png', 'a.jpeg', 'a.webm', 'a.html', 'a.svg', 'a'])(
    'finds the attachment %s by its name, even if its content is text',
    (name) => {
      expect(nonTextFiles(page({ ...tree, [`data/attachments/${name}`]: 'x' }))).toEqual([
        `data/attachments/${name}`,
      ]);
    },
  );

  it('finds a picture that is named as text', () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    expect(nonTextFiles(page({ ...tree, 'data/attachments/a.txt': png }))).toEqual([
      'data/attachments/a.txt',
    ]);
  });

  it('fails if the page embeds its files in a way it cannot read', () => {
    expect(() => nonTextFiles('<html></html>')).toThrow(/embedded files/);
    expect(() => nonTextFiles(page({}))).toThrow(/embedded files/);
    expect(() => nonTextFiles(page(tree).replace('d(', 'e('))).toThrow(/embedded files/);
  });
});
