import { promises as fs } from 'fs';

import { type Page } from 'puppeteer';

const RENDER_TIMEOUT_MS = 30_000;

// Opens an HTML template, lets fill() write the values into it, and prints it.
// Every template sets window.ready once its fonts have loaded.
export const renderTemplatePdf = async <TFilled>(
  templatePath: string,
  fill: (page: Page) => Promise<TFilled>,
): Promise<{ buffer: Buffer; filled: TFilled }> => {
  const html = await fs.readFile(templatePath, 'utf8');
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();

    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction('window.ready === true');

    const filled = await fill(page);
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
    });

    return { buffer: Buffer.from(pdf), filled };
  } finally {
    await browser.close();
  }
};
