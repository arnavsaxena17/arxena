#!/usr/bin/env node
// Copies one project between two Arxena workspaces (local -> prod or prod -> local)
// through each server's own API: project, company, people, candidates, client
// contacts, chat messages, notes, tasks and attachments (JD and CV files), then
// the People and Companies tabs, sourcing history and your Ask AI thread.
// Records keep their ids, so a second run only sends what is new or changed.
//
//   SOURCE_TOKEN=... TARGET_TOKEN=... node packages/twenty-utils/project-transfer.mjs \
//     --project <id> --source http://arxena-5.localhost:3000 --target https://arxena.arxena.com [--apply]
//
// Tokens: the access token of a signed-in user (30 minutes in production).
// Without --apply it only reads and prints what it would write.
import assert from 'node:assert';
import { parseArgs } from 'node:util';

const BATCH = 50;
// The server refuses JSON bodies over 10 MB
const MAX_BODY_BYTES = 5_000_000;
const PAGE = 200;
const UPLOADS_AT_ONCE = 4;
const NEWS_SETTLE_MS = 20_000;
const ATTACHMENT_FILE_FIELD = '20202020-15db-460e-8166-c7b5d87ad4be';
// Set by the server, or (outreachWorkflowId) different in every workspace
const NEVER_COPIED = ['searchVector', 'createdBy', 'updatedBy', 'updatedAt', 'deletedAt', 'position', 'outreachWorkflowId', 'avatarFile'];
// Changing these on a live record starts chats or the outreach sequence, and
// each environment has its own outreach state
const NOT_UPDATED = {
  project: ['outreachStatus', 'recruiterId'],
  candidate: ['candidateFlags', 'outreachSequenceStage'],
};

const OBJECTS = {
  company: ['companies', 'Company'],
  person: ['people', 'Person'],
  project: ['projects', 'Project'],
  candidate: ['candidates', 'Candidate'],
  clientContact: ['clientContacts', 'ClientContact'],
  chatMessage: ['chatMessages', 'ChatMessage'],
  note: ['notes', 'Note'],
  noteTarget: ['noteTargets', 'NoteTarget'],
  task: ['tasks', 'Task'],
  taskTarget: ['taskTargets', 'TaskTarget'],
  attachment: ['attachments', 'Attachment'],
};

const chunk = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
export const chunkBySize = (items, maxBytes) => {
  const chunks = [];
  let size = Infinity;

  for (const item of items) {
    const bytes = Buffer.byteLength(JSON.stringify(item));

    if (size + bytes > maxBytes) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1).push(item);
    size += bytes;
  }

  return chunks;
};
const unique = (items) => [...new Set(items.filter(Boolean))];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lower = (text) => (text ?? '').trim().toLowerCase();
export const companyKey = (name) =>
  lower(name).replace(/[.,()]/g, ' ').replace(/\b(private|pvt|limited|ltd|llp|inc)\b/g, '').replace(/\s+/g, ' ').trim();
export const linkedinKey = (url) => lower(url).match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? '';
// Ids also sit inside JSON fields, so they are swapped in the serialized record
export const remapIds = (value, idMap) =>
  JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g, (id) => idMap.get(id) ?? id));
const sortKeys = (value) =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().filter((key) => key !== '__typename').map((key) => [key, sortKeys(value[key])]))
      : (value === '' ? null : value);
export const isSame = (first, second) => JSON.stringify(sortKeys(first)) === JSON.stringify(sortKeys(second));

