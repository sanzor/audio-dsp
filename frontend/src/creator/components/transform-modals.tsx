import { CreateTransformModal } from "./create-transform-modal";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { useTransformDraftController } from "@/creator/controllers/TransformDraftController";

export function CreatorTransformModals() {
  const open = useCreatorStore((s) => s.createTransformOpen);
  const closeModal = useCreatorStore((s) => s.closeCreateTransform);
  const transformController = useTransformDraftController();

  if (!open) return null;

  return (
    <CreateTransformModal
      open
      onClose={closeModal}
      onSubmit={transformController.handleSubmitCreateTransform}
    />
  );
}
