use serde_json::Value;

pub(super) fn encode_observation(mut observed: Value) -> Result<Vec<u8>, String> {
    if let Some(object) = observed.as_object_mut() {
        object.remove("delegations");
    }
    serde_json::to_vec(&observed).map_err(|err| err.to_string())
}
