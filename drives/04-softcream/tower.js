// ソフトクリームの塔 動きと絵（canvas）

// ▼ クリームの出る速さ（m/秒）gas/Code.gs の CREAM_RATE と同じにする！
export const CREAM_RATE = 0.05;

const BLOBS_PER_SEC = 10;
const BLOB_M = CREAM_RATE / BLOBS_PER_SEC;   // 1段 5mm
const BLOB_H = 6;     // 1段の高さ px
const BLOB_W = 58;    // クリームの幅 px
const CONE_W = 64;
const CONE_H = 92;
const NOZZLE_Y = 70;  // ノズルの口
const MAX_DT = 0.05;

// 調整用
const DAMP = 1.2;
const CARRY = 0.25;     // コーンを動かすとてっぺんも少しついてくる
const FEED = 0.02;      // てっぺんはノズルの下に寄る 1段ごと
const WOBBLE = 40;      // むにゅっと出るゆらぎ px/s²
const CONE_FOLLOW = 22; // コーンが指についてくる速さ

const COL_BG = '#35546e';
const COL_CREAM = '#fffaf0';
const COL_CREAM_LINE = '#e6d8b8';
const COL_CONE = '#c8873e';
const COL_CONE_DARK = '#9a6227';
const COL_STEEL = '#b9c2c9';
const COL_STEEL_DARK = '#7d8891';

// 高いほど不安定
function instab_of(h)
{
    return 1.8 * Math.log(1 + h * 3) - 0.3;
}

function sway_of(h)
{
    return 30 + 60 * Math.log(1 + h);
}