class Workspace {
  constructor(url, token) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
  }

  async post(path, body, headers = {}) {
    return (await this.request('POST', path, body, headers)).data;
  }

  get(path) {
    return this.request('GET', path);
  }

  send(method, path, body) {
    return this.request(method, path, JSON.stringify(body), { 'content-type': 'application/json' });
  }

  async request(method, path, body, headers = {}) {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(this.url + path, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...headers },
        body,
        signal: AbortSignal.timeout(90_000),
      });
      const text = await response.text();

      if ((response.status === 429 || (path === '/graphql' && /limit reached|too many requests/i.test(text.slice(0, 500)))) && attempt < 8) {
        await sleep(10_000);
        continue;
      }
      let result;
      try {
        result = JSON.parse(text);
      } catch {
        throw new Error(`${this.url}${path} returned ${response.status}: ${text.slice(0, 300)}`);
      }
      if (!response.ok || result.errors) {
        throw new Error(`${this.url}${path} failed: ${JSON.stringify(result.errors ?? result).slice(0, 800)}`);
      }

      return result;
    }
  }

  query(query, variables = {}) {
    return this.post('/graphql', JSON.stringify({ query, variables }), { 'content-type': 'application/json' });
  }

  async loadSchema() {
    const { __schema } = await this.query(
      '{__schema{types{name inputFields{name type{name kind ofType{name kind}}}}}}',
    );

    this.types = new Map(__schema.types.map((type) => [type.name, type.inputFields]));
  }

  fields(object) {
    return (this.types.get(`${OBJECTS[object][1]}CreateInput`) ?? []).filter(
      ({ name, type }) => !NEVER_COPIED.includes(name) && !type.name?.endsWith('RelationInput'),
    );
  }

  selection(object, fieldNames) {
    return this.fields(object)
      .filter(({ name }) => fieldNames.has(name))
      .map(({ name, type }) =>
        name === 'file'
          ? 'file{fileId label url}'
          : type.kind === 'INPUT_OBJECT'
            ? `${name}{${this.types.get(type.name).map((field) => field.name).join(' ')}}`
            : name,
      )
      .join(' ');
  }

  async find(object, filter, selection) {
    const [plural, singular] = OBJECTS[object];
    const records = [];
    let after = null;

    do {
      const data = await this.query(
        `query($filter:${singular}FilterInput,$after:String){${plural}(filter:$filter,first:${PAGE},after:$after){edges{node{${selection}}} pageInfo{hasNextPage endCursor}}}`,
        { filter, after },
      );

      records.push(...data[plural].edges.map(({ node }) => node));
      after = data[plural].pageInfo.hasNextPage ? data[plural].pageInfo.endCursor : null;
    } while (after);

    return records;
  }

  async findIn(object, field, values, selection) {
    const found = [];

    for (const part of chunk(unique(values), 100)) {
      found.push(...(await this.find(object, { [field]: { in: part } }, selection)));
    }

    return found;
  }

  // Includes soft-deleted records, which still own their id
  async findDeletedIds(object, ids) {
    const found = [];

    for (const part of chunk(unique(ids), 100)) {
      found.push(...(await this.find(object, { and: [{ id: { in: part } }, { deletedAt: { is: 'NOT_NULL' } }] }, 'id')));
    }

    return new Set(found.map(({ id }) => id));
  }

  async create(object, records) {
    const [plural, singular] = OBJECTS[object];
    const mutation = `create${plural[0].toUpperCase()}${plural.slice(1)}`;

    for (const part of chunk(records, BATCH)) {
      await this.query(`mutation($data:[${singular}CreateInput!]!){${mutation}(data:$data){id}}`, { data: part });
    }
  }

  async update(object, id, data) {
    const singular = OBJECTS[object][1];

    await this.query(`mutation($id:UUID!,$data:${singular}UpdateInput!){update${singular}(id:$id,data:$data){id}}`, { id, data });
  }

  async upload(blob, name) {
    const form = new FormData();

    form.append('operations', JSON.stringify({
      query: 'mutation($file:Upload!,$field:String!){uploadFilesFieldFileByUniversalIdentifier(file:$file,fieldMetadataUniversalIdentifier:$field){id}}',
      variables: { file: null, field: ATTACHMENT_FILE_FIELD },
    }));
    form.append('map', '{"1":["variables.file"]}');
    form.append('1', blob, name);

    return (await this.post('/metadata', form)).uploadFilesFieldFileByUniversalIdentifier.id;
  }
}

