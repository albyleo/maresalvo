"use client";

import { MarineMap } from './MarineMap';
import { useEffect, useRef, useState } from 'react';
import type { MarineProtectedArea, GhostNetReport, AisVesselPoint } from '@/types';

interface Props {
  areas: MarineProtectedArea[];
  ghostNets?: GhostNetReport[];
  aisVessels?: AisVesselPoint[];
  activationRequired?: boolean;
  deferUntilVisible?: boolean;
}

export function MapExplorer({ activationRequired = false, deferUntilVisible = false, ...props }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    if (!deferUntilVisible || !container.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNearViewport(true); observer.disconnect(); }
    }, { rootMargin: '250px' });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [deferUntilVisible]);
  return <div ref={container}>{!deferUntilVisible || nearViewport
    ? <MarineMap {...props} fullScreen activationRequired={activationRequired}/>
    : <div className="marine-map-shell marine-map-expanded grid place-items-center border-y border-white/15 bg-[#071e23] text-sm text-white/50" role="status">Caricamento mappa…</div>
  }</div>;
}
