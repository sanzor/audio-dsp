import { Slider } from "@/shared/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Button } from "@/shared/ui/button";
import { useEffect, useState } from "react";

import { useRegionSetStore } from "@/editor/state/RegionSetStore";
import { useTrackStore } from "@/editor/state/TrackStore";

import type { CreateRegionParams } from "@/editor/api/regions/RegionsService";
import { useTrackDuration } from "@/editor/api/stored-tracks/useTrackDuration";
import { clampRange } from "./clampRange";

interface CreateRegionModalProps {
  regionSetId: number;
  open: boolean;
  startTime: number | null;
  endTime: number | null;
  onClose: () => void;
  onSubmit: (params: CreateRegionParams) => void;
}

export function CreateRegionModal({
  regionSetId,
  open,
  startTime,
  endTime,
  onClose,
  onSubmit,
}: CreateRegionModalProps) {
  const [name, setName] = useState("");

  const [range, setRange] = useState<[number, number]>([
    startTime ?? 0,
    endTime ?? 5,
  ]);

  // 🔥 Resolve RegionSet
  const regionSet = useRegionSetStore(
    (state) => state.regionSets.get(regionSetId)
  );

  // 🔥 Resolve Track (parent)
  const track = useTrackStore((state) =>
    regionSet ? state.tracks.get(regionSet.trackId) : null
  );

  // Null until the track's audio metadata is loaded; no saving before that.
  const duration = useTrackDuration(regionSet?.trackId ?? null);
  const [start, end] = duration != null ? clampRange(range, duration) : range;

  // Keep slider synced when modal reopens or start/end change
  useEffect(() => {
    setRange([startTime ?? 0, endTime ?? 5]);
  }, [startTime, endTime, open]);

  const handleSubmit = () => {
    if (!name || duration == null || start >= end || !regionSet) return;

    onSubmit({
      name,
      region_set_id: regionSetId,
      start_time: start,
      end_time: end,
    });
  };

  if (!regionSet) {
    return null; // Or show fallback if needed
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create Region</DialogTitle>
          <DialogDescription>Select region boundaries</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">

          {/* Region Name */}
          <div className="grid grid-cols-4 items-center gap-4">
            <label className="text-right text-sm font-medium">Name</label>
            <Input
              className="col-span-3"
              placeholder="Enter region name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          {/* Time slider */}
          <div className="space-y-2">
            <span className="text-sm text-muted-foreground">Time Selection</span>
            <Slider
              min={0}
              max={duration ?? end}
              disabled={duration == null}
              step={0.01}
              value={[start, end]}
              onValueChange={(val) => setRange(val as [number, number])}
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{start.toFixed(2)}s</span>
              <span>{end.toFixed(2)}s</span>
            </div>
          </div>

          {/* Optional: display parent hierarchy */}
          {track && (
            <div className="text-xs text-muted-foreground">
              Track: {track.trackInfo.name}
            </div>
          )}
          <div className="text-xs text-muted-foreground">
            Region Set: {regionSet.name}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!name || duration == null || start >= end} onClick={handleSubmit}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
