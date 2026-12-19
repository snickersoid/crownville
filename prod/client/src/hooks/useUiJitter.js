import { useState, useEffect } from 'react';

const JITTER_MS = Number(import.meta.env.VITE_UI_JITTER_MS) || 7 * 60 * 1000;
const MAX_PX = 10;

function randOffset() {
  return Math.round((Math.random() * 2 - 1) * MAX_PX);
}

/** Per-zone offsets so autoclickers can't use one global delta. */
function genZoneMap() {
  const zones = [
    'nav', // whole bottom bar — one offset keeps icons aligned
    'battle', 'train', 'build', 'market', 'topbar', 'resource', 'fab',
  ];
  const map = {};
  for (const z of zones) {
    map[z] = { x: randOffset(), y: randOffset() };
  }
  return map;
}

/**
 * Shifts tappable UI zones every ~7 min (anti-autoclicker).
 * Apply via CSS vars on documentElement — see index.css `.ui-jitter-*`.
 */
export function useUiJitter() {
  const [zones, setZones] = useState(() => genZoneMap());

  useEffect(() => {
    const apply = (map) => {
      const root = document.documentElement;
      for (const [z, { x, y }] of Object.entries(map)) {
        root.style.setProperty(`--jitter-${z}-x`, `${x}px`);
        root.style.setProperty(`--jitter-${z}-y`, `${y}px`);
      }
    };
    apply(zones);
    const iv = setInterval(() => {
      setZones((prev) => {
        const next = genZoneMap();
        apply(next);
        return next;
      });
    }, JITTER_MS);
    return () => clearInterval(iv);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps — initial + interval only

  return zones;
}

