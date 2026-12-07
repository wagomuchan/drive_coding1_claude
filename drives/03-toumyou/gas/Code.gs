/**
 * 豆苗  Google Apps Script（サーバー側）
 *
 * スプレッドシートの「拡張機能 → Apps Script」に全部貼り付ける
 * 手順は drives/03-toumyou/SETUP.md
 *
 *   GET  ?id=…            畑・ランキング・自分の数
 *   POST action=harvest   まとめて収穫（1本ずつ早い者勝ち）
 *   POST action=rename    ニックネームを変える
 *
 * 先月のチャンピオンのIDは「歴代チャンピオン」シートのD列にだけ置く
 * 画面に返すのは「あなたは先月のチャンピオンか」（vault）だけ
 * 育ちきる時刻は画面に送らない。送るのは育ち具合（0〜10）と収穫できるかだけ
 */

// ▼ 育つ速さは GitHub の speed.json で決める（Claude Code が書き換える）
//   ここを変えなくていい 読めなかったときだけ下の値を使う
const SPEED_URL = 'https://wagomuchan.github.io/drive_coding1_claude/drives/03-toumyou/speed.json';
const SPEED_CACHE_SEC = 300;   // 5分覚えておく

// 読めなかったとき用 育ちきるまで 1本ごとにこの間でランダム
const GROW_MIN_MS = 1 * 60 * 60 * 1000;
const GROW_MAX_MS = 3 * 60 * 60 * 1000;

const CELL_COUNT = 30;
const STEPS = 10;        // 育ち具合の段階
const NAME_MAX = 12;
const TOP_N = 10;
const CACHE_SEC = 5;     // 10秒ごとに読まれるので少しだけ覚えておく
const TZ = 'Asia/Tokyo';
// ランキングの本格始動 この月より前のチャンピオンは記録しない（11月はプレ期間）
const RANKING_START = '2026-12';

// 読めなかったとき用 スピードアップの日
const DEFAULT_BOOSTS = [{ day: '2026-11-30', times: 20 }];

const FIELD_SHEET = '畑';
const FIELD_HEADERS = ['マス', '収穫した時刻', '育ちきる時刻', '収穫した人', '収穫した人のID', '収穫された回数'];
const USER_SHEET = 'ユーザー';
const USER_HEADERS = ['ID', 'ニックネーム', '累計', '今月の数', 'どの月の数か', '最後に収穫した時刻'];
const CHAMP_SHEET = '歴代チャンピオン';
const CHAMP_HEADERS = ['月', 'ニックネーム', '本数', 'ID'];   // ID は同点なら , でつなぐ
// 収穫ログ 怪しい人を見分ける用 画面には出さない
const LOG_SHEET = '収穫ログ';
const LOG_HEADERS = ['時刻', 'ID', 'ニックネーム', '取れた本数', '取れなかった本数', 'そのとき育っていた本数', '前の収穫から（分）', '育ってから取るまで（分・平均）', '直前に画面を見ていた'];
const SEEN_SEC = 120;   // 画面を見ていた とみなす長さ


function doGet(e)
{
    try {
        const id = e && e.parameter && isId_(e.parameter.id) ? e.parameter.id : '';
        if (id) {
            try {
                CacheService.getScriptCache().put('seen_' + id, '1', SEEN_SEC);//画面を開いてる
            } catch (err) {
                // だめでもいい
            }
        }
        checkMonth_(false);
        const state = getState_();
        return json_(Object.assign({ ok: true }, buildView_(state, id, Date.now())));
    } catch (err) {
        console.error(err);
        return json_({ ok: false, error: '畑でエラーが起きました。' });
    }
}

