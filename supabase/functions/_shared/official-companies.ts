import {chunks, readAll} from './admin-access.ts';
import {APIError} from './registration-http.ts';

type OfficialCompany = {id: string, name: string, status: string};

// Callers supply a server-verified organization and, outside the admin directory,
// only company IDs from participant rows they have already authorized.
export async function readOfficialCompanies(db: any, organizationId: string, ids?: Array<string | null | undefined>) {
  const companies = new Map<string, OfficialCompany>();
  const groups = ids ? chunks([...new Set(ids.filter((id): id is string => !!id))]) : [null];
  for (const group of groups) {
    const rows = await readAll(() => {
      const query = db.from('client_companies').select('id,name,status').eq('organization_id', organizationId);
      return group ? query.in('id', group) : query;
    }, 'id');
    for (const row of rows) companies.set(row.id, row);
  }
  return companies;
}

export function officialCompanyOf(companies: Map<string, OfficialCompany>, id?: string | null) {
  return {companyId: id ?? null, officialCompanyName: id ? companies.get(id)?.name ?? null : null};
}

// Optional enrichment for an already authorized participant list or report.
// A failed lookup leaves linked IDs intact so callers can display the unresolved state.
export async function readLinkedOfficialCompanies(db: any, organizationId: string, ids: Array<string | null | undefined>) {
  try {
    return await readOfficialCompanies(db, organizationId, ids);
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
    return new Map<string, OfficialCompany>();
  }
}

export async function readOfficialCompanyLabel(db: any, organizationId: string, id?: string | null) {
  if (!id) return '미분류';
  const {officialCompanyName} = officialCompanyOf(await readLinkedOfficialCompanies(db, organizationId, [id]), id);
  return officialCompanyName ?? '고객사 확인 필요';
}
