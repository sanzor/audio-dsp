import type { TransformParam } from "./TransformParam";
import type { TransformPort } from "./TransformPort";
import type { TransformSummary } from "./TransformSummary";
import type { CompositeGraphDefinition } from "./CompositeGraphDefinition";



export interface TransformDefinition extends TransformSummary {
  source_code?: string;
  // The published version this definition is (decision 0021). Absent for a
  // definition built from a draft.
  version?: number;
  // Present only for kind = "composite".
  graph_definition?: CompositeGraphDefinition;
  ports: TransformPort[];
  params: TransformParam[];
}
