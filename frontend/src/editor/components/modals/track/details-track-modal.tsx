import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../../../shared/ui/dialog";
import { Label } from "../../../../shared/ui/label";
import { Input } from "../../../../shared/ui/input";
import { Button } from "../../../../shared/ui/button";
import { useTrackStore } from "@/editor/state/TrackStore";


export interface DetailsTrackModalProps {
  open: boolean;
  trackId: number;
  onClose: () => void;
}

export function DetailsTrackModal({ trackId, open, onClose }: DetailsTrackModalProps) {
    const track = useTrackStore(state => state.tracks.get(trackId));
      // If regionSet exists, pull the track
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="space-y-6">
        <DialogHeader>
          <DialogTitle>Track Details</DialogTitle>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="track-id">Track ID</Label>
          <Input id="track-id" value={track?.trackId} readOnly />
        </div>

        <div className="space-y-2">
          <Label htmlFor="track-name">Name</Label>
          <Input id="track-name" value={track?.trackInfo.name} readOnly />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Exit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
