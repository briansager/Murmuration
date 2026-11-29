// Wrap everything in a try/catch so errors show up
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

  // ---------- input state ----------
  const mouse = { x: W / 2, y: H / 2, down: false };
  let paused = false;
  let explosions = [];

  window.addEventListener('mousemove', e => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  });
  window.addEventListener('mousedown', () => { mouse.down = true; });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  window.addEventListener('click', e => {
    if (e.target.id === 'audio-btn') return;
    explosions.push({ x: e.clientX, y: e.clientY, life: 1 });
  });
  window.addEventListener('keydown', e => {
    if (e.code === 'Space') { paused = !paused; e.preventDefault(); }
    if (e.code === 'KeyR') { t = Math.random() * 1000; } // R randomizes flow
  });

  // ---------- audio setup ----------
  let audioData = null;
  let bassLevel = 0;     
  let smoothBass = 0;    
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
        
        // SKIP bins 0-3. They are usually DC offset/silence and cause the "maxed out" bug.
        // We look at bins 4 through 12 for the kick drum / bassline.
        let bassSum = 0;
        for (let i = 4; i < 12; i++) bassSum += audioData[i];
        bassLevel = bassSum / (8 * 255); 
        
        smoothBass += (bassLevel - smoothBass) * 0.15; 
        
        requestAnimationFrame(updateAudio);
      }
      updateAudio();

    } catch (err) {
      console.error("Audio capture failed:", err);
      statusText.innerText = `Error: ${err.message}`;
      statusText.style.color = "#ff8888";
    }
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

  const BASE_NOISE_SCALE = 0.0018;
  const BASE_FLOW_STRENGTH = 0.12;
  const FLOW_TIME_SPEED = 0.0004;

  const MOUSE_RADIUS = 220;
  const MOUSE_PULL = 0.06;
  const MOUSE_REPEL = 0.14;
  const EXPLOSION_POWER = 18;
  const EXPLOSION_DECAY = 0.03;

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

  // THIS IS THE FIX: Randomize the starting time so the flow field is different every load
  let t = Math.random() * 1000;

  function step() {
    if (!paused) {
      t += FLOW_TIME_SPEED;

      for (const ex of explosions) ex.life -= EXPLOSION_DECAY;
      explosions = explosions.filter(ex => ex.life > 0);

      // Audio gently increases flow strength, but never enough to break the simulation
      const currentFlowStrength = BASE_FLOW_STRENGTH + (smoothBass * 0.1);
      
      // Hard cap on speed so they can NEVER form straight lines and fly off screen
      const currentMaxSpeed = Math.min(2.2 + (smoothBass * 1.5), 4.5);

      for (const p of particles) {
        const angle = valueNoise(
          p.x * BASE_NOISE_SCALE + t,
          p.y * BASE_NOISE_SCALE + t
        ) * Math.PI * 4;
        
        p.vx += Math.cos(angle) * currentFlowStrength;
        p.vy += Math.sin(angle) * currentFlowStrength;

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

        p.vx *= 0.96;
        p.vy *= 0.96;
        const speed = Math.hypot(p.vx, p.vy);
        
        if (speed > currentMaxSpeed) {
          p.vx = (p.vx / speed) * currentMaxSpeed;
          p.vy = (p.vy / speed) * currentMaxSpeed;
        }

        p.x += p.vx;
        p.y += p.vy;

        if (p.x < 0) p.x = W;
        if (p.x > W) p.x = 0;
        if (p.y < 0) p.y = H;
        if (p.y > H) p.y = 0;
      }
    }

    ctx.fillStyle = 'rgba(10, 10, 18, 0.25)';
    ctx.fillRect(0, 0, W, H);

    // DRAW PARTICLES (Audio makes them larger)
    const audioSizeBoost = smoothBass * 4; 
    
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + audioSizeBoost, 0, Math.PI * 2);
      const hue = ((p.x + p.y) * 0.15 + (smoothBass * 20)) % 360;
      ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
      ctx.fill();
    }

    // DRAW LINKS (Audio makes them brighter and thicker)
    for (let i = 0; i < LINK_COUNT; i++) {
      const a = particles[i];
      for (let j = i + 1; j < LINK_COUNT; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < LINK_DISTANCE) {
          const alpha = 1 - dist / LINK_DISTANCE;
          ctx.strokeStyle = `rgba(150, 200, 255, ${alpha * (0.4 + smoothBass * 1.5)})`;
          ctx.lineWidth = 0.6 + (smoothBass * 2);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    for (const ex of explosions) {
      const r = (1 - ex.life) * 260;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(200, 220, 255, ${ex.life * 0.6})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // ---------- HUD ----------
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.font = '12px monospace';
    ctx.fillText('move: attract   hold: repel   click: explode   space: pause   R: shuffle', 16, H - 16);

    if (audioReady) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(16, H - 40, 200, 8); 
      
      const barWidth = Math.min(200 * (smoothBass * 5), 200); 
      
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