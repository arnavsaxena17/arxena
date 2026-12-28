## Source: Google and web lists

`search_web_list` has an LLM search the web and list what it finds, each row with the page that named it.
<!-- search-serp-people-learn-tools-line:start -->
`search_google_list` runs one Google search and writes the people or companies it finds to the tab. `google_serp_search` returns raw results to you and writes nothing.
<!-- search-serp-people-learn-tools-line:end -->

### When to use

| Need | Call |
| --- | --- |
<!-- search-serp-people-provider-row:start -->
| Who holds a role at one company | `search_google_list`, people: `site:linkedin.com/in "head of nursing" "Apollo Hospitals"` |
| A person's LinkedIn URL | `google_serp_search`: `"Ashish Kumar" Salesforce linkedin` |
| A company's LinkedIn page | `google_serp_search`: `apollohospitals.com linkedin` |
<!-- search-serp-people-provider-row:end -->
| Speakers, award winners, association members, people in the news | `search_web_list`, in plain words |

### When not to

- A population by title and place: use a database. Google gives about 100 results a query and no filters.
- A role at several named companies: `find_people_by_company` runs Google itself.
- One search per person to find LinkedIn URLs: `fetch_linkedin_profiles` does that for rows with a name and a company.

### Build the query

- Google: put the title and the company in quotes, add `site:linkedin.com/in` for people or `site:linkedin.com/company` for companies. One title per query works better than a long OR. Add a city as a plain word.
- Web list: name the list, the year and the place ("speakers at Nasscom Product Conclave 2026"). One list per call.

### Field nuances

- A snippet gives name, title and company at best. Everything else is unknown until the profile is fetched.
- Google shows old titles. A result, an AI Overview or a news page is a lead, not proof that someone holds the role now.
- Check the company name on a LinkedIn company result before using its URL.

### Too many, too few

- Noise: quote more, or add `-jobs -hiring`.
- Nothing: drop the quotes on the title, then the `site:` filter.
- `search_web_list` returns at most 20 rows: split by year, city or category for more.

### Limits and cost

Google is billed per request of 10 results. Web lists have a small model cost per call.

<!-- search-serp-people-provider-row:start -->
### Worked example

```
search_google_list({
  "entity": "people",
  "googleQuery": "site:linkedin.com/in \"regional sales manager\" \"Zoho\" Chennai",
  "maxUsd": 0.02
})
```
<!-- search-serp-people-provider-row:end -->
