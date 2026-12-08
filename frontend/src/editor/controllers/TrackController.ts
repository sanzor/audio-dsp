// hooks/useTrackController.ts
import { useCreateRegionSet } from "@/editor/api/region-sets/mutations";
import { useUIStore } from "@/editor/state/UIStore";
import type { CreateRegionSetParams } from "@/editor/api/region-sets/RegionSetsService";
import { useCopyTrack, useCreateTrack, useDeleteTrack, useRenameTrack } from "@/editor/api/tracks/mutations";
import { useTrackStore } from "@/editor/state/TrackStore";
import type { CreateTrackParams } from "@/editor/api/tracks/TracksService";
import type { CreateTrackResult } from "@/editor/api/tracks/TracksService";
import type { CanonicalAudio } from "@/shared/audio/canonicalAudio";


export function useTrackController() {
  // Zustand selectors
  const copyToClipboard = useUIStore(state => state.copyToClipboard);
  const closeModal = useUIStore(state => state.closeModal);
  const openModal = useUIStore(state => state.openModal);
  const closeContextMenu = useUIStore(state => state.closeContextMenu);
  
  // Data and mutations
  const trackMap = useTrackStore(x=>x.tracks);
  const createRegionSetMutation = useCreateRegionSet();
  const createTrackMutation = useCreateTrack();
  const deleteTrackMutation = useDeleteTrack();
  const renameTrackMutation = useRenameTrack();
  const copyTrackMutation = useCopyTrack();

  

  return {
    // ============================================
    // CREATE REGION
    // ============================================
    handleCreateRegionSet: (trackId: number) => {
      const track = trackMap.get(trackId);
      if (!track) {
        console.error('Track not found:', { trackId });
        return;
      }
      
      openModal({ type: 'createRegionSet', trackId});
      closeContextMenu(); // ✅ Close context menu when opening modal
    },

    handleCreateTrack: (canonicalAudio:CanonicalAudio|null) => {
      openModal({ type: 'createTrack',canonicalAudio:canonicalAudio});
      closeContextMenu(); // ✅ Close context menu when opening modal
    },

     handleSubmitPasteTrack: async (sourceTrackId:number, copyTrackName: string) => {
      try {
        await copyTrackMutation.mutateAsync({
            track_id:sourceTrackId,
            copy_track_name:copyTrackName
           
        });
        closeModal(); // ✅ Close modal on success
        // Optional: Show success toast
      } catch (error) {
        console.error('Failed to paste region:', error);
        // ❌ Don't close modal on error
        throw error;
      }
    },
  
    handleSubmitCreateTrack: async (params: CreateTrackParams) :Promise<CreateTrackResult>=> {
      try {
        const trackResult=await createTrackMutation.mutateAsync(params);
        closeModal(); // ✅ Close modal on success
        return trackResult
        // Optional: Show success toast
      } catch (error) {
        console.error('Failed to create region:', error);
        // ❌ Don't close modal on error - let user fix/retry
        // Optional: Show error toast or inline error
        throw error; // Re-throw so modal can handle it
      }
    },

    handleSubmitCreateRegionSet: async (params: CreateRegionSetParams) => {
      try {
        await createRegionSetMutation.mutateAsync(params);
        closeModal(); // ✅ Close modal on success
        // Optional: Show success toast
      } catch (error) {
        console.error('Failed to create region:', error);
        // ❌ Don't close modal on error - let user fix/retry
        // Optional: Show error toast or inline error
        throw error; // Re-throw so modal can handle it
      }
    },

    // ============================================
    // DETAILS REGION SET
    // ============================================
    handleDetailsTrack: (trackId: number) => {
      const track = trackMap.get(trackId);
      if (!track) {
        console.error('Track not found:', { trackId });
        return;
      }
      
      openModal({ type: 'detailsTrack', trackId });
      closeContextMenu(); // ✅ Close context menu when opening modal
    },

    // ============================================
    // RENAME REGION SET
    // ============================================
    handleRenameTrack: (trackId: number) => {
      const track = trackMap.get(trackId);
      if (!track) {
        console.error('Track not found:', { trackId });
        return;
      }
      
      openModal({ type: "renameTrack", trackId });
      closeContextMenu(); // ✅ Close context menu when opening modal
    },

    handleSubmitRenameTrack: async (trackId: number, newName: string) => {
      try {
        await renameTrackMutation.mutateAsync({ trackId: trackId, newName });
        closeModal(); // ✅ Close modal on success
        // Optional: Show success toast
      } catch (error) {
        console.error('Failed to rename region set:', error);
        // ❌ Don't close modal on error
        throw error;
      }
    },

    // ============================================
    // DELETE REGION SET
    // ============================================
    handleDeleteTrack: async ( trackId: number) => {
      try {
        await deleteTrackMutation.mutateAsync({ trackId: trackId });
        closeContextMenu(); // ✅ Close context menu after successful action
        // Optional: Show success toast
      } catch (error) {
        console.error('Failed to delete track:', error);
        closeContextMenu(); // ✅ Still close context menu on error
        // Optional: Show error toast
        throw error;
      }
    },

    // ============================================
    // COPY REGION SET
    // ============================================
    handleCopyTrack: (trackId: number) => {
      const track = trackMap.get(trackId);
      if (!track) {
        console.error('Track not found:', { trackId });
        return;
      }
      
      copyToClipboard({ type: "track", trackId });
      closeContextMenu(); // ✅ Close context menu after action
      
      // Optional: Show success toast
      console.log("Copied track:", track.trackId);
    },

  };
}