function doPost(e)
{
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(10000);
    } catch (err) {
        return json_({ ok: false, code: 'busy', error: '畑が混み合っています。少し待ってからもう一度どうぞ。' });
    }

    try {
        let body;
        try {
            body = JSON.parse(e.postData.contents);
        } catch (err) {
            return json_({ ok: false, code: 'invalid', error: 'データの形式が正しくありません。' });
        }
        if (!body || typeof body !== 'object' || !isId_(body.clientId)) {
            return json_({ ok: false, code: 'invalid', error: 'ブラウザの識別情報が正しくありません。ページを読み込み直してください。' });
        }

        checkMonth_(true);
        if (body.action === 'harvest') {
            return json_(harvest_(body));
        }
        if (body.action === 'rename') {
            return json_(rename_(body));
        }
        return json_({ ok: false, code: 'invalid', error: 'データの形式が正しくありません。' });
    } catch (err) {
        console.error(err);
        return json_({ ok: false, error: '畑でエラーが起きました。' });
    } finally {
        lock.releaseLock();
    }
}//finished


// ------------------------------------------------------------
// 収穫
// ------------------------------------------------------------

function harvest_(body)
{
    // 番号 0〜29 重なりなし 30本まで
    if (!Array.isArray(body.cells) || body.cells.length === 0 || body.cells.length > CELL_COUNT) {
        return { ok: false, code: 'invalid', error: '収穫する豆苗が正しくありません。' };
    }
    let wanted = [];
    for (let i = 0; i < body.cells.length; i++) {
        const k = body.cells[i];
        if (typeof k !== 'number' || k % 1 !== 0 || k < 0 || k >= CELL_COUNT) {
            return { ok: false, code: 'invalid', error: '収穫する豆苗が正しくありません。' };
        }
        if (wanted.indexOf(k) < 0) wanted.push(k);
    }

    const id = body.clientId;
    const now = Date.now();
    const cm = monthKey_(new Date(now));
    const fieldSheet = getFieldSheet_();
    const cells = readCells_(fieldSheet);
    const userSheet = getSheet_(USER_SHEET, USER_HEADERS);
    const users = readUsers_(userSheet);
    const names = nameMap_(users);

    let user = null;
    for (let i = 0; i < users.length; i++) {
        if (users[i].id === id) user = users[i];
    }
    let name = user ? user.name : cleanName_(body.name);
    if (name === '' || countChars_(name) > NAME_MAX) {
        name = '豆苗ハンター' + (1 + Math.floor(Math.random() * 999));
    }

    // ログ用 取る前の様子
    let readyCount = 0;
    for (let i = 0; i < cells.length; i++) {
        if (readyAt_(cells[i]) <= now) readyCount++;
    }
    const prevAt = user ? user.lastAt : 0;
    let waitSum = 0;
    let waitCount = 0;

    let got = [];
    let taken = [];
    for (let i = 0; i < wanted.length; i++) {
        const k = wanted[i];
        const c = cells[k];
        if (readyAt_(c) > now) {
            // 先を越された or まだ育ってない
            taken.push({ i: k, by: names[c.byId] || c.byName || '' });
            continue;
        }
        const was = readyAt_(c);
        if (c.h > 0 && was > 0) {
            waitSum += now - was;//育ってから何ms
            waitCount++;
        }
        c.h = now;
        const sp = speed_();
        c.r = now + sp.minMs + Math.floor(Math.random() * (sp.maxMs - sp.minMs));
        c.byId = id;
        c.byName = name;
        c.n++;
        got.push(k);
    }

    if (got.length > 0) {
        writeCells_(fieldSheet, cells);
        if (!user) {
            user = { row: 0, id: id, name: name, total: 0, month: 0, monthKey: cm, lastAt: 0 };
            users.push(user);
        }
        if (user.monthKey !== cm) {
            user.month = 0;//月が変わった
            user.monthKey = cm;
        }
        user.total += got.length;
        user.month += got.length;
        user.lastAt = now;
        writeUser_(userSheet, user);
    }
    CacheService.getScriptCache().remove('state');

    try {
        writeLog_(now, id, user ? user.name : name, got.length, taken.length, readyCount, prevAt, waitCount > 0 ? waitSum / waitCount : -1);
    } catch (err) {
        console.error(err);//ログだめでも収穫は成功
    }

    const state = makeState_(cm, cells, users, readChampion_(cm));
    return Object.assign({ ok: true, got: got, taken: taken }, buildView_(state, id, now));
}

