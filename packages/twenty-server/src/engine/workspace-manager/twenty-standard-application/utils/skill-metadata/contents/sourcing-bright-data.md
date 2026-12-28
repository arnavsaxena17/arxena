## Source: Bright Data

<!-- search-bright-data-people-source-section:start -->
A copy of public LinkedIn data, searched with structured filters (called Ludicrous): `search_bright_data_people`, `search_bright_data_companies`. `lookup_bright_data` (called Instant) finds one known company or person.

### When to use

- A population by title, industry and place, larger than a LinkedIn seat can read.
- Companies by industry, specialty, size, funding stage or founding year.
- One company from its website or LinkedIn URL: `lookup_bright_data`.

### When not to

- Revenue, store or outlet counts, franchise status, advertising: the data has no such fields. Find the companies first, then check those facts with enrichment columns.
- People filtered by their employer's size or funding: search companies first, then `find_people_by_company` or `companyNames`.
- Years of experience and team size: not fields. Leave them to the judge.
- A role at a few named companies: `target-hunt`.

### Build the query

- `titles`: equivalent job titles, one per entry, without AND, OR or quotes. A person matches when any one title has all its words, so "Nursing Director" also finds "Director of Nursing".
- `excludeTitleWords` removes noise ("assistant", "deputy", "sales") and works only together with `titles`.
- `booleanTitleExpression` is for a Boolean string the user wrote: pass it verbatim, instead of `titles`.
- `industries` are LinkedIn's labels. For anything narrower (dialysis, payroll software) use `specialtiesAny`, which looks in the about text.
- `countryCodes` are two letters: `IN`, `US`, `GB`. For companies, the country is anywhere they have an office and the city is the headquarters.
- Different kinds of filter all have to match; entries inside one filter are alternatives. Two or three filters are usually enough.

### Lookup

Pass one bare value: `stripe.com`, `https://www.linkedin.com/company/abfrl`, or a short name. A website or URL keeps only the exact match; a name brings near matches to check. No match on a website: try the company name.
<!-- search-serp-people-learn-tools-line:start -->
If that finds nothing either, use `search_google_list`.
<!-- search-serp-people-learn-tools-line:end -->

### Too many, too few

- One query reaches 1,100 rows. Split a larger population by city, industry or title band.
- Too few: drop `industries` first, or replace it with `specialtiesAny`, then add titles.
- Pass rate under about 60% on the first page: read the fail reasons, add exclusions or a tighter title, and run a new query. Do not pay for the next page.

### Limits and cost

$0.002 per record, so 25 records are $0.05 and a full query about $2.20. Probe with `want: 25`, then page on with `resumeQueryId`. Set `maxUsd` from the brief's cap.

### Worked example

```
search_bright_data_people({
  "titles": ["Nursing Director", "Nursing Superintendent", "Chief Nursing Officer"],
  "excludeTitleWords": ["assistant", "deputy"],
  "industries": ["Hospitals and Health Care"],
  "countryCodes": ["IN"],
  "want": 25,
  "maxUsd": 0.05,
  "tier": "Hospitals"
})
```
<!-- search-bright-data-people-source-section:end -->
