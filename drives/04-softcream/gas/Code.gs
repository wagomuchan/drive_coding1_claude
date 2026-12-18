/**
 * ソフトクリーム  Google Apps Script（サーバー側）
 *
 * スプレッドシートの「拡張機能 → Apps Script」に全部貼り付ける
 * 手順は drives/04-softcream/SETUP.md
 *
 *   GET  ?id=…            歴代ランキング・自分の記録
 *   POST action=start     始めた時刻を覚えて playId を返す
 *   POST action=finish    記録を送る（遊んだ時間に見合わない高さは弾く）
 *   POST action=rename    ニックネームを変える
 */

// ▼ クリームの出る速さ（m/秒）tower.js の CREAM_RATE と同じにする！
const CREAM_RATE = 0.05;
const ALLOW = 1.05;       // 時計のずれ用 5%
const ALLOW_M = 0.3;      // 通信のずれ用

const NAME_MAX = 12;
const TOP_N = 10;
const START_PER_MIN = 12; // 1分に始められる回数
const CACHE_SEC = 5;

const PLAY_SHEET = 'プレイ';
const PLAY_HEADERS = ['プレイID', 'ID', '開始時刻', '終了時刻', '高さ（m）', '通ったか', '弾いた理由'];
const USER_SHEET = 'ユーザー';
const USER_HEADERS = ['ID', 'ニックネーム', '自己ベスト（m）', '自己ベストの時刻', '遊んだ回数'];


function doGet(e)
{
    try {
        const id = e && e.parameter && isId_(e.parameter.id) ? e.parameter.id : '';
        return json_(Object.assign({ ok: true }, buildView_(readUsersCached_(), id)));
    } catch (err) {
        console.error(err);
        return json_({ ok: false, error: 'サーバーでエラーが起きました。' });
    }
}

function doPost(e)
{
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(10000);
    } catch (err) {
        return json_({ ok: false, code: 'busy', error: '混み合っています。少し待ってからもう一度どうぞ。' });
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

        if (body.action === 'start') {
            return json_(start_(body));
        }
        if (body.action === 'finish') {
            return json_(finish_(body));
        }
        if (body.action === 'rename') {
            return json_(rename_(body));
        }
        return json_({ ok: false, code: 'invalid', error: 'データの形式が正しくありません。' });
    } catch (err) {
        console.error(err);
        return json_({ ok: false, error: 'サーバーでエラーが起きました。' });
    } finally {
        lock.releaseLock();
    }
}//finished


// ------------------------------------------------------------
// 始める
// ------------------------------------------------------------

function start_(body)
{
    const id = body.clientId;
    const cache = CacheService.getScriptCache();
    const key = 'starts_' + id;
    const count = Number(cache.get(key) || 0);
    if (count >= START_PER_MIN) {
        return { ok: false, code: 'too-many', error: '始めるのが速すぎます。少し待ってからどうぞ。' };
    }
    cache.put(key, String(count + 1), 60);//だいたい1分

    const playId = Utilities.getUuid();
    const sheet = getSheet_(PLAY_SHEET, PLAY_HEADERS);
    sheet.appendRow([playId, id, new Date(), '', '', '', '']);
    cache.put('play_' + playId, String(sheet.getLastRow()), 21600);
    return { ok: true, playId: playId };
}

// ------------------------------------------------------------
// 終わった
// ------------------------------------------------------------

function finish_(body)
{
    const id = body.clientId;
    const playId = typeof body.playId === 'string' ? body.playId : '';
    const h = body.height;
    if (!isId_(playId)) {
        return { ok: false, code: 'invalid', error: '記録の形式が正しくありません。' };
    }
    if (typeof h !== 'number' || !isFinite(h) || h <= 0) {
        return { ok: false, code: 'invalid', error: '記録の形式が正しくありません。' };
    }

    const sheet = getSheet_(PLAY_SHEET, PLAY_HEADERS);
    const row = findPlayRow_(sheet, playId);
    if (!row) {
        return { ok: false, code: 'invalid', error: 'このプレイは見つかりませんでした。' };
    }
    const r = sheet.getRange(row, 1, 1, PLAY_HEADERS.length).getValues()[0];
    if (String(r[1]) !== id) {
        return { ok: false, code: 'invalid', error: 'このプレイは見つかりませんでした。' };
    }
    if (r[3] !== '') {
        return { ok: false, code: 'used', error: 'この記録はもう送られています。' };
    }

    const now = new Date();
    const startMs = toMs_(r[2]);
    const sec = (now.getTime() - startMs) / 1000;
    const maxH = CREAM_RATE * sec * ALLOW + ALLOW_M;
    const height = Math.round(h * 1000) / 1000;
    let accepted = true;
    let reason = '';
    if (!startMs || sec < 0) {
        accepted = false;
        reason = '開始時刻がおかしい';
    } else if (height > maxH) {
        accepted = false;
        reason = '時間のわりに高すぎる（最大 ' + (Math.round(maxH * 100) / 100) + ' m）';
    }
    sheet.getRange(row, 4, 1, 4).setValues([[now, height, accepted ? 'はい' : 'いいえ', reason]]);
    CacheService.getScriptCache().remove('play_' + playId);

    const name = cleanName_(body.name);
    const userSheet = getSheet_(USER_SHEET, USER_HEADERS);
    const users = readUsers_(userSheet);
    let user = null;
    for (let i = 0; i < users.length; i++) {
        if (users[i].id === id) user = users[i];
    }
    if (!user) {
        user = { row: 0, id: id, name: '', best: 0, bestAt: 0, plays: 0 };
        users.push(user);
    }
    if (name !== '' && countChars_(name) <= NAME_MAX) {
        user.name = name;
    }
    if (user.name === '') {
        user.name = 'ソフトクリーム職人';
    }
    user.plays++;
    if (accepted && height > user.best) {
        user.best = height;
        user.bestAt = now.getTime();
    }
    writeUser_(userSheet, user);
    CacheService.getScriptCache().remove('users');

    return Object.assign({ ok: true, accepted: accepted }, buildView_(users, id));
}

