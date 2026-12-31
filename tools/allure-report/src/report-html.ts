// Reads and changes the single-file page that Allure's `awesome` plugin writes (3.34.1).

const ANALYTICS =
  /<script async src="https:\/\/www\.googletagmanager\.com\/[^>]*><\/script>\s*<script>\s*window\.dataLayer[\s\S]*?<\/script>/g;

/** Removes the Google Analytics code: Allure has no option for it (ADR 0009). */
export function removeAnalytics(html: string): string {
  return html.replace(ANALYTICS, '');
}

/**
 * What the page would load from another server: tags with an external address, and any mention of Google's analytics
 * hosts, in case an Allure update loads them in another way. Report data is base64, so a test's text can't match.
 */
export function externalResources(html: string): string[] {
  const tags = html.match(
    /<(?:script|link|img|iframe|source|video|audio|embed|object)\b[^>]*?\s(?:src|href|data)\s*=\s*["']?(?:https?:)?\/\/[^>]*>/gi,
  );
  const hosts = html.match(/googletagmanager\.com|google-analytics\.com/g);
  return tags ?? [...new Set(hosts)];
}

/** Reads the page's `d("<name>","<base64>")` calls. Throws on anything else: an unread file would be an unchecked one. */
function embeddedFiles(html: string): { name: string; content: Buffer }[] {
  const unreadable = (): Error =>
    new Error("Can't read the report's embedded files: has Allure changed its page?");
  const start = 'Promise.allSettled([';
  let at = html.indexOf(start);
  if (at === -1 || html.includes(start, at + 1)) throw unreadable();
  at += start.length;
  const files: { name: string; content: Buffer }[] = [];
  const quoted = (): string => {
    const end = html.indexOf('"', at + 1);
    const value = html.slice(at + 1, end);
    if (html[at] !== '"' || end === -1 || value.includes('\\')) throw unreadable();
    at = end + 1;
    return value;
  };
  const expectText = (text: string): void => {
    if (!html.startsWith(text, at)) throw unreadable();
    at += text.length;
  };
  do {
    if (files.length > 0) expectText(',');
    expectText('d(');
    const name = quoted();
    expectText(',');
    files.push({ name, content: Buffer.from(quoted(), 'base64') });
    expectText(')');
  } while (!html.startsWith('])', at));
  return files;
}

function isText(content: Buffer): boolean {
  if (content.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
    return true;
  } catch {
    return false;
  }
}

/**
 * The files embedded in the page that are not plain text, by name or by content: traces, screenshots, videos. It reads
 * the finished page, so it doesn't rely on `keepTextAttachments` having worked.
 */
export function nonTextFiles(html: string): string[] {
  const textName = /^(?:(?:data|widgets)\/.+\.json|data\/attachments\/[^/]+\.(?:txt|md|csv|json))$/;
  return embeddedFiles(html)
    .filter(({ name, content }) => !textName.test(name) || !isText(content))
    .map(({ name }) => name);
}
