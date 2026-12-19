// ============================================================
// storage.js  保存・読み込み
//
// 【ランキング】スプレッドシート＋Apps Script
//   fetchRanking()            view
//   startPlay()               playId（だめなら null）
//   finishPlay(playId, h)     { accepted, best, view }
//   renameMe(name)            view
//
// 【このブラウザ】localStorage
//   getMyName() / saveMyName(name)
//   loadBest() / saveBest(h)
//   loadMuted() / saveMuted(muted)
//
// view = {
//   ranking: [{ rank, name, best, me }]  歴代トップ10
//   me:      { name, best, rank }  まだ記録なしなら null
// }
// ============================================================

// ▼ Apps Script のウェブアプリURL（最後が /exec）
//   空だとデモモード（このブラウザの中だけ）
const API_URL = 'https://script.google.com/macros/s/AKfycbx6_kEEwUnlFvqeFTN2UPWJeTj9JZ49jm63aIFBjNege71YottOw8CmBA93_JIefIRaFQ/exec';

const REQUEST_TIMEOUT_MS = 10000;
export const NAME_MAX = 12;

const CLIENT_ID_KEY = 'softcream.clientId';
const NAME_KEY = 'softcream.name';
const BEST_KEY = 'softcream.best';
const MUTED_KEY = 'softcream.muted';

export class StorageError extends Error {
    constructor(message, code = 'error') {
        super(message);
        this.name = 'StorageError';
        this.code = code;
    }
}

function read_local(key)
{
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function write_local(key, value)
{
    try {
        localStorage.setItem(key, value);
        return true;
    } catch {
        return false;
    }
}

// ============================================================
// このブラウザ
// ============================================================

export function countChars(s)
{
    if(typeof Intl !== 'undefined' && Intl.Segmenter){
        let n = 0;
        for(const seg of new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(s)){
            n++;
        }
        return n;
    }
    return Array.from(s).length;//だいたい
}

export function cleanName(s)
{
    return String(s || '').replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
}

let memoryName = null;
export function getMyName()
{
    let name = cleanName(read_local(NAME_KEY));
    if(name && countChars(name) <= NAME_MAX){
        return name;
    }
    name = memoryName || 'ソフトクリーム職人' + (1 + Math.floor(Math.random() * 999));
    memoryName = name;
    write_local(NAME_KEY, name);
    return name;
}

export function saveMyName(name)
{
    memoryName = name;
    write_local(NAME_KEY, name);
}

export function loadBest()
{
    const v = Number(read_local(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
}

export function saveBest(h)
{
    write_local(BEST_KEY, String(h));
}

export function loadMuted()
{
    return read_local(MUTED_KEY) === '1';
}

export function saveMuted(muted)
{
    write_local(MUTED_KEY, muted ? '1' : '0');
}

// ============================================================
// ランキング
// ============================================================

export function isDemoMode()
{
    return !API_URL;
}

export async function fetchRanking()
{
    if(isDemoMode()){
        return demo_view();
    }
    const data = await request(API_URL + '?id=' + encodeURIComponent(get_client_id()), { method: 'GET' });
    return clean_view(data);
}

// 始めた時刻をサーバーに覚えてもらう
export async function startPlay()
{
    if(isDemoMode()){
        return 'demo';
    }
    const data = await post({ action: 'start', clientId: get_client_id() });
    if(typeof data.playId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(data.playId)){
        throw new StorageError('サーバーから正しい返事がありませんでした。', 'bad-response');
    }
    return data.playId;
}

export async function finishPlay(playId, h)
{
    if(isDemoMode()){
        return { accepted: true, view: demo_view() };
    }
    const data = await post({
        action: 'finish',
        clientId: get_client_id(),
        playId: playId,
        height: h,
        name: getMyName(),
    });
    return { accepted: data.accepted === true, view: clean_view(data) };
}

export async function renameMe(name)
{
    const n = cleanName(name);
    if(n == '' || countChars(n) > NAME_MAX){
        throw new StorageError('ニックネームは1〜' + NAME_MAX + '文字です。', 'invalid');
    }
    if(isDemoMode()){
        saveMyName(n);
        return demo_view();
    }
    const data = await post({ action: 'rename', clientId: get_client_id(), name: n });
    return clean_view(data);
}

function to_h(v)
{
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

function clean_view(data)
{
    let ranking = [];
    if(Array.isArray(data.ranking)){
        for(const r of data.ranking){
            if(r && typeof r.name === 'string'){
                ranking.push({
                    rank: Number.isInteger(r.rank) ? r.rank : 0,
                    name: r.name,
                    best: to_h(r.best),
                    me: r.me === true,
                });
            }
        }
    }
    let me = null;
    if(data.me && typeof data.me === 'object' && to_h(data.me.best) > 0){
        me = {
            name: typeof data.me.name === 'string' ? data.me.name : '',
            best: to_h(data.me.best),
            rank: Number.isInteger(data.me.rank) ? data.me.rank : 0,
        };
    }
    return { ranking: ranking, me: me };
}

function post(body)
{
    // text/plain だとプリフライトなしで送れる
    return request(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
    });
}

async function request(url, options)
{
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
        res = await fetch(url, { ...options, redirect: 'follow', signal: controller.signal });
    } catch (err) {
        throw new StorageError('ランキングにつながりませんでした。', 'network');
    } finally {
        clearTimeout(timer);
    }

    let data;
    try {
        data = await res.json();
    } catch {
        throw new StorageError('サーバーから正しい返事がありませんでした。', 'bad-response');
    }
    if(!data || data.ok !== true){
        throw new StorageError((data && data.error) || 'サーバーでエラーが起きました。', (data && data.code) || 'error');
    }
    return data;
}

// ブラウザごとのランダムID
let memoryClientId = null;
function get_client_id()
{
    let id = read_local(CLIENT_ID_KEY);
    if(id && /^[A-Za-z0-9_-]{8,64}$/.test(id)){
        return id;
    }
    id = memoryClientId || random_id();
    memoryClientId = id;
    write_local(CLIENT_ID_KEY, id);
    return id;
}

function random_id()
{
    if(crypto.randomUUID){
        return crypto.randomUUID();
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// デモ 自分だけのランキング
function demo_view()
{
    const best = loadBest();
    const name = getMyName();
    if(best <= 0){
        return { ranking: [], me: null };
    }
    return {
        ranking: [{ rank: 1, name: name, best: best, me: true }],
        me: { name: name, best: best, rank: 1 },
    };
}
