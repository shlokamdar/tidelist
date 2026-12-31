// A small local stand-in for the Notion API. Used by tests only, never packaged.
const http = require('node:http');

// Made-up IDs.
const DATABASE = '11111111222233334444555555555555';
const PAGE_WITH_LIST = '99999999222233334444555555555555';
const DATA_SOURCE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const LINK = `https://app.notion.com/p/${DATABASE}?v=66666666222233334444555555555555`;
const GOOD_KEY = 'ntn_mock_key_for_tests_only';

function page({ id, title, done = false, due = null, type = 'To-do', area = null }) {
  return {
    object: 'page', id,
    properties: {
      Task: { type: 'title', title: title ? [{ plain_text: title }] : [] },
      Done: { type: 'checkbox', checkbox: done },
      Due: { type: 'date', date: due ? { start: due, end: null, time_zone: null } : null },
      Type: { type: 'select', select: type ? { name: type } : null },
      Area: { type: 'select', select: area ? { name: area } : null }
    }
  };
}

async function startMock({ pageLimit = 100 } = {}) {
  const mock = { tasks: [], log: [], failNext: [], failWrites: null, noAccess: false, delay: 0, page };
  let nextId = 1;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    mock.log.push({ method: req.method, url: req.url, body, version: req.headers['notion-version'] });
    if (mock.delay) await new Promise((r) => setTimeout(r, mock.delay));
    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    const error = (status, code, headers) => send(status, { object: 'error', status, code, message: code }, headers);

    if (req.headers.authorization !== `Bearer ${GOOD_KEY}`) return error(401, 'unauthorized');
    const planned = mock.failNext.shift();
    if (planned) return error(planned.status, planned.code || 'planned', planned.headers);
    if (mock.noAccess) return error(404, 'object_not_found');
    if (mock.failWrites && !req.url.endsWith('/query')) return error(mock.failWrites, 'planned');

    if (req.method === 'GET') {
      const props = (names) => Object.fromEntries(names.map(([name, type]) => [name, { type }]));
      const known = {
        [`/v1/databases/${DATABASE}`]: { object: 'database', data_sources: [{ id: 'other-source', name: 'Other' }, { id: DATA_SOURCE, name: 'Tasks' }] },
        [`/v1/blocks/${PAGE_WITH_LIST}/children?page_size=100`]: { results: [{ type: 'paragraph', id: 'p' }, { type: 'child_database', id: DATABASE }] },
        '/v1/data_sources/other-source': { id: 'other-source', properties: props([['Name', 'title']]) },
        [`/v1/data_sources/${DATA_SOURCE}`]: { id: DATA_SOURCE, properties: props([['Task', 'title'], ['Done', 'checkbox'], ['Due', 'date'], ['Type', 'select'], ['Area', 'select']]) }
      };
      return known[req.url] ? send(200, known[req.url]) : error(404, 'object_not_found');
    }
    if (req.method === 'POST' && req.url === `/v1/data_sources/${DATA_SOURCE}/query`) {
      const rows = mock.tasks.filter((t) => t.properties.Done.checkbox === body.filter.checkbox.equals);
      const from = body.start_cursor ? Number(body.start_cursor) : 0;
      const size = Math.min(body.page_size, pageLimit);
      const more = from + size < rows.length;
      return send(200, { object: 'list', results: rows.slice(from, from + size), has_more: more, next_cursor: more ? String(from + size) : null });
    }
    if (req.method === 'POST' && req.url === '/v1/pages') {
      if (body.parent.data_source_id !== DATA_SOURCE) return error(400, 'validation_error');
      const p = body.properties;
      const made = page({ id: `new-${nextId++}`, title: p.Task.title[0].text.content, due: p.Due?.date.start, type: p.Type?.select.name, area: p.Area?.select.name });
      mock.tasks.push(made);
      return send(200, made);
    }
    const patch = req.method === 'PATCH' && /^\/v1\/pages\/([^/]+)$/.exec(req.url);
    if (patch) {
      const t = mock.tasks.find((x) => x.id === decodeURIComponent(patch[1]));
      if (!t) return error(404, 'object_not_found');
      t.properties.Done.checkbox = body.properties.Done.checkbox;
      return send(200, t);
    }
    return error(400, 'invalid_request_url');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  mock.base = `http://127.0.0.1:${server.address().port}`;
  mock.stop = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  return mock;
}

module.exports = { startMock, GOOD_KEY, LINK, DATABASE, DATA_SOURCE, PAGE_WITH_LIST };
