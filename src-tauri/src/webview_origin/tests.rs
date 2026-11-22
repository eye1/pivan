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