function writeLog_(now, id, name, gotN, takenN, readyCount, prevAt, waitMs)
{
    let seen = null;
    try {
        seen = CacheService.getScriptCache().get('seen_' + id);
    } catch (err) {
        seen = null;
    }
    const min = function (ms) { return Math.round(ms / 6000) / 10; };//分 小数1けた
    getSheet_(LOG_SHEET, LOG_HEADERS).appendRow([
        new Date(now),
        asText_(id),
        asText_(name),
        gotN,
        takenN,
        readyCount,
        prevAt > 0 ? min(now - prevAt) : '',
        waitMs >= 0 ? min(waitMs) : '',
        seen ? 'はい' : 'いいえ',
    ]);
}

function rename_(body)
{
    const name = cleanName_(body.name);
    if (name === '' || countChars_(name) > NAME_MAX) {
        return { ok: false, code: 'invalid', error: 'ニックネームは1〜' + NAME_MAX + '文字です。' };
    }
    const id = body.clientId;
    const cm = monthKey_(new Date());
    const userSheet = getSheet_(USER_SHEET, USER_HEADERS);
    const users = readUsers_(userSheet);
    let user = null;
    for (let i = 0; i < users.length; i++) {
        if (users[i].id === id) user = users[i];
    }
    if (!user) {
        user = { row: 0, id: id, name: name, total: 0, month: 0, monthKey: cm, lastAt: 0 };
        users.push(user);
    }
    user.name = name;
    writeUser_(userSheet, user);
    CacheService.getScriptCache().remove('state');

    const state = makeState_(cm, readCells_(getFieldSheet_()), users, readChampion_(cm));
    return Object.assign({ ok: true }, buildView_(state, id, Date.now()));
}

// ------------------------------------------------------------
// 画面に返すもの
// ------------------------------------------------------------

// state はキャッシュに入れる形（時刻はミリ秒）
function getState_()
{
    const cache = CacheService.getScriptCache();
    const hit = cache.get('state');
    if (hit) {
        try {
            return JSON.parse(hit);
        } catch (err) {
            // こわれてたら読み直す
        }
    }
    const cm = monthKey_(new Date());
    const state = makeState_(cm, readCells_(getFieldSheet_()), readUsers_(getSheet_(USER_SHEET, USER_HEADERS)), readChampion_(cm));
    try {
        cache.put('state', JSON.stringify(state), CACHE_SEC);
    } catch (err) {
        // 大きすぎ→キャッシュなしでいい
    }
    return state;
}

function makeState_(cm, cells, users, champion)
{
    let list = [];
    for (let i = 0; i < users.length; i++) {
        const u = users[i];
        list.push({ id: u.id, name: u.name, total: u.total, month: u.monthKey === cm ? u.month : 0, lastAt: u.lastAt });
    }
    // 今月の数が多い順 同じなら先に取った人
    list.sort(function (a, b) {
        if (b.month !== a.month) return b.month - a.month;
        return a.lastAt - b.lastAt;
    });
    return { monthKey: cm, cells: cells, users: list, champion: champion };
}

