import { type ToolSet } from 'ai';
import { z } from 'zod';

import { type CompanyDetailsLookupService } from 'src/engine/core-modules/service-agreement/services/company-details-lookup.service';
import {
  type AgreementDelivery,
  type ServiceAgreementService,
} from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import { type AgreementScope } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

export const agreementDetailsShape = {
  legalName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      'Full registered name of the company, e.g. "Acme Steel Private Limited"',
    ),
  address: z
    .string()
    .max(500)
    .optional()
    .describe('Registered address for invoices, without the company name'),
  gstNumber: z.string().optional().describe('15-character GST number'),
  registrationNumber: z
    .string()
    .max(40)
    .optional()
    .describe('Company registration number (CIN), if they gave one'),
  signatoryName: z
    .string()
    .max(100)
    .optional()
    .describe('Who signs for the company'),
  signatoryTitle: z.string().max(100).optional().describe('Their position'),
  invoiceContact: z
    .string()
    .max(200)
    .optional()
    .describe('Person or department that receives invoices'),
};

export const agreementDeliveryShape = {
  channels: z
    .array(z.enum(['whatsapp', 'email']))
    .min(1)
    .describe('Where to send it. Use both unless it only has to go on one'),
  email: z
    .object({
      to: z
        .string()
        .trim()
        .max(254)
        .optional()
        .describe(
          'One address. Leave out to use the address on record; never guess one',
        ),
      subject: z.string().trim().min(1).max(200),
      body: z
        .string()
        .trim()
        .min(1)
        .max(3000)
        .describe('Plain text of the email; the PDF is attached for you'),
    })
    .optional()
    .describe('Required when channels includes email'),
};

export const describeAgreementDelivery = ({
  filename,
  delivered,
  failed,
}: AgreementDelivery): string =>
  `Sent "${filename}" by ${delivered.join(' and ')}.${
    failed.length > 0
      ? ` Not sent everywhere: ${failed.join('; ')}. Do not send it again where it already went.`
      : ''
  }`;

export const findCompanyDetailsSchema = z.object({
  legalName: agreementDetailsShape.legalName,
  location: z
    .string()
    .optional()
    .describe('City or state, to put the likely registrations first'),
});

const sendAgreementSchema = z.object({
  ...agreementDetailsShape,
  ...agreementDeliveryShape,
  detailsConfirmedByClient: z
    .boolean()
    .describe(
      'True only after the client confirmed the company name, and the address and GST number when given',
    ),
});

const changeRequestSchema = z.object({
  request: z
    .string()
    .min(1)
    .describe('What the client wants changed or explained, in their words'),
});

export const runAgreementTool = async (
  callback: () => Promise<Omit<ToolOutput, 'success'>>,
): Promise<ToolOutput> => {
  try {
    return { success: true, ...(await callback()) };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

export const findCompanyDetails = async (
  companyDetailsLookupService: CompanyDetailsLookupService,
  { legalName, location }: z.infer<typeof findCompanyDetailsSchema>,
): Promise<Omit<ToolOutput, 'success'>> => {
  const lookup = await companyDetailsLookupService.find(
    legalName,
    location ?? null,
  );

  return {
    message:
      lookup.source === 'gst_register'
        ? `${lookup.total} active GST registration(s) match. Have the client confirm one; ask for the number when none fits.`
        : 'These are web search results, which can be wrong or about another company. Use only what clearly belongs to this company, and have the client confirm it.',
    result: lookup,
  };
};

// The agreement tools both client-facing agents share: the client lane and the
// intake agent for numbers without a login. How the signed file arrives differs,
// so each adds its own record_signed_agreement.
export const buildClientAgreementTools = ({
  serviceAgreementService,
  companyDetailsLookupService,
  resolveScope,
  delivery,
}: {
  serviceAgreementService: ServiceAgreementService;
  companyDetailsLookupService: CompanyDetailsLookupService;
  // Throws when the conversation has no client contact yet
  resolveScope: () => Promise<AgreementScope>;
  delivery: {
    phone?: string;
    threadId?: string | null;
    shouldLogMessage: boolean;
  };
}) =>
  ({
    get_agreement_status: {
      description:
        "Where this client's service agreement stands: not sent, sent, signed, or with the recruiter. Check it once a role or job description has been saved.",
      inputSchema: z.object({}),
      execute: () =>
        runAgreementTool(async () => ({
          message: await serviceAgreementService.getStatusForClient(
            await resolveScope(),
          ),
        })),
    },
    find_company_details: {
      description:
        "Look up a company's registered address and GST number from its registered name, to fill in the service agreement.",
      inputSchema: findCompanyDetailsSchema,
      execute: (input: z.infer<typeof findCompanyDetailsSchema>) =>
        runAgreementTool(() =>
          findCompanyDetails(companyDetailsLookupService, input),
        ),
    },
    send_service_agreement: {
      description:
        'Create the service agreement for the company and send it to the client as a PDF, on this WhatsApp chat, by email, or both. Details left out appear as blank lines the client can fill in by hand.',
      inputSchema: sendAgreementSchema,
      execute: ({
        detailsConfirmedByClient,
        channels,
        email,
        ...details
      }: z.infer<typeof sendAgreementSchema>) =>
        runAgreementTool(async () => {
          if (!detailsConfirmedByClient) {
            throw new Error(
              'Ask the client to confirm the company details first.',
            );
          }

          const sent = await serviceAgreementService.send({
            scope: await resolveScope(),
            details,
            requestedBy: 'client',
            channels,
            email,
            ...delivery,
          });

          return {
            message: `${describeAgreementDelivery(sent)} Ask the client to sign it and send the signed copy back here.`,
          };
        }),
    },
    request_agreement_change: {
      description:
        "Pass the client's question about, or requested change to, the agreement's terms to the recruiter.",
      inputSchema: changeRequestSchema,
      execute: ({ request }: z.infer<typeof changeRequestSchema>) =>
        runAgreementTool(async () => {
          await serviceAgreementService.requestChange(
            await resolveScope(),
            request,
          );

          return { message: 'Passed to the recruiter, who will come back.' };
        }),
    },
  }) satisfies ToolSet;