// キャッシュに行番号 なければ探す
function findPlayRow_(sheet, playId)
{
    const c = CacheService.getScriptCache().get('play_' + playId);
    if (c) {
        const row = Number(c);
        if (row >= 2 && String(sheet.getRange(row, 1).getValue()) === playId) {
            return row;
        }
    }
    const found = sheet.getRange('A:A').createTextFinder(playId).matchEntireCell(true).findNext();
    return found ? found.getRow() : 0;
}

// ------------------------------------------------------------
// 名前
// ------------------------------------------------------------

function rename_(body)
{
    const name = cleanName_(body.name);
    if (name === '' || countChars_(name) > NAME_MAX) {
        return { ok: false, code: 'invalid', error: 'ニックネームは1〜' + NAME_MAX + '文字です。' };
    }
    const id = body.clientId;
    const userSheet = getSheet_(USER_SHEET, USER_HEADERS);
    const users = readUsers_(userSheet);
    let user = null;
    for (let i = 0; i < users.length; i++) {
        if (users[i].id === id) user = users[i];
    }
    if (!user) {
        user = { row: 0, id: id, name: name, best: 0, bestAt: 0, plays: 0 };
        users.push(user);
    }
    user.name = name;
    writeUser_(userSheet, user);
    CacheService.getScriptCache().remove('users');
    return Object.assign({ ok: true }, buildView_(users, id));
}

// ------------------------------------------------------------
// 画面に返すもの
// ------------------------------------------------------------

function buildView_(users, id)
{
    let list = users.filter(function (u) { return u.best > 0; });
    list.sort(function (a, b) {
        if (b.best !== a.best) return b.best - a.best;
        return a.bestAt - b.bestAt;//同じなら先に出した人
    });
    let ranking = [];
    let me = null;
    let rank = 0;
    for (let i = 0; i < list.length; i++) {
        const u = list[i];
        if (i === 0 || list[i - 1].best !== u.best) {
            rank = i + 1;
        }
        //同じ高さは同じ順位
        if (i < TOP_N) {
            ranking.push({ rank: rank, name: u.name, best: u.best, me: u.id === id });
        }
        if (u.id === id) {
            me = { name: u.name, best: u.best, rank: rank };
        }
    }
    return { ranking: ranking, me: me };
}

function readUsersCached_()
{
    const cache = CacheService.getScriptCache();
    const c = cache.get('users');
    if (c) {
        try {
            return JSON.parse(c);
        } catch (err) {
            // 読み直す
        }
    }
    const users = readUsers_(getSheet_(USER_SHEET, USER_HEADERS));
    try {
        cache.put('users', JSON.stringify(users), CACHE_SEC);
    } catch (err) {
        // 大きすぎたら覚えない
    }
    return users;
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

function readUsers_(sheet)
{
    const last = sheet.getLastRow();
    if (last < 2) {
        return [];
    }
    const rows = sheet.getRange(2, 1, last - 1, USER_HEADERS.length).getValues();
    let users = [];
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const id = String(r[0]);
        if (!isId_(id)) {
            continue;
        }
        const best = Number(r[2]);
        users.push({
            row: i + 2,
            id: id,
            name: cleanName_(String(r[1])) || 'ソフトクリーム職人',
            best: isFinite(best) && best > 0 ? best : 0,
            bestAt: toMs_(r[3]),
            plays: Number(r[4]) || 0,
        });
    }
    return users;
}

function writeUser_(sheet, u)
{
    const row = [u.id, u.name, u.best, u.bestAt ? new Date(u.bestAt) : '', u.plays];
    if (u.row) {
        sheet.getRange(u.row, 1, 1, row.length).setValues([row]);
    } else {
        sheet.appendRow(row);
        u.row = sheet.getLastRow();
    }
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

function toMs_(v)
{
    if (v instanceof Date) {
        return v.getTime();
    }
    const n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
}

function json_(obj)
{
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
