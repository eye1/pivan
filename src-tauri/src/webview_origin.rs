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
mod tests {
    use super::*;

    #[test]
    fn asset_response_preserves_content_type_csp_and_exact_origin() {
        let response = build_asset_response(Some((
            b"<html></html>".to_vec(),
            "text/html".to_string(),
            Some("default-src 'self'".to_string()),
        )));

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "text/html");
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            PIVAN_ORIGIN
        );
        assert_eq!(
            response.headers()[header::CONTENT_SECURITY_POLICY],
            "default-src 'self'"
        );
        assert_eq!(response.body(), b"<html></html>");
    }

    #[test]
    fn invalid_optional_headers_are_omitted_without_changing_body_or_origin() {
        let response = build_asset_response(Some((
            b"asset".to_vec(),
            "bad\r\nheader".into(),
            Some("bad\r\ncsp".into()),
        )));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.body(), b"asset");
        assert!(!response.headers().contains_key(header::CONTENT_TYPE));
        assert!(!response
            .headers()
            .contains_key(header::CONTENT_SECURITY_POLICY));
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            PIVAN_ORIGIN
        );
    }

    #[test]
    fn missing_asset_fails_closed() {
        let response = build_asset_response(None);

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            PIVAN_ORIGIN
        );
        assert_eq!(response.body(), b"asset not found");
    }
}
