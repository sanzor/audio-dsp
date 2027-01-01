// The repo's no-`mod.rs` layout (agents/rust-conventions.md) makes a façade
// like `processor.rs` declare a child `processor` module; that's intended.
#![allow(clippy::module_inception)]

pub mod app;
pub mod app_data;
pub mod auth;
pub mod config;
pub mod controllers;
pub mod domain;
pub mod dtos;
pub mod graphs;
pub mod infra;
pub mod invoices;
pub mod me;
pub mod memberships;
pub mod middlewares;
pub mod openapi;
pub mod player;
pub mod products;
pub mod purchased_products;
pub mod region_sets;
pub mod regions;
pub mod sources;
pub mod stored_tracks;
pub mod subscriptions;
mod subtree_copy;
pub mod tier_configs;
pub mod token;
pub mod tracks;
pub mod transform_drafts;
pub mod transform_grants;
pub mod transforms;
pub mod usage;
pub mod users;
pub mod workspace;
pub mod workspaces;
