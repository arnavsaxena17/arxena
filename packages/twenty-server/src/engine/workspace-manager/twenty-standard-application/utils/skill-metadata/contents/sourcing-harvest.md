## Source: Harvest

Sales Navigator people and company searches on Harvest's own accounts: `search_harvest_leads` and `search_harvest_accounts`. No LinkedIn seat needed.

### When to use

The request needs Sales Navigator filters (seniority, function, company size, growth, revenue, department size) and the account has no Sales Navigator seat, the seat is rate-limited, or the user names Harvest.

### When not to

- The account has Sales Navigator: `linkedin` gives the same filters free.
<!-- search-bright-data-people-source-section:start -->
- Title, industry and place are enough: `bright-data` costs half.
<!-- search-bright-data-people-source-section:end -->
- A role at companies already named: `find_people_by_company`. Never loop `search_harvest_leads` per company.
- Saved lead or account lists: Harvest cannot read them.

### Build the query

- Titles, places and headquarters are plain text, one value per entry and no commas. Any one entry matches.
- `industries`, `functions` and `seniority` are names; the server looks up Harvest's ids. Use LinkedIn's own industry names. An unknown name is refused before anything is charged.
- `currentCompanies` and `pastCompanies` take LinkedIn company URLs, not names.
<!-- search-bright-data-people-source-section:start -->
- `lookup_bright_data` finds a company's LinkedIn URL.
<!-- search-bright-data-people-source-section:end -->
<!-- search-serp-people-provider-row:start -->
- `search_google_list` finds a company's LinkedIn URL.
<!-- search-serp-people-provider-row:end -->
- `search` takes Boolean text and matches anywhere on the profile. Keep it for what the filters cannot say.
- A pasted Sales Navigator people search: send `salesNavUrl` alone.
- Companies: `annualRevenue` is in millions (`"10-100;USD"`), `departmentHeadcount` names the function (`"10-100;Engineering"`), `companyHeadcountGrowth` is a percent range.

### Too many, too few

- Too many: add seniority or company size before place. Split by place or title band when a slice passes 1,000.
- Too few: drop the industry first, then add title synonyms, then widen the place.
- `ignoredParameters` in a result lists filters Harvest did not apply: say so, and do not trust the count.

### Limits and cost

$0.004 per record returned, so 250 records are about $1. Say the cost before a big search and set `maxUsd`. Probe with `want: 25` ($0.10) and read the pass rate before paging on.

### Worked example

```
search_harvest_leads({
  "currentJobTitles": ["Financial Controller", "Finance Controller"],
  "locations": ["Pune"],
  "seniority": ["director", "experienced_manager"],
  "companyHeadcount": ["201-500", "501-1000", "1001-5000"],
  "want": 25,
  "maxUsd": 0.4
})
```
