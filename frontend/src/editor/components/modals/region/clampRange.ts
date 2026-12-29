// Keeps a region's [start, end] inside the track.
export function clampRange([start, end]: [number, number], duration: number): [number, number] {
  const clampedEnd = Math.min(Math.max(end, 0), duration);
  return [Math.min(Math.max(start, 0), clampedEnd), clampedEnd];
}
