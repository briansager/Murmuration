try {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');

  let W, H;
  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  // ---------- Failsafe UI creation ----------
  let audioBtn = document.getElementById('audio-btn');
  let statusText = document.getElementById('status-text');

  if (!audioBtn) {
    const container = document.createElement('div');
    container.id = 'ui-container';
    container.style.cssText = 'position:absolute; top:20px; right:20px; z-index:10; display:flex; flex-direction:column; align-items:flex-end;';
    
    audioBtn = document.createElement('button');
    audioBtn.id = 'audio-btn';
    audioBtn.innerText = '🎵 Connect Music';
    audioBtn.style.cssText = 'padding:10px 16px; font-family:monospace; font-size:14px; background:rgba(255,255,255,0.1); color:rgba(255,255,255,0.8); border:1px solid rgba(255,255,255,0.3); border-radius:6px; cursor:pointer;';

    statusText = document.createElement('div');
    statusText.id = 'status-text';
    statusText.style.cssText = 'margin-top:8px; font-family:monospace; font-size:12px; color:#ff8888; max-width:250px; text-align:right; display:none;';

    container.appendChild(audioBtn);
    container.appendChild(statusText);
    document.body.appendChild(container);
  }

  // ---------- Input state ----------
  const mouse = { x: W / 2, y: H / 2, down: false, active: false };
  let paused = false;
  let explosions = [];

  window.addEventListener('mousemove', e => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  });
  window.addEventListener('mouseleave', () => { mouse.active = false; });
  window.addEventListener('mousedown', () => { mouse.down = true; });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  window.addEventListener('click', e => {
    if (e.target.id === 'audio-btn') return;
    explosions.push({ x: e.clientX, y: e.clientY, life: 1 });
  });
  window.addEventListener('keydown', e => {
    if (e.code === 'Space') { paused = !paused; e.preventDefault(); }
    if (e.code === 'KeyR') { 
      t = Math.random() * 1000; 
      scatterParticles();
    }
  });

  // ---------- Audio setup ----------
  let audioData = null;
  let bassLevel = 0;     
  let smoothBass = 0;
  let smoothHigh = 0;
  let audioReady = false;

  audioBtn.addEventListener('click', async () => {
    statusText.style.display = 'none';
    
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      statusText.innerText = "ERROR: Browser doesn't support audio capture. Use Desktop Chrome/Edge.";
      statusText.style.display = 'block';
      return;
    }

    try {
      statusText.innerText = "Opening sharing menu...";
      statusText.style.color = "rgba(255,255,255,0.5)";
      statusText.style.display = 'block';

      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: 1, height: 1 }, 
        audio: true
      });

      stream.getVideoTracks().forEach(t => t.stop());
      const audioTracks = stream.getAudioTracks();
      
      if (audioTracks.length === 0) {
        statusText.innerText = "No audio found. Check 'Share audio' in the popup.";
        statusText.style.color = "#ff8888";
        return;
      }

      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      audioData = new Uint8Array(analyser.frequencyBinCount);
      audioReady = true;
      
      audioBtn.innerText = "🎵 Music Connected";
      audioBtn.style.borderColor = "rgba(100, 255, 100, 0.5)";
      audioBtn.style.color = "rgba(100, 255, 100, 0.8)";
      statusText.style.display = 'none';

      function updateAudio() {
        if (!audioData) return;
        analyser.getByteFrequencyData(audioData);
        
        let bassSum = 0;
        for (let i = 2; i < 10; i++) bassSum += audioData[i];
        bassLevel = bassSum / (8 * 255); 
        smoothBass += (bassLevel - smoothBass) * 0.22;

        let highSum = 0;
        for (let i = 20; i < 60; i++) highSum += audioData[i];
        const highLevel = highSum / (40 * 255);
        smoothHigh += (highLevel - smoothHigh) * 0.2;
        
        requestAnimationFrame(updateAudio);
      }
      updateAudio();

    } catch (err) {
      console.error("Audio capture failed:", err);
      statusText.innerText = `Error: ${err.message}`;
      statusText.style.color = "#ff8888";
    }
  });

  // ---------- 3D Value Noise & Curl Field ----------
  function hash3(x, y, z) {
    let n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + t * (b - a); }

  function noise3D(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = smooth(xf), v = smooth(yf), w = smooth(zf);

    const c000 = hash3(xi,     yi,     zi);
    const c100 = hash3(xi + 1, yi,     zi);
    const c010 = hash3(xi,     yi + 1, zi);
    const c110 = hash3(xi + 1, yi + 1, zi);
    const c001 = hash3(xi,     yi,     zi + 1);
    const c101 = hash3(xi + 1, yi,     zi + 1);
    const c011 = hash3(xi,     yi + 1, zi + 1);
    const c111 = hash3(xi + 1, yi + 1, zi + 1);

    const x00 = lerp(c000, c100, u);
    const x10 = lerp(c010, c110, u);
    const x01 = lerp(c001, c101, u);
    const x11 = lerp(c011, c111, u);

    const y0 = lerp(x00, x10, v);
    const y1 = lerp(x01, x11, v);

    return lerp(y0, y1, w);
  }

  function getCurlForce(x, y, z) {
    const eps = 0.01;
    const n1 = noise3D(x, y + eps, z);
    const n2 = noise3D(x, y - eps, z);
    const n3 = noise3D(x + eps, y, z);
    const n4 = noise3D(x - eps, y, z);

    const dx = (n1 - n2) / (2 * eps);
    const dy = -(n3 - n4) / (2 * eps);
    return { x: dx, y: dy };
  }

  // ---------- Particles ----------
  const PARTICLE_COUNT = 750;
  const LINK_DISTANCE = 65; // Shorter links look cleaner
  const BASE_NOISE_SCALE = 0.0022;
  const BASE_FLOW_STRENGTH = 0.035;
  const FLOW_TIME_SPEED = 0.0035;

  const MOUSE_RADIUS = 220;
  const MOUSE_PULL = 0.08;
  const MOUSE_REPEL = 0.22;
  const EXPLOSION_POWER = 18;
  const EXPLOSION_DECAY = 0.03;

  const particles = [];

  function scatterParticles() {
    for (const p of particles) {
      p.x = Math.random() * W;
      p.y = Math.random() * H;
      p.vx = (Math.random() - 0.5) * 4;
      p.vy = (Math.random() - 0.5) * 4;
    }
  }

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    particles.push({
      x: Math.random() * W,
      y: Math.random() * H,
      vx: (Math.random() - 0.5) * 3,
      vy: (Math.random() - 0.5) * 3,
      r: Math.random() * 1.6 + 0.6,
      speedMult: 0.8 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2
    });
  }

  let t = Math.random() * 1000;

  function step() {
    if (!paused) {
      t += FLOW_TIME_SPEED + (smoothBass * 0.012);

      for (const ex of explosions) ex.life -= EXPLOSION_DECAY;
      explosions = explosions.filter(ex => ex.life > 0);

      const currentFlowStrength = BASE_FLOW_STRENGTH + (smoothBass * 0.07);
      const currentMaxSpeed = (3.2 + (smoothBass * 4.5));

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = particles[i];

        // 1. Multi-layered 3D Curl Flow
        const curl1 = getCurlForce(p.x * BASE_NOISE_SCALE, p.y * BASE_NOISE_SCALE, t);
        const curl2 = getCurlForce(p.x * BASE_NOISE_SCALE * 2.5, p.y * BASE_NOISE_SCALE * 2.5, t * 1.5);

        p.vx += (curl1.x + curl2.x * 0.35) * currentFlowStrength * p.speedMult;
        p.vy += (curl1.y + curl2.y * 0.35) * currentFlowStrength * p.speedMult;

        // 2. Organic flutter
        p.vx += Math.cos(t * 15 + p.phase) * 0.03;
        p.vy += Math.sin(t * 15 + p.phase) * 0.03;

        // 3. Soft separation (reduced so they form cohesive streams instead of a blob)
        for (let k = 1; k <= 4; k++) {
          const other = particles[(i + k * 17) % PARTICLE_COUNT];
          const sdx = p.x - other.x;
          const sdy = p.y - other.y;
          const sdist2 = sdx * sdx + sdy * sdy;
          if (sdist2 > 0.01 && sdist2 < 100) { // Reduced radius to 10px
            const sdist = Math.sqrt(sdist2);
            const push = (10 - sdist) / 10 * 0.03; // Weaker push
            p.vx += (sdx / sdist) * push;
            p.vy += (sdy / sdist) * push;
          }
        }

        // 4. Mouse interaction
        if (mouse.active) {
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
        }

        // 5. Explosions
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

        // 6. Friction
        p.vx *= 0.965;
        p.vy *= 0.965;
        const speed = Math.hypot(p.vx, p.vy);
        const maxSpd = currentMaxSpeed * p.speedMult;

        if (speed > maxSpd) {
          p.vx = (p.vx / speed) * maxSpd;
          p.vy = (p.vy / speed) * maxSpd;
        }

        p.x += p.vx;
        p.y += p.vy;

        if (p.x < 0) p.x += W;
        if (p.x > W) p.x -= W;
        if (p.y < 0) p.y += H;
        if (p.y > H) p.y -= H;
      }
    }

    // Trail fade (slightly darker so the trails don't wash out the screen)
    ctx.fillStyle = 'rgba(10, 10, 18, 0.3)';
    ctx.fillRect(0, 0, W, H);

    // ---------- Refined Center Audio Visualizer ----------
    if (audioReady && audioData) {
      const centerX = W / 2;
      const centerY = H / 2;
      
      const baseRadius = 90 + (smoothBass * 30); 
      const numBars = audioData.length;

      ctx.lineWidth = 1.5; // Thinner bars look more elegant
      for (let i = 0; i < numBars; i++) {
        const angle = (i / numBars) * Math.PI * 2 - Math.PI / 2;
        const value = audioData[i] / 255;
        const barHeight = value * 140; 

        const x1 = centerX + Math.cos(angle) * baseRadius;
        const y1 = centerY + Math.sin(angle) * baseRadius;
        const x2 = centerX + Math.cos(angle) * (baseRadius + barHeight);
        const y2 = centerY + Math.sin(angle) * (baseRadius + barHeight);

        const hue = (i * 2.5 + t * 20 + smoothHigh * 100) % 360;
        // Added transparency to the bars
        ctx.strokeStyle = `hsla(${hue}, 90%, 65%, 0.7)`;
        
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      
      // Optional: draw a faint inner ring for a "mirrored" plugin look
      ctx.beginPath();
      ctx.arc(centerX, centerY, baseRadius - 10, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.05 + smoothBass * 0.2})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const audioSizeBoost = smoothBass * 2.5; 
    
    // Draw particles
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + audioSizeBoost, 0, Math.PI * 2);
      const hue = ((p.x * 0.12 + p.y * 0.12) + (t * 40) + (smoothHigh * 90)) % 360;
      ctx.fillStyle = `hsl(${hue}, 88%, ${62 + smoothBass * 15}%)`;
      ctx.fill();
    }

    // Draw constellation links (shorter and softer)
    ctx.lineWidth = 0.5 + (smoothBass * 1.2);
    for (let i = 0; i < PARTICLE_COUNT; i += 2) {
      const a = particles[i];
      for (let offset = 1; offset <= 10; offset++) { // Reduced search window
        const b = particles[(i + offset) % PARTICLE_COUNT];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        if (Math.abs(dx) < LINK_DISTANCE && Math.abs(dy) < LINK_DISTANCE) {
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < LINK_DISTANCE) {
            // Fade out much faster so links are subtle
            const alpha = (1 - dist / LINK_DISTANCE) * (0.2 + smoothBass * 0.6);
            ctx.strokeStyle = `rgba(150, 205, 255, ${Math.min(alpha, 0.6)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
    }

    // Draw explosions
    for (const ex of explosions) {
      const r = (1 - ex.life) * 260;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(200, 220, 255, ${ex.life * 0.6})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // HUD
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.font = '12px monospace';
    ctx.fillText('move: attract   hold: repel   click: explode   space: pause   R: scatter & morph', 16, H - 16);

    if (audioReady) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(16, H - 40, 200, 8); 
      
      const barWidth = Math.min(200 * (smoothBass * 4.5), 200); 
      ctx.fillStyle = `hsl(${120 - (smoothBass * 120)}, 90%, 60%)`; 
      ctx.fillRect(16, H - 40, barWidth, 8); 
      
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.fillText('AUDIO INPUT', 16, H - 48);
    }
    
    if (paused) {
      ctx.fillStyle = 'rgba(255, 200, 100, 0.85)';
      ctx.font = 'bold 16px monospace';
      ctx.fillText('PAUSED', 16, 28);
    }

    requestAnimationFrame(step);
  }

  step();
} catch (error) {
  console.error("FATAL SCRIPT ERROR:", error);
  alert("FATAL SCRIPT ERROR. Check the console.");
}