use super::*;

pub(super) fn has_png_signature(path: &Path) -> Result<bool, std::io::Error> {
    let bytes = std::fs::read(path)?;
    Ok(has_png_signature_bytes(&bytes))
}