export function makeTower(canvas)
{
    const g = canvas.getContext('2d');
    let W = 0, H = 0, dpr = 1;

    let offs = new Float32Array(1024);  // 1段ずつのずれ px
    let n = 0;
    let lean = 0;
    let topX = 0, topV = 0;   // てっぺん
    let coneX = 0, coneV = 0, targetX = 0;
    let t = 0;           // ゲームの中の時間 秒
    let blobTimer = 0;
    let state = 'idle';  // idle / play / fall / over
    let fallT = 0, fallDir = 1;
    let zy = 1;   // 縦の縮み
    let onFall = null;

    function resize()
    {
        const r = canvas.getBoundingClientRect();
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        W = Math.max(1, Math.round(r.width));
        H = Math.max(1, Math.round(r.height));
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        if(state == 'idle'){
            coneX = targetX = W / 2;
        }
        clamp_target();
        draw();
    }

    function clamp_target()
    {
        const m = CONE_W / 2 + 6;
        targetX = Math.min(Math.max(targetX, m), W - m);
    }

    function height_m()
    {
        return n * BLOB_M;
    }

    function reset()
    {
        n = 0;
        lean = 0;
        coneX = targetX = W / 2;
        topX = W / 2;
        topV = 0;
        coneV = 0;
        t = 0;
        blobTimer = 0;
        fallT = 0;
        zy = 1;
        state = 'idle';
        draw();
    }

    function start(cb)
    {
        reset();
        onFall = cb;
        state = 'play';
        // 最初にちょっとだけ積んでおく 0段は寂しい
        for(let i=0;i<3;i++){
            add_blob();
        }
    }

    function add_blob()
    {
        if(n >= offs.length){
            const bigger = new Float32Array(offs.length * 2);
            bigger.set(offs);
            offs = bigger;
        }
        /*const h = height_m();
        const axisTop = coneX + lean * sway_of(h);
        let o = W / 2 - axisTop;
        ...
        bias += (o / BLOB_W - bias) * 0.06;*/
        //↑bias方式 動かすと逆に倒れる やめた
        offs[n] = (Math.random() - 0.5) * 3;//見た目だけ
        n++;
        topX += (W / 2 - topX) * FEED;
    }

    function axis_x(k)
    {
        if(n <= 1){
            return coneX;
        }
        const f = k / n;
        return coneX + lean * sway_of(height_m()) * Math.pow(f, 1.6);
    }

    function step(dt)
    {
        dt = Math.min(dt, MAX_DT);
        if(state == 'play'){
            t += dt;
            blobTimer += dt;
            while(blobTimer >= 1 / BLOBS_PER_SEC){
                blobTimer -= 1 / BLOBS_PER_SEC;
                add_blob();
            }

            // コーンは指をちょっと遅れて追う
            const prevV = coneV;
            const nx = coneX + (targetX - coneX) * (1 - Math.exp(-CONE_FOLLOW * dt));
            coneV = (nx - coneX) / dt;
            coneX = nx;
            const acc = (coneV - prevV);
            //console.log('acc', acc);

            // てっぺんはコーンから離れる向きに倒れていく
            const h = height_m();
            const k = instab_of(h);
            const d = topX - coneX;
            topV += (k * d - DAMP * topV + (Math.random() - 0.5) * WOBBLE) * dt;
            topV += acc * CARRY;
            topX += topV * dt;
            lean = (topX - coneX) / sway_of(h);

            if(Math.abs(lean) >= 1){
                state = 'fall';
                fallDir = lean > 0 ? 1 : -1;
                fallT = 0;
                if(onFall){
                    onFall(height_m());
                }
            }
        }else if(state == 'fall'){
            fallT += dt;
            lean += fallDir * (1 + fallT * 6) * dt * 2;
            if(fallT > 1.6){
                state = 'over';
            }
        }
        update_cam(dt);
    }

    function cone_top_y()
    {
        return H - 24 - CONE_H;
    }

    // 縦だけ縮めて コーンもてっぺんも画面に入れる
    function update_cam(dt)
    {
        if(state == 'fall' || state == 'over'){
            return;//崩れるときは止める
        }
        const avail = cone_top_y() - NOZZLE_Y - 70;
        const want = n > 0 ? Math.min(1, avail / (n * BLOB_H)) : 1;
        //zy += (want - zy) * Math.min(1, dt * 6);
        zy = want;//なめらかにすると てっぺんがノズルにめりこむ
    }

    function draw()
    {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = COL_BG;
        g.fillRect(0, 0, W, H);

        const baseY = cone_top_y();
        draw_marks(baseY);
        draw_cream(baseY);
        draw_cone(baseY);
        draw_nozzle();
        if(state == 'play'){
            draw_stream(baseY);
        }
    }

    // 高さがわかる線 間がつまったら間引く
    function draw_marks(baseY)
    {
        const pxPerM = BLOB_H / BLOB_M * zy;
        let every = 0.1;
        const steps = [1, 2, 5];
        let i = 0;
        while(every * pxPerM < 56){
            every = steps[i % 3] * Math.pow(10, Math.floor(i / 3));
            i++;
        }
        g.strokeStyle = 'rgba(255,255,255,0.12)';
        g.fillStyle = 'rgba(255,255,255,0.5)';
        g.lineWidth = 1;
        g.font = '12px system-ui, sans-serif';
        g.textAlign = 'left';
        for(let k=1;k<10000;k++){
            const m = every * k;
            const y = baseY - m * pxPerM;
            if(y < 0){
                break;
            }
            g.beginPath();
            g.moveTo(0, Math.round(y) + 0.5);
            g.lineTo(W, Math.round(y) + 0.5);
            g.stroke();
            const label = every < 1 ? m.toFixed(1) : m.toLocaleString('ja-JP');
            g.fillText(label + ' m', 6, y - 4);
        }
    }

    function blob_pos(k, baseY)
    {
        let x = axis_x(k) + offs[k];
        let y = baseY - (k + 1) * BLOB_H * zy;
        if(state == 'fall' || state == 'over'){
            // 上ほど落ちる
            const f = n > 1 ? k / (n - 1) : 0;
            const p = Math.min(fallT, 1.6);
            y += p * p * 160 * f;
            x += fallDir * p * p * 60 * f;
        }
        return [x, y];
    }

    function draw_cream(baseY)
    {
        if(n == 0){
            return;
        }
        // 縮んだら何段かとばして描く
        const gap = BLOB_H * zy;
        const s = Math.max(1, Math.floor(2 / gap));
        const ry = Math.max(BLOB_H * 1.6 * zy, s * gap * 1.2, 2);
        for(let k=0;k<n;k+=s){
            const p = blob_pos(k, baseY);
            const x = p[0], y = p[1];
            if(y < -30 || y > H + 30){
                continue;
            }
            // てっぺんはちょっとすぼめる
            let w = BLOB_W;
            const fromTop = n - 1 - k;
            if(fromTop < 6){
                w = BLOB_W * (0.45 + fromTop * 0.09);
            }
            g.fillStyle = COL_CREAM;
            g.beginPath();
            g.ellipse(x, y, w / 2, ry, 0, 0, Math.PI * 2);
            g.fill();
            // うずまきっぽい線
            if(k % (6 * s) == 0 && gap * 6 * s >= 5){
                g.strokeStyle = COL_CREAM_LINE;
                g.lineWidth = 2;
                g.beginPath();
                g.ellipse(x, y + ry * 0.4, w / 2 - 2, Math.max(ry * 0.75, 3), (k % (12 * s) == 0 ? 0.08 : -0.08), 0.15 * Math.PI, 0.85 * Math.PI);
                g.stroke();
            }
        }
        // てっぺんのツノ
        if(state == 'play' || state == 'idle'){
            const p = blob_pos(n - 1, baseY);
            g.fillStyle = COL_CREAM;
            g.beginPath();
            g.moveTo(p[0] - 9, p[1] - 2);
            g.quadraticCurveTo(p[0] + 2, p[1] - 14, p[0] + 5, p[1] - 20);
            g.quadraticCurveTo(p[0] + 6, p[1] - 6, p[0] + 10, p[1] - 2);
            g.closePath();
            g.fill();
        }
    }

    function draw_cone(baseY)
    {
        let x = coneX;
        let rot = 0;
        if(state == 'fall' || state == 'over'){
            rot = fallDir * Math.min(fallT, 0.6) * 0.15;
        }
        g.save();
        g.translate(x, baseY);
        g.rotate(rot);
        g.fillStyle = COL_CONE;
        g.beginPath();
        g.moveTo(-CONE_W / 2, 0);
        g.lineTo(CONE_W / 2, 0);
        g.lineTo(0, CONE_H);
        g.closePath();
        g.fill();
        // ワッフルの格子
        g.save();
        g.clip();
        g.strokeStyle = COL_CONE_DARK;
        g.lineWidth = 2;
        for(let i=-CONE_H;i<CONE_W + CONE_H;i+=13){
            g.beginPath();
            g.moveTo(-CONE_W / 2 + i, 0);
            g.lineTo(-CONE_W / 2 + i - CONE_H, CONE_H);
            g.stroke();
            g.beginPath();
            g.moveTo(-CONE_W / 2 + i - CONE_H, 0);
            g.lineTo(-CONE_W / 2 + i, CONE_H);
            g.stroke();
        }
        g.restore();
        // ふち
        g.fillStyle = COL_CONE_DARK;
        g.fillRect(-CONE_W / 2 - 2, -3, CONE_W + 4, 7);
        g.restore();
    }

    function draw_nozzle()
    {
        const x = W / 2;
        g.fillStyle = COL_STEEL_DARK;
        g.fillRect(x - 60, 0, 120, NOZZLE_Y - 34);
        g.fillStyle = COL_STEEL;
        g.fillRect(x - 56, 0, 112, NOZZLE_Y - 38);
        // 口 星型っぽく
        g.fillStyle = COL_STEEL_DARK;
        g.beginPath();
        g.moveTo(x - 24, NOZZLE_Y - 34);
        g.lineTo(x + 24, NOZZLE_Y - 34);
        g.lineTo(x + 14, NOZZLE_Y);
        g.lineTo(x - 14, NOZZLE_Y);
        g.closePath();
        g.fill();
        g.fillStyle = COL_STEEL;
        for(let i=-2;i<=2;i++){
            g.fillRect(x + i * 6 - 1, NOZZLE_Y - 30, 2, 26);
        }
    }

    function draw_stream(baseY)
    {
        const topY = baseY - n * BLOB_H * zy;
        if(topY <= NOZZLE_Y){
            return;
        }
        const x = W / 2;
        const wig = Math.sin(t * 18) * 1.5;//むにゅ
        g.fillStyle = COL_CREAM;
        g.fillRect(x - 10 + wig, NOZZLE_Y - 2, 20, topY - NOZZLE_Y + 4);
        g.strokeStyle = COL_CREAM_LINE;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x - 3 + wig, NOZZLE_Y);
        g.lineTo(x - 3 + wig, topY);
        g.stroke();
    }

    function moveBy(dx)
    {
        targetX += dx;
        clamp_target();
    }

    function moveTo(x)
    {
        targetX = x;
        clamp_target();
    }

    function coneScreenX()
    {
        return targetX;
    }

    return {
        resize: resize,
        reset: reset,
        start: start,
        step: step,
        draw: draw,
        moveBy: moveBy,
        moveTo: moveTo,
        coneScreenX: coneScreenX,
        heightM: height_m,
        state: () => state,
        lean: () => lean,
        width: () => W,
    };
}