const readProject = async (source, target, projectId) => {
  const shared = (object) => {
    const targetNames = new Set(target.fields(object).map(({ name }) => name));

    return `${source.selection(object, targetNames)} updatedAt`;
  };
  const byProject = { projectId: { eq: projectId } };
  const [project] = await source.find('project', { id: { eq: projectId } }, shared('project'));

  assert(project, `Project ${projectId} was not found at the source`);
  const [candidates, clientContacts] = await Promise.all([
    source.find('candidate', byProject, shared('candidate')),
    source.find('clientContact', byProject, shared('clientContact')),
  ]);
  const candidateIds = candidates.map(({ id }) => id);
  const contactIds = clientContacts.map(({ id }) => id);
  const linked = async (object, links) => {
    const rows = (await Promise.all(links.map(([field, ids]) => source.findIn(object, field, ids, shared(object))))).flat();

    return [...new Map(rows.map((row) => [row.id, row])).values()];
  };
  const targets = [['targetProjectId', [projectId]], ['targetCandidateId', candidateIds], ['targetClientContactId', contactIds]];
  const [chatMessages, noteTargets, taskTargets] = await Promise.all([
    linked('chatMessage', [['projectId', [projectId]], ['candidateId', candidateIds]]),
    linked('noteTarget', targets),
    linked('taskTarget', targets),
  ]);
  const [people, companies, notes, tasks, attachments] = await Promise.all([
    linked('person', [['id', [...candidates.map(({ peopleId }) => peopleId), ...clientContacts.map(({ personId }) => personId)]]]),
    linked('company', [['id', [project.companyId, project.clientCompanyId, project.endClientCompanyId, ...clientContacts.map(({ companyId }) => companyId)]]]),
    linked('note', [['id', noteTargets.map(({ noteId }) => noteId)]]),
    linked('task', [['id', taskTargets.map(({ taskId }) => taskId)]]),
    linked('attachment', [...targets, ['targetPersonId', candidates.map(({ peopleId }) => peopleId)], ['targetChatMessageId', chatMessages.map(({ id }) => id)]]),
  ]);

  return { company: companies, person: people, project: [project], candidate: candidates, clientContact: clientContacts, chatMessage: chatMessages, note: notes, noteTarget: noteTargets, task: tasks, taskTarget: taskTargets, attachment: attachments };
};

// The same person or company may already be at the target under another id
const matchExisting = async (source, target, records) => {
  const idMap = new Map();
  const members = 'query{workspaceMembers{edges{node{id userEmail}}}}';
  const [from, to] = await Promise.all([source.query(members), target.query(members)]);
  const memberByEmail = new Map(to.workspaceMembers.edges.map(({ node }) => [lower(node.userEmail), node.id]));
  const lostMembers = new Set();

  for (const { node } of from.workspaceMembers.edges) {
    const match = memberByEmail.get(lower(node.userEmail));

    match ? idMap.set(node.id, match) : lostMembers.add(node.id);
  }

  const sameId = new Set((await target.findIn('person', 'id', records.person.map(({ id }) => id), 'id')).map(({ id }) => id));
  const missing = records.person.filter(({ id }) => !sameId.has(id));
  const byEmail = new Map();
  const byLinkedin = new Map();

  for (const part of chunk(missing.map(({ emails }) => emails?.primaryEmail).filter(Boolean), 40)) {
    const found = await target.find('person', { or: part.map((email) => ({ emails: { primaryEmail: { ilike: email.replace(/[%_\\]/g, '\\$&') } } })) }, 'id emails{primaryEmail}');

    found.forEach((person) => byEmail.set(lower(person.emails.primaryEmail), person.id));
  }
  for (const part of chunk(unique(missing.map(({ linkedinLink }) => linkedinKey(linkedinLink?.primaryLinkUrl))), 40)) {
    const found = await target.find('person', { or: part.map((key) => ({ linkedinLink: { primaryLinkUrl: { ilike: `%/in/${key.replace(/[%_\\]/g, '\\$&')}%` } } })) }, 'id linkedinLink{primaryLinkUrl}');

    found.forEach((person) => byLinkedin.set(linkedinKey(person.linkedinLink.primaryLinkUrl), person.id));
  }
  for (const person of missing) {
    const match = byEmail.get(lower(person.emails?.primaryEmail)) ?? byLinkedin.get(linkedinKey(person.linkedinLink?.primaryLinkUrl));

    if (match) idMap.set(person.id, match);
  }
  for (const company of records.company) {
    const key = companyKey(company.name);
    const [same] = await target.find('company', { id: { eq: company.id } }, 'id');

    if (same || !key) continue;
    const found = await target.find('company', { name: { ilike: `%${key.split(' ')[0]}%` } }, 'id name');
    const match = found.find(({ name }) => companyKey(name) === key);

    if (match) idMap.set(company.id, match.id);
  }

  return { idMap, lostMembers };
};

