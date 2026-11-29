const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');

let W, H;
function resize() {
  W = canvas.width = window.innerWidth;
  H = canvas.height = window.innerHeight;
}
resize();
window.addEventListener('resize', resize);

const mouse = { x: W / 2, y: H / 2 };
window.addEventListener('mousemove', e => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});

// ---------- tiny value noise ----------
// smooth pseudo-random function of (x, y)
function hash(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function smooth(t) {
  return t * t * (3 - 2 * t);
}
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
// ---------- end noise ----------

const PARTICLE_COUNT = 800;
const LINK_DISTANCE = 90;
const LINK_COUNT = 120;

const NOISE_SCALE = 0.0018;   // smaller = larger, smoother currents
const FLOW_STRENGTH = 0.12;   // how hard the field pushes each particle
const FLOW_TIME_SPEED = 0.0004; // how fast the field evolves over time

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
  t += FLOW_TIME_SPEED;

  ctx.fillStyle = 'rgba(10, 10, 18, 0.25)';
  ctx.fillRect(0, 0, W, H);

  // --- pass 1: steer + move every particle ---
  for (const p of particles) {
    // sample the flow field at this particle's position
    const angle = valueNoise(
      p.x * NOISE_SCALE + t,
      p.y * NOISE_SCALE + t
    ) * Math.PI * 4; // 0..4π → gives richer direction variety

    p.vx += Math.cos(angle) * FLOW_STRENGTH;
    p.vy += Math.sin(angle) * FLOW_STRENGTH;

    // mouse attraction (unchanged)
    const dx = mouse.x - p.x;
    const dy = mouse.y - p.y;
    const dist2 = dx * dx + dy * dy;
    if (dist2 < 200 * 200) {
      const d = Math.sqrt(dist2) || 1;
      const force = (200 - d) / 200 * 0.05;
      p.vx += (dx / d) * force;
      p.vy += (dy / d) * force;
    }

    // damping
    p.vx *= 0.96;
    p.vy *= 0.96;

    // cap speed so nothing rockets off
    const speed = Math.hypot(p.vx, p.vy);
    const MAX_SPEED = 2.2;
    if (speed > MAX_SPEED) {
      p.vx = (p.vx / speed) * MAX_SPEED;
      p.vy = (p.vy / speed) * MAX_SPEED;
    }

    p.x += p.vx;
    p.y += p.vy;

    // wrap
    if (p.x < 0) p.x = W;
    if (p.x > W) p.x = 0;
    if (p.y < 0) p.y = H;
    if (p.y > H) p.y = 0;
  }

  // --- pass 2: draw dots ---
  for (const p of particles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${(p.x + p.y) * 0.15 % 360}, 90%, 65%)`;
    ctx.fill();
  }

  // --- pass 3: constellation links ---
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

  requestAnimationFrame(step);
}

step();