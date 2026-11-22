use tauri::{
    http::{header, HeaderValue, Request, Response, StatusCode},
    Runtime, UriSchemeContext,
};

pub(crate) const PIVAN_SCHEME: &str = "pivan";
pub(crate) const PIVAN_ORIGIN: &str = "pivan://localhost";

pub(crate) fn handle_pivan_asset<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let path = request.uri().path().to_string();
    let asset = context
        .app_handle()
        .asset_resolver()
        .get_for_scheme(path, false)
        .map(|asset| (asset.bytes, asset.mime_type, asset.csp_header));

    build_asset_response(asset)
}

fn build_asset_response(asset: Option<(Vec<u8>, String, Option<String>)>) -> Response<Vec<u8>> {
    match asset {
        Some((bytes, mime_type, csp_header)) => {
            let mut response = Response::new(bytes);
            response.headers_mut().insert(
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static(PIVAN_ORIGIN),
            );
            if let Ok(mime_type) = HeaderValue::from_str(&mime_type) {
                response
                    .headers_mut()
                    .insert(header::CONTENT_TYPE, mime_type);
            }
            if let Some(csp_header) = csp_header {
                if let Ok(csp_header) = HeaderValue::from_str(&csp_header) {
                    response
                        .headers_mut()
                        .insert(header::CONTENT_SECURITY_POLICY, csp_header);
                }
            }
            response
        }
        None => {
            let mut response = Response::new(b"asset not found".to_vec());
            *response.status_mut() = StatusCode::NOT_FOUND;
            response.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/plain; charset=utf-8"),
            );
            response.headers_mut().insert(
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static(PIVAN_ORIGIN),
            );
            response
        }
    }
}

#[cfg(test)]
mod tests;
