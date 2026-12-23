export interface CameraEncoding {
  rid?: string;
  scaleResolutionDownBy?: number;
  maxBitrate: number;
  maxFramerate?: number;
  scalabilityMode?: string;
}

/** Fresh encoding objects per call so mediasoup-client cannot mutate shared presets. */
export function cameraEncodings(protectedMedia: boolean): CameraEncoding[] {
  if (protectedMedia) return [{ maxBitrate: 900_000 }];
  return [
    { rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: 120_000, maxFramerate: 15, scalabilityMode: 'L1T3' },
    { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: 350_000, maxFramerate: 24, scalabilityMode: 'L1T3' },
    { rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: 900_000, maxFramerate: 30, scalabilityMode: 'L1T3' },
  ];
}

export function cameraConstraints(): MediaTrackConstraints {
  return {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 24, max: 30 },
  };
}

export function setTrackContentHint(track: MediaStreamTrack, hint: 'motion' | 'detail'): void {
  try {
    if ('contentHint' in track) track.contentHint = hint;
  } catch {
    /* ignore read-only or unsupported browser implementations */
  }
}

export interface VideoConsumerSnapshot {
  consumerId: string;
  isScreen: boolean;
  producerPaused: boolean;
  clientPaused: boolean;
  spatialLayer?: number;
}

export interface VideoConsumerPlan {
  pause: string[];
  resume: { consumerId: string; spatialLayer?: number; temporalLayer?: number }[];
  layers: { consumerId: string; spatialLayer: number; temporalLayer: number }[];
}

/**
 * Choose a simulcast spatial layer for a tile width with downgrade hysteresis
 * so resizing or toggling sidebars near breakpoints does not oscillate layers.
 */
export function selectSpatialLayer(width: number, currentLayer?: number): number {
  if (width >= 640) return 2;
  if (currentLayer === 2 && width >= 600) return 2;
  if (width >= 300) return 1;
  if (currentLayer === 1 && width >= 270) return 1;
  return 0;
}

/**
 * Compute minimal SFU pause/resume/layer updates for remote video consumers.
 * Hidden tiles and background tabs pause forwarding unless recording needs every live stream.
 */
export function planVideoConsumerUpdates(
  consumers: Iterable<VideoConsumerSnapshot>,
  visibleWidths: ReadonlyMap<string, number>,
  opts: {
    pageHidden: boolean;
    recording: boolean;
    recordingCellWidth?: number;
    selectLayer?: (width: number, currentLayer?: number) => number;
  },
): VideoConsumerPlan {
  const pause: string[] = [];
  const resume: { consumerId: string; spatialLayer?: number; temporalLayer?: number }[] = [];
  const layers: { consumerId: string; spatialLayer: number; temporalLayer: number }[] = [];
  const fallbackWidth = opts.recordingCellWidth ?? 420;
  const selectLayer = opts.selectLayer ?? selectSpatialLayer;

  for (const c of consumers) {
    const visibleWidth = opts.pageHidden ? undefined : visibleWidths.get(c.consumerId);
    const needed = !c.producerPaused && (visibleWidth !== undefined || opts.recording);
    if (!needed) {
      if (!c.clientPaused) pause.push(c.consumerId);
      continue;
    }
    const effectiveWidth =
      visibleWidth !== undefined && opts.recording
        ? Math.max(visibleWidth, fallbackWidth)
        : (visibleWidth ?? fallbackWidth);
    const targetLayer = c.isScreen ? undefined : selectLayer(effectiveWidth, c.spatialLayer);
    if (c.clientPaused) {
      resume.push(
        targetLayer === undefined
          ? { consumerId: c.consumerId }
          : { consumerId: c.consumerId, spatialLayer: targetLayer, temporalLayer: 2 },
      );
    } else if (targetLayer !== undefined && c.spatialLayer !== targetLayer) {
      layers.push({ consumerId: c.consumerId, spatialLayer: targetLayer, temporalLayer: 2 });
    }
  }
  return { pause, resume, layers };
}
