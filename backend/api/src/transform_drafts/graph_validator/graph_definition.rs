use std::collections::HashSet;

use domain::db::db_transform::TransformId;
use serde::{Deserialize, Serialize};

use super::{edge::Edge, node::Node};

/// The whole shape a composite draft's `metadata` JSON decodes to when
/// `kind == "composite"` — what `compile_composite_metadata` parses before
/// validating.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GraphDefinition {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

impl GraphDefinition {
    /// The graph as Validate and Publish see it: without disabled nodes and
    /// the wires touching them. A draft stores them (decision 0022); a
    /// published version never does.
    pub fn enabled(mut self) -> Self {
        let disabled: HashSet<i64> = self
            .nodes
            .iter()
            .filter(|n| n.is_disabled())
            .map(Node::node_id)
            .collect();
        self.nodes.retain(|n| !n.is_disabled());
        self.edges
            .retain(|e| !disabled.contains(&e.from_node_id) && !disabled.contains(&e.to_node_id));
        self
    }

    /// Every `transform_id` referenced by an enabled `Node::Primitive`/
    /// `Node::Composite` in this graph — what the caller needs fetched (kind +
    /// ports) before `Validator::validate` can run. A disabled leaf needn't
    /// exist or be published. `Node::Input`/`Node::Output` reference no
    /// transform.
    pub fn referenced_transform_ids(&self) -> Vec<TransformId> {
        self.nodes
            .iter()
            .filter(|n| !n.is_disabled())
            .filter_map(|n| match n {
                Node::Primitive(p) => Some(p.transform_id),
                Node::Composite(c) => Some(c.transform_id),
                Node::Input(_) | Node::Output(_) => None,
            })
            .collect()
    }
}
