import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../shared/ui/dialog"

import type { CreateRegionSetParams } from "@/editor/api/region-sets/RegionSetsService"
import { useState } from "react"

interface CreateRegionSetModalProps {
  trackId:number,
  open: boolean
  onClose: () => void
  onSubmit: (track: CreateRegionSetParams) => void
}

export function CreateRegionSetModal({
  trackId,
  open,
  onClose,
  onSubmit,
}: CreateRegionSetModalProps) {
  const [regionSetName, setRegionSetName] = useState("");


  const handleSubmit = () => {
    const createRegionSetParams: CreateRegionSetParams = {
        name:regionSetName,
        trackId
    };
    onSubmit(createRegionSetParams)
  }


  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create Region Set</DialogTitle>
          <DialogDescription>
            Provide a name for the region set.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          {/* Region Set Name */}
          <div className="grid grid-cols-4 items-center gap-4">
            <label htmlFor="region-set-name" className="text-right text-sm font-medium">
              Name
            </label>
            <Input
              id="region-set-name"
              className="col-span-3"
              value={regionSetName}
              onChange={(e) => setRegionSetName(e.target.value)}
              placeholder="Enter region set name"
            />
          </div>
        </div>
        <DialogFooter className="mt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!regionSetName}>
            Submit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
