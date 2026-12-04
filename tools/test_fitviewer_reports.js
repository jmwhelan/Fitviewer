// Host and Node 8 tests. No cloud calls or issues; all diagnostics are synthetic.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const app = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { diagnostics, COUNT, LIMIT } = require(path.join(app, 'diagnostics'));
const policy = require(path.join(app, 'diagnostic-schema'));
const contract = require(path.join(app, 'report-contract'));
const { preview, capture } = require(path.join(app, 'error-report'));
const fixture = JSON.parse(fs.readFileSync('docs/reporting/fixtures/report-v1.json', 'utf8'));
const copy = (value) => JSON.parse(JSON.stringify(value));
const bad = (fn, code) => assert.throws(fn, (error) => error.code === code);
async function main() {
    assert.deepStrictEqual(contract.parse(JSON.stringify(fixture)), fixture);
    const issue = contract.format(fixture);
    assert.strictEqual('# ' + issue.title + '\n\n' + issue.body + '\n', fs.readFileSync('docs/reporting/fixtures/issue-v1.md', 'utf8'));
    assert(issue.body.indexOf('\n### Selected error\n') >= 0);
    assert(issue.body.indexOf(fixture.event.id) < 0, 'event IDs do not need public exposure');
    for (const value of [Object.assign(copy(fixture), { token: 'SECRET' }), Object.assign(copy(fixture), { repository: 'other/repo' })]) bad(() => contract.normalize(value), 'invalid_report');
    const mutations = [
        [(x) => { x.schemaVersion = 2; }, 'unsupported_schema'], [(x) => { x.helperVersion = 'SECRET'; }, 'invalid_version'],
        [(x) => { x.event.path = 'PRIVATE_CLIP'; }, 'invalid_event'], [(x) => { x.event.password = 'SECRET'; }, 'invalid_event'],
        [(x) => { x.event.time = '2026-99-99T12:00:00.000Z'; }, 'invalid_time'],
        [(x) => { x.event.level = 'info'; }, 'invalid_event'], [(x) => { x.event.workerExit = 256; }, 'invalid_event'],
        [(x) => { x.event.width = Infinity; }, 'invalid_event'], [(x) => { x.context = Array(6).fill(x.context[0]); }, 'invalid_context'],
        [(x) => { x.context[0].id = x.event.id; }, 'duplicate_event_id'],
        [(x) => { x.event = x.context[0]; x.context = []; }, 'not_an_error'] ];
    mutations.forEach(([change, code]) => { const value = copy(fixture); change(value); bad(() => contract.normalize(value), code); });
    bad(() => contract.parse(' '.repeat(contract.MAX_BYTES + 1)), 'too_large');
    bad(() => contract.parse('{'), 'invalid_json');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-report-'));
    const file = path.join(dir, 'fitviewer-diagnostics.json');
    try {
        const legacy = { code: 'media_failed', time: '2026-12-04T12:00:00.000Z', elapsedMs: 42, password: 'SECRET', path: 'PRIVATE_CLIP' };
        fs.writeFileSync(file, JSON.stringify({ enabled: true, events: [legacy, legacy] }));
        const log = diagnostics(dir, '0.4.11'); await log.ready;
        assert.strictEqual(log.events().length, 2);
        const ids = log.events().map((row) => row.id);
        assert(ids.every(policy.isId)); assert.notStrictEqual(ids[0], ids[1]);
        assert(log.events().every((row) => row.appVersion === 'unknown'));
        assert(await log.flush());
        assert.strictEqual(JSON.parse(fs.readFileSync(file)).schemaVersion, 2);
        const again = diagnostics(dir, '0.4.11'); await again.ready; assert(await again.flush());
        assert.deepStrictEqual(again.events().map((row) => row.id), ids);
        assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
        for (let i = 0; i < 8; i++) log.record('helper_connected', { mode: 'recording' });
        log.record('decoder_failed', { password: 'SECRET', path: 'PRIVATE_CLIP', id: ids[0], appVersion: '9.9.9' });
        const snapshot = log.snapshot(), selected = snapshot.events[snapshot.events.length - 1];
        assert.notStrictEqual(selected.id, ids[0]); assert.strictEqual(selected.appVersion, '0.4.11');
        const made = preview(snapshot, selected.id);
        assert.strictEqual(made.report.helperVersion, 'unknown'); assert.strictEqual(made.report.context.length, 5);
        assert.strictEqual(made.sha256, crypto.createHash('sha256').update(made.json).digest('hex'));
        assert.strictEqual(contract.format(contract.parse(made.json)).body, made.body);
        snapshot.events[snapshot.events.length - 1].code = 'unsupported'; log.clear();
        assert.strictEqual(made.report.event.code, 'decoder_failed');
        assert(Object.isFrozen(made.report.context) && Object.isFrozen(made.report.event));
        assert(!/SECRET|PRIVATE_CLIP/.test(JSON.stringify(made)));
        log.record('media_failed');
        const persisted = await capture(log, log.events()[0].id);
        assert(persisted.notice.indexOf('PUBLIC') >= 0);
        const duplicate = copy(log.events()[0]);
        fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, enabled: true, events: [duplicate, duplicate] }));
        const migrated = diagnostics(dir, '0.4.11'); await migrated.ready; assert(await migrated.flush());
        assert.strictEqual(migrated.events()[0].id, duplicate.id);
        assert.notStrictEqual(migrated.events()[1].id, duplicate.id);
        const context = {};
        Object.keys(policy.ALLOWED).forEach((key) => { context[key] = policy.ALLOWED[key].slice().sort((a, b) => b.length - a.length)[0]; });
        policy.NUMERIC.forEach(([key, value]) => { context[key] = value; }); context.httpStatus = 599;
        for (let i = 0; i < COUNT + 10; i++) migrated.record('media_failed', context);
        assert(await migrated.flush()); assert(fs.statSync(file).size <= LIMIT);
        assert(migrated.events().length > 0 && migrated.events().length <= COUNT);
        const restored = diagnostics(dir, '0.4.11'); await restored.ready; assert(await restored.flush());
        assert.deepStrictEqual(restored.events().map((row) => row.id), migrated.events().map((row) => row.id));
        const original = crypto.randomBytes;
        crypto.randomBytes = () => { throw new Error('SECRET'); };
        try { migrated.record('helper_error'); } finally { crypto.randomBytes = original; }
        assert(!migrated.identityAvailable()); assert(migrated.events().length > 0);
        assert(await migrated.flush());
        const broken = diagnostics(path.join(dir, 'missing'), '0.4.11'); await broken.ready; broken.record('media_failed');
        try { await capture(broken, broken.events()[0].id); assert.fail('must fail'); } catch (error) { assert.strictEqual(error.code, 'identity_not_durable'); }
        assert(!/SECRET|PRIVATE_CLIP/.test(fs.readFileSync(file, 'utf8')));
    } finally {
        fs.readdirSync(dir).forEach((name) => fs.unlinkSync(path.join(dir, name))); fs.rmdirSync(dir);
    }
    console.log('Report contract/privacy, immutable capture, stable-ID migration, persistence and byte quotas passed on ' + process.version);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