// A member who is not at the target cannot be linked there
const dropLostMembers = (record, lostMembers) => {
  for (const field of ['recruiterId', 'assigneeId', 'workspaceMemberId']) {
    if (lostMembers.has(record[field])) record[field] = null;
  }

  return record;
};

export const prepareNew = (object, record) => {
  const { updatedAt: _updatedAt, ...data } = record;

  if (object === 'project') return { ...data, outreachStatus: 'PAUSED' };
  if (object !== 'candidate' || !data.candidateFlags) return data;

  // Pending wake-ups and an open start flag would make the target message the
  // candidate as well as the source
  return { ...data, candidateFlags: { ...data.candidateFlags, wakeUps: [], startOutreach: false } };
};

const transfer = async ({ source, target, projectId, apply }) => {
  await Promise.all([source.loadSchema(), target.loadSchema()]);
  const records = await readProject(source, target, projectId);
  const { idMap, lostMembers } = await matchExisting(source, target, records);
  const [targetProject] = await target.find('project', { id: { eq: projectId } }, 'id recruiterId');
  const recruiterId = targetProject ? targetProject.recruiterId : idMap.get(records.project[0].recruiterId) ?? null;
  // A new file or score on a candidate starts a paid agent turn for the
  // project's recruiter. With no recruiter set there is nobody to tell.
  if (apply && targetProject?.recruiterId) await target.update('project', projectId, { recruiterId: null });

  try {
    for (const [object, rows] of Object.entries(records)) {
      const counts = { source: rows.length, created: 0, updated: 0, unchanged: 0, targetNewer: 0, matchedOther: 0, deletedAtTarget: 0 };
      const own = rows.filter(({ id }) => !idMap.has(id));
      const ids = own.map(({ id }) => id);
      const names = new Set(source.fields(object).map(({ name }) => name));
      const [existing, deleted] = await Promise.all([
        target.findIn(object, 'id', ids, `${target.selection(object, names)} updatedAt`),
        target.findDeletedIds(object, ids),
      ]);
      const existingById = new Map(existing.map((record) => [record.id, record]));
      const toCreate = [];

      counts.matchedOther = rows.length - own.length;
      for (const row of own) {
        const record = dropLostMembers(remapIds(row, idMap), lostMembers);
        const current = existingById.get(row.id);

        if (deleted.has(row.id)) {
          counts.deletedAtTarget++;
        } else if (!current) {
          toCreate.push(prepareNew(object, record));
        } else if (object === 'attachment') {
          counts.unchanged++;
        } else {
          const changed = Object.fromEntries(
            Object.entries(record).filter(
              ([field, value]) => !['id', 'createdAt', 'updatedAt', ...(NOT_UPDATED[object] ?? [])].includes(field) && !isSame(value, current[field]),
            ),
          );

          if (Object.keys(changed).length === 0) counts.unchanged++;
          else if (new Date(row.updatedAt) <= new Date(current.updatedAt)) counts.targetNewer++;
          else {
            if (apply) await target.update(object, row.id, changed);
            counts.updated++;
          }
        }
      }
      if (apply && object === 'attachment') await copyFiles(source, target, toCreate);
      if (apply) await target.create(object, toCreate);
      if (apply && object === 'project' && toCreate.length > 0) await target.update('project', projectId, { recruiterId: null });
      counts.created = toCreate.length;
      console.log(object.padEnd(14), JSON.stringify(counts));
    }
  } finally {
    if (apply) {
      await sleep(NEWS_SETTLE_MS);
      // Must not hide the error that stopped the copy
      await target.update('project', projectId, { recruiterId }).then(
        () => console.log(`Recruiter on the project: ${recruiterId}`),
        (error) => console.error(`Set recruiterId ${recruiterId} on the project by hand: ${error.message}`),
      );
    }
  }

  await transferWorkingData({ source, target, projectId, idMap, apply });
};

