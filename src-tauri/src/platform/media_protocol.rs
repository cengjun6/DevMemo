use std::fs;

use percent_encoding::percent_decode_str;
use tauri::http::{header, Request, Response, StatusCode};

use crate::storage::attachments::{extension_from_path, mime_from_extension, AttachmentStore};

fn text_response(status: StatusCode, body: &'static str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(body.as_bytes().to_vec()))
}

pub fn handle_media_request(
    attachments: &AttachmentStore,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let raw_path = request.uri().path();
    let trimmed = raw_path.trim_start_matches('/');
    let without_prefix = trimmed.strip_prefix("asset/").unwrap_or(trimmed);

    let decoded_relative = without_prefix
        .split('/')
        .map(|seg| percent_decode_str(seg).decode_utf8_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");

    let abs_path = match attachments.resolve_safe_attachment_path(&decoded_relative) {
        Ok(p) => p,
        Err(_) => return text_response(StatusCode::BAD_REQUEST, "Bad request"),
    };

    if !abs_path.is_file() {
        return text_response(StatusCode::NOT_FOUND, "Not found");
    }

    let bytes = match fs::read(&abs_path) {
        Ok(b) => b,
        Err(_) => return text_response(StatusCode::NOT_FOUND, "Not found"),
    };

    let mime = mime_from_extension(&extension_from_path(&abs_path));

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(bytes)
        .unwrap_or_else(|_| text_response(StatusCode::INTERNAL_SERVER_ERROR, "Internal error"))
}
