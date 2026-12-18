// BGM と効果音 ファイルは使わず Web Audio で作る

let ctx = null;
let master = null;
let muted = false;

let bgmOn = false;
let nextT = 0;
let stepIdx = 0;
let timer = null;

const BPM = 108;
const STEP = 60 / BPM / 2;   // 8分音符
const LOOK = 0.25;

// 間抜けな曲 0=休み 数字は半音（C4=60）
// ぽてぽて歩く感じ
const MELO = [
    67, 0, 64, 0, 65, 67, 0, 60,   72, 0, 71, 0, 69, 0, 67, 0,
    65, 0, 62, 0, 64, 65, 0, 59,   67, 66, 65, 64, 63, 0, 62, 0,
    67, 0, 64, 0, 65, 67, 0, 60,   72, 0, 74, 0, 76, 0, 72, 0,
    74, 0, 71, 67, 69, 0, 71, 0,   72, 0, 0, 0, 60, 0, 0, 0,
];
const BASS = [
    48, 0, 55, 0, 48, 0, 55, 0,   53, 0, 60, 0, 53, 0, 60, 0,
    50, 0, 57, 0, 50, 0, 57, 0,   55, 0, 54, 0, 53, 0, 52, 0,
    48, 0, 55, 0, 48, 0, 55, 0,   53, 0, 60, 0, 53, 0, 57, 0,
    55, 0, 59, 0, 55, 0, 59, 0,   48, 0, 43, 0, 48, 0, 0, 0,
];

export function setMuted(b)
{
    muted = b;
    if(master && ctx){
        master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.02);
    }
}

// iPhone は最初のタップまで鳴らない→スタートのタップで起こす
export function unlockAudio()
{
    if(!ctx){
        const AC = window.AudioContext || window.webkitAudioContext;
        if(!AC){
            return;
        }
        try {
            ctx = new AC();
        } catch {
            ctx = null;
            return;
        }
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.5;
        master.connect(ctx.destination);
    }
    if(ctx.state != 'running'){
        const p = ctx.resume();
        if(p && p.catch){
            p.catch(() => {});
        }
        // 無音を1回 古いiOS用
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
    }
}

export function pauseAudio()
{
    if(ctx && ctx.state == 'running'){
        ctx.suspend().catch(() => {});
    }
}

export function resumeAudio()
{
    if(ctx && ctx.state != 'running'){
        ctx.resume().catch(() => {});
    }
}

function freq(n)
{
    return 440 * Math.pow(2, (n - 69) / 12);
}

function note(type, n, t, len, vol, slide)
{
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq(n), t);
    if(slide){
        o.frequency.exponentialRampToValueAtTime(freq(n + slide), t + len);
    }
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(gn);
    gn.connect(master);
    o.start(t);
    o.stop(t + len + 0.02);
}

function schedule()
{
    if(!bgmOn || !ctx){
        return;
    }
    while(nextT < ctx.currentTime + LOOK){
        const i = stepIdx % MELO.length;
        // はねる 裏拍ちょっと遅らせる
        const t = nextT + (i % 2 == 1 ? STEP * 0.18 : 0);
        if(MELO[i]){
            // たまにびよ〜ん
            const slide = (i % 16 == 14) ? -2 : 0;
            note('square', MELO[i], t, STEP * 0.8, 0.07, slide);
        }
        if(BASS[i]){
            note('triangle', BASS[i], t, STEP * 0.9, 0.22, 0);
        }
        // ぽこ
        if(i % 4 == 2){
            note('sine', 84, t, 0.05, 0.08, -12);
        }
        nextT += STEP;
        stepIdx++;
    }
}

export function startBgm()
{
    if(!ctx){
        return;
    }
    stopBgm();
    bgmOn = true;
    stepIdx = 0;
    nextT = ctx.currentTime + 0.08;
    schedule();
    timer = setInterval(schedule, 80);
}

export function stopBgm()
{
    bgmOn = false;
    if(timer){
        clearInterval(timer);
        timer = null;
    }
}

// 崩れた ぽよよ〜ん↓
export function playFall()
{
    if(!ctx || ctx.state != 'running'){
        return;
    }
    const t = ctx.currentTime + 0.02;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(520, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 1.1);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 9;
    const lg = ctx.createGain();
    lg.gain.value = 40;
    lfo.connect(lg);
    lg.connect(o.frequency);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(0.4, t + 0.03);
    gn.gain.setValueAtTime(0.4, t + 0.8);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(gn);
    gn.connect(master);
    o.start(t);
    lfo.start(t);
    o.stop(t + 1.25);
    lfo.stop(t + 1.25);
    // べちゃ
    note('sine', 40, t + 1.15, 0.18, 0.5, -10);
}
