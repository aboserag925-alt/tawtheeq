// سكانر: كاميرا + قص بأربع نقاط + تصحيح منظور + تحسين الصورة
export function createScanner() {
  let stream = null;
  let photo = null; // {img, w, h}
  let corners = [];
  let enhancedCanvas = null;
  let dragIndex = -1;

  let cameraGeneration = 0;
  const MAX_DIMENSION = 3200;
  async function startCamera(video) {
    stopCamera(video);
    const generation = cameraGeneration;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera-unsupported');
    const incoming = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
      audio: false,
    });
    if (generation !== cameraGeneration) {
      incoming.getTracks().forEach(t=>t.stop());
      return false;
    }
    stream = incoming;
    video.srcObject = stream;
    try {
      await video.play();
      if (generation !== cameraGeneration) return false;
      if (!video.videoWidth || !video.videoHeight) throw Error('camera-not-ready');
      return true;
    } catch(err) {
      if (generation !== cameraGeneration) return false;
      stopCamera(video);
      throw err;
    }
  }
  function stopCamera(video) {
    cameraGeneration++;
    if (stream) stream.getTracks().forEach(t=>t.stop());
    stream = null;
    if (video) video.srcObject = null;
  }
  function fitSource(source,w,h) {
    if (!w || !h) throw Error('invalid-image');
    const scale = Math.min(1,MAX_DIMENSION/Math.max(w,h));
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w*scale));
    c.height=Math.max(1,Math.round(h*scale));
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(source,0,0,c.width,c.height);
    return c;
  }
  function capture(video) {
    if (!stream || video.readyState < 2) throw Error('camera-not-ready');
    return fitSource(video,video.videoWidth,video.videoHeight);
  }
  function loadFromSource(canvas) {
    photo={img:canvas,w:canvas.width,h:canvas.height};
    corners=defaultCorners(photo.w,photo.h);
  }
  async function loadFile(file, canvas) {
    const url = URL.createObjectURL(file);
    try {
      const img=await new Promise((resolve,reject)=>{
        const decoded=new Image();
        decoded.onload=()=>resolve(decoded);
        decoded.onerror=()=>reject(Error('invalid-image'));
        decoded.src=url;
      });
      loadFromSource(fitSource(img,img.naturalWidth,img.naturalHeight));
      draw(canvas);
    } finally { URL.revokeObjectURL(url); }
  }
  function resetCorners() {
    if(photo) corners=defaultCorners(photo.w,photo.h);
  }

  function defaultCorners(w, h) {
    const ix = w * 0.06;
    const iy = h * 0.06;
    return [
      { x: ix, y: iy },
      { x: w - ix, y: iy },
      { x: w - ix, y: h - iy },
      { x: ix, y: h - iy },
    ];
  }

  function draw(canvas) {
    if (!photo) return;
    const maxW = Math.min(canvas.parentElement?.clientWidth || 900, 1100);
    const scale = Math.min(1, maxW / photo.w);
    canvas.width = Math.round(photo.w * scale);
    canvas.height = Math.round(photo.h * scale);
    canvas.style.width = `${canvas.width}px`;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo.img, 0, 0, canvas.width, canvas.height);
    const k = canvas.width / photo.w;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    corners.forEach((c, i) => {
      const x = c.x * k;
      const y = c.y * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();
    ctx.strokeStyle = '#c9a227';
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach((c, i) => {
      const x = c.x * k;
      const y = c.y * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
    corners.forEach((c) => {
      ctx.beginPath();
      ctx.arc(c.x * k, c.y * k, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#c9a227';
      ctx.fill();
      ctx.strokeStyle = '#1a1503';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }

  function attachPointers(canvas) {
    const toImg = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { x: (ev.clientX - r.left) * photo.w / r.width, y: (ev.clientY - r.top) * photo.h / r.height };
    };
    canvas.addEventListener('pointerdown', (ev) => {
      if (!photo || canvas.dataset.mode === 'result') return;
      const p = toImg(ev);
      let best = -1;
      let bestD = 34 * photo.w / Math.max(1,canvas.getBoundingClientRect().width);
      corners.forEach((c, i) => {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bestD) { bestD = d; best = i; }
      });
      if (best >= 0) {
        dragIndex = best;
        canvas.setPointerCapture(ev.pointerId);
        ev.preventDefault();
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (dragIndex < 0 || !photo || canvas.dataset.mode === 'result') return;
      const p = toImg(ev);
      corners[dragIndex] = {
        x: Math.max(0, Math.min(photo.w, p.x)),
        y: Math.max(0, Math.min(photo.h, p.y)),
      };
      draw(canvas);
      ev.preventDefault();
    });
    const stop = () => { dragIndex = -1; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }

  // حل معادلة التحويل المنظوري: dest(0..W,0..H) -> source quad
  function solveHomography(src, dst) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i];
      const [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]];
      [b[c], b[piv]] = [b[piv], b[c]];
      const d = A[c][c] || 1e-9;
      for (let r = c + 1; r < n; r++) {
        const f = A[r][c] / d;
        if (!f) continue;
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const h = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      for (let k = r + 1; k < n; k++) s -= A[r][k] * h[k];
      h[r] = s / (A[r][r] || 1e-9);
    }
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function applyPoint(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8] || 1e-9;
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  function perspective() {
    if (!photo) return null;
    const [p0, p1, p2, p3] = corners;
    const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
    if(corners.some((a,i)=>cross(a,corners[(i+1)%4],corners[(i+2)%4])<=1)) return null;
    const W = Math.round(Math.max(dist(p0, p1), dist(p3, p2)));
    const H = Math.round(Math.max(dist(p0, p3), dist(p1, p2)));
    if (W < 40 || H < 40) return null;
    const src = [[0, 0], [W, 0], [W, H], [0, H]];
    const dst = [p0, p1, p2, p3].map((c) => [c.x, c.y]);
    const M = solveHomography(src, dst);
    if (!M.every(Number.isFinite)) return null;

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = photo.w;
    srcCanvas.height = photo.h;
    const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(photo.img, 0, 0);
    const srcData = sctx.getImageData(0, 0, photo.w, photo.h);
    const sd = srcData.data;

    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const octx = out.getContext('2d');
    const outData = octx.createImageData(W, H);
    const od = outData.data;
    const sw = photo.w;
    const sh = photo.h;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const [ux, uy] = applyPoint(M, x, y);
        const i = (y * W + x) * 4;
        if (ux < 0 || uy < 0 || ux >= sw - 1 || uy >= sh - 1) {
          od[i] = od[i + 1] = od[i + 2] = 255;
          od[i + 3] = 255;
          continue;
        }
        const x0 = ux | 0;
        const y0 = uy | 0;
        const fx = ux - x0;
        const fy = uy - y0;
        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;
        for (let c = 0; c < 3; c++) {
          const v00 = sd[i00 + c];
          const v10 = sd[i10 + c];
          const v01 = sd[i01 + c];
          const v11 = sd[i11 + c];
          od[i + c] = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
        }
        od[i + 3] = 255;
      }
    }
    octx.putImageData(outData, 0, 0);
    return out;
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function enhance(canvas, opts = {}) {
    if (!canvas) return null;
    const { gray = false, brightness = 1, contrast = 1, threshold = 0 } = opts;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i];
      let g = d[i + 1];
      let b = d[i + 2];
      if (gray) {
        const v = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = v;
      }
      r = (r - 128) * contrast + 128;
      g = (g - 128) * contrast + 128;
      b = (b - 128) * contrast + 128;
      r *= brightness; g *= brightness; b *= brightness;
      if (threshold > 0) {
        const v = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = v > threshold ? 255 : 0;
      }
      d[i] = Math.max(0, Math.min(255, r));
      d[i + 1] = Math.max(0, Math.min(255, g));
      d[i + 2] = Math.max(0, Math.min(255, b));
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  }

  return {
    startCamera, stopCamera, capture, loadFromSource, loadFile, draw, attachPointers,
    perspective, enhance, resetCorners, get corners() { return corners; },
    get hasPhoto() { return !!photo; },
    set enhanced(c) { enhancedCanvas = c; },
    get enhanced() { return enhancedCanvas; },
  };
}
