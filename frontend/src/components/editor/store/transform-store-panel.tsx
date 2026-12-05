import { usePublishedTransforms } from "@/hooks/transforms/queries";
import { TransformItem } from "./TransformItem";

export function TransformStorePanel() {
  const { data: transforms = [] } = usePublishedTransforms();

  return (
    <>
      <div className="panel-header text-center text-sm">Store</div>
      <div className="panel-content px-1">
        {transforms.map((t) => (
          <TransformItem key={t.transform_id} transform={t} />
        ))}
      </div>
    </>
  );
}
