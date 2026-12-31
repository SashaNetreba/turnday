import { describe, expect, it } from 'vitest';

import { keepTextAttachments, missingSuites, repeatedTests, type RawResult } from './results.ts';

const api: RawResult = { fullName: '@turnday/api:test/a.api.test.ts#a' };
const e2e: RawResult = {
  fullName: 'schedule.e2e.ts › a',
  labels: [{ name: 'framework', value: 'playwright' }],
};

describe('missingSuites', () => {
  it('is empty when every expected suite has a result', () => {
    expect(missingSuites([api, e2e])).toEqual([]);
  });

  it('names a suite without results, so a partial report cannot look complete', () => {
    expect(missingSuites([api])).toEqual(['E2E (Playwright)']);
    expect(missingSuites([e2e])).toEqual(['API (@turnday/api)']);
  });

  it('names every suite when there are no results at all', () => {
    expect(missingSuites([])).toEqual(['API (@turnday/api)', 'E2E (Playwright)']);
  });
});

describe('repeatedTests', () => {
  it('is 0 for one run', () => {
    expect(repeatedTests([{ historyId: 'a' }, { historyId: 'b' }])).toBe(0);
  });

  it('counts each test that has more than one result once', () => {
    const results = ['a', 'b', 'a', 'a', 'b', 'c'].map((historyId) => ({ historyId }));
    expect(repeatedTests(results)).toBe(2);
  });

  it('does not take results without an ID for the same test', () => {
    expect(repeatedTests([{}, {}])).toBe(0);
  });
});

describe('keepTextAttachments', () => {
  const text = { name: 'error-context', type: 'text/markdown', source: 'a-attachment.md' };
  const trace = {
    name: 'trace',
    type: 'application/vnd.allure.playwright-trace',
    source: 'b-attachment.zip',
  };
  const screenshot = { name: 'screenshot', type: 'image/png', source: 'c-attachment.png' };
  const video = { name: 'video', type: 'video/webm', source: 'd-attachment.webm' };

  it('removes traces, screenshots and videos and keeps text', () => {
    const { json, sources } = keepTextAttachments({
      name: 'a',
      attachments: [text, trace, screenshot, video],
    });
    expect(json).toEqual({ name: 'a', attachments: [text] });
    expect(sources).toEqual(['a-attachment.md']);
  });

  it('removes them from nested steps too', () => {
    const { json, sources } = keepTextAttachments({
      attachments: [],
      steps: [{ name: 'outer', steps: [{ name: 'inner', attachments: [screenshot, text] }] }],
    });
    expect(json).toEqual({
      attachments: [],
      steps: [{ name: 'outer', steps: [{ name: 'inner', attachments: [text] }] }],
    });
    expect(sources).toEqual(['a-attachment.md']);
  });

  it('removes an attachment without a type, or of an unknown one', () => {
    const { json } = keepTextAttachments({
      attachments: [
        { name: 'x', source: 'x' },
        { ...text, type: 'text/html' },
      ],
    });
    expect(json).toEqual({ attachments: [] });
  });

  it('removes an attachment that points outside the results folder', () => {
    const { json, sources } = keepTextAttachments({
      attachments: [{ ...text, source: '../../.env' }],
    });
    expect(json).toEqual({ attachments: [] });
    expect(sources).toEqual([]);
  });
});
