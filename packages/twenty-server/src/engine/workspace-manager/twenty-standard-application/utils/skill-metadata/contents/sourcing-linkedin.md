## Source: LinkedIn (the member's own account)

One tool per seat and entity. Your list only has the modes this account can use.

| Tool | Use it for |
| --- | --- |
| `search_linkedin_sales_navigator_people` | The default for people: title, seniority, function, company size, exclusions, lead and account lists |
| `search_linkedin_recruiter_people` | Candidates by skills, open to work, relocation, with a must-have or nice-to-have on each entry. Results may hide the public profile URL |
| `search_linkedin_classic_people` | No paid seat: keywords, title, company, place, school |
| `search_linkedin_sales_navigator_companies` | Growth, revenue, department size, account lists |
| `search_linkedin_classic_companies` | No Sales Navigator seat: keywords, industry, place, size |
| `search_linkedin_classic_jobs` | Job adverts. Returned to you, not written to the tab |

There is no Recruiter company search.

### When to use

Current title and employer matter, the role is outside India or senior, or the user gives a LinkedIn list or URL. Calls are free.

### When not to

- A mid-level role in India where a phone number is needed: `naukri` first.
- Thousands of people: the seat is rate-limited.
<!-- search-bright-data-people-source-section:start -->
- For thousands of people, use `bright-data`.
<!-- search-bright-data-people-source-section:end -->
- No seat with the filters you need: `harvest` has the Sales Navigator filters for a fee.

### Build the query

- Write places, industries, companies and schools as names. The server turns them into LinkedIn's ids and `resolvedNames` shows what each became. **Read it:** "Raymond" may become the wrong company. A name with no match is refused and nothing runs; `search_linkedin_parameters` lists the real ones.
- Titles by mode:
  - Sales Navigator: `role: { include: ["Head of Product", "Product Director"] }`, one plain title per entry, any one matches.
  - Recruiter: `role: [{ keywords: "\"head of product\" OR \"product director\"", priority: "MUST_HAVE", scope: "CURRENT" }]`.
  - Classic: `advanced_keywords: { title: "Head of Product" }`, one title per search and never OR: a title with OR finds nobody. Always add `keywords` for the product or industry (`"payments OR lending OR banking"`; OR works here) and `location`. A title alone brings every head of product there is.
- Keep `keywords` for what titles and filters cannot say (a product, a process). It matches anywhere on the profile, so a title in `keywords` brings people who only mention it.
- Exclude the hiring company: `company: { exclude: [...] }` in Sales Navigator, `priority: "DOESNT_HAVE"` in Recruiter.
- Functions are ids: get them from `search_linkedin_parameters` with `DEPARTMENT`.

### Lists and pasted URLs

- **Pasted search or lead list URL:** send `url` alone, unchanged. A URL that belongs to another tool is refused with that tool's name. A pasted account list URL goes to `search_linkedin_sales_navigator_companies`.
- **A saved list by name:** `search_linkedin_parameters` with `LEAD_LISTS` or `ACCOUNT_LISTS`, `limit: 100` and no keywords; take the id whose title matches, then `lead_lists: { include: ["<id>"] }` or `account_lists`.
- **Recently added connections:** `list_linkedin_relations`, with the number asked for as `limit`.

### Too many, too few

- LinkedIn shows at most 1,000 results a search. Above that, split by place, industry or title band until each slice is under 1,000, and record each slice.
- Too few: drop the industry first (many people's employers are mislabelled), then add title synonyms, then widen the place. Do not lower the seniority the brief asks for.
- Many rows failing for one reason: turn that reason into an exclusion.

### Limits and cost

Free, but rate-limited per account. On a rate limit, note it in the ledger, move to another source, and resume later with `resumeQueryId`.

### Worked example

Heads of product in Pune at software companies of 200 to 5,000 people:

```
search_linkedin_sales_navigator_people({
  "role": { "include": ["Head of Product", "Product Director", "VP Product"], "exclude": ["Product Marketing"] },
  "location": { "include": ["Pune"] },
  "industry": { "include": ["Software Development"] },
  "company_headcount": [{ "min": 201, "max": 500 }, { "min": 501, "max": 1000 }, { "min": 1001, "max": 5000 }],
  "tier": "Software"
})
```
