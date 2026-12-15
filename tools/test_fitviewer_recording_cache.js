"use strict";
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const EventEmitter = require('events');
const source = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { recordingCache, key, clean, LIMIT } = require(path.join(source, 'recording-cache'));
const { startRecordings } = require(path.join(source, 'recordings'));
const clip = { path: '/CARDV/Movie/20261206_123456.mp4', time: '2026/12/06 12:34:56', size: 400000000 };
const flush = () => new Promise(setImmediate);
async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-list-'));
    const file = path.join(dir, 'fitviewer-recordings.json');
    let config = { apiUrl: 'http://192.168.1.254/', recordingsUrl: '' };
    const camera = { configuration: () => config };
    try {
        const cache = recordingCache(dir); await cache.ready;
        assert.strictEqual(cache.get(key(camera)), null);
        await cache.put(key(camera), [clip]);
        assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
        fs.writeFileSync(file + '.new', 'interrupted save', { mode: 0o600 });
        const restarted = recordingCache(dir); await restarted.ready;
        assert(!fs.existsSync(file + '.new'), 'interrupted staging file recovered');
        assert.deepStrictEqual(restarted.get(key(camera)), [clip]);
        const copied = restarted.get(key(camera)); copied[0].path = 'changed';
        assert.deepStrictEqual(restarted.get(key(camera)), [clip]);
        config = { apiUrl: 'http://192.168.8.1/', recordingsUrl: '' };
        assert.strictEqual(restarted.get(key(camera)), null);
        config = { apiUrl: 'http://192.168.1.254/', recordingsUrl: '' };
        const buttons = {}, labels = {}, shown = {};
        let visible = false, notify, reject, resolve, cancelled = 0, requested = 0, selected;
        camera.listRecordings = () => { requested++; return { result: new Promise((ok, no) => { resolve = ok; reject = no; }), cancel() { cancelled++; } }; };
        const ui = { text(id,v) { labels[id]=v; }, visible(id,v) { shown[id]=v; }, enabled() {},
            onClick(id, fn) { buttons[id]=fn; }, onVisible(fn) { notify=fn; }, onFocus() {},
            isVisible() { return visible; }, hasFocus() { return true; },
            open() { visible=true; notify('RECORDINGS', true); } };
        const app = new EventEmitter();
        startRecordings({ ui, app, dataDir: dir }, camera, { open(mode,p) { selected=p; }, play() {} }, restarted);
        buttons.OPEN_RECORDINGS();
        assert.strictEqual(requested, 1);
        assert(shown.RECORDING_0 && labels.RECORDINGS_STATUS.includes('cached'), 'restart cache is immediate before network response');
        assert.strictEqual(labels.RECORDING_0_DATE, clip.time);
        assert.strictEqual(labels.RECORDING_0_FILE, '20261206_123456.mp4');
        buttons.RECORDING_0(); assert.strictEqual(selected, clip.path);
        reject({code:'network'}); await flush();
        assert(shown.RECORDING_0 && labels.RECORDINGS_STATUS.includes('cached'));
        const pending = buttons.RECORDINGS_REFRESH(); resolve([]); await pending; await flush();
        assert(!shown.RECORDING_0 && labels.RECORDINGS_STATUS === 'No recordings found.');
        const older = Array.from({length: 12}, (_,i) => ({path:'/CARDV/Movie/20261206_1200'+String(i).padStart(2,'0')+'.mp4',time:null,size:1}));
        let refreshing=buttons.RECORDINGS_REFRESH(); resolve(older); await refreshing;
        buttons.RECORDINGS_NEXT(); assert(labels.RECORDINGS_STATUS.startsWith('6–'));
        const latest={path:'/CARDV/Movie/2026_1214_160000_001.mp4',time:null,size:1};
        refreshing=buttons.RECORDINGS_REFRESH();
        assert(labels.RECORDINGS_STATUS.includes('cached'));
        resolve(older.concat([latest])); await refreshing;
        assert(labels.RECORDINGS_STATUS.startsWith('1–5 of 13'));
        assert.strictEqual(labels.RECORDING_0_FILE,'2026_1214_160000_001.mp4');
        buttons.RECORDING_0(); assert.strictEqual(selected,latest.path);
        await restarted.put(key(camera), [clip]);
        visible=false; notify('RECORDINGS',false);
        buttons.OPEN_RECORDINGS();
        const late = resolve;
        visible=false; notify('RECORDINGS',false); assert(cancelled>0);
        late([]); await flush();
        assert(!shown.RECORDING_0 && labels.RECORDING_0_FILE === '', 'hidden rows cleared and late result ignored');
        assert.deepStrictEqual(restarted.get(key(camera)), [clip]);
        app.emit('shutdown');
        const good = fs.readFileSync(file);
        for (const body of ['{broken', 'x'.repeat(LIMIT+1), JSON.stringify({schema:1,key:key(camera),updated:Date.now(),clips:[Object.assign({},clip,{path:'/CARDV/Movie/%2e%2e/private.mp4'})]})]) {
            fs.writeFileSync(file, body);
            const invalid=recordingCache(dir); await invalid.ready;
            assert.strictEqual(invalid.get(key(camera)), null);
        }
        const victim=path.join(dir,'private'); fs.writeFileSync(victim,good);
        fs.unlinkSync(file); fs.symlinkSync(victim,file);
        const link=recordingCache(dir); await link.ready; assert.strictEqual(link.get(key(camera)),null);
        for (const p of ['/CARDV/Movie/%2fetc.mp4','/CARDV/Movie/../x.mp4','/CARDV/Movie/%00.mp4','http://host/x.mp4']) assert.throws(()=>clean([Object.assign({},clip,{path:p})]));
        const broken=recordingCache(path.join(dir,'missing')); await broken.ready;
        await broken.put(key(camera),[clip]); assert.deepStrictEqual(broken.get(key(camera)),[clip], 'disk failure retains in-session cache');
        console.log('Private recording cache restart, camera isolation, stale refresh, two columns, cancellation, bounds and path/symlink safety passed on ' + process.version);
    } finally {
        fs.readdirSync(dir).forEach((name)=>fs.unlinkSync(path.join(dir,name))); fs.rmdirSync(dir);
    }
}
main().catch((error)=>{ console.error(error); process.exitCode=1; });