function buildView_(state, id, now)
{
    let names = {};
    for (let i = 0; i < state.users.length; i++) {
        names[state.users[i].id] = state.users[i].name;
    }

    let field = [];
    for (let i = 0; i < state.cells.length; i++) {
        const c = state.cells[i];
        const by = names[c.byId] || c.byName || '';
        const r = readyAt_(c);
        if (r <= now) {
            field.push({ g: STEPS, ok: true, by: by, n: c.n });
            continue;
        }
        let g = Math.floor((now - c.h) / (r - c.h) * STEPS);
        if (!(g >= 0)) g = 0;//NaNも
        if (g > STEPS - 1) g = STEPS - 1;
        field.push({ g: g, ok: false, by: by, n: c.n });
    }

    let ranking = [];
    let me = null;
    let rank = 0;
    let prev = -1;
    for (let i = 0; i < state.users.length; i++) {
        const u = state.users[i];
        if (u.month > 0 && u.month !== prev) {
            rank = i + 1;
            prev = u.month;
        }
        if (u.month > 0 && ranking.length < TOP_N) {
            ranking.push({ rank: rank, name: u.name, month: u.month, me: u.id === id });
        }
        if (id && u.id === id) {
            me = { name: u.name, total: u.total, month: u.month, rank: u.month > 0 ? rank : 0 };
        }
    }

    // ほかの人のIDは送らない
    const champ = state.champion;
    let champion = null;
    let vault = false;
    if (champ) {
        champion = { month: champ.month, name: champ.name, count: champ.count };
        vault = id !== '' && (champ.ids || []).indexOf(id) >= 0;
    }

    const boost = boostOf_(now);//今日の倍率 なければ1

    return { field: field, ranking: ranking, me: me, champion: champion, vault: vault, monthKey: state.monthKey, boost: boost };
}

// ------------------------------------------------------------
// 月の切り替え 先月の1位を歴代チャンピオンに
// ------------------------------------------------------------

function checkMonth_(locked)
{
    const props = PropertiesService.getScriptProperties();
    const cm = monthKey_(new Date());
    const last = props.getProperty('lastMonth');
    if (last === cm) return;
    if (!last) {
        props.setProperty('lastMonth', cm);//公開した月
        return;
    }

    let lock = null;
    if (!locked) {
        lock = LockService.getScriptLock();
        if (!lock.tryLock(5000)) return;//次の人がやる
    }
    try {
        if (props.getProperty('lastMonth') === cm) return;
        const users = readUsers_(getSheet_(USER_SHEET, USER_HEADERS));
        let best = 0;
        for (let i = 0; i < users.length; i++) {
            if (users[i].monthKey === last && users[i].month > best) best = users[i].month;
        }
        if (best > 0 && last >= RANKING_START) {
            let names = [];
            let ids = [];
            for (let i = 0; i < users.length; i++) {
                if (users[i].monthKey === last && users[i].month === best) {
                    names.push(users[i].name);
                    ids.push(users[i].id);
                }
            }
            getChampSheet_().appendRow([asText_(last), asText_(names.join('・')), best, asText_(ids.join(','))]);
        }
        props.setProperty('lastMonth', cm);
        CacheService.getScriptCache().remove('state');
    } finally {
        if (lock) lock.releaseLock();
    }
}

function readChampion_(cm)
{
    const prev = prevMonth_(cm);
    const sheet = getChampSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return null;
    const rows = sheet.getRange(2, 1, lastRow - 1, CHAMP_HEADERS.length).getValues();
    for (let i = rows.length - 1; i >= 0; i--) {
        if (toMonth_(rows[i][0]) === prev) {
            const ids = String(rows[i][3]).split(',').map(function (x) { return x.trim(); }).filter(isId_);
            return { month: prev, name: String(rows[i][1]), count: Number(rows[i][2]) || 0, ids: ids };
        }
    }
    return null;
}

// 前の版で作ったシートは ID の見出しがない→足す
function getChampSheet_()
{
    const sheet = getSheet_(CHAMP_SHEET, CHAMP_HEADERS);
    const head = sheet.getRange(1, 1, 1, CHAMP_HEADERS.length).getValues()[0];
    if (String(head[3]) === '') {
        sheet.getRange(1, 4).setValue(CHAMP_HEADERS[3]);
    }
    return sheet;
}

// ------------------------------------------------------------
// シート
// ------------------------------------------------------------

function getSheet_(name, headers)
{
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
        sheet = ss.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
        sheet.appendRow(headers);
        sheet.setFrozenRows(1);
    }
    return sheet;
}

