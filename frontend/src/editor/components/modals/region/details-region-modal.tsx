import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../../../shared/ui/dialog";
import { Label } from "../../../../shared/ui/label";
import { Input } from "../../../../shared/ui/input";
import { Button } from "../../../../shared/ui/button";

import { useRegionStore } from "@/editor/state/RegionStore";
import { useRegionSetStore } from "@/editor/state/RegionSetStore";
import { useTrackStore } from "@/editor/state/TrackStore";

export interface DetailsRegionProps {
  open: boolean;
  regionId: number;
  onClose: () => void;
}

export function DetailsRegionModal({ regionId, open, onClose }: DetailsRegionProps) {
  // Pull the region
  const region = useRegionStore(state => state.regions.get(regionId));

  // If region exists, pull the regionSet
  const regionSet = useRegionSetStore(state => 
    region ? state.regionSets.get(region.regionSetId) : null
  );

  // If regionSet exists, pull the track
  const track = useTrackStore(state => 
    regionSet ? state.tracks.get(regionSet.trackId) : null
  );

  if (!region) {
    return null; // Or show a fallback error UI
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="space-y-6">
        <DialogHeader>
          <DialogTitle>Region Details</DialogTitle>
        </DialogHeader>

        <div className="space-y-2">
          <Label>Region ID</Label>
          <Input value={String(region.regionId)} readOnly />
        </div>

        <div className="space-y-2">
          <Label>Region Name</Label>
          <Input value={region.name} readOnly />
        </div>

        <div className="space-y-2">
          <Label>Region Set ID</Label>
          <Input value={String(region.regionSetId)} readOnly />
        </div>

        {regionSet && (
          <div className="space-y-2">
            <Label>Region Set Name</Label>
            <Input value={regionSet.name} readOnly />
          </div>
        )}

        {track && (
          <div className="space-y-2">
            <Label>Track Name</Label>
            <Input value={track.trackInfo.name} readOnly />
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Exit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
