import { useGraphController } from "@/editor/controllers/GraphController";
import { useUIStore } from "@/editor/state/UIStore";
import { DetailsGraphModal } from "./details-graph-modal";
import { RenameGraphModal } from "./rename-graph-modal";
import { CreateGraphModal } from "./create-graph-modal";
import { ClearNodesModal } from "./clear-nodes-modal";
import { useRegionController } from "@/editor/controllers/RegionController";
import { PasteGraphModal } from "./paste-graph-modal";

export function GraphModals() {
  const modalState = useUIStore((state) => state.modalState);
  const closeModal = useUIStore((state) => state.closeModal);
  const graphController = useGraphController();
  const regionController = useRegionController();

  if (!modalState) return null;

  switch (modalState.type) {
    case "detailsGraph":
      return (
        <DetailsGraphModal graphId={modalState.graphId} open onClose={closeModal} />
      );

    case "renameGraph":
      return (
        <RenameGraphModal
          graphId={modalState.graphId}
          open
          onClose={closeModal}
          onSubmit={graphController.handleSubmitRenameGraph}
        />
      );

    case "createGraph":
      return (
        <CreateGraphModal
          regionId={modalState.regionId}
          open
          onClose={closeModal}
          onSubmit={regionController.handleSubmitCreateGraph}
        />
      );

    case "pasteGraph":
      return (
        <PasteGraphModal
          params={modalState.params}
          open
          onClose={closeModal}
          onSubmit={(destRegionId, sourceGraphId, copyName) =>
            regionController.handleSubmitPasteGraph(
              { source: { graphId: sourceGraphId }, destination: { regionId: destRegionId } },
              copyName
            )
          }
        />
      );

    case "clearGraphNodes":
      return (
        <ClearNodesModal
          open
          onClose={closeModal}
          onConfirm={() => graphController.handleConfirmClearGraphNodes(modalState.graphId)}
        />
      );
  }
}