// 30マスなかったら足す 最初は全部育ちきり
function getFieldSheet_()
{
    const sheet = getSheet_(FIELD_SHEET, FIELD_HEADERS);
    const n = sheet.getLastRow() - 1;
    if (n < CELL_COUNT) {
        let rows = [];
        for (let i = n; i < CELL_COUNT; i++) {
            rows.push([i + 1, '', '', '', '', 0]);
        }
        sheet.getRange(n + 2, 1, rows.length, FIELD_HEADERS.length).setValues(rows);
    }
    return sheet;
}

function readCells_(sheet)
{
    const rows = sheet.getRange(2, 1, CELL_COUNT, FIELD_HEADERS.length).getValues();
    let cells = [];
    for (let i = 0; i < CELL_COUNT; i++) {
        const r = rows[i];
        cells.push({
            h: toMs_(r[1]),
            r: toMs_(r[2]),   // 0 = 育ちきり
            byName: String(r[3]),
            byId: String(r[4]),
            n: Number(r[5]) || 0,
        });
    }
    return cells;
}

function writeCells_(sheet, cells)
{
    let rows = [];
    for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        rows.push([i + 1, c.h ? new Date(c.h) : '', c.r ? new Date(c.r) : '', asText_(c.byName), asText_(c.byId), c.n]);
    }
    sheet.getRange(2, 1, rows.length, FIELD_HEADERS.length).setValues(rows);
}

function readUsers_(sheet)
{
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];
    const rows = sheet.getRange(2, 1, lastRow - 1, USER_HEADERS.length).getValues();
    let users = [];
    for (let i = 0; i < rows.length; i++) {
        const id = String(rows[i][0]);
        if (!isId_(id)) continue;//空行とか
        users.push({
            row: i + 2,
            id: id,
            name: String(rows[i][1]).trim() || '豆苗ハンター',
            total: Number(rows[i][2]) || 0,
            month: Number(rows[i][3]) || 0,
            monthKey: toMonth_(rows[i][4]),
            lastAt: toMs_(rows[i][5]),
        });
    }
    return users;
}

function writeUser_(sheet, u)
{
    const row = [asText_(u.id), asText_(u.name), u.total, u.month, asText_(u.monthKey), u.lastAt ? new Date(u.lastAt) : ''];
    if (u.row > 0) {
        sheet.getRange(u.row, 1, 1, USER_HEADERS.length).setValues([row]);
    } else {
        sheet.appendRow(row);
        u.row = sheet.getLastRow();
    }
}

function nameMap_(users)
{
    let names = {};
    for (let i = 0; i < users.length; i++) {
        names[users[i].id] = users[i].name;
    }
    return names;
}

// ------------------------------------------------------------
// こまかいの
// ------------------------------------------------------------

function isId_(id)
{
    return typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}

function cleanName_(s)
{
    return typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim() : '';
}

// 見た目の文字数 だいたい
function countChars_(s)
{
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
        let count = 0;
        const it = new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(s);
        for (const seg of it) {
            count++;
        }
        return count;
    }
    return Array.from(s).length;
}

// ------------------------------------------------------------
// 育つ速さ speed.json
// ------------------------------------------------------------

let speedMemo_ = null;

function speed_()
{
    if (!speedMemo_) speedMemo_ = loadSpeed_(false);
    return speedMemo_;
}

function defaultSpeed_()
{
    return { minMs: GROW_MIN_MS, maxMs: GROW_MAX_MS, boosts: DEFAULT_BOOSTS, from: 'Code.gs' };
}