// What is not a CRM record: the tabs live in Redis with an S3 copy, the sourcing
// history too, and the Ask AI thread in the core schema
const transferWorkingData = async ({ source, target, projectId, idMap, apply }) => {
  const path = `/outreach-command/project-transfer/${projectId}`;

  for (const tab of ['people', 'companies']) {
    const tabPath = `/outreach-command/cache/${tab}`;
    const [from, to] = await Promise.all([source, target].map((workspace) => workspace.get(`${tabPath}?projectId=${projectId}`)));
    const current = new Map(to[tab].map((row) => [row.id, row]));
    const changed = remapIds(from[tab], idMap).filter((row) => !isSame(row, current.get(row.id)));

    if (apply && tab === 'people') {
      for (const people of chunkBySize(changed, MAX_BODY_BYTES)) await target.send('POST', path, { people });
    } else if (apply && changed.length > 0) {
      const changedIds = new Set(changed.map(({ id }) => id));

      await target.send('PUT', tabPath, { projectId, companies: [...to.companies.filter(({ id }) => !changedIds.has(id)), ...changed] });
    }
    console.log(`${tab} tab`.padEnd(14), JSON.stringify({ source: from[tab].length, sent: changed.length }));
  }

  const { ledger, budget, thread } = remapIds(await source.get(path), idMap);

  if (apply) {
    await target.send('POST', path, { ledger, budget });
    for (const messages of chunkBySize(thread?.messages ?? [], MAX_BODY_BYTES)) {
      await target.send('POST', path, { thread: { title: thread.title, messages } });
    }
  }
  console.log('sourcing log  ', JSON.stringify({ source: ledger.length }));
  console.log('Ask AI thread ', JSON.stringify({ source: thread?.messages.length ?? 0 }));
};

const copyFiles = async (source, target, attachments) => {
  const queue = [...attachments];

  await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, async () => {
    for (let attachment = queue.shift(); attachment; attachment = queue.shift()) {
      const files = [];

      for (const { label, url } of attachment.file ?? []) {
        // Signed links carry the server's own SERVER_URL, not the one we reached
        const { pathname, search } = new URL(url);
        const response = await fetch(source.url + pathname + search, { signal: AbortSignal.timeout(60_000) });

        if (!response.ok) throw new Error(`Could not read ${label} (${response.status})`);
        files.push({ fileId: await target.upload(await response.blob(), label), label });
      }
      attachment.file = files;
    }
  }));
};

const selfCheck = () => {
  assert.equal(companyKey('Modern Insulators Ltd'), companyKey('Modern Insulators Limited'));
  assert.equal(linkedinKey('https://www.linkedin.com/in/Some-One/?x=1'), 'some-one');
  assert.deepEqual(chunkBySize(['aa', 'bb', 'c'], 8), [['aa', 'bb'], ['c']]);
  assert.deepEqual(chunkBySize([], 8), []);
  const id = '19547bd7-6bc8-4303-83bb-c1fb40d7f90a';
  assert.deepEqual(remapIds({ json: { member: id } }, new Map([[id, 'new']])), { json: { member: 'new' } });
  assert(isSame({ a: 1, b: '' }, { b: null, a: 1 }));
  const flags = prepareNew('candidate', { candidateFlags: { wakeUps: [1], startOutreach: true, stopChat: true } }).candidateFlags;
  assert.deepEqual(flags, { wakeUps: [], startOutreach: false, stopChat: true });
  assert.equal(prepareNew('project', { outreachStatus: 'LIVE' }).outreachStatus, 'PAUSED');
  console.log('self-check passed');
};

const { values: options } = parseArgs({
  options: {
    project: { type: 'string' },
    source: { type: 'string' },
    target: { type: 'string' },
    apply: { type: 'boolean', default: false },
    'self-check': { type: 'boolean', default: false },
  },
});

if (options['self-check']) {
  selfCheck();
} else {
  const { SOURCE_TOKEN, TARGET_TOKEN } = process.env;

  assert(options.project && options.source && options.target && SOURCE_TOKEN && TARGET_TOKEN, 'Needs --project, --source, --target, SOURCE_TOKEN and TARGET_TOKEN');
  assert(options.source !== options.target, 'Source and target are the same server');
  console.log(options.apply ? 'APPLYING' : 'Dry run: nothing is written');
  await transfer({
    source: new Workspace(options.source, SOURCE_TOKEN),
    target: new Workspace(options.target, TARGET_TOKEN),
    projectId: options.project,
    apply: options.apply,
  });
}
