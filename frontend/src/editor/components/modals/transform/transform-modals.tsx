import { useUIStore } from "@/editor/state/UIStore";
import { TransformDetailsModal } from "./transform-details-modal";

export function TransformModals() {
  const modalState = useUIStore((s) => s.modalState);
  const closeModal = useUIStore((s) => s.closeModal);

  if (modalState?.type !== "transformDetails") return null;

  return (
    <TransformDetailsModal
      transformId={modalState.transformId}
      open
      onClose={closeModal}
    />
  );
}