// force:true →キャッシュ見ないで読みに行く
function loadSpeed_(force)
{
    const cache = CacheService.getScriptCache();
    if (!force) {
        const hit = cache.get('speed');
        if (hit) {
            try {
                return JSON.parse(hit);
            } catch (err) {
                // 読み直す
            }
        }
    }
    let sp = null;
    try {
        // ?t= GitHub Pages の古いのをよけたい
        const res = UrlFetchApp.fetch(SPEED_URL + '?t=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
        if (res.getResponseCode() === 200) {
            sp = cleanSpeed_(JSON.parse(res.getContentText()));
        }
    } catch (err) {
        console.error(err);
    }
    if (sp) {
        cache.put('speed', JSON.stringify(sp), SPEED_CACHE_SEC);
        cache.put('speedLast', JSON.stringify(sp), 21600);//読めないとき用 6時間
        return sp;
    }
    //だめ→前に読めたの→Code.gs の値
    const last = cache.get('speedLast');
    if (last) {
        try {
            sp = JSON.parse(last);
        } catch (err) {
            sp = null;
        }
    }
    sp = sp || defaultSpeed_();
    cache.put('speed', JSON.stringify(sp), 60);//1分あけてまた読む
    return sp;
}

// 変な値なら null
function cleanSpeed_(raw)
{
    if (!raw || typeof raw !== 'object') return null;
    const min = Number(raw.growMinMinutes);
    const max = Number(raw.growMaxMinutes);
    if (!(min >= 0.1) || !(max >= min) || max > 7 * 24 * 60) return null;
    let boosts = [];
    if (Array.isArray(raw.boosts)) {
        for (let i = 0; i < raw.boosts.length; i++) {
            const b = raw.boosts[i];
            const t = b ? Number(b.times) : NaN;
            if (b && /^\d{4}-\d{2}-\d{2}$/.test(String(b.day)) && t >= 1 && t <= 1000) {
                boosts.push({ day: String(b.day), times: t });
            }
        }
    }
    return { minMs: Math.round(min * 60 * 1000), maxMs: Math.round(max * 60 * 1000), boosts: boosts, from: 'speed.json' };
}

function dayKey_(ms)
{
    return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd');
}

// その日の倍率 なければ1
function boostOf_(ms)
{
    const day = dayKey_(ms);
    const boosts = speed_().boosts;
    for (let i = 0; i < boosts.length; i++) {
        if (boosts[i].day === day) return boosts[i].times;
    }
    return 1;
}

// 育ちきる時刻 スピードアップの日に収穫したのは縮める
// 収穫した日で決まる→日付が変わっても戻らない
// シートの「育ちきる時刻」はふつうの速さのまま
function readyAt_(c)
{
    if (c.h > 0 && c.r > c.h) {
        const k = boostOf_(c.h);
        if (k > 1) return c.h + Math.floor((c.r - c.h) / k);
    }
    return c.r;
}

// エディタで▶実行して確かめる用 外部につなぐ許可もここで出る
function checkSpeed()
{
    const sp = loadSpeed_(true);
    console.log('どこから：' + sp.from);
    console.log('ふだん：' + (sp.minMs / 60000) + '〜' + (sp.maxMs / 60000) + '分');
    console.log('スピードアップの日：' + JSON.stringify(sp.boosts));
    console.log('今日の倍率：' + boostOf_(Date.now()));
}

function monthKey_(d)
{
    return Utilities.formatDate(d, TZ, 'yyyy-MM');
}

function prevMonth_(cm)
{
    let y = Number(cm.slice(0, 4));
    let m = Number(cm.slice(5, 7)) - 1;
    if (m === 0) {
        m = 12;
        y = y - 1;
    }
    return y + '-' + (m < 10 ? '0' + m : String(m));
}

// 作者が手で書き換えて日付になっちゃっても読めるように
function toMonth_(v)
{
    if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
    return String(v).trim();
}

function toMs_(v)
{
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'number') return v;
    if (v === '' || v === null) return 0;
    const t = new Date(String(v)).getTime();
    return isFinite(t) ? t : 0;
}

// 先頭に ' →数式や日付に勝手に変わらない
function asText_(v)
{
    return v === '' ? '' : "'" + v;
}

function json_(obj)
{
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
