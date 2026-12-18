import { makeTower } from './tower.js';
import { unlockAudio, startBgm, stopBgm, playFall, setMuted, pauseAudio, resumeAudio } from './sound.js';
import {
    NAME_MAX,
    countChars,
    cleanName,
    getMyName,
    saveMyName,
    loadBest,
    saveBest,
    loadMuted,
    saveMuted,
    isDemoMode,
    fetchRanking,
    startPlay,
    finishPlay,
    renameMe,
} from './storage.js';

const SITE_URL = 'https://wagomuchan.github.io/drive_coding1_claude/drives/04-softcream/';
const KEY_SPEED = 520;  // ← → で動く速さ px/秒

const $ = (id) => document.getElementById(id);
const els = {
    stage: $('stage'),
    canvas: $('tower'),
    nowH: $('now-h'),
    mute: $('mute'),
    titlePanel: $('title-panel'),
    best: $('best'),
    start: $('start'),
    overPanel: $('over-panel'),
    resultH: $('result-h'),
    resultBest: $('result-best'),
    resultNote: $('result-note'),
    retry: $('retry'),
    share: $('share'),
    shareLinks: $('share-links'),
    shareX: $('share-x'),
    shareLine: $('share-line'),
    demoNote: $('demo-note'),
    boardStatus: $('board-status'),
    ranking: $('ranking'),
    myRank: $('my-rank'),
    myName: $('my-name'),
    nameOpen: $('name-open'),
    nameForm: $('name-form'),
    nameInput: $('name-input'),
    nameCount: $('name-count'),
    nameError: $('name-error'),
    nameSubmit: $('name-submit'),
    nameClose: $('name-close'),
    toast: $('toast'),
};

const tower = makeTower(els.canvas);

let playIdPromise = null;
let lastH = 0;

