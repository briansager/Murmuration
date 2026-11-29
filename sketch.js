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

const PARTICLE_COUNT = 800;
const LINK_DISTANCE = 90;     // max px between two dots to draw a line
const LINK_COUNT = 120;       // only link the first N particles (perf guard)
const particles = [];

for (let i = 0; i < PARTICLE_COUNT; i++) {
  particles.push({
    x: Math.random() * W,
    y: Math.random() * H,
    vx: (Math.random() - 0.5) * 0.6,
    vy: (Math.random() - 0.5) * 0.6,
    r: Math.random() * 1.8 + 0.4,
  });
}

function step() {
  // fade trail instead of clearing fully
  ctx.fillStyle = 'rgba(10, 10, 18, 0.25)';
  ctx.fillRect(0, 0, W, H);

  // --- pass 1: move every particle ---
  for (const p of particles) {
    p.x += p.vx;
    p.y += p.vy;

    // wrap around edges
    if (p.x < 0) p.x = W;
    if (p.x > W) p.x = 0;
    if (p.y < 0) p.y = H;
    if (p.y > H) p.y = 0;

    // mouse attraction
    const dx = mouse.x - p.x;
    const dy = mouse.y - p.y;
    const dist2 = dx * dx + dy * dy;
    if (dist2 < 200 * 200) {
      const d = Math.sqrt(dist2) || 1;
      const force = (200 - d) / 200 * 0.05;
      p.vx += (dx / d) * force;
      p.vy += (dy / d) * force;
    }

    // damping so it doesn't run away
    p.vx *= 0.985;
    p.vy *= 0.985;
  }

  // --- pass 2: draw dots ---
  for (const p of particles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${(p.x + p.y) * 0.15 % 360}, 90%, 65%)`;
    ctx.fill();
  }

  // --- pass 3: draw constellation links ---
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