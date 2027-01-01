use serde::{Deserialize, Serialize};

use super::{composite::Composite, input::Input, output::Output, primitive::Primitive};

/// One node in a composite's wiring graph. Mirrors the frontend's node
/// model in `frontend/src/domain/Transform/CompositeGraphDefinition.ts`
/// (same `node_kind` tag field) — both sides hand-authored, not shared code
/// across the Rust/TS boundary, so they must be kept in lockstep by hand.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "node_kind", rename_all = "lowercase")]
pub enum Node {
    Primitive(Primitive),
    Composite(Composite),
    Input(Input),
    Output(Output),
}

impl Node {
    pub fn node_id(&self) -> i64 {
        match self {
            Node::Primitive(p) => p.node_id,
            Node::Composite(c) => c.node_id,
            Node::Input(i) => i.node_id,
            Node::Output(o) => o.node_id,
        }
    }

    pub fn is_disabled(&self) -> bool {
        match self {
            Node::Primitive(p) => p.disabled,
            Node::Composite(c) => c.disabled,
            Node::Input(i) => i.disabled,
            Node::Output(o) => o.disabled,
        }
    }
}
