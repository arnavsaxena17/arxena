import { Injectable } from '@nestjs/common';

import { promises as fs } from 'fs';
import path from 'path';

import {
  type AgreementCompanyDetails,
  type ServiceAgreementSettings,
} from 'src/engine/core-modules/service-agreement/types/service-agreement.type';

const TEMPLATES_PATH = path.join(__dirname, '..', 'templates');
const TEMPLATE_ID_PATTERN = /^[a-z0-9-]+$/;
const RENDER_TIMEOUT_MS = 30_000;

// What every template page exposes
type AgreementPageWindow = {
  ready?: boolean;
  renderProposal: (values: Record<string, unknown>) => void;
  missingTerms: () => string[];
};

export const getAgreementTemplatePath = (templateId: string): string => {
  if (!TEMPLATE_ID_PATTERN.test(templateId)) {
    throw new Error(`"${templateId}" is not a valid agreement template name`);
  }

  return path.join(TEMPLATES_PATH, templateId, 'agreement.html');
};

@Injectable()
export class AgreementPdfService {
  async render(
    settings: ServiceAgreementSettings,
    company: AgreementCompanyDetails,
  ): Promise<{ buffer: Buffer; filename: string; missingTerms: string[] }> {
    const html = await fs.readFile(
      getAgreementTemplatePath(settings.templateId),
      'utf8',
    );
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

      const missingTerms = await page.evaluate(
        (values) => {
          const agreement = globalThis as unknown as AgreementPageWindow;

          agreement.renderProposal(values);

          return agreement.missingTerms();
        },
        {
          ...settings.terms,
          client: company.legalName,
          date: new Date().toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'Asia/Kolkata',
          }),
          address: company.address ?? '',
          gstin: company.gstNumber ?? '',
          registrationNumber: company.registrationNumber ?? '',
          invoiceContact: company.invoiceContact ?? '',
          signName: company.signatoryName ?? '',
          signTitle: company.signatoryTitle ?? '',
          ...(company.signatoryName
            ? { salutation: `Dear ${company.signatoryName},` }
            : {}),
        },
      );
      const pdf = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
      });

      return {
        buffer: Buffer.from(pdf),
        filename: `Service Agreement - ${company.legalName.replace(/[^\p{L}\p{N} .&-]/gu, '').trim()}.pdf`,
        missingTerms,
      };
    } finally {
      await browser.close();
    }
  }
}
