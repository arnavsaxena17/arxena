import { useCallback } from 'react';
import { isDefined } from 'twenty-shared/utils';

import { type OutreachCompanyRow } from '@/outreach-home/types/outreach-home.types';
import { useCreateOneRecord } from '@/object-record/hooks/useCreateOneRecord';
import { useFindManyRecords } from '@/object-record/hooks/useFindManyRecords';
import { type ObjectRecord } from '@/object-record/types/ObjectRecord';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { outreachContextState } from '@/outreach-home/states/outreachContextState';

const parseEmployeeCount = (employees: string): number | undefined => {
  const parsed = Number.parseInt(employees.replace(/[^0-9]/g, ''), 10);

  return Number.isFinite(parsed) ? parsed : undefined;
};

const mapIcpFit = (icpFit: string): 'HIGH' | 'MEDIUM' | 'LOW' => {
  const normalized = icpFit.trim().toUpperCase();

  if (
    normalized === 'HIGH' ||
    normalized === 'MEDIUM' ||
    normalized === 'LOW'
  ) {
    return normalized;
  }

  return 'MEDIUM';
};

const mapCompanyStatusToOutreach = (status: string): string => {
  const normalized = status.trim().toLowerCase();

  if (normalized.includes('meeting')) {
    return 'MEETING_BOOKED';
  }

  if (normalized.includes('repl')) {
    return 'REPLIED';
  }

  if (normalized.includes('cover') || normalized.includes('reach')) {
    return 'COVERED';
  }

  return 'ADDED';
};

const normalizeDomain = (domain: string): string =>
  domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

export const useEnsureCrmCompany = () => {
  const { enqueueErrorSnackBar } = useSnackBar();
  const outreachContext = useAtomStateValue(outreachContextState);
  const { createOneRecord: createCompany } = useCreateOneRecord({
    objectNameSingular: 'company',
  });

  // Shared CRM companies — find by name for upsert (domain link label is not filterable reliably).
  const { records: existingCompanies } = useFindManyRecords<
    ObjectRecord & {
      name?: string;
      domainName?: { primaryLinkLabel?: string; primaryLinkUrl?: string } | null;
    }
  >({
    objectNameSingular: 'company',
    limit: 200,
    recordGqlFields: {
      id: true,
      name: true,
      domainName: true,
    },
  });

  const findExistingCompanyId = useCallback(
    (company: Pick<OutreachCompanyRow, 'name' | 'domain'>): string | null => {
      const domain = normalizeDomain(company.domain);

      const match = existingCompanies.find((existing) => {
        const label = normalizeDomain(
          existing.domainName?.primaryLinkLabel ?? '',
        );
        const urlHost = normalizeDomain(
          existing.domainName?.primaryLinkUrl
            ?.replace(/^https?:\/\//, '')
            .split('/')[0] ?? '',
        );
        const nameMatch =
          (existing.name ?? '').trim().toLowerCase() ===
          company.name.trim().toLowerCase();

        return (
          (domain.length > 0 && (label === domain || urlHost === domain)) ||
          nameMatch
        );
      });

      return match?.id ?? null;
    },
    [existingCompanies],
  );

  // Upsert shared Company for an ephemeral target (no exclusive project tag).
  const ensureCrmCompany = useCallback(
    async (company: OutreachCompanyRow): Promise<string | null> => {
      const existingId = findExistingCompanyId(company);

      if (isDefined(existingId)) {
        return existingId;
      }

      const outreachFunnelStage = mapCompanyStatusToOutreach(company.status);

      const created = await createCompany({
        name: company.name,
        domainName: {
          primaryLinkUrl: `https://${company.domain}`,
          primaryLinkLabel: company.domain,
        },
        employees: parseEmployeeCount(company.employees),
        icpSegment: company.segment,
        icpFit: mapIcpFit(company.icpFit),
        outreachFunnelStage,
        peopleTargeted: 0,
        peopleReached: 0,
        coverageBucket: 'ZERO',
        attentionReason: 'NONE',
        coverageScore: 0,
        projectIds: outreachContext.projectId
          ? [outreachContext.projectId]
          : undefined,
      });

      return created?.id ?? null;
    },
    [createCompany, findExistingCompanyId, outreachContext.projectId],
  );

  return { ensureCrmCompany };
};
