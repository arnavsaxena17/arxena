## Companies

### Provider map (choose by intent)

{{sources: provider-map companies}}

### What each source hands back

{{sources: returns companies}}

`returns` is a ceiling, not a promise: any field can be null on any row. For a
company hop, the key you need next is usually the **domain** (it feeds the
leadership page) or the **`linkedinUrl`** (it feeds the LinkedIn facets). Exa and
Wikidata hand back neither, so a row from them cannot be carried forward.

### What each source can filter on

{{sources: capabilities companies}}

Write the plan questions from the table above: it lists the filters each source really has. Never offer a filter a source does not have.

### learn_tools (companies)

{{sources: learn-tools companies}}

The server dedupes on one key per row: domain, else LinkedIn company URL, else name alone (same-name companies without either merge). `against: "lists"` checks every list in the workspace. The CRM check uses the domain only: a row without one counts as new.

### Companies constraints

- Outlets on a map are "Places on a map" below, not this section.
- Present results with name, domain, industry, location, size, and source so the user can assess quality.
- Save to CRM: `save_companies_to_crm` with `projectId` (omit `companyIds` to save the whole tab).


## Places on a map

Use this when the user wants outlets they can walk into (hotels, restaurants, clinics, stores, plumbers) across a city. A firmographic set ("apparel brands in India") is `companies`, not this. A raw employer string with no map step is only `resolve_company_from_raw_name`.

### `local_businesses` (single lookups)

`local_businesses` is the OpenWeb Ninja Google Maps places API for one-off lookups, not city coverage. Pick `action`:

- `search`: text query (e.g. "Hotels in San Francisco, USA"), optional `lat`/`lng`/`zoom`, `limit` (1-500, default 20), `verified`, `businessStatus`, `subtypes`.
- `nearby`: `query` + `lat`/`lng` for businesses around a point.
- `details`: `businessIds` (up to 20) for full details; `extractEmailsAndContacts` defaults true.
- `autocomplete`: partial place/business/query text for suggestions.

Credits are charged per business returned; `extractEmailsAndContacts` adds extra credits. Use it for a quick place lookup or to resolve a business id; use the seeded workflow below for a city-wide list.

A single `local_businesses` search call does not cover a city. Run the seeded workflow. The two `app_*` tools are logic functions exposed as AI tools and are preloaded for the subagent (no `learn_tools` needed):

1. `app_plan_local_business_city_coverage` builds the lat/lng grid and the cost estimate (optional `sample: true`).
2. `app_fetch_and_upsert_local_businesses` discovers over that grid and upserts Companies. `projectId` and `maxRecords` are required. Confirm the estimate first (`estimatedMaxRecords`, about {{fact: google-maps.costPerRecord}} per record).
3. `resolve_company_from_raw_name` on each place or brand name, so "Wow! Momo" becomes the canonical company.
4. `run_sourcing_query` with `source: "bright-data"`, `entity: "company"`, `variant: "instant"` and the canonical name as `query.text`, for the firmographic profile Maps does not have.

Bright Data Google Maps PAYG is about {{fact: google-maps.costPerThousand}} per 1,000 records. Budget on gross deliveries. Do not invent another city-grid tool, and do not promise full-city coverage from one Maps search.

### learn_tools (places)

```
learn_tools({
  "toolNames": [
    "resolve_company_from_raw_name",
    "run_sourcing_query",
    "read_project_companies"
  ]
})
```

Pass `projectId` so the tab is written. Save to CRM follows **Write contract** in the head of this skill.