function fmt(h)
{
    return h.toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

let toastTimer = null;
function show_toast(msg)
{
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
}

// ---------------------------------------------------------------
// ランキング
// ---------------------------------------------------------------

function show_best()
{
    const b = loadBest();
    els.best.textContent = b > 0 ? fmt(b) + ' m' : 'まだなし';
}

function apply_view(view)
{
    els.boardStatus.hidden = view.ranking.length > 0;
    els.boardStatus.textContent = 'まだだれも記録を出していません。最初の1人になろう。';
    els.ranking.replaceChildren();
    let meShown = false;
    for(const r of view.ranking){
        const li = document.createElement('li');
        if(r.me){
            li.classList.add('is-me');
            meShown = true;
        }
        const a = document.createElement('span');
        a.className = 'r-rank';
        a.textContent = r.rank + '位';
        const b = document.createElement('span');
        b.className = 'r-name';
        b.textContent = r.name;
        const c = document.createElement('span');
        c.className = 'r-h';
        c.textContent = fmt(r.best) + ' m';
        li.append(a, b, c);
        els.ranking.append(li);
    }
    if(view.me && !meShown){
        els.myRank.hidden = false;
        els.myRank.textContent = 'あなたは ' + view.me.rank + '位（' + fmt(view.me.best) + ' m）';
    }else{
        els.myRank.hidden = true;
    }
    // サーバーの自己ベストのほうが高ければそっち
    if(view.me && view.me.best > loadBest()){
        saveBest(view.me.best);
        show_best();
    }
}

async function load_ranking()
{
    try {
        apply_view(await fetchRanking());
    } catch (err) {
        els.boardStatus.hidden = false;
        els.boardStatus.textContent = err && err.message ? err.message : '読み込めませんでした。';
    }
}

// ---------------------------------------------------------------
// ゲーム
// ---------------------------------------------------------------

function start_game()
{
    unlockAudio();//タップの中で！
    startBgm();
    els.titlePanel.hidden = true;
    els.overPanel.hidden = true;
    els.shareLinks.hidden = true;
    playIdPromise = startPlay().catch((err) => {
        console.warn(err);
        return null;
    });
    tower.start(on_fall);
    els.nowH.textContent = fmt(0);
}

function on_fall(h)
{
    lastH = h;
    stopBgm();
    playFall();
    setTimeout(() => show_over(h), 1500);
}

async function show_over(h)
{
    els.resultH.textContent = fmt(h);
    const isBest = h > loadBest();
    els.resultBest.hidden = !isBest;
    if(isBest){
        saveBest(h);
        show_best();
    }
    els.resultNote.textContent = 'ランキングに送っています…';
    els.overPanel.hidden = false;
    els.retry.focus();

    const playId = await playIdPromise;
    if(!playId){
        els.resultNote.textContent = 'ランキングにつながらなかったので、今回の記録は送れませんでした。';
        return;
    }
    try {
        const res = await finishPlay(playId, h);
        apply_view(res.view);
        if(!res.accepted){
            els.resultNote.textContent = '遊んだ時間と記録が合わなかったので、ランキングには載りませんでした。';
        }else if(isDemoMode()){
            els.resultNote.textContent = 'デモモードなので、記録はこのブラウザの中だけです。';
        }else if(res.view.me){
            els.resultNote.textContent = '歴代 ' + res.view.me.rank + '位（自己ベスト ' + fmt(res.view.me.best) + ' m）';
        }else{
            els.resultNote.textContent = '';
        }
    } catch (err) {
        els.resultNote.textContent = err && err.message ? err.message : '送れませんでした。';
    }
}

els.start.addEventListener('click', start_game);
els.retry.addEventListener('click', start_game);

// ---------------------------------------------------------------
// 操作
// ---------------------------------------------------------------

let dragId = null;
let dragX = 0;

els.stage.addEventListener('pointerdown', (e) => {
    if(tower.state() != 'play' || e.target.closest('button')){
        return;
    }
    dragId = e.pointerId;
    dragX = e.clientX;
    els.stage.setPointerCapture(e.pointerId);
    e.preventDefault();
});

els.stage.addEventListener('pointermove', (e) => {
    if(e.pointerId !== dragId){
        return;
    }
    tower.moveBy(e.clientX - dragX);
    dragX = e.clientX;
});

function end_drag(e)
{
    if(e.pointerId === dragId){
        dragId = null;
    }
}
els.stage.addEventListener('pointerup', end_drag);
els.stage.addEventListener('pointercancel', end_drag);

let keyL = false, keyR = false;
window.addEventListener('keydown', (e) => {
    if(e.key == 'ArrowLeft' || e.key == 'ArrowRight'){
        if(tower.state() == 'play'){
            e.preventDefault();//スクロールしない
        }
        if(e.key == 'ArrowLeft'){
            keyL = true;
        }else{
            keyR = true;
        }
    }
});
window.addEventListener('keyup', (e) => {
    if(e.key == 'ArrowLeft'){
        keyL = false;
    }
    if(e.key == 'ArrowRight'){
        keyR = false;
    }
});
window.addEventListener('blur', () => {
    keyL = false;
    keyR = false;
});

// ---------------------------------------------------------------
// ループ
// ---------------------------------------------------------------

let prevT = 0;
function loop(now)
{
    let dt = prevT ? (now - prevT) / 1000 : 0;
    prevT = now;
    dt = Math.min(dt, 0.05);//裏から戻ったとき飛ばない
    if(tower.state() == 'play'){
        const dir = (keyR ? 1 : 0) - (keyL ? 1 : 0);
        if(dir != 0){
            tower.moveBy(dir * KEY_SPEED * dt);
        }
    }
    if(dt > 0){
        tower.step(dt);
    }
    tower.draw();
    if(tower.state() == 'play'){
        els.nowH.textContent = fmt(tower.heightM());
    }
    requestAnimationFrame(loop);
}

window.addEventListener('resize', () => tower.resize());
tower.resize();
requestAnimationFrame(loop);

document.addEventListener('visibilitychange', () => {
    if(document.hidden){
        pauseAudio();
    }else{
        resumeAudio();
    }
});

// ---------------------------------------------------------------
// 音
// ---------------------------------------------------------------

let muted = loadMuted();
function show_mute()
{
    els.mute.textContent = muted ? '🔇' : '🔊';
    els.mute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    els.mute.setAttribute('aria-label', muted ? '音を出す' : '音を消す');
}
setMuted(muted);
show_mute();

els.mute.addEventListener('click', () => {
    muted = !muted;
    setMuted(muted);
    saveMuted(muted);
    show_mute();
    unlockAudio();
});

// ---------------------------------------------------------------
// シェア
// ---------------------------------------------------------------

function share_text()
{
    return 'ソフトクリームを ' + fmt(lastH) + ' m 巻いた！';
}

els.share.addEventListener('click', async () => {
    const text = share_text();
    els.shareX.href = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(SITE_URL);
    els.shareLine.href = 'https://social-plugins.line.me/lineit/share?url=' + encodeURIComponent(SITE_URL) + '&text=' + encodeURIComponent(text);
    if(!navigator.share){
        els.shareLinks.hidden = false;
        return;
    }
    try {
        await navigator.share({ title: 'ソフトクリーム', text: text, url: SITE_URL });
    } catch (err) {
        if(err && err.name == 'AbortError'){
            return;//やめただけ
        }
        els.shareLinks.hidden = false;//だめならリンク
    }
});

// ---------------------------------------------------------------
// ニックネーム
// ---------------------------------------------------------------

function show_name()
{
    els.myName.textContent = getMyName();
}

function show_name_error(msg)
{
    els.nameError.textContent = msg;
    els.nameError.hidden = !msg;
}

function update_name_count()
{
    const n = countChars(cleanName(els.nameInput.value));
    els.nameCount.textContent = n;
    els.nameCount.parentElement.classList.toggle('is-over', n > NAME_MAX);
}

function close_name_form()
{
    els.nameForm.hidden = true;
    els.nameOpen.hidden = false;
    els.nameOpen.setAttribute('aria-expanded', 'false');
}

els.nameOpen.addEventListener('click', () => {
    els.nameForm.hidden = false;
    els.nameOpen.hidden = true;
    els.nameOpen.setAttribute('aria-expanded', 'true');
    els.nameInput.value = getMyName();
    show_name_error('');
    update_name_count();
    els.nameInput.focus();
});

els.nameClose.addEventListener('click', () => {
    close_name_form();
    els.nameOpen.focus();
});

els.nameInput.addEventListener('input', () => {
    show_name_error('');
    update_name_count();
});

let isRenaming = false;
els.nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if(isRenaming){
        return;
    }
    const name = cleanName(els.nameInput.value);
    if(name == ''){
        show_name_error('名前を入れてください。');
        return;
    }
    if(countChars(name) > NAME_MAX){
        show_name_error(NAME_MAX + '文字までです。');
        return;
    }
    isRenaming = true;
    els.nameSubmit.disabled = true;
    els.nameSubmit.textContent = '変えています…';
    try {
        const view = await renameMe(name);
        saveMyName(name);
        show_name();
        apply_view(view);
        close_name_form();
        show_toast('名前を「' + name + '」にしました');
    } catch (err) {
        show_name_error(err && err.message ? err.message : '変えられませんでした。');
    } finally {
        isRenaming = false;
        els.nameSubmit.disabled = false;
        els.nameSubmit.textContent = '変える';
    }
});

// ---------------------------------------------------------------

els.demoNote.hidden = !isDemoMode();
show_name();
show_best();
load_ranking();
//後でBGMの曲を増やす
