import { useEffect, useRef, useState } from 'react';
import { Simulation } from './engine/Simulation';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const simulation = new Simulation(canvas, {
      onPauseChange: (isPaused) => setPaused(isPaused),
    });
    simulation.start();

    return () => {
      simulation.destroy();
    };
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0a0a12] select-none touch-none">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      {/* Top-left floating title & pause indicator */}
      <header className="pointer-events-none fixed top-5 left-5 z-10 flex items-center gap-3">
        <h1 className="font-mono text-xs font-medium tracking-[0.28em] text-white/65">
          MURMURATION
        </h1>
        {paused && (
          <span className="rounded border border-amber-300/35 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] tracking-[0.2em] text-amber-200/90">
            PAUSED
          </span>
        )}
      </header>

      {/* Bottom-left compact controls legend */}
      <footer className="pointer-events-none fixed bottom-4 left-5 right-5 z-10">
        <p className="font-mono text-[11px] leading-relaxed text-white/45">
          Move: Attract · Hold: Repel · Click/Tap: Shockwave · Space: Pause · R: Scatter
        </p>
      </footer>
    </main>
  );
}
