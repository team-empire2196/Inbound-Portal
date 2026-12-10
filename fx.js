/**
 * fx.js - visual effects: galaxy (login), warp (welcome), per-page canvas backgrounds, page transition.
 * Respects prefers-reduced-motion and "lite mode" (low deviceMemory / low FPS).
 */
(function () {
  const FX = {};
  window.FX = FX;

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lowMem = (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  let lowFps = false;
  let fpsSamples = [];
  let lastT = 0;
  function sampleFps(t) {
    if (lastT) { fpsSamples.push(1000 / (t - lastT)); if (fpsSamples.length > 40) fpsSamples.shift(); }
    lastT = t;
    if (fpsSamples.length >= 30) {
      const avg = fpsSamples.reduce((a,b)=>a+b,0)/fpsSamples.length;
      if (avg < 28) lowFps = true;
    }
  }
  FX.isLite = () => reduced || lowMem || lowFps;
  FX.reduced = reduced;

  function fitCanvas(canvas) {
    if (!canvas) return { w: 0, h: 0, dpr: 1 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const nw = Math.floor(w * dpr);
    const nh = Math.floor(h * dpr);
    if (canvas.width !== nw || canvas.height !== nh) { canvas.width = nw; canvas.height = nh; }
    return { w: nw, h: nh, dpr, cssW: w, cssH: h };
  }

  // ---------------- Galaxy (login) ----------------
  let galaxyRAF = null;
  FX.startGalaxy = function (canvas) {
    if (!canvas) return;
    stopGalaxy();
    const ctx = canvas.getContext('2d');
    let stars = [];
    function init() {
      const { w, h } = fitCanvas(canvas);
      const count = FX.isLite() ? 80 : 220;
      stars = Array.from({length: count}, () => ({
        x: Math.random()*w, y: Math.random()*h,
        r: Math.random()*1.8 + 0.2, a: Math.random()*0.8 + 0.2,
        tw: Math.random()*0.02 + 0.005, ph: Math.random()*Math.PI*2
      }));
    }
    init();
    window.addEventListener('resize', init);
    let t = 0;
    function draw(ts) {
      sampleFps(ts || 0);
      t += 0.01;
      const { w, h } = fitCanvas(canvas);
      ctx.clearRect(0,0,w,h);
      // nebula
      const g = ctx.createRadialGradient(w*0.25, h*0.25, 0, w*0.25, h*0.25, Math.max(w,h)*0.6);
      g.addColorStop(0, 'rgba(60,100,180,0.25)');
      g.addColorStop(0.5, 'rgba(20,40,90,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0,0,w,h);
      const g2 = ctx.createRadialGradient(w*0.75, h*0.7, 0, w*0.75, h*0.7, Math.max(w,h)*0.45);
      g2.addColorStop(0, 'rgba(212,160,23,0.10)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g2; ctx.fillRect(0,0,w,h);
      for (const s of stars) {
        const tw = 0.6 + 0.4 * Math.sin(t*2 + s.ph);
        ctx.globalAlpha = s.a * tw;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI*2); ctx.fill();
      }
      // a few gold sparkles
      ctx.globalAlpha = 0.8;
      for (let i=0;i<(FX.isLite()?2:6);i++) {
        const x = (Math.sin(t*0.3+i)*0.5+0.5)*w;
        const y = (Math.cos(t*0.2+i*1.7)*0.5+0.5)*h;
        ctx.fillStyle = 'rgba(212,160,23,0.6)';
        ctx.beginPath(); ctx.arc(x,y,1.5,0,Math.PI*2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!reduced) galaxyRAF = requestAnimationFrame(draw);
    }
    if (reduced) { draw(0); return; }
    galaxyRAF = requestAnimationFrame(draw);
  };
  function stopGalaxy(){ if (galaxyRAF) cancelAnimationFrame(galaxyRAF); galaxyRAF = null; }
  FX.stopGalaxy = stopGalaxy;

  // ---------------- Warp (welcome) ----------------
  let warpRAF = null;
  FX.startWarp = function (canvas) {
    if (!canvas) return;
    stopWarp();
    const ctx = canvas.getContext('2d');
    let stars = [];
    function init() {
      const { w, h } = fitCanvas(canvas);
      const count = FX.isLite() ? 120 : 360;
      stars = Array.from({length: count}, () => makeStar(w,h,true));
    }
    function makeStar(w,h,randomZ) {
      return { x:(Math.random()-0.5)*w, y:(Math.random()-0.5)*h, z: randomZ?Math.random()*w:w, pz: 0 };
    }
    init();
    window.addEventListener('resize', init);
    function draw(ts) {
      sampleFps(ts||0);
      const { w, h } = fitCanvas(canvas);
      ctx.fillStyle = 'rgba(5,10,24,0.35)';
      ctx.fillRect(0,0,w,h);
      const cx = w/2, cy = h/2;
      for (const s of stars) {
        s.pz = s.z;
        s.z -= FX.isLite() ? 10 : 18;
        if (s.z <= 1) { Object.assign(s, makeStar(w,h,false)); s.pz = s.z; }
        const sx = (s.x / s.z) * (w*0.5) + cx;
        const sy = (s.y / s.z) * (h*0.5) + cy;
        const px = (s.x / s.pz) * (w*0.5) + cx;
        const py = (s.y / s.pz) * (h*0.5) + cy;
        if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
        const alpha = Math.max(0, 1 - s.z / w);
        ctx.strokeStyle = `rgba(180,210,255,${alpha})`;
        ctx.lineWidth = Math.max(0.5, (1 - s.z/w) * 2.2);
        ctx.beginPath(); ctx.moveTo(px,py); ctx.lineTo(sx,sy); ctx.stroke();
      }
      if (!reduced) warpRAF = requestAnimationFrame(draw);
    }
    if (reduced) { ctx.clearRect(0,0,canvas.width,canvas.height); return; }
    ctx.fillStyle = '#050a18'; ctx.fillRect(0,0,canvas.width,canvas.height);
    warpRAF = requestAnimationFrame(draw);
  };
  function stopWarp(){ if (warpRAF) cancelAnimationFrame(warpRAF); warpRAF = null; }
  FX.stopWarp = stopWarp;

  // ---------------- Page backgrounds ----------------
  let bgRAF = null;
  let bgMode = null;
  let bgCanvas = null;
  let bgState = null;

  FX.startPageBg = function (canvas, mode) {
    if (!canvas) return;
    if (bgRAF) cancelAnimationFrame(bgRAF);
    bgCanvas = canvas;
    bgMode = mode;
    bgState = {};
    const ctx = canvas.getContext('2d');

    function init() {
      const { w, h } = fitCanvas(canvas);
      bgState.w = w; bgState.h = h; bgState.t = 0;
      const lite = FX.isLite();
      if (mode === 'space') {
        bgState.stars = Array.from({length: lite?60:160}, () => ({x:Math.random()*w,y:Math.random()*h,r:Math.random()*1.6+0.2,a:Math.random()*0.8+0.2}));
        bgState.planets = [
          {x:w*0.15,y:h*0.25,r:Math.min(w,h)*0.035,c1:'#6a8dff',c2:'#1a2d5a'},
          {x:w*0.82,y:h*0.72,r:Math.min(w,h)*0.05,c1:'#d4a06a',c2:'#5a2a1a'},
          {x:w*0.72,y:h*0.22,r:Math.min(w,h)*0.02,c1:'#9ad0ff',c2:'#234a7a'}
        ];
        bgState.meteors = [];
        bgState.lastMeteor = 0;
      } else if (mode === 'aurora') {
        bgState.bands = Array.from({length: lite?3:5}, (_,i)=>({y:0.25+i*0.12,amp:30+i*10,spd:0.004+i*0.001,phase:i*0.8}));
      } else if (mode === 'coins') {
        const n = lite?18:45;
        bgState.coins = Array.from({length:n}, ()=>({x:Math.random()*w,y:Math.random()*h-h,r:8+Math.random()*10,vy:0.6+Math.random()*1.4,vx:(Math.random()-0.5)*0.4,rot:Math.random()*Math.PI,a:0.5+Math.random()*0.4}));
      } else if (mode === 'rain') {
        const cols = Math.floor(w / (lite?26:18));
        bgState.cols = Array.from({length:cols}, ()=>Math.random()*h);
        bgState.fontSize = lite?16:14;
      } else if (mode === 'waves') {
        bgState.lines = Array.from({length: lite?5:9}, (_,i)=>({off:i*0.5,amp:20+i*5,color:i%2? 'rgba(212,160,23,0.18)':'rgba(90,169,255,0.18)'}));
      } else if (mode === 'ripples') {
        bgState.rings = [];
      } else if (mode === 'scan') {
        bgState.y = 0;
      } else if (mode === 'honey') {
        bgState.cells = [];
        const size = lite?46:34;
        for (let y=0; y<h+size; y+=size*1.5) {
          for (let x=0; x<w+size; x+=size*1.73) {
            bgState.cells.push({x: x + ((Math.floor(y/(size*1.5))%2)*size*0.865), y, s:size, p:Math.random()*Math.PI*2});
          }
        }
      } else { // stars fallback
        bgState.stars = Array.from({length: lite?40:100}, () => ({x:Math.random()*w,y:Math.random()*h,r:Math.random()*1.4+0.2,a:Math.random()*0.6+0.2}));
      }
    }
    init();
    window.addEventListener('resize', init);

    function draw(ts) {
      sampleFps(ts||0);
      const { w, h } = fitCanvas(canvas);
      bgState.t += 1;
      ctx.clearRect(0,0,w,h);

      if (mode === 'space') {
        // stars
        for (const s of bgState.stars) { ctx.globalAlpha=s.a; ctx.fillStyle='#fff'; ctx.beginPath(); ctx.arc(s.x,s.y,s.r,0,Math.PI*2); ctx.fill(); }
        ctx.globalAlpha=1;
        // planets
        for (const p of bgState.planets) {
          const g = ctx.createRadialGradient(p.x-p.r*0.3,p.y-p.r*0.3,p.r*0.1,p.x,p.y,p.r);
          g.addColorStop(0,p.c1); g.addColorStop(1,p.c2);
          ctx.fillStyle=g; ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2); ctx.fill();
          ctx.strokeStyle='rgba(255,255,255,0.08)'; ctx.stroke();
        }
        // tiny black hole
        const bx=w*0.88, by=h*0.18, br=Math.min(w,h)*0.028;
        const bh = ctx.createRadialGradient(bx,by,br*0.2,bx,by,br*2.2);
        bh.addColorStop(0,'rgba(0,0,0,0.9)'); bh.addColorStop(0.4,'rgba(80,40,120,0.25)'); bh.addColorStop(1,'rgba(0,0,0,0)');
        ctx.fillStyle=bh; ctx.beginPath(); ctx.arc(bx,by,br*2.2,0,Math.PI*2); ctx.fill();
        ctx.strokeStyle='rgba(212,160,23,0.25)'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.ellipse(bx,by,br*1.6,br*0.5,0.4,0,Math.PI*2); ctx.stroke();
        // meteor every ~5 seconds
        const now = ts || performance.now();
        if (now - (bgState.lastMeteor||0) > 5000) {
          bgState.lastMeteor = now;
          bgState.meteors.push({x:Math.random()*w*0.8, y:-20, vx:6+Math.random()*4, vy:3+Math.random()*3, life:0});
        }
        for (let i=bgState.meteors.length-1;i>=0;i--) {
          const m = bgState.meteors[i];
          m.x+=m.vx; m.y+=m.vy; m.life++;
          const tail = 80;
          const grad = ctx.createLinearGradient(m.x,m.y,m.x-m.vx*tail/6,m.y-m.vy*tail/6);
          grad.addColorStop(0,'rgba(255,240,200,0.9)'); grad.addColorStop(1,'rgba(255,200,80,0)');
          ctx.strokeStyle=grad; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(m.x,m.y); ctx.lineTo(m.x-m.vx*10,m.y-m.vy*10); ctx.stroke();
          if (m.x>w+100||m.y>h+100) bgState.meteors.splice(i,1);
        }
      }
      else if (mode === 'aurora') {
        const bg = ctx.createLinearGradient(0,0,0,h);
        bg.addColorStop(0,'rgba(5,20,40,0.2)'); bg.addColorStop(1,'rgba(0,10,25,0.2)');
        ctx.fillStyle=bg; ctx.fillRect(0,0,w,h);
        for (let i=0;i<bgState.bands.length;i++) {
          const b = bgState.bands[i];
          ctx.beginPath();
          for (let x=0;x<=w;x+=10) {
            const y = h*b.y + Math.sin(x*0.008 + bgState.t*b.spd + b.phase)*b.amp + Math.sin(x*0.02 + bgState.t*b.spd*1.5)* (b.amp*0.3);
            if (x===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
          }
          ctx.strokeStyle = i%2===0 ? 'rgba(80,255,200,0.10)' : 'rgba(120,140,255,0.10)';
          ctx.lineWidth = 40 - i*4;
          ctx.stroke();
          ctx.strokeStyle = i%2===0 ? 'rgba(80,255,200,0.25)' : 'rgba(212,160,23,0.18)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      else if (mode === 'coins') {
        for (const c of bgState.coins) {
          c.y += c.vy; c.x += c.vx; c.rot += 0.01;
          if (c.y > h+30) { c.y = -20; c.x = Math.random()*w; }
          ctx.save(); ctx.translate(c.x,c.y); ctx.rotate(c.rot); ctx.globalAlpha=c.a;
          // coin
          ctx.fillStyle='#d4a017'; ctx.beginPath(); ctx.ellipse(0,0,c.r,c.r*0.35,0,0,Math.PI*2); ctx.fill();
          ctx.strokeStyle='#f3d46a'; ctx.lineWidth=1.5; ctx.stroke();
          ctx.fillStyle='#8a6508'; ctx.font=`${Math.max(8,c.r*0.7)}px Arial`; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText('৳',0,0);
          ctx.restore();
        }
        ctx.globalAlpha=1;
      }
      else if (mode === 'rain') {
        ctx.fillStyle='rgba(0,0,0,0.08)'; ctx.fillRect(0,0,w,h);
        ctx.fillStyle='rgba(100,200,255,0.28)';
        ctx.font = bgState.fontSize+'px monospace';
        for (let i=0;i<bgState.cols.length;i++) {
          const text = String.fromCharCode(0x30A0 + Math.random()*96);
          const x = i*bgState.fontSize;
          const y = bgState.cols[i];
          ctx.fillText(text,x,y);
          if (y > h && Math.random() > 0.975) bgState.cols[i] = 0;
          bgState.cols[i] += bgState.fontSize;
        }
      }
      else if (mode === 'waves') {
        for (let j=0;j<bgState.lines.length;j++) {
          const ln = bgState.lines[j];
          ctx.beginPath();
          for (let x=0;x<=w;x+=8) {
            const y = h*0.5 + Math.sin(x*0.01 + bgState.t*0.01 + ln.off) * (ln.amp + 30) + Math.sin(x*0.02 - bgState.t*0.008)*15;
            if (x===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
          }
          ctx.strokeStyle = ln.color; ctx.lineWidth = 2; ctx.stroke();
        }
      }
      else if (mode === 'ripples') {
        if (bgState.t % 50 === 0) bgState.rings.push({r:0,a:0.5});
        for (let i=bgState.rings.length-1;i>=0;i--) {
          const ring = bgState.rings[i]; ring.r += 2; ring.a -= 0.003;
          ctx.beginPath(); ctx.arc(w*0.5,h*0.5,ring.r,0,Math.PI*2);
          ctx.strokeStyle = `rgba(90,169,255,${Math.max(0,ring.a)})`; ctx.lineWidth=2; ctx.stroke();
          if (ring.a<=0) bgState.rings.splice(i,1);
        }
      }
      else if (mode === 'scan') {
        bgState.y = (bgState.y + 1.5) % (h + 120);
        // horizontal lines
        ctx.strokeStyle='rgba(90,169,255,0.06)'; ctx.lineWidth=1;
        for (let y=0;y<h;y+=28){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke(); }
        // scan bar
        const g = ctx.createLinearGradient(0,bgState.y-60,0,bgState.y+20);
        g.addColorStop(0,'rgba(212,160,23,0)'); g.addColorStop(0.8,'rgba(212,160,23,0.12)'); g.addColorStop(1,'rgba(212,160,23,0)');
        ctx.fillStyle=g; ctx.fillRect(0,bgState.y-60,w,80);
        ctx.strokeStyle='rgba(212,160,23,0.35)'; ctx.beginPath(); ctx.moveTo(0,bgState.y); ctx.lineTo(w,bgState.y); ctx.stroke();
      }
      else if (mode === 'honey') {
        for (const c of bgState.cells) {
          const pulse = 0.05 + 0.04*Math.sin(bgState.t*0.02 + c.p);
          drawHex(ctx, c.x, c.y, c.s*0.48, `rgba(212,160,23,${pulse})`, 'rgba(212,160,23,0.08)');
        }
      }
      else {
        // fallback stars
        for (const s of (bgState.stars||[])) { ctx.globalAlpha=s.a; ctx.fillStyle='#fff'; ctx.beginPath(); ctx.arc(s.x,s.y,s.r,0,Math.PI*2); ctx.fill(); }
        ctx.globalAlpha=1;
      }

      if (!reduced) bgRAF = requestAnimationFrame(draw);
    }

    if (reduced) { draw(0); return; }
    bgRAF = requestAnimationFrame(draw);
  };

  function drawHex(ctx, x, y, r, fill, stroke) {
    ctx.beginPath();
    for (let i=0;i<6;i++) {
      const a = Math.PI/3*i - Math.PI/6;
      const px = x + r*Math.cos(a);
      const py = y + r*Math.sin(a);
      if (i===0) ctx.moveTo(px,py); else ctx.lineTo(px,py);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  FX.stopPageBg = function () { if (bgRAF) cancelAnimationFrame(bgRAF); bgRAF = null; };

  // ---------------- Page transition ----------------
  FX.pageTransition = function () {
    if (reduced) return Promise.resolve();
    const el = document.getElementById('pageTransition');
    if (!el) return Promise.resolve();
    el.classList.add('show');
    return new Promise(resolve => {
      setTimeout(() => { el.classList.remove('show'); resolve(); }, 950);
    });
  };
})();
