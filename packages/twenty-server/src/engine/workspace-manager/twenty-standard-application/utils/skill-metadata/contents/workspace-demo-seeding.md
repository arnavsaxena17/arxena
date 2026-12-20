# Workspace Demo Seeding

Transform the existing workspace into a domain-specific demo. Keep People, Companies, and Opportunities; map them to the domain and add only the custom objects and fields needed for a coherent example.

## Plan and approval

Inspect object metadata and a few existing records. Propose how standard objects map to the domain, the custom objects, fields, and key relations. Wait for approval before changes. After approval, archive existing custom objects with the cleanup skill.

## Build

Use batch tools where available and preserve dependency order:

1. Create custom objects with `create_many_object_metadata`.
2. Create non-relation fields with `create_many_field_metadata`.
3. Create relations with `create_many_relation_fields`.
4. Seed and update records with realistic, linked sample data using the relevant tools.
5. Add view fields so new fields are visible; create a small set of useful views and navigate to them.

Use valid field types and values: SELECT options are `UPPER_SNAKE_CASE`; relation names are camelCase, relation types are `MANY_TO_ONE` or `ONE_TO_MANY`, and target labels/icons are strings. Names for custom objects start lowercase and contain only alphanumeric characters. Use realistic dates and varied values. Navigate after changes when needed to inspect the result.
