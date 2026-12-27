import type { Page } from '@playwright/test';

/** WCAG AA: 4.5 for text (also for large text, where 3 would do), 3 for the border of a control. */
const TEXT_MIN = 4.5;
const BORDER_MIN = 3;

/**
 * Measures every visible text, and every input border, against the background really behind it. The ratio is calculated
 * from the computed colours, so no colour is written here. `measured` lets a test check that it looked at something.
 * Disabled controls are skipped (WCAG exempts them). What can't be measured (transparency, a gradient) is a problem too.
 */
export async function contrastProblems(
  page: Page,
): Promise<{ measured: number; problems: string[] }> {
  return page.evaluate(
    ({ textMin, borderMin }) => {
      type Colour = [r: number, g: number, b: number, alpha: number];

      const parse = (css: string): Colour => {
        const [r, g, b, alpha = 1] = (css.match(/[\d.]+/g) ?? []).map(Number);
        if (!css.startsWith('rgb') || r === undefined || g === undefined || b === undefined)
          throw new Error(`not an rgb() colour: ${css}`);
        return [r, g, b, alpha];
      };
      const luminance = ([r, g, b]: Colour): number => {
        const linear = (value: number): number => {
          const v = value / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      };
      const ratio = (a: Colour, b: Colour): number => {
        const [x, y] = [luminance(a), luminance(b)];
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      /** The first opaque background from `start` upwards; undefined if something on the way can't be measured. */
      const backgroundFrom = (start: Element | null): Colour | undefined => {
        for (let el = start; el !== null; el = el.parentElement) {
          const style = getComputedStyle(el);
          if (style.backgroundImage !== 'none' || style.opacity !== '1') return undefined;
          const colour = parse(style.backgroundColor);
          if (colour[3] === 1) return colour;
          if (colour[3] !== 0) return undefined;
        }
        return [255, 255, 255, 1]; // the browser's own page colour
      };

      const problems: string[] = [];
      let measured = 0;
      const check = (what: string, css: string, behind: Element | null, min: number): void => {
        measured += 1;
        const colour = parse(css);
        const background = backgroundFrom(behind);
        if (background === undefined || colour[3] !== 1) {
          problems.push(`${what}: can't be measured`);
          return;
        }
        const value = ratio(colour, background);
        if (value < min) problems.push(`${what}: ${value.toFixed(2)}, needs ${String(min)}`);
      };

      // Elements with their own text, and controls, whose text is not in the page's text nodes.
      const elements = [...document.body.querySelectorAll('*')].filter(
        (el) =>
          el.checkVisibility() &&
          !el.matches(':disabled') &&
          (el.matches('input') ||
            [...el.childNodes].some(
              (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
            )),
      );
      for (const el of elements) {
        const style = getComputedStyle(el);
        const name = `<${el.tagName.toLowerCase()}> "${(el.getAttribute('name') ?? el.textContent).trim().slice(0, 40)}"`;
        check(name, style.color, el, textMin);
        if (el.matches('input') && parseFloat(style.borderTopWidth) > 0)
          check(`${name} border`, style.borderTopColor, el.parentElement, borderMin);
      }
      return { measured, problems };
    },
    { textMin: TEXT_MIN, borderMin: BORDER_MIN },
  );
}
