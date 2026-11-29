const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');

let W, H;
function resize() {
  W = canvas.width = window.innerWidth;
  H = canvas.height = window.innerHeight;
}
resize();
window.addEventListener('resize', resize);

// ---------- input state ----------
const mouse = { x: W / 2, y: H / 2, down: false };
let paused = false;
let explosions = []; // active shockwaves

window.addEventListener('mousemove', e => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
window.addEventListener('mousedown', () => { mouse.down = true; });
window.addEventListener('mouseup', () => { mouse.down = false; });
window.addEventListener('click', e => {
  explosions.push({ x: e.clientX, y: e.clientY, life: 1 });
});
window.addEventListener('keydown', e => {
  if (e.code === 'Space') { paused = !paused; e.preventDefault(); }
  if (e.code === 'KeyR') { t = Math.random() * 1000; }
});

// ---------- tiny value noise ----------
function hash(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  const u = smooth(xf), v = smooth(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

const PARTICLE_COUNT = 800;
const LINK_DISTANCE = 90;
const LINK_COUNT = 120;

const NOISE_SCALE = 0.0018;
const FLOW_STRENGTH = 0.12;
const FLOW_TIME_SPEED = 0.0004;

const MOUSE_RADIUS = 220;
const MOUSE_PULL = 0.06;      // attraction strength
const MOUSE_REPEL = 0.14;     // repulsion strength (when held)
const EXPLOSION_POWER = 18;   // click shockwave strength
const EXPLOSION_DECAY = 0.03; // how fast the shockwave fades

const particles = [];

for (let i = 0; i < PARTICLE_COUNT; i++) {
  particles.push({
    x: Math.random() * W,
    y: Math.random() * H,
    vx: 0,
    vy: 0,
    r: Math.random() * 1.8 + 0.4,
  });
}

let t = 0;

function step() {
  if (!paused) {
    t += FLOW_TIME_SPEED;

    // decay + prune explosions
    for (const ex of explosions) ex.life -= EXPLOSION_DECAY;
    explosions = explosions.filter(ex => ex.life > 0);

    // --- pass 1: steer + move ---
    for (const p of particles) {
      // flow field
      const angle = valueNoise(
        p.x * NOISE_SCALE + t,
        p.y * NOISE_SCALE + t
      ) * Math.PI * 4;
      p.vx += Math.cos(angle) * FLOW_STRENGTH;
      p.vy += Math.sin(angle) * FLOW_STRENGTH;

      // mouse attraction / repulsion
      const dx = mouse.x - p.x;
      const dy = mouse.y - p.y;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < MOUSE_RADIUS * MOUSE_RADIUS) {
        const d = Math.sqrt(dist2) || 1;
        const falloff = (MOUSE_RADIUS - d) / MOUSE_RADIUS;
        const sign = mouse.down ? -1 : 1;
        const strength = mouse.down ? MOUSE_REPEL : MOUSE_PULL;
        p.vx += (dx / d) * falloff * sign * strength;
        p.vy += (dy / d) * falloff * sign * strength;
      }

      // explosion shockwaves
      for (const ex of explosions) {
        const ex_dx = p.x - ex.x;
        const ex_dy = p.y - ex.y;
        const ex_dist2 = ex_dx * ex_dx + ex_dy * ex_dy;
        const ex_radius = 260;
        if (ex_dist2 < ex_radius * ex_radius) {
          const ed = Math.sqrt(ex_dist2) || 1;
          const efall = (ex_radius - ed) / ex_radius;
          p.vx += (ex_dx / ed) * efall * EXPLOSION_POWER * ex.life;
          p.vy += (ex_dy / ed) * efall * EXPLOSION_POWER * ex.life;
        }
      }

      // damping + speed cap
      p.vx *= 0.96;
      p.vy *= 0.96;
      const speed = Math.hypot(p.vx, p.vy);
      const MAX_SPEED = 2.2;
      if (speed > MAX_SPEED) {
        p.vx = (p.vx / speed) * MAX_SPEED;
        p.vy = (p.vy / speed) * MAX_SPEED;
      }

      p.x += p.vx;
      p.y += p.vy;

      if (p.x < 0) p.x = W;
      if (p.x > W) p.x = 0;
      if (p.y < 0) p.y = H;
      if (p.y > H) p.y = 0;
    }
  }

  // --- draw ---
  ctx.fillStyle = 'rgba(10, 10, 18, 0.25)';
  ctx.fillRect(0, 0, W, H);

  for (const p of particles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${(p.x + p.y) * 0.15 % 360}, 90%, 65%)`;
    ctx.fill();
  }

  for (let i = 0; i < LINK_COUNT; i++) {
    const a = particles[i];
    for (let j = i + 1; j < LINK_COUNT; j++) {
      const b = particles[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < LINK_DISTANCE) {
        const alpha = 1 - dist / LINK_DISTANCE;
        ctx.strokeStyle = `rgba(150, 200, 255, ${alpha * 0.4})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  // --- draw explosion rings ---
  for (const ex of explosions) {
    const r = (1 - ex.life) * 260;
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(200, 220, 255, ${ex.life * 0.6})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // --- HUD ---
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.font = '12px monospace';
  ctx.fillText('move: attract   hold: repel   click: explode   space: pause   R: shuffle', 16, H - 16);
  if (paused) {
    ctx.fillStyle = 'rgba(255, 200, 100, 0.85)';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('PAUSED', 16, 28);
  }

  requestAnimationFrame(step);
}

step();