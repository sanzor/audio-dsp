use crate::{
    Direction, ParamMetadata, Params, PortCardinality, PortKind, PortMetadata, TransformMetadata,
};

#[test]
fn metadata_serializes_to_the_shape_the_backend_expects() {
    let metadata = TransformMetadata {
        name: "RMS Detector".to_string(),
        description: None,
        ports: vec![
            PortMetadata {
                name: "in".to_string(),
                direction: Direction::Input,
                order: 0,
                description: None,
                kind: PortKind::Program,
                cardinality: PortCardinality::Single,
            },
            PortMetadata {
                name: "out".to_string(),
                direction: Direction::Output,
                order: 0,
                description: None,
                kind: PortKind::Program,
                cardinality: PortCardinality::Single,
            },
        ],
        params: vec![ParamMetadata {
            name: "window".to_string(),
            order: 0,
            default: 0.5,
            min: Some(0.0),
            max: Some(1.0),
            description: None,
        }],
    };

    let json = serde_json::to_value(&metadata).unwrap();
    assert_eq!(json["name"], "RMS Detector");
    assert_eq!(json["ports"][0]["direction"], "input");
    assert_eq!(json["ports"][0]["kind"], "program");
    assert_eq!(json["ports"][0]["cardinality"], "single");
    assert_eq!(json["params"][0]["default"], 0.5);
}

#[test]
fn params_index_and_named_agree() {
    let names = vec!["threshold".to_string(), "ratio".to_string()];
    let values = [0.5f32, 4.0f32];
    let params = Params::new(&values, &names);

    assert_eq!(params[0], 0.5);
    assert_eq!(params[1], 4.0);
    assert_eq!(params.named("threshold"), Some(0.5));
    assert_eq!(params.named("ratio"), Some(4.0));
    assert_eq!(params.named("missing"), None);
}
