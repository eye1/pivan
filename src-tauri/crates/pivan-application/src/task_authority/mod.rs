//! Task evidence evaluation. Callers retain native locks for the whole use case.
//! None of these observations can be cached as a later launch permit.
pub mod continuation;
pub mod local_validation;
pub mod publication;
pub mod ready;
pub mod recovery;
pub mod start;
pub mod successor;

#[cfg(test)]
mod tests;
